/* Armazenamento dos orçamentos.
   Supabase quando js/config.js estiver preenchido; senão IndexedDB (modo local, só neste navegador). */
window.WD = window.WD || {};

(function () {
  const clone = o => JSON.parse(JSON.stringify(o));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const resumo = o => WD.resumoOrc(o);

  /* ---------- Modo local (IndexedDB) ---------- */
  function abrirDB() {
    return new Promise((ok, erro) => {
      const r = indexedDB.open('wildner_propostas', 3);
      r.onupgradeneeded = () => {
        const db = r.result, tem = n => db.objectStoreNames.contains(n);
        if (!tem('orcamentos')) db.createObjectStore('orcamentos', { keyPath: 'id' });
        if (!tem('config')) db.createObjectStore('config', { keyPath: 'id' });
        if (!tem('clientes')) db.createObjectStore('clientes', { keyPath: 'id' });
        if (!tem('pagamentos')) db.createObjectStore('pagamentos', { keyPath: 'id' });
        if (!tem('leads')) db.createObjectStore('leads', { keyPath: 'id' });
      };
      r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error);
    });
  }
  async function tx(store, modo, fn) {
    const db = await abrirDB();
    return new Promise((ok, erro) => {
      const t = db.transaction(store, modo); const s = t.objectStore(store); let res;
      const req = fn(s); if (req) req.onsuccess = () => { res = req.result; };
      t.oncomplete = () => ok(res); t.onerror = () => erro(t.error);
    });
  }
  const local = {
    modo: 'local',
    async sessao() { return { local: true }; },
    async entrar() { return { local: true }; },
    async sair() {},
    async listar() { const all = await tx('orcamentos', 'readonly', s => s.getAll()); return (all || []).map(resumo); },
    async obter(id) { return tx('orcamentos', 'readonly', s => s.get(id)); },
    async salvar(o) { o = clone(o); if (!o.id) o.id = uuid(); o.atualizadoEm = new Date().toISOString(); await tx('orcamentos', 'readwrite', s => s.put(o)); return o; },
    async excluir(id) { const o = await this.obter(id); if (!o) return; o.excluidoEm = new Date().toISOString(); await this.salvar(o); },
    async restaurar(id) { const o = await this.obter(id); if (!o) return; delete o.excluidoEm; await this.salvar(o); },
    async apagarDeVez(id) { await tx('orcamentos', 'readwrite', s => s.delete(id)); },
    async obterConfig() { const r = await tx('config', 'readonly', s => s.get(1)); return r ? r.dados : null; },
    async salvarConfig(cfg) { await tx('config', 'readwrite', s => s.put({ id: 1, dados: clone(cfg) })); },
    async publico(id) { const o = await this.obter(id); if (!o) return null; return { orcamento: o, config: await this.obterConfig() }; },
    async registrarEscolha(id, escolha) {
      const o = await this.obter(id); if (!o || o.excluidoEm) return;
      if (o.status === 'aprovado' || (o.escolha && o.escolha.pedidoEm)) return; // escolhas travadas depois do pedido
      const limpo = { pagamento: escolha.pagamento, opcionais: escolha.opcionais };
      if (escolha.pedidoEm) limpo.pedidoEm = new Date().toISOString();
      o.escolha = Object.assign({}, o.escolha, limpo);
      if (o.status === 'enviado') { o.status = 'visualizado'; WD.registrar(o, 'visualizado', 'cliente'); }
      await this.salvar(o);
    },
    async marcarVisto(id) { const o = await this.obter(id); if (o && o.status === 'enviado') { o.status = 'visualizado'; o.vistoEm = new Date().toISOString(); WD.registrar(o, 'visualizado', 'cliente'); await this.salvar(o); } },

    /* Clientes e pagamentos (modo local: só neste navegador) */
    async listarClientes() { return ((await tx('clientes', 'readonly', s => s.getAll())) || []).sort((a, b) => String(a.nome).localeCompare(b.nome, 'pt-BR')); },
    async salvarCliente(c) { c = clone(c); if (!c.id) { c.id = uuid(); c.criado_em = new Date().toISOString(); } c.atualizado_em = new Date().toISOString(); await tx('clientes', 'readwrite', s => s.put(c)); return c; },
    async excluirCliente(id) { await tx('clientes', 'readwrite', s => s.delete(id)); },
    async listarPagamentos(orcId) { const all = (await tx('pagamentos', 'readonly', s => s.getAll())) || []; return all.filter(p => !orcId || p.orcamento_id === orcId).sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em))); },
    async salvarPagamento(p) { p = clone(p); if (!p.id) { p.id = uuid(); p.criado_em = new Date().toISOString(); } await tx('pagamentos', 'readwrite', s => s.put(p)); return p; },
    async excluirPagamento(id) { await tx('pagamentos', 'readwrite', s => s.delete(id)); },
    /* Pipeline de prospecção (leads) */
    async listarLeads() { return ((await tx('leads', 'readonly', s => s.getAll())) || []).sort((a, b) => String(b.atualizado_em).localeCompare(String(a.atualizado_em))); },
    async salvarLead(l) { l = clone(l); if (!l.id) { l.id = uuid(); l.criado_em = new Date().toISOString(); l.token = uuid(); l.historico = l.historico || []; l.followups = l.followups || 0; } l.atualizado_em = new Date().toISOString(); await tx('leads', 'readwrite', s => s.put(l)); return l; },
    async excluirLead(id) { await tx('leads', 'readwrite', s => s.delete(id)); },
    async obterBriefing(token) { const l = ((await tx('leads', 'readonly', s => s.getAll())) || []).find(x => x.token === token && x.etapa !== 'perdido'); return l ? { empresa: l.empresa, contato: l.contato, respondido: !!l.briefing_em, respostas: l.briefing } : null; },
    async enviarBriefing(token, r) {
      const l = ((await tx('leads', 'readonly', s => s.getAll())) || []).find(x => x.token === token && x.etapa !== 'perdido'); if (!l) return false;
      const antes = ['abordar', 'abordado', 'followup', 'conversa'].includes(l.etapa);
      Object.assign(l, { briefing: r, briefing_em: new Date().toISOString(), respondeu_em: l.respondeu_em || new Date().toISOString() });
      if (antes) { l.etapa = 'orcar'; l.proximo = 'Briefing respondido: montar o orçamento'; }
      l.historico = (l.historico || []).concat([{ em: new Date().toISOString(), tipo: 'briefing', texto: 'Cliente respondeu o briefing pelo link', por: 'cliente' }]);
      await this.salvarLead(l); return true;
    },
    /* Simula a função "asaas" do servidor, para testar sem internet */
    async cobrar(id, b) {
      const o = await this.obter(id); if (!o) throw new Error('Proposta não encontrada');
      const cfg = await WD.carregarConfig();
      const pags = await this.listarPagamentos(id);
      const R = WD.regrasPagamento(o), pago = pags.filter(p => p.status === 'pago').reduce((t, p) => t + Number(p.valor_base), 0);
      const restante = Math.max(0, Math.round((R.total - pago) * 100) / 100);
      if (b.parte !== 'saldo' && pago > 0) throw new Error('A entrada já foi paga. Falta só o saldo.');
      const valorBase = b.parte === 'entrada' ? R.entrada : b.parte === 'total' ? R.total : restante;
      let parcelas = 1, valor = valorBase;
      if (b.forma === 'pix' && b.parte === 'total' && R.desc) valor = R.pix;
      if (b.forma === 'cartao') { parcelas = b.parte === 'entrada' ? 1 : Math.max(1, Math.min(R.nMax, Number(b.parcelas) || 1)); valor = WD.valorCartao(cfg, valorBase, parcelas); }
      for (const p of pags.filter(p => p.status === 'pendente')) { p.status = 'cancelado'; await this.salvarPagamento(p); }
      const docu = String((b.cliente || {}).documento || '').replace(/\D/g, '');
      let cli = (await this.listarClientes()).find(c => c.documento === docu);
      cli = await this.salvarCliente(Object.assign(cli || {}, { nome: b.cliente.nome, documento: docu, email: b.cliente.email, whatsapp: b.cliente.whatsapp }));
      const venc = new Date(Date.now() + (b.forma === 'boleto' ? 3 : 1) * 864e5).toISOString().slice(0, 10);
      const pg = await this.salvarPagamento({ orcamento_id: id, cliente_id: cli.id, parte: b.parte, forma: b.forma, parcelas, valor, valor_base: valorBase, status: 'pendente', vencimento: venc, link: b.forma === 'pix' ? '' : '#simulacao', asaas_id: 'simulado_' + Date.now() });
      o.clienteId = cli.id;
      o.financeiro = Object.assign({}, o.financeiro, { total: R.total, saldoQuando: b.parte === 'entrada' ? (b.saldoQuando === 'entrega' ? 'entrega' : 'logo') : (o.financeiro || {}).saldoQuando || null });
      await this.salvar(o);
      return { pagamentoId: pg.id, parte: pg.parte, forma: pg.forma, parcelas, valor, vencimento: venc, link: pg.link, copiaCola: b.forma === 'pix' ? '00020126SIMULACAO-PIX-MODO-LOCAL' : undefined, linhaDigitavel: b.forma === 'boleto' ? '00190.00009 01234.567890 12345.678901 1 99990000000000' : undefined, simulado: true };
    },
    async situacaoPagamento(id) {
      const o = await this.obter(id); const pags = await this.listarPagamentos(id);
      const R = WD.regrasPagamento(o), pagos = pags.filter(p => p.status === 'pago');
      const pago = pagos.reduce((t, p) => t + Number(p.valor_base), 0), pend = pags.find(p => p.status === 'pendente');
      return { total: R.total, pago, restante: Math.max(0, R.total - pago), situacao: (o.financeiro || {}).situacao || 'aguardando', saldoQuando: (o.financeiro || {}).saldoQuando || null,
        pagamentos: pagos.map(p => ({ parte: p.parte, forma: p.forma, parcelas: p.parcelas, valor: p.valor, pagoEm: p.pago_em })),
        pendente: pend ? { pagamentoId: pend.id, parte: pend.parte, forma: pend.forma, parcelas: pend.parcelas, valor: pend.valor, vencimento: pend.vencimento, link: pend.link, copiaCola: pend.forma === 'pix' ? '00020126SIMULACAO-PIX-MODO-LOCAL' : undefined, simulado: true } : null };
    },
    async simularPago(pagId) {
      const all = await this.listarPagamentos(); const p = all.find(x => x.id === pagId); if (!p || p.status !== 'pendente') return;
      p.status = 'pago'; p.pago_em = new Date().toISOString(); p.liquido = p.valor; p.taxa = 0; await this.salvarPagamento(p);
      const o = await this.obter(p.orcamento_id);
      WD.recalcularFinanceiro(o, await this.listarPagamentos(p.orcamento_id), 'cliente');
      await this.salvar(o);
    }
  };

  /* Recalcula o financeiro do orçamento a partir dos pagamentos (igual ao servidor) */
  WD.recalcularFinanceiro = function (o, pags, por) {
    const R = WD.regrasPagamento(o);
    const pago = Math.round(pags.filter(p => p.status === 'pago').reduce((t, p) => t + Number(p.valor_base || 0), 0) * 100) / 100;
    const restante = Math.max(0, Math.round((R.total - pago) * 100) / 100);
    const antes = (o.financeiro || {}).situacao;
    const sit = pago <= 0 ? 'aguardando' : restante <= 0.01 ? 'quitado' : antes === 'pronto' ? 'pronto' : 'entrada';
    o.financeiro = Object.assign({}, o.financeiro, { total: R.total, pago, situacao: sit, atualizadoEm: new Date().toISOString() });
    if (pago > 0 && o.status !== 'aprovado') {
      o.status = 'aprovado';
      const p1 = pags.filter(p => p.status === 'pago').sort((a, b) => String(a.pago_em).localeCompare(String(b.pago_em)))[0] || {};
      const fp = p1.parte === 'total' && p1.forma === 'pix' ? 'avista' : p1.parte === 'total' && p1.forma === 'cartao' ? 'cartao' : 'parcelado';
      o.escolha = Object.assign({}, o.escolha, { aprovadoEm: new Date().toISOString() }, p1.forma && p1.forma !== 'manual' ? { pagamento: fp } : {});
      WD.registrar(o, 'aprovado', por || 'voce');
    }
    if (sit !== antes && (sit === 'entrada' || sit === 'quitado')) WD.registrar(o, sit, por || 'voce');
    return o.financeiro;
  };

  /* ---------- Supabase ---------- */
  function criarSupabase() {
    const sb = window.supabase.createClient(WD.SUPABASE_URL, WD.SUPABASE_ANON_KEY);
    const ok = r => { if (r.error) throw r.error; return r.data; };
    const linha = o => ({ id: o.id, numero: o.numero || null, cliente: (o.cliente && o.cliente.empresa) || '', status: o.status || 'rascunho', valor: Number(o.valorBase || 0), tipo: o.tipo || 'website', dados: o, atualizado_em: new Date().toISOString() });
    return {
      modo: 'supabase', sb,
      async sessao() { const { data } = await sb.auth.getSession(); return data.session; },
      async entrar(email, senha) { return ok(await sb.auth.signInWithPassword({ email, password: senha })).session; },
      async sair() { await sb.auth.signOut(); },
      async listar() {
        const rows = ok(await sb.from('orcamentos').select('id,status,atualizado_em,dados').order('atualizado_em', { ascending: false }));
        return rows.map(r => Object.assign(resumo(Object.assign(r.dados || {}, { id: r.id, status: r.status, atualizadoEm: r.atualizado_em })), { atualizado_em: r.atualizado_em }));
      },
      async obter(id) { const r = ok(await sb.from('orcamentos').select('id,dados,status').eq('id', id).maybeSingle()); return r ? Object.assign(r.dados, { id: r.id, status: r.status }) : null; },
      async salvar(o) { o = clone(o); if (!o.id) o.id = uuid(); o.atualizadoEm = new Date().toISOString(); ok(await sb.from('orcamentos').upsert(linha(o))); return o; },
      async excluir(id) { const o = await this.obter(id); if (!o) return; o.excluidoEm = new Date().toISOString(); await this.salvar(o); },
      async restaurar(id) { const o = await this.obter(id); if (!o) return; delete o.excluidoEm; await this.salvar(o); },
      async apagarDeVez(id) { ok(await sb.from('orcamentos').delete().eq('id', id)); },
      async obterConfig() { const r = ok(await sb.from('configuracoes').select('dados').eq('id', 1).maybeSingle()); return r ? r.dados : null; },
      async salvarConfig(cfg) { ok(await sb.from('configuracoes').upsert({ id: 1, dados: cfg, atualizado_em: new Date().toISOString() })); },
      async publico(id) { const r = ok(await sb.rpc('get_proposta', { p_id: id })); return r && r.orcamento ? r : null; },
      async registrarEscolha(id, escolha) { ok(await sb.rpc('registrar_escolha', { p_id: id, p_escolha: escolha })); },
      async marcarVisto(id) { ok(await sb.rpc('marcar_visto', { p_id: id })); },

      async listarClientes() { return ok(await sb.from('clientes').select('*').order('nome')); },
      async salvarCliente(c) { c = clone(c); c.atualizado_em = new Date().toISOString(); return ok(await sb.from('clientes').upsert(c).select().single()); },
      async excluirCliente(id) { ok(await sb.from('clientes').delete().eq('id', id)); },
      async listarPagamentos(orcId) { let q = sb.from('pagamentos').select('*').order('criado_em'); if (orcId) q = q.eq('orcamento_id', orcId); return ok(await q); },
      async salvarPagamento(p) { return ok(await sb.from('pagamentos').upsert(clone(p)).select().single()); },
      async excluirPagamento(id) { ok(await sb.from('pagamentos').delete().eq('id', id)); },
      async listarLeads() { return ok(await sb.from('leads').select('*').order('atualizado_em', { ascending: false })); },
      async salvarLead(l) { l = clone(l); l.atualizado_em = new Date().toISOString(); return ok(await sb.from('leads').upsert(l).select().single()); },
      async excluirLead(id) { ok(await sb.from('leads').delete().eq('id', id)); },
      async obterBriefing(token) { return ok(await sb.rpc('get_briefing', { p_token: token })); },
      async enviarBriefing(token, r) { return ok(await sb.rpc('enviar_briefing', { p_token: token, p_respostas: r })); },
      async cobrar(id, b) { return funcao(Object.assign({}, b, { acao: 'criar', id })); },
      async situacaoPagamento(id) { return funcao({ acao: 'situacao', id }); },
      async enviarEmail(dados) { return funcao(Object.assign({ acao: 'enviarEmail' }, dados)); }
    };
    /* Função "asaas" no servidor (Edge Function): devolve a mensagem de erro em português */
    async function funcao(corpo) {
      const r = await sb.functions.invoke('asaas', { body: corpo });
      if (r.error) {
        let msg = 'Não foi possível falar com o sistema de pagamento. Tente de novo em instantes.';
        const ctx = r.error.context, st = ctx && ctx.status;
        let corpoErro = '';
        try { corpoErro = await ctx.text(); const j = JSON.parse(corpoErro); if (j && j.erro) msg = j.erro; } catch (e) { /* sem corpo JSON */ }
        console.error('Função asaas:', st || r.error.name, corpoErro || r.error.message);
        if (msg.startsWith('Não foi possível falar')) msg += ` (código ${st || r.error.name || 'rede'})`;
        throw new Error(msg);
      }
      return r.data;
    }
  }

  WD.temSupabase = () => !!(WD.SUPABASE_URL && WD.SUPABASE_ANON_KEY && window.supabase);
  WD.store = WD.temSupabase() ? criarSupabase() : local;

  /* Configurações sempre completas: o que faltar vem do padrão */
  WD.carregarConfig = async function () {
    let salvo = null;
    try { salvo = await WD.store.obterConfig(); } catch (e) { console.warn('Config', e); }
    const base = clone(WD.CONFIG_PADRAO);
    if (!salvo) return base;
    const cfg = Object.assign(base, salvo);
    cfg.empresa = Object.assign(clone(WD.CONFIG_PADRAO.empresa), salvo.empresa || {});
    cfg.pagamento = Object.assign(clone(WD.CONFIG_PADRAO.pagamento), salvo.pagamento || {});
    // Configurações antigas: marcas eram só nomes; depoimentos não tinham foto.
    const padraoM = WD.CONFIG_PADRAO.empresa.marcas;
    if ((cfg.empresa.marcas || []).some(m => typeof m === 'string')) {
      const nomes = cfg.empresa.marcas.map(m => typeof m === 'string' ? m : m.nome);
      cfg.empresa.marcas = clone(padraoM).concat(nomes.filter(n => !padraoM.some(m => m.nome === n)).map(nome => ({ nome, logo: '' })));
    }
    cfg.modelos = Object.assign({}, salvo.modelos || {});
    Object.keys(WD.CONFIG_PADRAO.modelos).forEach(t => { const sv = (salvo.modelos || {})[t]; const pd = WD.CONFIG_PADRAO.modelos[t]; cfg.modelos[t] = Object.assign(clone(pd), sv && sv.versao === pd.versao ? sv : {}); });
    // Portfólio v2: cases de identidade visual; Thomas fica só em website
    if ((salvo.portfolioVersao || 1) < WD.CONFIG_PADRAO.portfolioVersao) {
      cfg.portfolio = (cfg.portfolio || []).map(p => p.id === 'thomas' ? Object.assign({}, p, { tipos: ['website'] }) : p);
      WD.CONFIG_PADRAO.portfolio.filter(d => !cfg.portfolio.some(p => p.id === d.id)).forEach(d => cfg.portfolio.push(clone(d)));
      cfg.portfolioVersao = WD.CONFIG_PADRAO.portfolioVersao;
    }
    (cfg.portfolio || []).forEach(p => { if (!p.tipos) { const d = WD.CONFIG_PADRAO.portfolio.find(x => x.id === p.id); p.tipos = d ? d.tipos.slice() : ['website']; } });
    (cfg.depoimentos || []).forEach(d => { const p = WD.CONFIG_PADRAO.depoimentos.find(x => x.id === d.id); if (p && d.foto === undefined) d.foto = p.foto; });
    return cfg;
  };

  /* Numeração travada: sequência por ano, nunca repete.
     2026 começa em 0129; cada ano novo recomeça em 0001. Formato 0129/2026. */
  WD.INICIO_NUMERACAO = { 2026: 129 };
  WD.formatarNumero = (n, ano) => `${String(n).padStart(4, '0')}/${ano}`;
  const anoAtual = () => Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(new Date()));
  function numeroPorLista(lista, ano) {
    const n = (lista || []).map(x => String(x.numero || '')).filter(x => x.endsWith('/' + ano)).map(x => parseInt(x, 10) || 0);
    const inicio = WD.INICIO_NUMERACAO[ano] || 1;
    return Math.max(inicio, (n.length ? Math.max(...n) : 0) + 1);
  }
  WD.proximoNumero = async function (lista) {
    const ano = anoAtual();
    if (WD.store.modo === 'supabase') {
      try { const r = await WD.store.sb.rpc('proximo_numero'); if (r.error) throw r.error; return r.data; }
      catch (e) { console.warn('Numeração online indisponível, usando a lista:', e.message || e); return WD.formatarNumero(numeroPorLista(lista, ano), ano); }
    }
    /* Modo local: contador guardado no próprio navegador */
    const salvo = await tx('config', 'readonly', s => s.get('numeracao'));
    let ultimo = salvo && salvo.ano === ano ? salvo.ultimo : 0;
    const proximo = Math.max(ultimo + 1, numeroPorLista(lista, ano));
    await tx('config', 'readwrite', s => s.put({ id: 'numeracao', ano, ultimo: proximo }));
    return WD.formatarNumero(proximo, ano);
  };
})();
