// Edge Function "whatsapp": o assistente (Gemini, plano grátis) conversa com os leads no WhatsApp (API oficial pela YCloud).
//
// A YCloud chama esta função (webhook) a cada mensagem:
//   whatsapp.inbound_message.received  -> o cliente escreveu. Guardo no histórico do lead e, se o lead
//                                         está em "A enviar", "Abordado" ou "Em conversa" e o assistente não
//                                         está pausado, o assistente responde e segue o briefing.
//   whatsapp.echo_message.created /
//   whatsapp.smb.message.echoes        -> você escreveu pelo app do WhatsApp Business. Guardo no histórico
//                                         e pauso o assistente naquele cliente (você assumiu a conversa).
//                                         Exceção: lead em "A enviar" = a primeira abordagem que você mandou com
//                                         um toque; ele vai para "Abordado" e o assistente segue ativo.
//                                         Lead em "Abordado" com follow-up pronto = o follow-up que você mandou;
//                                         ele vai para "Follow-up feito" e o assistente segue ativo.
//
// O assistente nunca fala de preço, prazo, desconto ou condições: isso fica com você, na proposta.
// Quando o briefing fecha, o lead vai para "Fazer orçamento" e você recebe um e-mail.
//
// Segredos (Edge Functions > Secrets):
//   YCLOUD_API_KEY         chave da API da YCloud (Developers > API Keys)
//   YCLOUD_WEBHOOK_SECRET  segredo do webhook (aparece ao criar o endpoint na YCloud, começa com whsec_)
//   WHATSAPP_NUMERO        seu número exatamente como aparece na YCloud (hoje +555180199884, sem o 9)
//   GEMINI_API_KEY         chave grátis do Gemini (aistudio.google.com > Get API key)
//   GEMINI_MODELO (opcional) padrão gemini-3.8-flash; se falhar, tenta gemini-3.5-flash-lite e gemini-3.6-flash
//   SMTP_USUARIO, SMTP_SENHA (já existem) e EMAIL_MARCUS (opcional) para os avisos por e-mail
//   PAINEL_URL (opcional)  padrão https://orcamentos-teste.vercel.app
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda Edge Function.
// Desligue "Verify JWT" desta função: quem chama é a YCloud, conferida pela assinatura.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const env = (k: string) => Deno.env.get(k) || "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const PAINEL = (env("PAINEL_URL") || "https://orcamentos-teste.vercel.app").replace(/\/$/, "");
// Ordem: o melhor primeiro; o flash-lite é o mais rápido e quase nunca fica sobrecarregado.
const MODELOS = [env("GEMINI_MODELO") || "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash"];
const ESPERA_MS = 4000; // espera o cliente terminar de mandar várias mensagens seguidas antes de responder
const ETAPAS_BOT = ["abordar", "abordado", "followup", "conversa"];
const NOME_ETAPA: Record<string, string> = { abordar: "A enviar", abordado: "Abordado", followup: "Follow-up feito", conversa: "Em conversa", orcar: "Fazer orçamento", orcamento: "Orçamento enviado", fechado: "Fechado", perdido: "Perdido" };

