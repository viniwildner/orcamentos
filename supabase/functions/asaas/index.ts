// Edge Function "asaas": cobranças da proposta e aviso de pagamento do Asaas.
// Uma função só, para facilitar a publicação pelo painel do Supabase.
//
// Chamadas da página da proposta (POST, JSON):
//   { acao: "situacao", id }                       -> o que já foi pago e o que falta
//   { acao: "criar", id, parte, forma, parcelas, saldoQuando, cliente }
//                                                   -> cria a cobrança no Asaas e devolve Pix, boleto ou link do cartão
// Aviso do Asaas (webhook): POST com o cabeçalho "asaas-access-token".
//
// Segredos (Edge Functions > Secrets): ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN,
// SMTP_USUARIO, SMTP_SENHA, EMAIL_MARCUS e, na produção, ASAAS_URL = https://api.asaas.com/v3
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda Edge Function.
// Desligue "Verify JWT" desta função: o cliente da proposta não tem login.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";

const env = (k: string) => Deno.env.get(k) || "";
const ASAAS = env("ASAAS_URL") || "https://api-sandbox.asaas.com/v3";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Erro extends Error { constructor(msg: string, public status = 400) { super(msg); } }

const r2 = (n: number) => Math.round(n * 100) / 100;
const teto2 = (n: number) => Math.ceil(n * 100 - 1e-6) / 100;
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hojeBR = (somaDias = 0) => { const d = new Date(Date.now() - 3 * 3600e3 + somaDias * 864e5); return d.toISOString().slice(0, 10); };
const soDigitos = (s: unknown) => String(s || "").replace(/\D/g, "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- Regras de valores (iguais às da página, em js/render.js WD.cobranca) ----------
const TAXAS_PADRAO = { fixo: 0.49, faixas: [{ ate: 1, pct: 2.99 }, { ate: 6, pct: 3.49 }, { ate: 12, pct: 3.99 }] };
type Taxas = typeof TAXAS_PADRAO;

function regras(d: any) {
  const marc: boolean[] = d.escolha?.opcionais || (d.opcionais || []).map((x: any) => !!x.marcado);
  let total = Number(d.valorBase || 0);
  (d.opcionais || []).forEach((op: any, i: number) => { if (marc[i] && op.tipo !== "mensal") total += Number(op.valor || 0); });
  const p = d.pagamento || {};
  const desc = p.avista && p.avista.ativo !== false ? Number(p.avista.desconto || 0) : 0;
  const entradaPct = Math.max(0, Math.min(100, Number(p.parcelado?.entradaPct ?? 30)));
  const nMax = Math.max(1, Math.min(12, Number(p.cartao?.parcelas || 10)));
  total = r2(total);
  return { total, desc, entradaPct, entrada: r2(total * entradaPct / 100), nMax };
}
function taxaCartao(t: Taxas, n: number) {
  const f = [...(t.faixas || [])].sort((a, b) => a.ate - b.ate).find((x) => n <= x.ate) || t.faixas[t.faixas.length - 1];
  return { pct: Number(f?.pct || 0), fixo: Number(t.fixo || 0) };
}
// Valor que o cliente paga no cartão para você receber "base" (as taxas ficam com ele)
function comTaxa(t: Taxas, base: number, n: number) { const x = taxaCartao(t, n); return teto2((base + x.fixo) / (1 - x.pct / 100)); }

// ---------- Banco ----------
async function carregar(id: string) {
  if (!UUID.test(id)) throw new Erro("Proposta não encontrada", 404);
  const { data: o, error } = await db.from("orcamentos").select("id,status,dados").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!o || o.status === "rascunho" || o.dados?.excluidoEm || o.dados?.importado) throw new Erro("Proposta não encontrada", 404);
  const { data: c } = await db.from("configuracoes").select("dados").eq("id", 1).maybeSingle();
  const { data: pags } = await db.from("pagamentos").select("*").eq("orcamento_id", id).order("criado_em");
  return { o, cfg: c?.dados || {}, pags: pags || [] };
}
function resumo(o: any, pags: any[]) {
  const R = regras(o.dados);
  const pagos = pags.filter((p) => p.status === "pago");
  const pago = r2(pagos.reduce((s, p) => s + Number(p.valor_base || 0), 0));
  const restante = Math.max(0, r2(R.total - pago));
  const sit = o.dados?.financeiro?.situacao;
  const situacao = pago <= 0 ? "aguardando" : restante <= 0.01 ? "quitado" : sit === "pronto" ? "pronto" : "entrada";
  return { R, pago, restante, situacao };
}

