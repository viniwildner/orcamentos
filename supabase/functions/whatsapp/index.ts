// Edge Function "whatsapp": recebe as mensagens do WhatsApp (API oficial pela YCloud) e guarda no pipeline.
// Quem responde é o Claude do seu plano, nas passadas agendadas: ele lê os leads com wa_pendente,
// escreve a resposta e envia pela função SQL wa_enviar (supabase/teste/05-whatsapp-envio.sql).
// Nada aqui chama a API paga do Claude.
//
// A YCloud chama esta função (webhook) a cada mensagem:
//   whatsapp.inbound_message.received  -> o cliente escreveu. Guardo no histórico do lead e, se o lead
//                                         está em "A enviar", "Abordado" ou "Em conversa" e o Claude não
//                                         está pausado, marca wa_pendente para a próxima passada.
//   whatsapp.echo_message.created /
//   whatsapp.smb.message.echoes        -> você escreveu pelo app do WhatsApp Business. Guardo no histórico
//                                         e pauso o Claude naquele cliente (você assumiu a conversa).
//
// O Claude nunca fala de preço, prazo, desconto ou condições: isso fica com você, na proposta.
// Quando o briefing fecha, o lead vai para "Fazer orçamento" e você recebe um e-mail.
//
// Segredos (Edge Functions > Secrets):
//   YCLOUD_WEBHOOK_SECRET  segredo do webhook (aparece ao criar o endpoint na YCloud, começa com whsec_)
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
const ETAPAS_BOT = ["abordar", "abordado", "conversa"];
const NOME_ETAPA: Record<string, string> = { abordar: "A enviar", abordado: "Abordado", conversa: "Em conversa", orcar: "Fazer orçamento", orcamento: "Orçamento enviado", fechado: "Fechado", perdido: "Perdido" };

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
    return (emp.length >= 4 && t.includes(emp)) || (slug && t.includes(slug.toLowerCase()));
  });
  if (porTexto) {
    if (chaveFone(porTexto.whatsapp) !== k) {
      await atualizar(porTexto.id, { whatsapp: digitos(fone), canal: "whatsapp" });
      await anotar(porTexto.id, { tipo: "nota", por: "claude", texto: `Respondeu pelo WhatsApp +${digitos(fone)}${digitos(porTexto.whatsapp) ? ` (antes estava ${porTexto.whatsapp})` : ""}` });
    }
    return { lead: porTexto, novo: false };
  }
  if (!/previa|wildner|seu e-?mail|email de voces|vi o site/.test(t)) return { lead: null, novo: false };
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
  if (["abordar", "abordado"].includes(l.etapa)) await mudarEtapa(l, "conversa");
  if (novo) await avisar(`WhatsApp: novo contato citando a prévia`, [`Alguém escreveu citando a prévia e não achei a empresa no pipeline. Criei o lead "${l.empresa}"; o Claude responde na próxima passada.`, `Mensagem: ${texto}`]);
  if (l.bot_pausado) return;
  if (!ETAPAS_BOT.includes(l.etapa)) {
    await atualizar(l.id, { proximo: "O cliente escreveu no WhatsApp: responda você" });
    await avisar(`WhatsApp: ${l.empresa} escreveu`, [`${l.empresa} (${NOME_ETAPA[l.etapa]}) escreveu no WhatsApp:`, texto, "", "Nessa etapa quem responde é você."]);
    return;
  }
  await atualizar(l.id, { wa_pendente: true, proximo: "Mensagem nova no WhatsApp: o Claude responde na próxima passada" });
}

async function mensagemSua(m: any) {
  await dorme(4000); // dá tempo de o envio do próprio Claude ser guardado antes
  const texto = textoDaMensagem(m);
  const { lead } = await acharLead(m.to, "", "");
  if (!lead) return;
  const l = await lerLead(lead.id);
  // Foi o Claude que mandou (mesmo id, ou mesmo texto nas últimas mensagens dele)?
  if ((l.historico || []).some((h: any) => (h.id && h.id === m.wamid) || (h.por === "claude" && h.tipo === "whatsapp" && h.texto === texto && Date.now() - new Date(h.em).getTime() < 3600e3))) return;
  await anotar(l.id, { id: m.wamid, em: m.sendTime || m.createTime || agora(), tipo: "whatsapp", por: "marcus", texto });
  if (!l.bot_pausado && ETAPAS_BOT.includes(l.etapa)) {
    await atualizar(l.id, { bot_pausado: true, wa_pendente: false, rascunho: null, proximo: "Você assumiu a conversa no WhatsApp" });
    await anotar(l.id, { tipo: "nota", por: "claude", texto: "Claude pausado: você escreveu pelo app" });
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