const agora = () => new Date().toISOString();
const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));
const digitos = (s: unknown) => String(s || "").replace(/\D/g, "");
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// ---------- Assinatura da YCloud: cabeçalho "YCloud-Signature: t=<unix>,s=<hex>" ----------
// s = HMAC-SHA256(segredo, `${t}.${corpo cru}`). Recuso se passar de 5 minutos.
async function assinaturaOk(corpo: string, cab: string | null) {
  const segredo = env("YCLOUD_WEBHOOK_SECRET");
  if (!segredo || !cab) return false;
  const partes = Object.fromEntries(cab.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(partes.t), s = String(partes.s || "").toLowerCase();
  if (!t || !s || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(`${t}.${corpo}`)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== s.length) return false;
  let dif = 0;
  for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ s.charCodeAt(i);
  return dif === 0;
}

// ---------- Leads ----------
// Número brasileiro: compara DDD + 8 últimos dígitos (o WhatsApp às vezes tira o 9 do celular).
function chaveFone(f: unknown) {
  let d = digitos(f);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : "";
}

async function lerLead(id: string) {
  const { data, error } = await db.from("leads").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

async function anotar(id: string, item: Record<string, unknown>) {
  const { data, error } = await db.rpc("lead_anotar", { p_lead: id, p_item: { em: agora(), ...item } });
  if (error) throw error;
  return data === true;
}

async function atualizar(id: string, campos: Record<string, unknown>) {
  const { error } = await db.from("leads").update({ ...campos, atualizado_em: agora() }).eq("id", id);
  if (error) throw error;
}

async function mudarEtapa(l: any, etapa: string, extra: Record<string, unknown> = {}) {
  if (l.etapa === etapa) { if (Object.keys(extra).length) await atualizar(l.id, extra); return; }
  await anotar(l.id, { tipo: "etapa", por: "claude", texto: `De ${NOME_ETAPA[l.etapa] || l.etapa} para ${NOME_ETAPA[etapa]}` });
  await atualizar(l.id, { etapa, ...extra });
  l.etapa = etapa;
}

// Acha o lead pelo número. Se o número não está no pipeline, tenta pelo nome da empresa ou pela prévia
// citada na mensagem (quem veio do e-mail de abordagem). Mensagem de quem não é lead fica com você.
async function acharLead(fone: string, texto: string, nome: string) {
  const { data, error } = await db.from("leads").select("id, empresa, whatsapp, previa, etapa");
  if (error) throw error;
  const k = chaveFone(fone);
  const porFone = k && (data || []).find((l: any) => chaveFone(l.whatsapp) === k);
  if (porFone) return { lead: porFone, novo: false };
  const t = semAcento(texto);
  const porTexto = (data || []).find((l: any) => {
    const emp = semAcento(String(l.empresa || "")).replace(/\b(ltda|me|eireli|s\/?a)\b/g, "").trim();
    const slug = String(l.previa || "").match(/wildner-previas\.vercel\.app\/([^/?#]+)/)?.[1];
    // Palavra inteira: "visao" não pode casar com "previsao" (aconteceu em 18/12/2026).
    // A prévia só conta pelo link completo, nunca pelo slug solto.
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const porNome = emp.length >= 4 && new RegExp(`(^|[^a-z0-9])${esc(emp)}($|[^a-z0-9])`).test(t);
    const porLink = !!slug && t.includes(`wildner-previas.vercel.app/${slug.toLowerCase()}`);
    return porNome || porLink;
  });
  if (porTexto) {
    if (chaveFone(porTexto.whatsapp) !== k) {
      await atualizar(porTexto.id, { whatsapp: digitos(fone), canal: "whatsapp" });
      await anotar(porTexto.id, { tipo: "nota", por: "claude", texto: `Respondeu pelo WhatsApp +${digitos(fone)}${digitos(porTexto.whatsapp) ? ` (antes estava ${porTexto.whatsapp})` : ""}` });
    }
    return { lead: porTexto, novo: false };
  }
  // Contato novo só se falar da prévia. "Wildner" sozinho casava com qualquer um que chama
  // o Marcus pelo sobrenome (entregador do Mercado Livre em 19/12/2026).
  if (!/\bprevia\b/.test(t)) return { lead: null, novo: false };
  const { data: criado, error: e2 } = await db.from("leads").insert({
    empresa: nome || "Contato pelo WhatsApp", contato: nome || null, whatsapp: digitos(fone), canal: "whatsapp",
    etapa: "conversa", leva: "Chegou pelo WhatsApp", respondeu_em: agora(),
    historico: [{ em: agora(), tipo: "etapa", por: "claude", texto: "Chegou pelo WhatsApp citando a prévia; não achei a empresa no pipeline" }],
  }).select("id, empresa, whatsapp, previa, etapa").single();
  if (e2) throw e2;
  return { lead: criado, novo: true };
}

function textoDaMensagem(m: any) {
  switch (m?.type) {
    case "text": return String(m.text?.body || "");
    case "audio": return "[mandou um áudio, que eu não consigo ouvir]";
    case "image": return `[mandou uma imagem${m.image?.caption ? `: ${m.image.caption}` : ""}]`;
    case "video": return `[mandou um vídeo${m.video?.caption ? `: ${m.video.caption}` : ""}]`;
    case "document": return `[mandou um arquivo${m.document?.filename ? ` (${m.document.filename})` : ""}${m.document?.caption ? `: ${m.document.caption}` : ""}]`;
    case "sticker": return "[mandou uma figurinha]";
    case "reaction": return `[reagiu com ${m.reaction?.emoji || "um emoji"}]`;
    case "location": return "[mandou uma localização]";
    case "button": return String(m.button?.text || "[tocou num botão]");
    case "interactive": return String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "[respondeu um menu]");
    default: return `[mensagem do tipo ${m?.type || "desconhecido"}]`;
  }
}

// ---------- Envio pela YCloud ----------
async function enviarWhats(para: string, texto: string) {
  const r = await fetch("https://api.ycloud.com/v2/whatsapp/messages/sendDirectly", {
    method: "POST",
    headers: { "X-API-Key": env("YCLOUD_API_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify({ from: env("WHATSAPP_NUMERO"), to: "+" + digitos(para), type: "text", text: { body: texto } }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === "failed") throw new Error(`YCloud recusou o envio (${r.status}): ${JSON.stringify(j).slice(0, 400)}`);
  return String(j.wamid || j.id || "");
}

// ---------- Avisos para você por e-mail ----------
const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
async function avisar(assunto: string, linhas: string[]) {
  const usuario = env("SMTP_USUARIO"), senha = env("SMTP_SENHA"), para = env("EMAIL_MARCUS") || usuario;
  if (!usuario || !senha || !para) return;
  const texto = [...linhas, "", `Pipeline: ${PAINEL}/#/pipeline`].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111013">${linhas.map(escHtml).join("<br>")}<br><br><a href="${PAINEL}/#/pipeline">Abrir o pipeline</a></div>`;
  try {
    const smtp = nodemailer.createTransport({ host: env("SMTP_SERVIDOR") || "smtp.hostinger.com", port: 465, secure: true, auth: { user: usuario, pass: senha } });
    await smtp.sendMail({ from: { name: "Pipeline Wildner", address: usuario }, to: para, subject: assunto.slice(0, 200), text: texto, html: `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`, textEncoding: "base64" });
  } catch (e) { console.error("Aviso por e-mail falhou:", e); }
}

// ---------- Gemini ----------
const CAMPOS = {
  negocio: "O que a empresa faz, há quanto tempo, onde atende",
  dores: "Problemas e incômodos com o site atual ou com a falta dele",
  objetivo: "O que quer conseguir com o site novo",
  publico: "Quem são os clientes dela",
  precisa: "O que o site precisa ter (páginas, catálogo, orçamento online, WhatsApp, blog...)",
  conteudo: "Se já tem textos, fotos, logo e domínio",
  referencias: "Sites que gosta ou concorrentes",
  prazo: "Para quando precisa (só o que o cliente disser; não prometa prazo)",
  verba: "Se o cliente mencionou quanto pensa investir (nunca pergunte isso diretamente)",
  decisor: "Quem decide e se há mais alguém envolvido",
  obs: "Qualquer outra coisa útil para o orçamento",
};

const SISTEMA = `Você atende no WhatsApp da Wildner Design, agência de design e sites de Porto Alegre do Marcus Vinícius Wildner (mais de 120 clientes, 10 anos). As empresas com quem você fala receberam um e-mail da Wildner com uma prévia gratuita de um site novo para elas, e agora estão respondendo.

Seu trabalho é fazer um briefing curto e simpático, para o Marcus montar a proposta. Você não vende e não negocia: você entende a empresa.

Como escrever:
- Português do Brasil, tom de conversa de WhatsApp: frases curtas, caloroso, sem formalidade de e-mail. Nada de markdown, títulos ou listas; no máximo um *negrito* raro e um emoji de vez em quando.
- No máximo 2 perguntas por mensagem, e mensagens de até umas 4 linhas. Comente brevemente o que a pessoa disse antes de perguntar a próxima coisa.
- Escreva como o atendimento da Wildner Design no WhatsApp, de forma natural e pessoal, no tom de quem fez a prévia. Não se apresente como assistente virtual, robô ou IA (pedido do Marcus, 29/12/2026). Mas nunca afirme ser o Marcus nem uma pessoa: evite "sou o Marcus" ou "aqui é o Vini"; fale do Marcus na terceira pessoa quando precisar (ele prepara a proposta).
- Se perguntarem se é robô, IA, atendimento automático ou se estão falando com o Marcus, não negue: diga com naturalidade que é o atendimento automático da Wildner e que o Marcus vai continuar a conversa pessoalmente, e use acao "marcus".
- Se já houver na conversa uma mensagem sua se apresentando como assistente virtual, siga a conversa sem contradizer isso.
- Se a pessoa mandou áudio, agradeça e peça com gentileza para escrever, porque você não consegue ouvir.

O que levantar (na ordem que a conversa permitir, sem parecer formulário): ${Object.entries(CAMPOS).map(([k, v]) => `${k} = ${v}`).join("; ")}.

Regras firmes:
- Nunca fale de preço, valores, faixas, descontos, formas de pagamento, prazos de entrega ou condições, nem dê estimativas. Se perguntarem, diga que o Marcus manda tudo isso na proposta, logo depois desse papo, e volte ao briefing.
- Não prometa funcionalidades, resultados ou datas. Não invente nada sobre a Wildner além do que está aqui.
- Se a pessoa pedir para falar com o Marcus, quiser ligar, marcar reunião, reclamar, ou o assunto fugir do briefing (cliente antigo, fornecedor, suporte), avise que o Marcus vai responder pessoalmente e use acao "marcus".
- Se a pessoa disser que não tem interesse, agradeça com educação, sem insistir, e use acao "perdido".
- Quando já souber pelo menos negocio, dores, objetivo e precisa (e tiver perguntado sobre conteudo e prazo), feche: agradeça, resuma em uma frase o que entendeu e diga que o Marcus vai preparar a proposta e mandar por aqui. Use acao "orcar".
- Se a pessoa só mandou algo que não pede resposta (um "ok", um emoji, um obrigado depois do fechamento), deixe "resposta" vazia.

Campos da saída:
- resposta: a próxima mensagem para mandar no WhatsApp (ou vazio).
- acao: "seguir" (briefing continua), "orcar" (briefing fechado), "marcus" (passar para o Marcus) ou "perdido".
- briefing: tudo o que já se sabe em cada campo, juntando a conversa inteira; "" quando não se sabe.
- resumo: uma linha sobre o que o cliente disse por último, para o quadro do Marcus.
- contexto: 2 a 4 frases sobre a empresa e o que ela precisa, escritas para abrir a proposta (sem preço). "" se ainda é cedo.`;

const ESQUEMA = {
  type: "OBJECT",
  required: ["resposta", "acao", "briefing", "resumo", "contexto"],
  propertyOrdering: ["resposta", "acao", "briefing", "resumo", "contexto"],
  properties: {
    resposta: { type: "STRING" },
    acao: { type: "STRING", enum: ["seguir", "orcar", "marcus", "perdido"] },
    briefing: { type: "OBJECT", required: Object.keys(CAMPOS), properties: Object.fromEntries(Object.keys(CAMPOS).map((k) => [k, { type: "STRING" }])) },
    resumo: { type: "STRING" },
    contexto: { type: "STRING" },
  },
};

type Saida = { resposta: string; acao: "seguir" | "orcar" | "marcus" | "perdido"; briefing: Record<string, string>; resumo: string; contexto: string };

const QUEM: Record<string, string> = { cliente: "Cliente", claude: "Você (assistente)", marcus: "Marcus", voce: "Marcus" };

function transcricao(l: any) {
  return (l.historico || [])
    .filter((h: any) => h.texto && ["whatsapp", "resposta", "abordagem", "followup", "briefing"].includes(h.tipo))
    .slice(-50)
    .map((h: any) => `[${String(h.em || "").slice(0, 16).replace("T", " ")}] ${h.tipo === "abordagem" ? "E-mail de abordagem da Wildner" : h.tipo === "followup" ? "Follow-up por e-mail da Wildner" : (QUEM[h.por] || h.por || "?")}${h.tipo === "resposta" ? " (por e-mail)" : ""}: ${String(h.texto).slice(0, 2000)}`)
    .join("\n");
}

async function perguntarAoGemini(l: any): Promise<Saida | null> {
  const dados = [
    `Empresa: ${l.empresa || "?"}`, l.contato && `Contato: ${l.contato}`, l.segmento && `Segmento: ${l.segmento}`, l.cidade && `Cidade: ${l.cidade}`,
    l.site && `Site atual: ${l.site}`, l.problema && `Problema que vimos no site atual: ${l.problema}`, l.previa && `Prévia enviada: ${l.previa}`,
    l.briefing && Object.keys(l.briefing).length && `Briefing até agora: ${JSON.stringify(l.briefing)}`,
  ].filter(Boolean).join("\n");
  const corpo = {
    systemInstruction: { parts: [{ text: SISTEMA }] },
    contents: [{ role: "user", parts: [{ text: `Dados do lead:\n${dados}\n\nConversa até agora (a última linha é a mais recente):\n${transcricao(l)}\n\nEscreva a próxima mensagem para o cliente.` }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: ESQUEMA, temperature: 0.6 },
  };
  for (const modelo of MODELOS) {
    try {
      console.log(`Perguntando ao ${modelo} (lead ${l.id})`);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": env("GEMINI_API_KEY"), "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(18000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { console.error(`Gemini ${modelo} falhou (${r.status}):`, JSON.stringify(j).slice(0, 500)); continue; }
      const texto = (j.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
      if (!texto) { console.error(`Gemini ${modelo} sem texto:`, j.candidates?.[0]?.finishReason, j.promptFeedback); continue; }
      const s = JSON.parse(texto) as Saida;
      if (typeof s.resposta !== "string" || !["seguir", "orcar", "marcus", "perdido"].includes(s.acao)) throw new Error("JSON fora do formato");
      return s;
    } catch (e) { console.error(`Gemini ${modelo}:`, e); }
  }
  return null;
}

async function responder(id: string) {
  const l = await lerLead(id);
  if (l.bot_pausado || !ETAPAS_BOT.includes(l.etapa) || !digitos(l.whatsapp)) return;
  const s = await perguntarAoGemini(l);
  if (!s) {
    // Gemini fora do ar ou no limite: fica marcado, e a tarefa agendada (ou você) responde depois.
    await atualizar(id, { wa_pendente: true, proximo: "O Gemini não respondeu: o Claude responde na próxima passada, ou responda você pelo app" });
    return;
  }
  const resposta = s.resposta.trim();
  if (resposta) {
    try {
      const wamid = await enviarWhats(l.whatsapp, resposta);
      console.log(`Resposta enviada ao lead ${id}`);
      await anotar(id, { id: wamid || undefined, tipo: "whatsapp", por: "claude", texto: resposta });
      await atualizar(id, { wa_pendente: false });
    } catch (e) {
      console.error(e);
      await atualizar(id, { rascunho: resposta, proximo: "O envio pelo WhatsApp falhou: a resposta está pronta para você mandar" });
      await avisar(`WhatsApp: envio falhou para ${l.empresa}`, [`Não consegui mandar a resposta para ${l.empresa}. Ela ficou pronta na ficha do lead para você enviar.`, String(e).slice(0, 300)]);
      return;
    }
  }
  const briefing: Record<string, string> = { ...(l.briefing || {}) };
  for (const [k, v] of Object.entries(s.briefing || {})) if (String(v || "").trim()) briefing[k] = String(v).trim();
  if (s.contexto?.trim()) briefing.contexto = s.contexto.trim();
  const base = { briefing, resumo: s.resumo?.trim() || l.resumo, rascunho: null };

  if (s.acao === "orcar") {
    await mudarEtapa(l, "orcar", { ...base, briefing_em: agora(), proximo: "Briefing pronto: fazer o orçamento" });
    await anotar(id, { tipo: "briefing", por: "claude", texto: "Briefing fechado no WhatsApp" });
    await avisar(`Briefing pronto: ${l.empresa}`, [
      `Fechei o briefing com ${l.empresa} no WhatsApp. O lead está em "Fazer orçamento".`, "",
      ...Object.keys(CAMPOS).filter((k) => briefing[k]).map((k) => `${k}: ${briefing[k]}`),
      ...(briefing.contexto ? ["", briefing.contexto] : []),
    ]);
  } else if (s.acao === "marcus") {
    await atualizar(id, { ...base, bot_pausado: true, proximo: "O cliente quer falar com você: responda pelo WhatsApp" });
    await anotar(id, { tipo: "nota", por: "claude", texto: "Assistente pausado: o cliente precisa de você" });
    await avisar(`WhatsApp: ${l.empresa} quer falar com você`, [`${l.empresa}: ${s.resumo || "pediu para falar com você"}.`, "Eu pausei nessa conversa. Responda pelo app do WhatsApp."]);
  } else if (s.acao === "perdido") {
    await mudarEtapa(l, "perdido", { ...base, motivo_perda: s.resumo || "Disse que não tem interesse", proximo: null });
  } else {
    await atualizar(id, { ...base, proximo: "Assistente (Gemini) conduzindo o briefing no WhatsApp" });
  }
}

// ---------- Eventos ----------
async function mensagemDoCliente(m: any) {
  const texto = textoDaMensagem(m);
  const { lead, novo } = await acharLead(m.from, texto, String(m.customerProfile?.name || "").trim());
  if (!lead) return; // não é lead do pipeline: fica com você, no app
  const quando = m.sendTime || agora();
  const guardou = await anotar(lead.id, { id: m.wamid, em: quando, tipo: "whatsapp", por: "cliente", texto });
  if (!guardou) return; // a YCloud mandou o mesmo aviso de novo
  const l = await lerLead(lead.id);
  await atualizar(l.id, { wa_ultima: quando, respondeu_em: l.respondeu_em || agora(), resumo: texto.slice(0, 280) });
  if (["abordar", "abordado", "followup"].includes(l.etapa)) await mudarEtapa(l, "conversa");
  if (novo) await avisar(`WhatsApp: novo contato citando a prévia`, [`Alguém escreveu citando a prévia e não achei a empresa no pipeline. Criei o lead "${l.empresa}" e o assistente vai conduzir o briefing.`, `Mensagem: ${texto}`]);
  if (l.bot_pausado) return;
  if (!ETAPAS_BOT.includes(l.etapa)) {
    await atualizar(l.id, { proximo: "O cliente escreveu no WhatsApp: responda você" });
    await avisar(`WhatsApp: ${l.empresa} escreveu`, [`${l.empresa} (${NOME_ETAPA[l.etapa]}) escreveu no WhatsApp:`, texto, "", "Nessa etapa quem responde é você."]);
    return;
  }
  // Marca pendente antes de responder: se a função for interrompida no meio, a tarefa agendada responde depois.
  await atualizar(l.id, { wa_pendente: true });
  await dorme(ESPERA_MS);
  const depois = await lerLead(l.id);
  if (depois.wa_ultima && new Date(depois.wa_ultima) > new Date(quando)) return; // chegou outra mensagem: ela responde tudo junto
  await responder(l.id);
}

async function mensagemSua(m: any) {
  await dorme(4000); // dá tempo de o envio do próprio assistente ser guardado antes
  const texto = textoDaMensagem(m);
  const { lead } = await acharLead(m.to, "", "");
  if (!lead) return;
  const l = await lerLead(lead.id);
  // Foi o assistente que mandou (mesmo id, ou mesmo texto na última hora)?
  if ((l.historico || []).some((h: any) => (h.id && h.id === m.wamid) || (h.por === "claude" && h.tipo === "whatsapp" && h.texto === texto && Date.now() - new Date(h.em).getTime() < 3600e3))) return;
  // Primeira abordagem que você mandou com um toque: o lead passa a "abordado" e o assistente segue ativo.
  if (l.etapa === "abordar") {
    await anotar(l.id, { id: m.wamid, em: m.sendTime || m.createTime || agora(), tipo: "abordagem", por: "marcus", texto });
    await atualizar(l.id, { etapa: "abordado", abordado_em: agora(), rascunho: null, bot_pausado: false, proximo: "Aguardando resposta da abordagem no WhatsApp" });
    return;
  }
  // Follow-up pronto que você mandou com um toque: o lead passa a "Follow-up feito" e o assistente segue ativo.
  if (l.etapa === "abordado" && l.rascunho && (l.followups || 0) >= 1) {
    await anotar(l.id, { id: m.wamid, em: m.sendTime || m.createTime || agora(), tipo: "followup", por: "marcus", texto });
    await atualizar(l.id, { etapa: "followup", followup_em: agora(), rascunho: null, bot_pausado: false, proximo: "Follow-up enviado no WhatsApp: aguardando resposta" });
    return;
  }
  // Mensagem pronta que você já marcou como enviada no painel ("Já enviei"): só registra, sem pausar o assistente.
  const marcada = (l.historico || []).some((h: any) => h.por === "voce" && h.tipo === "resposta" && String(h.texto || "").trim() === texto.trim() && Date.now() - new Date(h.em).getTime() < 3 * 3600e3);
  await anotar(l.id, { id: m.wamid, em: m.sendTime || m.createTime || agora(), tipo: marcada && l.etapa === "followup" ? "followup" : "whatsapp", por: "marcus", texto });
  if (marcada) return;
  if (!l.bot_pausado && ETAPAS_BOT.includes(l.etapa)) {
    await atualizar(l.id, { bot_pausado: true, wa_pendente: false, rascunho: null, proximo: "Você assumiu a conversa no WhatsApp" });
    await anotar(l.id, { tipo: "nota", por: "claude", texto: "Assistente pausado: você escreveu pelo app" });
  }
}

async function tratar(ev: any) {
  const t = String(ev?.type || "");
  if (t === "whatsapp.inbound_message.received" && ev.whatsappInboundMessage) {
    const m = ev.whatsappInboundMessage;
    if (m.groupId) return;
    return mensagemDoCliente(m);
  }
  if (t === "whatsapp.echo_message.created" || t === "whatsapp.smb.message.echoes") {
    const m = ev.whatsappMessage || Object.values(ev).find((v: any) => v && typeof v === "object" && v.to && v.wamid);
    if (m) return mensagemSua(m);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const corpo = await req.text();
  if (!(await assinaturaOk(corpo, req.headers.get("YCloud-Signature")))) return new Response("assinatura inválida", { status: 401 });
  let ev: unknown;
  try { ev = JSON.parse(corpo); } catch { return new Response("json inválido", { status: 400 }); }
  const tarefa = tratar(ev).catch((e) => console.error("Falha ao tratar evento:", e));
  // Responde já para a YCloud e segue o trabalho em segundo plano.
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(tarefa); else await tarefa;
  return new Response("ok");
});