// ---------- Asaas ----------
async function asaas(metodo: string, caminho: string, corpo?: unknown) {
  const r = await fetch(ASAAS + caminho, {
    method: metodo,
    headers: { "Content-Type": "application/json", "User-Agent": "wildner-orcamentos", access_token: env("ASAAS_API_KEY") },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = b?.errors?.map((e: any) => e.description).join(" ") || `Asaas respondeu ${r.status}`;
    throw new Erro(msg, r.status === 401 ? 500 : 400);
  }
  return b;
}

async function clienteAsaas(c: any, o: any) {
  const doc = soDigitos(c.documento);
  if (doc.length !== 11 && doc.length !== 14) throw new Erro("Informe um CPF ou CNPJ válido.");
  const nome = String(c.nome || "").trim().slice(0, 120);
  if (nome.length < 3) throw new Erro("Informe o nome ou a razão social.");
  const email = String(c.email || "").trim().slice(0, 120);
  const fone = soDigitos(c.whatsapp).replace(/^55(?=\d{10,11}$)/, "");

  // Ficha do cliente no seu painel (CRM)
  // Procura a ficha: pelo CPF/CNPJ, depois pela ficha já ligada à proposta, depois por uma ficha sem documento com o mesmo e-mail ou nome
  let { data: ficha } = await db.from("clientes").select("*").eq("documento", doc).maybeSingle();
  if (!ficha && o?.dados?.clienteId && UUID.test(o.dados.clienteId)) {
    const { data: f } = await db.from("clientes").select("*").eq("id", o.dados.clienteId).maybeSingle();
    if (f && !f.documento) ficha = f;
  }
  if (!ficha) {
    const { data: semDoc } = await db.from("clientes").select("*").is("documento", null);
    const norm = (t: string) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
    const alvos = [norm(o?.dados?.cliente?.empresa), norm(o?.dados?.cliente?.nome), norm(nome)].filter(Boolean);
    ficha = (semDoc || []).find((f: any) => (email && norm(f.email) === norm(email))) || (semDoc || []).find((f: any) => alvos.includes(norm(f.nome))) || null;
  }
  if (ficha && !ficha.documento) {
    const up = await db.from("clientes").update({ documento: doc, nome: ficha.nome || nome, email: email || ficha.email, whatsapp: fone || ficha.whatsapp, atualizado_em: new Date().toISOString() }).eq("id", ficha.id).select().single();
    if (up.error) throw up.error; ficha = up.data;
  } else if (!ficha) {
    const ins = await db.from("clientes").insert({ nome, documento: doc, email, whatsapp: fone, cidade: c.cidade || null }).select().single();
    if (ins.error) throw ins.error; ficha = ins.data;
  } else {
    await db.from("clientes").update({ email: email || ficha.email, whatsapp: fone || ficha.whatsapp, atualizado_em: new Date().toISOString() }).eq("id", ficha.id);
  }
  let asaasId = ficha.asaas_id;
  if (!asaasId) {
    const busca = await asaas("GET", `/customers?cpfCnpj=${doc}`);
    asaasId = busca?.data?.[0]?.id;
    if (!asaasId) {
      const novo = await asaas("POST", "/customers", { name: nome, cpfCnpj: doc, email: email || undefined, mobilePhone: fone || undefined, externalReference: ficha.id, notificationDisabled: true });
      asaasId = novo.id;
    }
    await db.from("clientes").update({ asaas_id: asaasId }).eq("id", ficha.id);
  }
  return { fichaId: ficha.id, asaasId };
}

// Detalhes que a página mostra (QR do Pix, boleto, link do cartão)
async function detalhes(p: any) {
  const base = { pagamentoId: p.id, parte: p.parte, forma: p.forma, parcelas: p.parcelas, valor: Number(p.valor), vencimento: p.vencimento, link: p.link };
  if (p.forma === "pix" && p.asaas_id) {
    const q = await asaas("GET", `/payments/${p.asaas_id}/pixQrCode`);
    return { ...base, qr: q.encodedImage, copiaCola: q.payload, expira: q.expirationDate };
  }
  if (p.forma === "boleto" && p.asaas_id) {
    const l = await asaas("GET", `/payments/${p.asaas_id}/identificationField`).catch(() => ({}));
    return { ...base, linhaDigitavel: l.identificationField || "" };
  }
  return base;
}

async function cancelarPendentes(pags: any[]) {
  for (const p of pags.filter((x) => x.status === "pendente" && x.asaas_id)) {
    try {
      const a = await asaas("GET", `/payments/${p.asaas_id}`);
      if (a.status === "RECEIVED" || a.status === "CONFIRMED") { await confirmar(p, a); continue; }
      if (a.installment) await asaas("DELETE", `/installments/${a.installment}`); else await asaas("DELETE", `/payments/${p.asaas_id}`);
    } catch (_) { /* já removida no Asaas */ }
    await db.from("pagamentos").update({ status: "cancelado" }).eq("id", p.id);
  }
}

// ---------- Ações da página ----------
async function situacao(id: string, conferir = true) {
  let { o, pags } = await carregar(id);
  // Se o aviso do Asaas ainda não chegou, confere direto a cobrança pendente
  const pend = pags.find((p) => p.status === "pendente" && p.asaas_id);
  if (conferir && pend) {
    const a = await asaas("GET", `/payments/${pend.asaas_id}`).catch(() => null);
    if (a && (a.status === "RECEIVED" || a.status === "CONFIRMED")) { await confirmar(pend, a); ({ o, pags } = await carregar(id)); }
  }
  const s = resumo(o, pags);
  const pendente = pags.find((p) => p.status === "pendente");
  return {
    total: s.R.total, pago: s.pago, restante: s.restante, situacao: s.situacao,
    saldoQuando: o.dados?.financeiro?.saldoQuando || null,
    pagamentos: pags.filter((p) => p.status === "pago").map((p) => ({ parte: p.parte, forma: p.forma, parcelas: p.parcelas, valor: Number(p.valor), pagoEm: p.pago_em })),
    pendente: pendente ? await detalhes(pendente).catch(() => null) : null,
  };
}

async function criar(b: any) {
  const { o, cfg, pags } = await carregar(b.id);
  const d = o.dados;
  if (o.status === "recusado") throw new Erro("Esta proposta não está mais disponível.", 404);
  if (!(d.escolha?.pedidoEm || o.status === "aprovado")) {
    // Pedir o pagamento já é aprovar: se o registro da aprovação não chegou, grava aqui e trava as escolhas
    const agora = new Date().toISOString();
    d.escolha = Object.assign({}, d.escolha, { pedidoEm: agora });
    const up = await db.from("orcamentos").update({ dados: d, status: o.status === "enviado" ? "visualizado" : o.status, atualizado_em: agora }).eq("id", o.id);
    if (up.error) throw up.error;
  }
  const s = resumo(o, pags);
  const R = s.R;
  const parte = String(b.parte);
  const forma = String(b.forma);
  if (!["entrada", "total", "saldo"].includes(parte)) throw new Erro("Escolha o que quer pagar.");
  if (!["pix", "boleto", "cartao"].includes(forma)) throw new Erro("Escolha a forma de pagamento.");
  if (s.restante <= 0.01) throw new Erro("Esta proposta já está quitada.");
  if (parte !== "saldo" && s.pago > 0) throw new Erro("A entrada já foi paga. Falta só o saldo.");
  if (parte === "saldo" && s.pago <= 0) throw new Erro("Pague a entrada primeiro.");
  if (parte === "entrada" && !(R.entrada > 0 && R.entrada < R.total)) throw new Erro("Esta proposta não tem entrada separada.");

  const valorBase = parte === "entrada" ? R.entrada : parte === "total" ? R.total : s.restante;
  let parcelas = 1, valor = valorBase;
  if (forma === "pix" && parte === "total" && R.desc > 0) valor = r2(R.total * (1 - R.desc / 100));
  if (forma === "cartao") {
    parcelas = Math.max(1, Math.min(R.nMax, Math.floor(Number(b.parcelas) || 1)));
    if (parte === "entrada") parcelas = 1; // a entrada é sempre à vista
    valor = comTaxa(cfg.taxasCartao || TAXAS_PADRAO, valorBase, parcelas);
  }
  if (valor < 5) throw new Erro("Valor muito baixo para cobrança online.");

  // Mesma cobrança já criada: devolve a mesma
  const igual = pags.find((p) => p.status === "pendente" && p.parte === parte && p.forma === forma && p.parcelas === parcelas && Math.abs(Number(p.valor) - valor) < 0.01);
  if (igual) return detalhes(igual);
  await cancelarPendentes(pags);

  const cli = await clienteAsaas(b.cliente || {}, o);
  if (d.clienteId !== cli.fichaId) { d.clienteId = cli.fichaId; await db.from("orcamentos").update({ dados: d }).eq("id", o.id); }
  const ins = await db.from("pagamentos").insert({ orcamento_id: o.id, cliente_id: cli.fichaId, parte, forma, parcelas, valor, valor_base: valorBase, status: "pendente" }).select().single();
  if (ins.error) throw ins.error;
  const linha = ins.data;
  const nomeParte = parte === "entrada" ? "Entrada" : parte === "saldo" ? "Saldo" : "Pagamento";
  const corpo: any = {
    customer: cli.asaasId,
    billingType: forma === "pix" ? "PIX" : forma === "boleto" ? "BOLETO" : "CREDIT_CARD",
    dueDate: hojeBR(forma === "boleto" ? 3 : forma === "pix" ? 1 : 0),
    description: `${nomeParte} da proposta ${d.numero || ""} · Wildner Design`.slice(0, 500),
    externalReference: linha.id,
  };
  if (forma === "cartao" && parcelas > 1) { corpo.installmentCount = parcelas; corpo.totalValue = valor; } else corpo.value = valor;
  let a;
  try { a = await asaas("POST", "/payments", corpo); }
  catch (e) { await db.from("pagamentos").delete().eq("id", linha.id); throw e; }
  const link = forma === "boleto" ? (a.bankSlipUrl || a.invoiceUrl) : a.invoiceUrl;
  await db.from("pagamentos").update({ asaas_id: a.id, link, vencimento: a.dueDate }).eq("id", linha.id);

  // Guarda a escolha do cliente e liga o orçamento à ficha
  const fin = Object.assign({}, d.financeiro, { total: R.total, saldoQuando: parte === "entrada" ? (b.saldoQuando === "entrega" ? "entrega" : "logo") : d.financeiro?.saldoQuando || null });
  await db.from("orcamentos").update({ dados: { ...d, clienteId: cli.fichaId, financeiro: fin }, atualizado_em: new Date().toISOString() }).eq("id", o.id);

  return detalhes({ ...linha, asaas_id: a.id, link, vencimento: a.dueDate });
}

// ---------- Pagamento confirmado (webhook ou conferência) ----------
async function confirmar(p: any, a: any) {
  const { data: atual } = await db.from("pagamentos").select("*").eq("id", p.id).single();
  if (!atual || atual.status === "pago") return;
  const liquido = a.netValue != null ? r2(Number(a.netValue) * (atual.parcelas > 1 ? atual.parcelas : 1)) : null;
  const upd = await db.from("pagamentos").update({ status: "pago", pago_em: new Date().toISOString(), liquido, taxa: liquido != null ? r2(Number(atual.valor) - liquido) : null }).eq("id", p.id).eq("status", "pendente").select();
  if (!upd.data?.length) return; // outro aviso já tratou

  const { o, pags } = await carregar(atual.orcamento_id);
  const d = o.dados;
  const s = resumo(o, pags);
  const agora = new Date().toISOString();
  const hist = Array.isArray(d.historico) ? d.historico : [];
  const novo: any = { ...d, financeiro: { ...d.financeiro, total: s.R.total, pago: s.pago, situacao: s.situacao, atualizadoEm: agora } };
  let status = o.status;
  if (status !== "aprovado") {
    status = "aprovado";
    const formaProp = atual.parte === "total" && atual.forma === "pix" ? "avista" : atual.parte === "total" && atual.forma === "cartao" ? "cartao" : "parcelado";
    novo.escolha = { ...d.escolha, aprovadoEm: agora, pagamento: formaProp }; // a forma que o cliente realmente usou (a comissão é calculada sobre ela)
    hist.push({ status: "aprovado", em: agora, por: "cliente" });
  }
  hist.push({ status: s.situacao === "quitado" ? "quitado" : "entrada", em: agora, por: "cliente" });
  novo.historico = hist;
  await db.from("orcamentos").update({ status, dados: novo, atualizado_em: agora }).eq("id", o.id);

  const nomes: Record<string, string> = { pix: "Pix", boleto: "boleto", cartao: atual.parcelas > 1 ? `cartão em ${atual.parcelas}x` : "cartão" };
  const parte = atual.parte === "entrada" ? "Entrada" : atual.parte === "saldo" ? "Saldo" : "Pagamento total";
  const msg = `💰 ${parte} ${atual.parte === "entrada" ? "recebida" : "recebido"}!\nProposta ${d.numero || ""} · ${d.cliente?.empresa || ""}\n${brl(Number(atual.valor))} no ${nomes[atual.forma] || atual.forma}.\n` +
    (s.situacao === "quitado" ? "Projeto quitado. ✅" : `Projeto confirmado, o prazo começa agora. Falta ${brl(s.restante)} de saldo` + (novo.financeiro.saldoQuando === "entrega" ? " (o cliente paga perto da entrega)." : "."));
  await avisarWhats(msg);
  await reciboCliente(atual, o, novo, s, nomes[atual.forma] || atual.forma).catch((e) => console.error("Recibo ao cliente falhou:", e));
}

// Recibo para o cliente, no e-mail que ele informou na cobrança
async function reciboCliente(p: any, o: any, d: any, s: any, forma: string) {
  if (!p.cliente_id || !env("SMTP_SENHA")) return;
  const { data: c } = await db.from("clientes").select("nome,email").eq("id", p.cliente_id).maybeSingle();
  const para = String(c?.email || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return;
  const { data: cf } = await db.from("configuracoes").select("dados").eq("id", 1).maybeSingle();
  const empresa = cf?.dados?.empresa?.nome || "Wildner Design";
  const parte = p.parte === "entrada" ? "a entrada" : p.parte === "saldo" ? "o saldo" : "o pagamento total";
  const primeiro = String(d.cliente?.contato || c?.nome || "").trim().split(/\s+/)[0] || "";
  const linhas = [
    `Olá${primeiro ? ", " + primeiro : ""}!`,
    `Recebemos ${parte} da proposta ${d.numero || ""}: ${brl(Number(p.valor))} no ${forma}.`,
    s.situacao === "quitado" ? "O projeto está quitado. Obrigado!" :
      `O projeto está confirmado e o prazo começa a contar agora. Falta ${brl(s.restante)} de saldo` + (d.financeiro?.saldoQuando === "entrega" ? ", que você paga perto da entrega." : "."),
    "Qualquer dúvida, é só responder este e-mail.",
    empresa,
  ];
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111013;max-width:560px">${linhas.map((l) => `<p style="margin:0 0 14px">${escHtml(l)}</p>`).join("")}</div>`;
  await enviarEmail(para, `Pagamento recebido · Proposta ${d.numero || ""}`, linhas.join("\n\n"), html, empresa);
}

// ---------- E-mail pelo SMTP da Hostinger (seu e-mail do domínio) ----------
// SMTP_USUARIO + SMTP_SENHA (SMTP_SERVIDOR é opcional, padrão smtp.hostinger.com, porta 465).
const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
async function enviarEmail(para: string, assunto: string, texto: string, html: string, nome = "Wildner Design") {
  const usuario = env("SMTP_USUARIO"), senha = env("SMTP_SENHA");
  if (!usuario || !senha) throw new Erro("O e-mail de envio ainda não foi configurado no Supabase (SMTP_USUARIO e SMTP_SENHA).");
  const smtp = nodemailer.createTransport({ host: env("SMTP_SERVIDOR") || "smtp.hostinger.com", port: 465, secure: true, auth: { user: usuario, pass: senha } });
  await smtp.sendMail({ from: { name: nome, address: usuario }, to: para, replyTo: usuario, subject: assunto.slice(0, 200), text: texto, html: `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`, textEncoding: "base64" });
}

// Aviso para você quando um pagamento cai: e-mail (EMAIL_MARCUS, ou o próprio SMTP_USUARIO)
// e WhatsApp pelo CallMeBot, se voltar a funcionar (CALLMEBOT_KEY + WHATS_MARCUS). Tudo é opcional.
async function avisarWhats(texto: string) {
  const para = env("EMAIL_MARCUS") || env("SMTP_USUARIO");
  if (para && env("SMTP_SENHA")) {
    const linhas = texto.split("\n");
    const assunto = linhas[0].replace(/^💰\s*/, "") + (linhas[1] ? " · " + linhas[1] : "");
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111013">${linhas.map(escHtml).join("<br>")}</div>`;
    try { await enviarEmail(para, assunto, texto, html, "Orçamentos Wildner"); } catch (e) { console.error("Aviso por e-mail falhou:", e); }
  }
  const key = env("CALLMEBOT_KEY"), fone = soDigitos(env("WHATS_MARCUS"));
  if (key && fone) {
    try { await fetch(`https://api.callmebot.com/whatsapp.php?phone=${fone}&apikey=${encodeURIComponent(key)}&text=${encodeURIComponent(texto)}`); } catch (_) { /* aviso é opcional */ }
  }
}

// Envio da proposta por e-mail, pelo painel. Só para quem está logado no painel.
async function enviarProposta(req: Request, b: any) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt).catch(() => ({ data: { user: null } }));
  if (!u?.user) throw new Erro("Entre no painel de novo para enviar.", 401);
  const para = String(b.para || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) throw new Erro("Confira o e-mail do cliente.");
  const assunto = String(b.assunto || "Proposta").trim();
  const texto = String(b.corpo || "").slice(0, 10000);
  const link = String(b.link || "");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111013;max-width:560px">` +
    texto.split(/\n{2,}/).map((par) => `<p style="margin:0 0 14px">${escHtml(par).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#077a52">$1</a>')}</p>`).join("") +
    (/^https:\/\//.test(link) ? `<p style="margin:22px 0"><a href="${escHtml(link)}" style="display:inline-block;background:#0ffaa4;color:#111013;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:6px">Ver a proposta</a></p>` : "") +
    `</div>`;
  try { await enviarEmail(para, assunto, texto, html); }
  catch (e) { console.error("Envio da proposta falhou:", e); throw e instanceof Erro ? e : new Erro("O servidor de e-mail recusou o envio. Confira SMTP_USUARIO e SMTP_SENHA no Supabase."); }
  return { ok: true };
}

async function webhook(req: Request) {
  const token = env("ASAAS_WEBHOOK_TOKEN");
  if (!token || req.headers.get("asaas-access-token") !== token) return json({ erro: "token inválido" }, 401);
  const b = await req.json().catch(() => ({}));
  const pay = b?.payment;
  const ref = String(pay?.externalReference || "");
  if (!pay || !UUID.test(ref)) return json({ ok: true });
  const { data: p } = await db.from("pagamentos").select("*").eq("id", ref).maybeSingle();
  if (!p) return json({ ok: true });
  if (b.event === "PAYMENT_RECEIVED" || b.event === "PAYMENT_CONFIRMED") await confirmar(p, pay);
  else if (b.event === "PAYMENT_OVERDUE" && p.status === "pendente") await db.from("pagamentos").update({ status: "vencido" }).eq("id", p.id);
  else if ((b.event === "PAYMENT_DELETED" || b.event === "PAYMENT_REFUNDED") && p.status === "pendente") await db.from("pagamentos").update({ status: "cancelado" }).eq("id", p.id);
  return json({ ok: true }); // sempre 200, senão o Asaas pausa a fila de avisos
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.headers.get("asaas-access-token") !== null) return await webhook(req);
    if (req.method !== "POST") return json({ erro: "Use POST" }, 405);
    const b = await req.json().catch(() => ({}));
    if (b.acao === "situacao") return json(await situacao(String(b.id || "")));
    if (b.acao === "criar") return json(await criar(b));
    if (b.acao === "enviarEmail") return json(await enviarProposta(req, b));
    return json({ erro: "Ação desconhecida" }, 400);
  } catch (e) {
    const st = e instanceof Erro ? e.status : 500;
    console.error(e);
    return json({ erro: st === 500 ? "Não foi possível falar com o sistema de pagamento. Tente de novo em instantes." : (e as Error).message }, st);
  }
});
