/* Painel interno: lista, editor com pré-visualização ao vivo, envio e configurações. */
(function () {
  const { esc, brl, fmtData } = WD.util;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ic = id => `<svg class="i"><use href="#i-${id}"/></svg>`;
  const clone = o => JSON.parse(JSON.stringify(o));
  const tela = $('#tela');
  const dlg = $('#dialogo');
  $('#sprite').innerHTML = WD.SPRITE;

  const STATUS = { rascunho: 'Rascunho', enviado: 'Enviado', visualizado: 'Visualizado', aprovado: 'Aprovado', recusado: 'Recusado', semresposta: 'Sem resposta' };
  const TIPOS_ETAPA = { normal: 'Etapa normal', aprovacao: 'Aprovação do cliente', final: 'Publicação' };
  const ICONES = Object.entries(WD.ICONES);

  let cfg = null;
  let lista = [], lixeira = [], todos = [];
  async function carregarLista() {
    todos = await WD.store.listar();
    const quandoOrd = x => x.importado ? (x.data || '') + 'T12:00:00' : String(x.atualizado_em || '');
    todos.sort((a, b) => quandoOrd(b).localeCompare(quandoOrd(a)));
    lista = todos.filter(x => !x.excluidoEm);
    lixeira = todos.filter(x => x.excluidoEm).sort((a, b) => String(b.excluidoEm).localeCompare(String(a.excluidoEm)));
  }
  let atual = null;          // orçamento aberto no editor
  let timerSalvar = null, timerPrev = null, sujo = false;

  function toast(t, acao, fn, ms) {
    const el = $('#toast'); el.textContent = t; el.classList.toggle('com-acao', !!acao);
    if (acao) { const b = document.createElement('button'); b.type = 'button'; b.textContent = acao; b.onclick = () => { el.classList.remove('on'); clearTimeout(el._t); fn(); }; el.appendChild(b); }
    el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), ms || 2200);
  }
  /* (51) 99999-9999 enquanto digita; aceita +55 colado */
  function fone(v) {
    let d = String(v || '').replace(/\D/g, ''); if (d.length > 11 && d.startsWith('55')) d = d.slice(2); d = d.slice(0, 11);
    if (!d) return ''; if (d.length <= 2) return '(' + d;
    const meio = d.length > 10 ? 7 : 6;
    return `(${d.slice(0, 2)}) ${d.slice(2, meio)}${d.length > meio ? '-' + d.slice(meio) : ''}`;
  }
  function erro(e) {
    console.error(e);
    const m = String((e && e.message) || e || '');
    toast(/fetch|network|Failed to|conex/i.test(m) ? 'Sem conexão. Verifique a internet e tente de novo.' : /JWT|auth|session|permission|401|403/i.test(m) ? 'Sua sessão expirou. Entre de novo para continuar.' : 'Não deu certo. Tente de novo em instantes.', null, null, 5000);
  }

  /* ---------- Caminhos (ex.: "cliente.empresa", "etapas.2.nome") ---------- */
  const ler = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  function gravar(o, p, v) { const ks = p.split('.'); const ult = ks.pop(); const alvo = ks.reduce((a, k) => (a[k] == null ? (a[k] = {}) : a[k]), o); alvo[ult] = v; }

  /* ---------- Campos do formulário ---------- */
  const F = (path, label, tipo = 'text', x = {}) => Object.assign({ path, label, tipo }, x);

  function campoHTML(f, dados, base) {
    const p = base ? base + '.' + f.path : f.path;
    const v = ler(dados, p);
    const larg = f.w ? ' ' + f.w : '';
    const dica = f.dica ? `<span class="dica">${f.dica}</span>` : '';
    const id = 'c_' + p.replace(/\./g, '_');
    const at = `id="${id}" data-path="${p}" data-tipo="${f.tipo}"${f.mascara ? ` data-mascara="${f.mascara}"` : ''}`;
    switch (f.tipo) {
      case 'textarea': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><textarea ${at} rows="${f.rows || 3}">${esc(v)}</textarea>${dica}</div>`;
      case 'linhas': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><textarea ${at} rows="${f.rows || 4}">${esc((v || []).join('\n'))}</textarea><span class="dica">${f.dica || 'Um item por linha.'}</span></div>`;
      case 'csv': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><input type="text" ${at} value="${esc((v || []).join(', '))}"><span class="dica">${f.dica || 'Separe por vírgula.'}</span></div>`;
      case 'numero': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><input type="number" inputmode="decimal" step="${f.step || 1}" ${at} value="${esc(v)}">${dica}</div>`;
      case 'dinheiro': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><div class="prefixo"><span>R$</span><input type="number" inputmode="decimal" step="0.01" ${at} value="${esc(v)}"></div>${dica}</div>`;
      case 'data': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><input type="date" ${at} value="${esc(v)}">${dica}</div>`;
      case 'check': return `<div class="campo${larg}"><label class="check"><input type="checkbox" ${at}${v ? ' checked' : ''}>${f.label}</label>${dica}</div>`;
      case 'select': { const ops = typeof f.opcoes === 'function' ? f.opcoes() : f.opcoes; return `<div class="campo${larg}"><label for="${id}">${f.label}</label><select ${at}>${Object.entries(ops).map(([k, n]) => `<option value="${esc(k)}"${String(v) === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>${dica}</div>`; }
      case 'icone': return `<div class="campo${larg}"><label for="${id}">${f.label}</label><select ${at}>${ICONES.map(([k, n]) => `<option value="${k}"${v === k ? ' selected' : ''}>${n}</option>`).join('')}</select></div>`;
      case 'imagem': return `<div class="campo${larg}"><label for="${id}">${f.label}</label>${v ? `<img class="miniatura" src="${esc(v)}" alt="" loading="lazy" decoding="async">` : ''}<div style="display:flex;gap:8px"><input type="text" ${at} value="${esc(v && v.startsWith('data:') ? '(imagem enviada)' : v)}" placeholder="img/arquivo.webp ou https://…" style="flex:1"><label class="btn btn--sm btn--g">${ic('image')}Enviar<input type="file" accept="image/*" hidden data-upload="${p}"></label></div><span class="dica">${f.dica || 'Imagem horizontal, de preferência 1600 × 1000 px.'}</span></div>`;
      case 'fixo': return `<div class="campo${larg}"><span class="rot">${f.label}</span><div class="fixo num" title="A numeração é automática e não pode ser alterada">${esc(v || '—')}</div>${dica}</div>`;
      case 'pagamentos': {
        if (ON) return [F('parcelado.entradaPct', 'Entrada (%)', 'numero', { w: 'm2', dica: '0 para não ter entrada.' }), F('avista.desconto', 'Desconto no Pix (%)', 'numero', { w: 'm2', step: 0.5, dica: 'Só pagando tudo de uma vez.' }), F('cartao.parcelas', 'Cartão em até', 'numero', { w: 'm2', dica: 'Vezes, no máximo 12.' })].map(sf => campoHTML(sf, dados, p)).join('') + `<div class="campo"><span class="dica">O cliente escolhe na proposta: só a entrada (e o saldo depois, no Pix, boleto ou cartão) ou tudo de uma vez. Pix e boleto são à vista. As taxas do cartão entram no valor que ele paga.</span></div>`;
        const pg = v || {}; const ordem = WD.ordemPagamento(pg);
        const ativos = ordem.filter(k => pg[k] && pg[k].ativo); const fora = ordem.filter(k => !(pg[k] && pg[k].ativo));
        const extra = { avista: [F('desconto', 'Desconto (%)', 'numero', { w: 'm2' })], parcelado: [F('entradaPct', 'Entrada (%)', 'numero', { w: 'm2' }), F('parcelas', 'Parcelas', 'numero', { w: 'm2' })], cartao: [F('parcelas', 'Até quantas vezes', 'numero', { w: 'm2' })] };
        const ph = { avista: ['À vista no Pix', 'Pagamento único na assinatura'], parcelado: ['Entrada + {parcelas} parcelas', '{entrada}% na assinatura e o restante em {parcelas}x sem juros'], cartao: ['Cartão de crédito', 'Em até {cartao}x, com as taxas da operadora'] };
        return `<div class="itens">${ativos.map((k, i) => `
          <div class="item"><header><b>${esc((pg[k] && pg[k].titulo) || WD.NOMES_PAG[k])}</b>
            <button type="button" class="icone-btn" title="Subir" data-acao="pag" data-op="up" data-forma="${k}" data-lista="${p}"${i === 0 ? ' disabled' : ''}>${ic('up')}</button>
            <button type="button" class="icone-btn" title="Descer" data-acao="pag" data-op="down" data-forma="${k}" data-lista="${p}"${i === ativos.length - 1 ? ' disabled' : ''}>${ic('down')}</button>
            <button type="button" class="icone-btn perigo" title="Remover" data-acao="pag" data-op="del" data-forma="${k}" data-lista="${p}">${ic('trash')}</button>
          </header><div class="corpo">${[F('titulo', 'Título', 'text', { w: 'm3', ph: ph[k][0] }), F('descricao', 'Descrição', 'text', { w: 'm3', ph: ph[k][1] })].concat(extra[k]).map(sf => campoHTML(sf, dados, p + '.' + k)).join('')}</div></div>`).join('')}
          <div class="campo"><span class="dica">Use as setas para mudar a ordem e a lixeira para tirar uma forma da proposta. Título ou descrição em branco usam o texto padrão. Atalhos: {desconto}, {entrada}, {parcelas}, {cartao}.</span></div>
          ${fora.length ? `<div class="add">${fora.map(k => `<button type="button" class="btn btn--sm btn--g" data-acao="pag" data-op="add" data-forma="${k}" data-lista="${p}">${ic('plus')}${WD.NOMES_PAG[k]}</button>`).join('')}</div>` : ''}</div>`;
      }
      case 'comissao': return `<div class="campo"><div class="comissao" id="comissao-calc"></div></div>`;
      case 'andamento': return `<div class="campo"><div class="andamento" id="andamento-box"></div></div>`;
      case 'subtitulo': return `<div class="subtit">${f.label}</div>`;
      case 'escolha': {
        const ops = f.opcoes(); const sel = v || [];
        return `<div class="campo"><span class="rot">${f.label}</span>${dica}</div><div class="escolhas">${ops.map(([k, n]) => `<label class="check"><input type="checkbox" data-escolha="${p}" value="${esc(k)}"${sel.includes(k) ? ' checked' : ''}>${esc(n)}</label>`).join('') || '<span class="dica">Nada cadastrado em Configurações.</span>'}</div>`;
      }
      case 'lista': {
        const arr = v || [];
        const cat = f.catalogo ? f.catalogo() : null;
        return `${f.label ? `<div class="campo"><span class="rot">${f.label}</span>${dica}</div>` : ''}<div class="itens">${arr.map((it, i) => `
          <div class="item"><header><b>${esc(f.resumo(it, i))}</b>
            <button type="button" class="icone-btn" title="Subir" data-acao="up" data-lista="${p}" data-i="${i}"${i === 0 ? ' disabled' : ''}>${ic('up')}</button>
            <button type="button" class="icone-btn" title="Descer" data-acao="down" data-lista="${p}" data-i="${i}"${i === arr.length - 1 ? ' disabled' : ''}>${ic('down')}</button>
            <button type="button" class="icone-btn perigo" title="Remover" data-acao="del" data-lista="${p}" data-i="${i}">${ic('trash')}</button>
          </header><div class="corpo">${f.campos.map(sf => campoHTML(sf, dados, p + '.' + i)).join('')}</div></div>`).join('')}
          <div class="add"><button type="button" class="btn btn--sm btn--g" data-acao="add" data-lista="${p}">${ic('plus')}${f.novoRotulo || 'Adicionar'}</button>
          ${cat && cat.length ? `<select data-catalogo="${p}"><option value="">Adicionar do catálogo…</option>${cat.map((c, i) => `<option value="${i}">${esc(f.resumo(c, i))}</option>`).join('')}</select>` : ''}</div></div>`;
      }
      default: return `<div class="campo${larg}"><label for="${id}">${f.label}</label><input type="${f.input || 'text'}" ${at} value="${esc(v)}" ${f.ph ? `placeholder="${esc(f.ph)}"` : ''}>${dica}</div>`;
    }
  }

  function secoesHTML(secoes, dados, abertas) {
    return secoes.map((s, i) => `<details class="secao" id="sec-${s.id}" data-sec="${s.id}"${abertas.has(s.id) ? ' open' : ''}><summary><span class="n">${i + 1}</span><span>${s.titulo}<small>${s.desc || ''}</small></span></summary><div class="corpo">${s.campos.map(f => campoHTML(f, dados)).join('')}</div></details>`).join('');
  }

  function achaCampo(secoes, path) {
    const semIdx = path.replace(/\.\d+(\.|$)/g, '.').replace(/\.$/, '');
    for (const s of secoes) for (const f of s.campos) if (f.path === semIdx || semIdx.startsWith(f.path + '.')) return f;
    return null;
  }

  /* Liga um formulário gerado: grava no objeto e avisa quem chamou */
  function ligarForm(root, getDados, secoes, aoMudar, rerender) {
    root.addEventListener('input', e => {
      const el = e.target; const p = el.dataset.path; if (!p) return;
      const t = el.dataset.tipo; let v = el.value;
      if (el.dataset.mascara === 'fone') { const f = fone(v); if (f !== v) { const fimC = el.selectionStart === v.length; el.value = v = f; if (fimC) el.setSelectionRange(f.length, f.length); } }
      if (t === 'check') v = el.checked;
      else if (t === 'numero' || t === 'dinheiro') v = v === '' ? '' : Number(v);
      else if (t === 'linhas') v = v.split('\n').map(s => s.trim()).filter(Boolean);
      else if (t === 'csv') v = v.split(',').map(s => s.trim()).filter(Boolean);
      else if (t === 'imagem' && v === '(imagem enviada)') return;
      gravar(getDados(), p, v);
      const head = el.closest('.item') && el.closest('.item').querySelector('header b');
      const lp = head && el.closest('.item').querySelector('[data-acao="del"]');
      if (head && lp) { const f = achaCampo(secoes, lp.dataset.lista); const arr = ler(getDados(), lp.dataset.lista); if (f && f.resumo) head.textContent = f.resumo(arr[lp.dataset.i], Number(lp.dataset.i)); }
      aoMudar();
    });
    root.addEventListener('change', async e => {
      const el = e.target;
      if (el.dataset.tipo === 'check' || el.tagName === 'SELECT' && el.dataset.path) { el.dispatchEvent(new Event('input', { bubbles: true })); return; }
      if (el.dataset.escolha) {
        const p = el.dataset.escolha; const marcados = $$(`[data-escolha="${p}"]`, root).filter(x => x.checked).map(x => x.value);
        gravar(getDados(), p, marcados); aoMudar(); return;
      }
      if (el.dataset.catalogo && el.value !== '') {
        const p = el.dataset.catalogo; const f = achaCampo(secoes, p); const item = clone(f.catalogo()[el.value]);
        const arr = ler(getDados(), p) || []; arr.push(item); gravar(getDados(), p, arr); aoMudar(); rerender(); return;
      }
      if (el.dataset.upload && el.files[0]) {
        try { const url = await reduzirImagem(el.files[0]); gravar(getDados(), el.dataset.upload, url); aoMudar(); rerender(); } catch (er) { erro(er); }
      }
    });
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-acao]'); if (!b) return;
      if (b.dataset.acao === 'pag') {
        const pg = ler(getDados(), b.dataset.lista) || {}; const k = b.dataset.forma; const op = b.dataset.op;
        const ordem = WD.ordemPagamento(pg); const ativos = ordem.filter(x => pg[x] && pg[x].ativo);
        if (op === 'del') { if (ativos.length <= 1) { alert('Deixe pelo menos uma forma de pagamento.'); return; } pg[k].ativo = false; }
        if (op === 'add') { pg[k] = Object.assign(pg[k] || {}, { ativo: true }); }
        if (op === 'up' || op === 'down') { const i = ativos.indexOf(k); const j = op === 'up' ? i - 1 : i + 1; if (j >= 0 && j < ativos.length) [ativos[i], ativos[j]] = [ativos[j], ativos[i]]; }
        const novosAtivos = ordem.filter(x => pg[x] && pg[x].ativo);
        pg.ordem = (op === 'up' || op === 'down' ? ativos : novosAtivos.filter(x => x !== k).concat(op === 'add' ? [k] : [])).concat(ordem.filter(x => !(pg[x] && pg[x].ativo)));
        gravar(getDados(), b.dataset.lista, pg); aoMudar(); rerender(); return;
      }
      const p = b.dataset.lista; const arr = ler(getDados(), p) || []; const i = Number(b.dataset.i);
      const f = achaCampo(secoes, p);
      if (b.dataset.acao === 'add') arr.push(f.novo());
      if (b.dataset.acao === 'del') { if (!confirm('Remover este item?')) return; arr.splice(i, 1); }
      if (b.dataset.acao === 'up' && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
      if (b.dataset.acao === 'down' && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
      gravar(getDados(), p, arr); aoMudar(); rerender();
    });
  }

  function reduzirImagem(file) {
    return new Promise((ok, erro) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1600; const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        ok(c.toDataURL('image/webp', 0.82));
      };
      img.onerror = () => erro(new Error('Não foi possível ler a imagem'));
      img.src = url;
    });
  }

  /* ---------- Esquema do orçamento (website) ---------- */
  const itemObj = { icone: 'target', titulo: '', texto: '' };
  const tagTipo = t => `<span class="tipo-tag t--${esc(t || 'website')}"><i aria-hidden="true"></i>${esc(WD.nomeTipo(t))}</span>`;
  function escopoIdentidade(tc) {
    return { id: 'escopo', titulo: 'Escopo', desc: 'Entregáveis, aplicações e arquivos', campos: [
      F('rodadas', 'Rodadas de ajustes', 'numero', { w: 'm2' }),
      F('horaTecnica', 'Hora técnica', 'dinheiro', { w: 'm2' }),
      F('entregaveis', 'O que vamos entregar', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'textarea', { rows: 2 })], novo: () => clone({ icone: 'pen', titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Entregável ${i + 1}`, catalogo: () => (cfg.modelos.identidade.entregaveis || []), novoRotulo: 'Adicionar entregável' }),
      F('aplicacoes', 'Aplicações incluídas', 'linhas', { rows: 4, dica: 'Peças em que a marca é aplicada. Uma por linha.' }),
      F('formatos', 'Formatos dos arquivos', 'csv', { dica: 'Ex.: AI, PDF, SVG, PNG, JPG.' })
    ] };
  }
  function secoesOrcamento() {
    const ident = atual && atual.tipo === 'identidade';
    const tc = WD.cfgDoTipo(cfg, ident ? 'identidade' : 'website');
    const secs = [
      { id: 'cliente', titulo: 'Cliente e proposta', desc: 'Quem recebe, número e validade', campos: [
        F('cliente.empresa', 'Empresa', 'text', { ph: 'Pousada Maré Alta' }),
        F('cliente.contato', 'Nome do contato', 'text', { w: 'm3' }),
        F('cliente.cidade', 'Cidade', 'text', { w: 'm3' }),
        F('cliente.whatsapp', 'WhatsApp', 'text', { w: 'm3', input: 'tel', ph: '(51) 99999-9999', mascara: 'fone' }),
        F('cliente.email', 'E-mail', 'text', { w: 'm3', input: 'email' }),
        F('numero', 'Número', 'fixo', { w: 'm2', dica: 'Automático' }),
        F('data', 'Data', 'data', { w: 'm2' }),
        F('validadeDias', 'Validade (dias)', 'numero', { w: 'm2' })
      ] },
      { id: 'capa', titulo: 'Capa', desc: 'Título e frase de abertura', campos: [
        F('titulo', 'Título', 'text', { dica: 'Use {cliente} para inserir o nome da empresa em verde.' }),
        F('abertura', 'Frase de abertura', 'textarea', { rows: 2 })
      ] },
      { id: 'objetivo', titulo: 'Objetivo do cliente', desc: 'O que entendemos da necessidade', campos: [
        F('contexto', 'Contexto', 'textarea', { rows: 4, dica: 'Ex.: a pousada depende de agências e quer mais reservas diretas. Se ficar vazio, só os objetivos aparecem.' }),
        F('objetivos', 'Objetivos', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'textarea', { rows: 2 })], novo: () => clone(itemObj), resumo: (x, i) => x.titulo || `Objetivo ${i + 1}` })
      ] },
      ident ? escopoIdentidade(tc) : { id: 'escopo', titulo: 'Escopo', desc: 'Mapa do site, páginas e funcionalidades', campos: [
        F('paginasQtd', 'Total de páginas', 'numero', { w: 'm2', dica: 'Aparece no resumo.' }),
        F('suporteDias', 'Dias de suporte', 'numero', { w: 'm2' }),
        F('horaTecnica', 'Hora técnica', 'dinheiro', { w: 'm2' }),
        F('mapa', 'Mapa do site (páginas abaixo do Início)', 'lista', { campos: [F('nome', 'Página', 'text', { w: 'm3' }), F('sub', 'Subpáginas', 'csv', { w: 'm3' })], novo: () => ({ nome: 'Nova página', sub: [] }), resumo: (x, i) => x.nome || `Página ${i + 1}`, novoRotulo: 'Adicionar página' }),
        F('utilitarias', 'Páginas de apoio', 'csv', { dica: 'Ex.: Política de privacidade, Página 404.' }),
        F('paginasDetalhe', 'O que tem em cada página', 'lista', { campos: [F('titulo', 'Grupo', 'text', { w: 'm4' }), F('qtd', 'Quantidade', 'text', { w: 'm2' }), F('itens', 'Conteúdo', 'linhas', { rows: 3 })], novo: () => ({ titulo: '', qtd: '1 página', itens: [] }), resumo: (x, i) => x.titulo || `Grupo ${i + 1}` }),
        F('funcionalidades', 'Funcionalidades incluídas', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'text')], novo: () => clone({ icone: 'code', titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Funcionalidade ${i + 1}`, catalogo: () => cfg.funcionalidades })
      ] },
      { id: 'etapas', titulo: 'Prazo e etapas', desc: 'Cronograma em semanas', campos: [
        F('etapas', '', 'lista', { campos: [F('nome', 'Etapa', 'text', { w: 'm3' }), F('barra', 'Texto na barra', 'text', { w: 'm3' }), F('desc', 'Descrição', 'text'), F('inicio', 'Começa na semana', 'numero', { w: 'm2' }), F('duracao', 'Duração (semanas)', 'numero', { w: 'm2' }), F('tipo', 'Tipo', 'select', { w: 'm2', opcoes: Object.assign({}, TIPOS_ETAPA, { final: WD.textosTipo(atual && atual.tipo).tipoFinal }) })], novo: () => ({ nome: 'Nova etapa', desc: '', barra: '', inicio: 1, duracao: 1, tipo: 'normal' }), resumo: (x, i) => `${i + 1}. ${x.nome || 'Etapa'} · sem ${x.inicio}${x.duracao > 1 ? '–' + (Number(x.inicio) + Number(x.duracao) - 1) : ''}`, novoRotulo: 'Adicionar etapa' })
      ] },
      { id: 'valores', titulo: 'Investimento', desc: 'Valor, formas de pagamento e opcionais', campos: [
        F('descricaoBase', 'Descrição do projeto', 'text', { w: 'm4' }),
        F('valorBase', 'Valor', 'dinheiro', { w: 'm2' }),
        F('', 'Formas de pagamento', 'subtitulo'),
        F('pagamento', '', 'pagamentos'),
        F('pagamentoPadrao', 'Forma que já vem marcada', 'select', { opcoes: { avista: 'À vista no Pix', parcelado: 'Entrada + parcelas', cartao: 'Cartão de crédito' } }),
        F('', 'Serviços opcionais', 'subtitulo'),
        F('opcionais', '', 'lista', { campos: [F('nome', 'Nome', 'text', { w: 'm4' }), F('valor', 'Valor', 'dinheiro', { w: 'm2' }), F('desc', 'Descrição', 'text'), F('tipo', 'Cobrança', 'select', { w: 'm2', opcoes: { unico: 'Valor único', mensal: 'Mensal' } }), F('selo', 'Selo de destaque', 'text', { w: 'm2', ph: 'Ex.: Em alta' }), F('marcado', 'Já vem marcado', 'check', { w: 'm2' })], novo: () => ({ nome: '', desc: '', valor: 0, tipo: 'unico', marcado: false }), resumo: (x, i) => `${x.nome || 'Opcional ' + (i + 1)} · R$ ${brl(x.valor, false)}${x.tipo === 'mensal' ? '/mês' : ''}`, catalogo: () => tc.opcionais.map(o => ({ ...o, marcado: false })), novoRotulo: 'Adicionar opcional' })
      ] },
      { id: 'incluso', titulo: 'Incluso e não incluso', campos: [
        F('incluso', 'Incluso no projeto', 'linhas', { rows: 6 }),
        F('naoIncluso', 'Não incluso', 'linhas', { rows: 4 })
      ] },
      { id: 'prova', titulo: 'Portfólio e depoimentos', desc: 'Escolha o que mostrar', campos: [
        F('portfolio', 'Projetos', 'escolha', { opcoes: () => cfg.portfolio.slice().sort((a, b) => WD.portDoTipo(b, atual.tipo) - WD.portDoTipo(a, atual.tipo)).map(p => [p.id, p.nome + (WD.portDoTipo(p, atual.tipo) ? '' : ' (' + (p.tipos || ['website']).map(WD.nomeTipo).join(', ').toLowerCase() + ')')]), dica: 'Cadastre novos projetos em Configurações e marque em quais tipos de proposta eles aparecem.' }),
        F('depoimentos', 'Depoimentos', 'escolha', { opcoes: () => cfg.depoimentos.map(d => [d.id, `${d.nome} · ${d.empresa}`]) })
      ] },
      { id: 'condicoes', titulo: 'Condições gerais', desc: 'Prazos, ajustes e validade', campos: [
        F('condicoes', '', 'lista', { dica: ident ? 'Atalhos no texto: {rodadas}, {hora} valor da hora, {validade} dias, {validoAte} data final.' : 'Atalhos no texto: {suporte} dias de suporte, {hora} valor da hora, {validade} dias, {validoAte} data final.', campos: [F('titulo', 'Título', 'text'), F('texto', 'Texto', 'textarea', { rows: 3 })], novo: () => ({ titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Condição ${i + 1}`, catalogo: () => tc.condicoes })
      ] },
      { id: 'interno', titulo: 'Interno', desc: 'Comissão e anotações. Não aparece para o cliente', campos: [
        F('interno.comissaoPara', 'Comissão para', 'text', { w: 'm4', ph: 'Ex.: Flip Estratégia' }),
        F('interno.comissaoPct', 'Comissão (%)', 'numero', { w: 'm2', step: 0.5 }),
        F('', '', 'comissao'),
        F('interno.obs', 'Anotações internas', 'textarea', { rows: 3, dica: 'Só você vê. Não vai para a proposta, o PDF nem o link do cliente.' })
      ] },
      { id: 'andamento', titulo: 'Andamento e prazos', desc: 'Histórico de status e datas de entrega. Interno', campos: [
        F('', '', 'andamento'),
        F('interno.inicio', 'Início do projeto', 'data', { w: 'm3', dica: 'Em branco, o prazo conta a partir da aprovação.' })
      ] }
    ];
    return secs;
  }

  /* ---------- Esquema das configurações ---------- */
  const novoId = () => Math.random().toString(36).slice(2, 8);
  function secoesIdentidade() {
    const b = 'modelos.identidade.';
    return [
      { id: 'id-padroes', titulo: 'Valores padrão', desc: 'Usados em toda proposta nova de identidade visual', campos: [
        F(b + 'descricaoBase', 'Descrição do projeto', 'text', { w: 'm4' }), F(b + 'valorBase', 'Valor', 'dinheiro', { w: 'm2' }),
        F(b + 'rodadas', 'Rodadas de ajustes', 'numero', { w: 'm2' }),
        F(b + 'imagemCapa', 'Imagem da capa (mockup)', 'imagem', { dica: 'Aparece ao lado do título na primeira página. Vertical, de preferência 1100 × 1366 px, com fundo escuro.' })
      ] },
      { id: 'id-diferenciais', titulo: 'Diferenciais', desc: 'Bloco "Quem somos" nesta proposta', campos: [
        F(b + 'diferenciais', '', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'textarea', { rows: 2 })], novo: () => clone({ icone: 'pen', titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Diferencial ${i + 1}` })
      ] },
      { id: 'id-entregaveis', titulo: 'Catálogo de entregáveis', desc: 'Os 6 primeiros entram em toda proposta nova', campos: [
        F(b + 'entregaveis', '', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'textarea', { rows: 2 })], novo: () => ({ icone: 'pen', titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Entregável ${i + 1}` }),
        F(b + 'aplicacoes', 'Aplicações incluídas', 'linhas', { rows: 4 }),
        F(b + 'formatos', 'Formatos dos arquivos', 'csv')
      ] },
      { id: 'id-opcionais', titulo: 'Catálogo de opcionais', desc: 'Serviços extras desta proposta', campos: [
        F(b + 'opcionais', '', 'lista', { campos: [F('nome', 'Nome', 'text', { w: 'm4' }), F('valor', 'Valor', 'dinheiro', { w: 'm2' }), F('desc', 'Descrição', 'text', { w: 'm4' }), F('tipo', 'Cobrança', 'select', { w: 'm2', opcoes: { unico: 'Valor único', mensal: 'Mensal' } }), F('selo', 'Selo de destaque', 'text', { w: 'm2', ph: 'Ex.: Em alta', dica: 'Destaca o item na proposta. Deixe vazio para não mostrar.' })], novo: () => ({ nome: '', desc: '', valor: 0, tipo: 'unico', selo: '' }), resumo: (x, i) => `${x.nome || 'Opcional ' + (i + 1)} · R$ ${brl(x.valor, false)}${x.tipo === 'mensal' ? '/mês' : ''}` })
      ] },
      { id: 'id-incluso', titulo: 'Incluso e não incluso', campos: [F(b + 'incluso', 'Incluso', 'linhas', { rows: 6 }), F(b + 'naoIncluso', 'Não incluso', 'linhas', { rows: 4 })] },
      { id: 'id-condicoes', titulo: 'Condições gerais', desc: 'Texto padrão das condições', campos: [
        F(b + 'condicoes', '', 'lista', { dica: 'Atalhos: {rodadas}, {hora}, {validade}, {validoAte}.', campos: [F('titulo', 'Título', 'text'), F('texto', 'Texto', 'textarea', { rows: 3 })], novo: () => ({ titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Condição ${i + 1}` })
      ] },
      { id: 'id-mensagens', titulo: 'Mensagens de envio', desc: 'WhatsApp e e-mail desta proposta', campos: [
        F(b + 'mensagens.whatsapp', 'Mensagem do WhatsApp', 'textarea', { rows: 5, dica: 'Atalhos: {contato}, {empresa}, {numero}, {link}.' }),
        F(b + 'mensagens.emailAssunto', 'Assunto do e-mail', 'text'),
        F(b + 'mensagens.emailCorpo', 'Texto do e-mail', 'textarea', { rows: 8 })
      ] }
    ];
  }
  function secoesConfig(modelo) {
    if (modelo === 'identidade') return secoesIdentidade();
    return [
      { id: 'empresa', titulo: 'Empresa', desc: 'Dados que aparecem em todas as propostas', campos: [
        F('empresa.nome', 'Nome', 'text', { w: 'm3' }), F('empresa.responsavel', 'Responsável', 'text', { w: 'm3' }),
        F('empresa.whatsapp', 'WhatsApp (só números, com 55)', 'text', { w: 'm3' }), F('empresa.telefoneExibicao', 'Telefone como aparece', 'text', { w: 'm3' }),
        F('empresa.email', 'E-mail', 'text', { w: 'm3' }), F('empresa.site', 'Site', 'text', { w: 'm3' }),
        F('empresa.cidade', 'Cidade', 'text', { w: 'm3' }), F('empresa.cnpj', 'CNPJ', 'text', { w: 'm3' }),
        F('empresa.imagemCapa', 'Imagem da capa (mockup)', 'imagem', { dica: 'Aparece ao lado do título na primeira página. Vertical, de preferência 1100 × 1366 px, com fundo escuro.' }),
        F('', 'Quem somos', 'subtitulo'),
        F('empresa.sobreTitulo', 'Título', 'text', { dica: 'A última palavra ou nome fica em destaque.' }),
        F('empresa.sobre', 'Texto', 'textarea', { rows: 4 }),
        F('empresa.servicos', 'O que fazemos', 'csv'),
        F('empresa.clientes', 'Clientes', 'text', { w: 'm3' }), F('empresa.anos', 'Anos de experiência', 'text', { w: 'm3' }),
        F('empresa.marcas', 'Marcas que confiam', 'lista', { campos: [F('nome', 'Nome', 'text'), F('logo', 'Logo', 'imagem', { dica: 'PNG ou WebP com fundo transparente, logo em cinza escuro.' })], novo: () => ({ nome: '', logo: '' }), resumo: (x, i) => x.nome || `Marca ${i + 1}`, novoRotulo: 'Adicionar marca' })
      ] },
      { id: 'padroes', titulo: 'Valores padrão', desc: 'Usados em todo orçamento novo', campos: [
        F('horaTecnica', 'Hora técnica', 'dinheiro', { w: 'm2' }), F('validadeDias', 'Validade (dias)', 'numero', { w: 'm2' }), F('suporteDias', 'Suporte (dias)', 'numero', { w: 'm2' }),
        F('', 'Formas de pagamento', 'subtitulo'),
        F('pagamento', '', 'pagamentos')
      ] },
      ...(ON ? [{ id: 'cobranca', titulo: 'Pagamento online', desc: 'Taxas do cartão que o cliente paga', campos: [
        F('taxasCartao.fixo', 'Taxa fixa por cobrança no cartão', 'dinheiro', { w: 'm3', dica: 'Pix e boleto têm taxa fixa, que você absorve. No cartão, a taxa do Asaas entra no valor que o cliente paga. Confira as taxas da sua conta no Asaas, em Minha conta › Taxas.' }),
        F('taxasCartao.faixas', 'Taxa por número de parcelas', 'lista', { campos: [F('ate', 'Até quantas vezes', 'numero', { w: 'm3' }), F('pct', 'Taxa (%)', 'numero', { w: 'm3', step: 0.01 })], novo: () => ({ ate: 12, pct: 3.99 }), resumo: (x) => `Até ${x.ate}x · ${String(x.pct).replace('.', ',')}%`, novoRotulo: 'Adicionar faixa' })
      ] }] : []),
      { id: 'diferenciais', titulo: 'Diferenciais', desc: 'Bloco "Quem somos"', campos: [
        F('diferenciais', '', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'textarea', { rows: 2 })], novo: () => clone({ icone: 'pen', titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Diferencial ${i + 1}` })
      ] },
      { id: 'portfolio', titulo: 'Portfólio', desc: 'Projetos que você pode escolher em cada proposta', campos: [
        F('portfolio', '', 'lista', { campos: [F('nome', 'Nome', 'text', { w: 'm4' }), F('segmento', 'Segmento', 'text', { w: 'm2' }), F('imagem', 'Imagem (mockup)', 'imagem'), F('link', 'Link do projeto', 'text', { input: 'url' }), F('texto', 'Descrição', 'textarea', { rows: 2 }), F('tipos', 'Aparece nas propostas de', 'escolha', { opcoes: () => Object.entries(WD.TIPOS).filter(([, t]) => t.ativo).map(([k, t]) => [k, t.nome]) })], novo: () => ({ id: novoId(), nome: '', segmento: '', imagem: '', link: '', texto: '', tipos: ['website'] }), resumo: (x, i) => x.nome || `Projeto ${i + 1}`, novoRotulo: 'Adicionar projeto' })
      ] },
      { id: 'depoimentos', titulo: 'Depoimentos', campos: [
        F('depoimentos', '', 'lista', { campos: [F('nome', 'Nome', 'text', { w: 'm3' }), F('empresa', 'Empresa', 'text', { w: 'm3' }), F('foto', 'Foto', 'imagem', { dica: 'Quadrada, de preferência 400 × 400 px.' }), F('texto', 'Depoimento', 'textarea', { rows: 3 })], novo: () => ({ id: novoId(), nome: '', empresa: '', foto: '', texto: '' }), resumo: (x, i) => x.nome || `Depoimento ${i + 1}` })
      ] },
      { id: 'funcionalidades', titulo: 'Catálogo de funcionalidades', desc: 'As 6 primeiras entram em todo orçamento novo', campos: [
        F('funcionalidades', '', 'lista', { campos: [F('icone', 'Ícone', 'icone', { w: 'm2' }), F('titulo', 'Título', 'text', { w: 'm4' }), F('texto', 'Texto', 'text')], novo: () => ({ icone: 'code', titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Funcionalidade ${i + 1}` })
      ] },
      { id: 'opcionais', titulo: 'Catálogo de opcionais', desc: 'Serviços extras e mensalidades', campos: [
        F('opcionais', '', 'lista', { campos: [F('nome', 'Nome', 'text', { w: 'm4' }), F('valor', 'Valor', 'dinheiro', { w: 'm2' }), F('desc', 'Descrição', 'text', { w: 'm4' }), F('tipo', 'Cobrança', 'select', { w: 'm2', opcoes: { unico: 'Valor único', mensal: 'Mensal' } }), F('selo', 'Selo de destaque', 'text', { w: 'm2', ph: 'Ex.: Em alta', dica: 'Destaca o item na proposta. Deixe vazio para não mostrar.' })], novo: () => ({ nome: '', desc: '', valor: 0, tipo: 'unico', selo: '' }), resumo: (x, i) => `${x.nome || 'Opcional ' + (i + 1)} · R$ ${brl(x.valor, false)}${x.tipo === 'mensal' ? '/mês' : ''}` })
      ] },
      { id: 'incluso', titulo: 'Incluso e não incluso', campos: [F('incluso', 'Incluso', 'linhas', { rows: 6 }), F('naoIncluso', 'Não incluso', 'linhas', { rows: 4 })] },
      { id: 'condicoes', titulo: 'Condições gerais', desc: 'Texto padrão das condições', campos: [
        F('condicoes', '', 'lista', { dica: 'Atalhos: {suporte}, {hora}, {validade}, {validoAte}.', campos: [F('titulo', 'Título', 'text'), F('texto', 'Texto', 'textarea', { rows: 3 })], novo: () => ({ titulo: '', texto: '' }), resumo: (x, i) => x.titulo || `Condição ${i + 1}` })
      ] },
      { id: 'mensagens', titulo: 'Mensagens de envio', desc: 'WhatsApp, e-mail e cobrança', campos: [
        F('mensagens.pagamento', 'Mensagem para cobrar a entrada', 'textarea', { rows: 4, ph: MSG_PAD.pagamento, dica: 'Para quem aprovou e ainda não pagou. Em branco usa o texto padrão. Atalhos: {contato}, {empresa}, {numero}, {link}.' }),
        F('mensagens.saldo', 'Mensagem para cobrar o saldo', 'textarea', { rows: 4, ph: MSG_PAD.saldo, dica: 'Em branco usa o texto padrão. Atalhos: {contato}, {empresa}, {numero}, {falta}, {link}.' }),
        F('mensagens.cobranca', 'Mensagem para cobrar resposta', 'textarea', { rows: 4, dica: 'Usada no botão Cobrar da faixa "Precisa de você". Atalhos: {contato}, {empresa}, {numero}, {link}.' }),
        F('mensagens.whatsapp', 'Mensagem do WhatsApp', 'textarea', { rows: 5, dica: 'Atalhos: {contato}, {empresa}, {numero}, {link}.' }),
        F('mensagens.emailAssunto', 'Assunto do e-mail', 'text'),
        F('mensagens.emailCorpo', 'Texto do e-mail', 'textarea', { rows: 8 })
      ] }
    ];
  }

  /* ---------- Login ---------- */
  function telaLogin() {
    $('#nav').hidden = true;
    tela.innerHTML = `<div class="login"><form id="f-login"><span class="login__logo">${WD.logo()}</span><h1>Entrar</h1><p>Painel de orçamentos.</p>
      <div class="campo"><label for="l-email">E-mail</label><input type="email" id="l-email" autocomplete="username" required></div>
      <div class="campo"><label for="l-senha">Senha</label><input type="password" id="l-senha" autocomplete="current-password" required></div>
      <span class="erro" id="l-erro" hidden></span><button class="btn btn--p" type="submit">Entrar</button></form></div>`;
    $('#f-login').addEventListener('submit', async e => {
      e.preventDefault();
      try { await WD.store.entrar($('#l-email').value, $('#l-senha').value); iniciar(); }
      catch (er) { const el = $('#l-erro'); el.hidden = false; el.textContent = 'E-mail ou senha incorretos.'; }
    });
  }

  /* ---------- Lista ---------- */
  function saudacao() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
  function iniciais(n) { const p = String(n || '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(w => w.length > 2 || /^[A-ZÀ-Ú]/.test(w)); return ((p[0] || '?')[0] + ((p[1] || '')[0] || '')).toUpperCase(); }
  function quando(iso) {
    if (!iso) return '';
    const d = new Date(iso); const min = Math.round((Date.now() - d) / 60000);
    if (min < 1) return 'agora';
    if (min < 60) return `há ${min} min`;
    if (min < 60 * 24) return `há ${Math.round(min / 60)} h`;
    if (min < 60 * 24 * 7) { const dd = Math.round(min / 1440); return dd === 1 ? 'ontem' : `há ${dd} dias`; }
    return fmtData(d.toISOString().slice(0, 10));
  }
  /* Idade em dias, para saber quem cobrar */
  const diasDesde = iso => iso ? Math.max(0, Math.floor((Date.now() - new Date(iso)) / 86400000)) : 0;
  function ha(iso) { if (!iso) return ''; const d = diasDesde(iso); return d === 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`; }
  const baseLink = () => location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
  /* Fila "Precisa de você": pediu aprovação; viu e não respondeu (3+ dias); enviada e não aberta (5+ dias) */
  function filaPendencias() {
    const f = [];
    lista.forEach(x => {
      if (x.importado) return;
      if (ON && x.pedidoEm && x.status !== 'aprovado' && x.status !== 'recusado') f.push({ x, p: diasDesde(x.pedidoEm) >= 2 ? 0 : 3, tipo: 'pagar', txt: `Aprovou ${ha(x.pedidoEm)} e ainda não pagou` });
      else if (ON && x.status === 'aprovado' && x.fin && x.fin.situacao === 'pronto') f.push({ x, p: 0, tipo: 'saldo', txt: `Pronto, falta o saldo de R$ ${brl(faltaDe(x), false)}` });
      else if (x.pedidoEm && x.status !== 'aprovado') f.push({ x, p: 0, tipo: 'pedido', txt: `Pediu aprovação ${ha(x.pedidoEm)}` });
      else if (x.status === 'visualizado' && diasDesde(x.dataStatus) >= 3) f.push({ x, p: 1, tipo: 'cobrar', txt: `Viu a proposta ${ha(x.dataStatus)} e não respondeu` });
      else if (x.status === 'enviado' && diasDesde(x.dataStatus) >= 5) f.push({ x, p: 2, tipo: 'cobrar', txt: `Recebeu ${ha(x.dataStatus)} e ainda não abriu` });
    });
    return f.sort((a, b) => a.p - b.p || String(a.x.dataStatus).localeCompare(String(b.x.dataStatus)));
  }
  function linkCobranca(x) {
    let n = String(x.whatsapp || '').replace(/\D/g, ''); if (!n) return '';
    if (n.length <= 11) n = '55' + n;
    const modelo = (cfg.mensagens && cfg.mensagens.cobranca) || WD.CONFIG_PADRAO.mensagens.cobranca;
    const txt = modelo.replace(/\{contato\}/g, (x.contato || '').split(' ')[0] || 'tudo bem').replace(/\{empresa\}/g, x.cliente || 'sua empresa').replace(/\{numero\}/g, x.numero || '').replace(/\{link\}/g, baseLink() + 'proposta.html?id=' + x.id);
    return `https://wa.me/${n}?text=${encodeURIComponent(txt)}`;
  }
  function faixaPendencias() {
    const f = filaPendencias();
    if (!f.length) return lista.some(x => x.status !== 'rascunho') ? `<section class="pendencias pendencias--ok" aria-label="Precisa de você"><span class="pd-ic">${ic('check')}</span><p><b>Nada pendente.</b> Ninguém esperando por você agora.</p></section>` : '';
    return `<section class="pendencias" aria-label="Precisa de você"><h2 class="pn-t">Precisa de você <span class="num">${f.length}</span></h2><ul>${f.slice(0, 6).map(({ x, tipo, txt }) => {
      const cob = tipo === 'cobrar' ? linkCobranca(x) : tipo === 'pagar' ? linkPagar(x, 'pagamento') : tipo === 'saldo' ? linkPagar(x, 'saldo') : '';
      return `<li class="pd pd--${tipo}"><a class="pd-cli" href="#/o/${x.id}"><i class="av t--${esc(x.tipo || 'website')}" aria-hidden="true">${esc(iniciais(x.cliente))}</i><span><b>${esc(x.cliente || 'Sem nome')}</b><span>${esc(txt)} · R$ ${brl(x.valor, false)}</span></span></a>
        ${tipo === 'pedido' ? `<a class="btn btn--sm btn--p" href="#/o/${x.id}">${ic('check')}Confirmar</a>` : cob ? `<a class="btn btn--sm btn--g" href="${esc(cob)}" target="_blank" rel="noopener">${ic('whatsapp')}Cobrar</a>` : `<a class="btn btn--sm btn--g" href="#/o/${x.id}">Abrir</a>`}</li>`;
    }).join('')}</ul>${f.length > 6 ? `<p class="pd-mais">E mais ${f.length - 6}.</p>` : ''}</section>`;
  }
  /* Gráfico: valor enviado x aprovado por mês (data de cada status no histórico) */
  let modoGraf = null;
  function graficoMeses(lista, pags) {
    const meses = []; const hoje = new Date();
    for (let i = 5; i >= 0; i--) { const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1); meses.push({ k: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, nome: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''), longo: d.toLocaleDateString('pt-BR', { month: 'long' }), env: 0, apr: 0, com: 0, nE: 0, nA: 0, rec: 0, liq: 0, nR: 0 }); }
    const mes = iso => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
    const pagos = (pags || []).filter(p => p.status === 'pago' && p.pago_em);
    pagos.forEach(p => { const m = meses.find(mm => mm.k === mes(p.pago_em)); if (!m) return; m.rec += Number(p.valor || 0); m.liq += Number(p.liquido == null ? p.valor : p.liquido || 0); m.nR++; });
    if (!modoGraf) modoGraf = pagos.length ? 'recebido' : 'propostas';
    lista.forEach(x => (x.historico || []).forEach(e => {
      const m = meses.find(mm => mm.k === mes(e.em)); if (!m) return;
      if (e.status === 'enviado') { m.env += x.valor; m.nE++; }
      if (e.status === 'aprovado' && x.status === 'aprovado') { m.apr += x.valor; m.com += x.comissao; m.nA++; }
    }));
    const k = v => v >= 1000 ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : brl(v, false);
    const tot = meses.reduce((a, m) => ({ env: a.env + m.env, apr: a.apr + m.apr, com: a.com + m.com, rec: a.rec + m.rec, liq: a.liq + m.liq }), { env: 0, apr: 0, com: 0, rec: 0, liq: 0 });
    const rec = modoGraf === 'recebido';
    const abas = `<div class="graf-abas" role="tablist" aria-label="O que mostrar">${[['recebido', 'Recebido'], ['propostas', 'Propostas']].map(([v, n]) => `<button type="button" role="tab" aria-selected="${modoGraf === v}" class="${modoGraf === v ? 'on' : ''}" data-graf="${v}">${n}</button>`).join('')}</div>`;
    let corpo;
    if (rec) {
      const max = Math.max(1, ...meses.map(m => m.rec));
      corpo = `<ul class="legenda"><li><i class="f--aprovado"></i>Recebido <b class="num">R$ ${brl(tot.rec, false)}</b></li><li>Líquido, sem as taxas <b class="num">R$ ${brl(tot.liq, false)}</b></li></ul>
      <div class="barras" role="img" aria-label="${meses.map(m => `${m.longo}: recebido R$ ${brl(m.rec, false)}`).join('; ')}">
      ${meses.map(m => `<div class="mes"><div class="cols">
        <i class="b b--larga f--aprovado" style="height:${m.rec / max * 100}%" title="Recebido em ${m.longo}: R$ ${brl(m.rec, false)} em ${m.nR} ${m.nR === 1 ? 'pagamento' : 'pagamentos'} · R$ ${brl(m.liq, false)} líquido">${m.rec ? `<em>${k(m.rec)}</em>` : ''}</i>
      </div><span>${m.nome}</span></div>`).join('')}</div>`;
    } else {
      const max = Math.max(1, ...meses.map(m => Math.max(m.env, m.apr)));
      corpo = `<ul class="legenda"><li><i class="f--enviado"></i>Enviado <b class="num">R$ ${brl(tot.env, false)}</b></li><li><i class="f--aprovado"></i>Aprovado <b class="num">R$ ${brl(tot.apr, false)}</b></li><li><i class="f--comissao"></i>Comissão <b class="num">R$ ${brl(tot.com, false)}</b></li></ul>
      <div class="barras" role="img" aria-label="${meses.map(m => `${m.longo}: enviado R$ ${brl(m.env, false)}, aprovado R$ ${brl(m.apr, false)}`).join('; ')}">
      ${meses.map(m => `<div class="mes"><div class="cols">
        <i class="b f--enviado" style="height:${m.env / max * 100}%" title="Enviado em ${m.longo}: R$ ${brl(m.env, false)} (${m.nE})">${m.env && m.env >= m.apr ? `<em>${k(m.env)}</em>` : ''}</i>
        <i class="b f--aprovado" style="height:${m.apr / max * 100}%" title="Aprovado em ${m.longo}: R$ ${brl(m.apr, false)} (${m.nA}), comissão R$ ${brl(m.com, false)}">${m.apr && m.apr > m.env ? `<em>${k(m.apr)}</em>` : ''}${m.com ? `<s class="f--comissao" style="height:${m.com / m.apr * 100}%"></s>` : ''}</i>
      </div><span>${m.nome}</span></div>`).join('')}</div>`;
    }
    // Indicadores
    const aprovTodos = lista.filter(x => x.status === 'aprovado' && x.valor > 0);
    const ticket = aprovTodos.length ? aprovTodos.reduce((t, x) => t + x.valor, 0) / aprovTodos.length : 0;
    const dias = lista.filter(x => !x.importado && x.status === 'aprovado').map(x => { const h = x.historico || []; const e = h.find(z => z.status === 'enviado'); const a = [...h].reverse().find(z => z.status === 'aprovado'); return e && a ? (new Date(a.em) - new Date(e.em)) / 864e5 : null; }).filter(v => v != null && v >= 0);
    const tempo = dias.length ? Math.round(dias.reduce((t, v) => t + v, 0) / dias.length) : null;
    const base = rec ? 'rec' : 'apr';
    const media = tot[base] / 6;
    const melhor = meses.reduce((a, m) => m[base] > a[base] ? m : a, meses[0]);
    const ind = [
      [rec ? 'Média recebida por mês' : 'Média aprovada por mês', `R$ ${brl(media, false)}`, 'nos últimos 6 meses'],
      ['Ticket médio', ticket ? `R$ ${brl(ticket, false)}` : '—', `${aprovTodos.length} ${aprovTodos.length === 1 ? 'proposta aprovada' : 'propostas aprovadas'}`],
      ['Tempo até aprovar', tempo == null ? '—' : tempo < 1 ? 'No mesmo dia' : `${tempo} ${tempo === 1 ? 'dia' : 'dias'}`, 'do envio à aprovação'],
      ['Melhor mês', melhor[base] ? `<span class="cap">${melhor.longo}</span>` : '—', melhor[base] ? `R$ ${brl(melhor[base], false)} ${rec ? 'recebidos' : 'aprovados'}` : 'nos últimos 6 meses'],
    ];
    return `<div class="pn-cab"><h2 class="pn-t">Últimos 6 meses</h2>${abas}</div>${corpo}
      <dl class="indic">${ind.map(([t, v, s]) => `<div><dt>${t}</dt><dd><b class="num">${v}</b><small>${s}</small></dd></div>`).join('')}</dl>`;
  }
  let filtro = 'todos', busca = '', filtroTipo = 'todos', soImp = false;
  async function telaLista() {
    marcarNav('lista');
    tela.innerHTML = `<div class="pagina"><p style="color:var(--texto-3)">Carregando…</p></div>`;
    try { await carregarLista(); } catch (e) { return erro(e); }
    let pags = [];
    if (ON) { try { pags = await WD.store.listarPagamentos(); } catch (e) { pags = []; } }
    const soma = (arr, k) => arr.reduce((n, x) => n + Number(x[k || 'valor'] || 0), 0);
    const novos = lista.filter(x => !x.importado);
    const nImp = lista.length - novos.length;
    const abertos = novos.filter(x => x.status === 'enviado' || x.status === 'visualizado');
    const aprov = novos.filter(x => x.status === 'aprovado');
    const decididos = novos.filter(x => x.status === 'aprovado' || x.status === 'recusado').length;
    const taxa = decididos ? Math.round(aprov.length / decididos * 100) + '%' : '—';
    const funil = ['enviado', 'visualizado', 'aprovado', 'recusado'].map(s => [s, soma(novos.filter(x => x.status === s))]);
    const totalFunil = funil.reduce((n, [, v]) => n + v, 0);
    const vis = lista.filter(x => soImp ? x.importado : !x.importado);
    const conta = s => s === 'todos' ? vis.length : vis.filter(x => x.status === s).length;
    const comAprov = soma(aprov, 'comissao'), comAbertos = soma(abertos, 'comissao');
    const comAPagar = soma(aprov.filter(x => !x.comissaoPaga), 'comissao');
    const entregas = aprov.filter(x => x.entrega).sort((a, b) => a.entrega.localeCompare(b.entrega));
    const semDados = novos.every(x => x.status === 'rascunho') && !nImp;
    const tiposUsados = Object.keys(WD.TIPOS).filter(t => vis.some(x => (x.tipo || 'website') === t));
    if (!tiposUsados.includes(filtroTipo)) filtroTipo = 'todos';
    tela.innerHTML = `<div class="pagina">
      <div class="cab-pag"><div><p class="sobretitulo">${saudacao()}, ${esc((cfg.empresa.responsavel || '').split(' ')[0] || 'Marcus')}</p><h1>Orçamentos</h1></div>
        <div class="acoes"><button class="btn btn--p" id="novo">${ic('plus')}Novo orçamento</button></div></div>
      ${WD.store.modo === 'local' ? `<p class="aviso-local"><span class="ponto"></span><span><b>Modo local.</b> Os dados ficam só neste navegador e o link do cliente não abre em outro aparelho. Conecte o banco de dados online para enviar links.</span></p>` : ''}
      ${semDados ? '' : faixaPendencias()}
      ${semDados ? `<section class="painel-num boas-vindas" aria-label="Como funciona"><h2 class="pn-t">Seu painel começa aqui</h2>
        <ol><li><b>Crie um orçamento.</b><span>Ele já vem preenchido com os seus padrões.</span></li><li><b>Envie pelo WhatsApp ou e-mail.</b><span>O link e a mensagem ficam prontos.</span></li><li><b>Acompanhe por aqui.</b><span>Valores, comissões, aprovações e prazos aparecem assim que a primeira proposta for enviada.</span></li></ol></section>` : `<section class="painel-num" aria-label="Resumo">
        <div class="nums">
          <div class="met"><span>Em negociação</span><b class="num">R$ ${brl(soma(abertos), false)}</b><small>${abertos.length} ${abertos.length === 1 ? 'proposta enviada' : 'propostas enviadas'}</small></div>
          <div class="met met--verde"><span>Aprovado</span><b class="num">R$ ${brl(soma(aprov), false)}</b><small>R$ ${brl(soma(aprov, 'liquido'), false)} líquido, sem comissões</small></div>
          <div class="met met--neutro"><span>Comissões</span><b class="num">R$ ${brl(comAprov, false)}</b><small>${comAPagar ? `<a href="#/financeiro">R$ ${brl(comAPagar, false)} a pagar</a>` : comAprov ? `${ic('check')}Todas pagas` : comAbertos ? `R$ ${brl(comAbertos, false)} em negociação` : 'dos aprovados'}</small></div>
          <div class="met"><span>Taxa de aprovação</span><b class="num">${taxa}</b><small>${aprov.length} de ${decididos} decididas</small></div>
        </div>
        ${totalFunil ? `<div class="funil" role="img" aria-label="Valor por status">${funil.filter(([, v]) => v).map(([s, v]) => `<i class="f--${s}" style="flex:${v}" title="${STATUS[s]}: R$ ${brl(v, false)}"></i>`).join('')}</div>
        <ul class="legenda">${funil.filter(([, v]) => v).map(([s, v]) => `<li><i class="f--${s}"></i>${STATUS[s]} <b class="num">R$ ${brl(v, false)}</b></li>`).join('')}</ul>` : ''}
      </section>`}
      <div class="filtros-linha"><div class="filtros">${['todos', ...Object.keys(STATUS)].filter(s => s === 'todos' || s === filtro || conta(s) > 0).map(s => `<button class="chip${filtro === s ? ' on' : ''}" data-filtro="${s}">${s === 'todos' ? 'Todos' : STATUS[s]}<span class="num">${conta(s)}</span></button>`).join('')}
        ${tiposUsados.length > 1 ? `<span class="filtros-sep" aria-hidden="true"></span>${tiposUsados.map(t => `<button class="chip chip--tipo t--${t}${filtroTipo === t ? ' on' : ''}" data-filtro-tipo="${t}" aria-pressed="${filtroTipo === t}">${tagTipo(t)}<span class="num">${vis.filter(x => (x.tipo || 'website') === t).length}</span></button>`).join('')}` : ''}
        ${nImp ? `<span class="filtros-sep" aria-hidden="true"></span><button class="chip chip--imp${soImp ? ' on' : ''}" data-filtro-imp aria-pressed="${soImp}">${ic('folder')}Importados<span class="num">${nImp}</span></button>` : ''}
        </div><input class="busca" type="search" placeholder="Buscar cliente ou número" aria-label="Buscar cliente ou número" value="${esc(busca)}" id="busca"></div>
      <div class="lista" id="lista"></div>
      ${semDados ? '' : `<div class="painel-duplo">
        <section class="painel-num grafico" aria-label="Últimos 6 meses" id="grafico">${graficoMeses(lista, pags)}</section>
        <section class="painel-num entregas" aria-label="Próximas entregas"><h2 class="pn-t">Próximas entregas</h2>
          ${entregas.length ? `<ul>${entregas.slice(0, 5).map(x => { const n = WD.diasAte(x.entrega); return `<li><a href="#/o/${x.id}"><b>${esc(x.cliente || 'Sem nome')}</b><span>Começou em ${fmtData(x.inicio)}</span></a><span class="ent${n < 0 ? ' atraso' : n <= 7 ? ' perto' : ''}"><b class="num">${fmtData(x.entrega)}</b><small>${faltam(x.entrega)}</small></span></li>`; }).join('')}</ul>` : '<p class="pn-vazio">Quando um cliente aprovar, o prazo de entrega aparece aqui.</p>'}
        </section>
      </div>`}
      <div class="rodape-lista"><a class="link-lixeira" href="#/lixeira">${ic('trash')}Lixeira<span class="num">${lixeira.length}</span></a>
        <p>Orçamentos do sistema anterior: <a href="antigo.html">abrir sistema antigo</a> · <button type="button" class="link-btn" id="importar">${ic('folder')}Importar orçamentos antigos</button></p></div>${versaoHTML()}</div>`;
    desenharLista();
    $('#novo').onclick = escolherTipo;
    $('#importar').onclick = abrirImportar;
    const ligarGraf = () => $$('[data-graf]').forEach(b => b.onclick = () => { modoGraf = b.dataset.graf; $('#grafico').innerHTML = graficoMeses(lista, pags); ligarGraf(); });
    ligarGraf();
    const bImp = $('[data-filtro-imp]'); if (bImp) bImp.onclick = () => { soImp = !soImp; filtro = 'todos'; filtroTipo = 'todos'; telaLista(); };
    $$('[data-filtro]').forEach(b => b.onclick = () => { filtro = b.dataset.filtro; $$('[data-filtro]').forEach(x => x.classList.toggle('on', x === b)); desenharLista(); });
    $('#busca').oninput = e => { busca = e.target.value; desenharLista(); };
    $$('[data-filtro-tipo]').forEach(b => b.onclick = () => { filtroTipo = filtroTipo === b.dataset.filtroTipo ? 'todos' : b.dataset.filtroTipo; $$('[data-filtro-tipo]').forEach(x => { const on = x.dataset.filtroTipo === filtroTipo; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); desenharLista(); });
  }

  function desenharLista() {
    const q = busca.trim().toLowerCase();
    const itens = lista.filter(x => (q ? true : soImp ? x.importado : !x.importado) && (filtro === 'todos' || x.status === filtro) && (filtroTipo === 'todos' || (x.tipo || 'website') === filtroTipo) && (!q || `${x.cliente} ${x.contato} ${x.numero}`.toLowerCase().includes(q)));
    const el = $('#lista');
    if (!lista.length) { el.innerHTML = `<div class="vazio"><h2>Nenhum orçamento ainda</h2><p>Crie o primeiro. Ele já vem preenchido com os seus padrões.</p><p style="margin-top:16px"><button class="btn btn--p" onclick="document.getElementById('novo').click()">${ic('plus')}Novo orçamento</button></p></div>`; return; }
    if (!itens.length) { el.innerHTML = `<div class="vazio">Nada encontrado com esse filtro.<p style="margin-top:12px"><button class="btn btn--sm btn--g" id="limpar-filtros">Limpar filtros</button></p></div>`; $('#limpar-filtros').onclick = () => { filtro = 'todos'; filtroTipo = 'todos'; busca = ''; soImp = false; telaLista(); }; return; }
    el.innerHTML = `<div class="linha-o cab"><span>Cliente</span><span class="col-num">Nº</span><span class="col-status">Status</span><span class="col-valor">Valor</span><span class="col-data">Entrega</span><span class="col-acts">Ações</span></div>` +
      itens.map(x => `<div class="linha-o" data-id="${x.id}">
        <span class="cli"><i class="av t--${esc(x.tipo || 'website')}" aria-hidden="true">${esc(iniciais(x.cliente))}</i><span><b><a class="linha-link" href="#/o/${x.id}">${esc(x.cliente || 'Sem nome')}</a></b><span>${tagTipo(x.tipo)}${x.importado ? `<span class="tag-imp">Importado</span>` : ''}${x.contato ? `<span class="cli-contato"> · ${esc(x.contato)}</span>` : ''}</span></span></span>
        <span class="col-num num">${esc(x.numero || '—')}</span>
        <span class="col-status">${statusHTML(x)}${x.pedidoEm && x.status !== 'aprovado' ? `<small class="pediu">${ic('flag')}${ON ? 'Aguardando pagamento' : 'Pediu aprovação'}</small>` : x.status === 'aprovado' && x.comissao > 0 ? `<small class="com-st${x.comissaoPaga ? ' ok' : ''}" title="Comissão de R$ ${brl(x.comissao)}${x.comissaoPara ? ' para ' + esc(x.comissaoPara) : ''}">${x.comissaoPaga ? ic('check') + 'Comissão paga' : 'Comissão a pagar'}</small>` : `<small class="num" title="${x.dataStatus ? esc(new Date(x.dataStatus).toLocaleString('pt-BR')) : ''}">${x.importado ? fmtData(x.data) : x.dataStatus ? ha(x.dataStatus) : ''}</small>`}</span>
        <span class="col-valor num">R$ ${brl(x.valor, false)}${x.comissao ? `<small title="Comissão${x.comissaoPara ? ' para ' + esc(x.comissaoPara) : ''}">com. R$ ${brl(x.comissao, false)}</small>` : ''}</span>
        <span class="col-data">${x.entrega ? (() => { const n = WD.diasAte(x.entrega); return `<b class="num${n < 0 ? ' atraso' : n <= 7 ? ' perto' : ''}">${fmtData(x.entrega)}</b><small>${faltam(x.entrega)}</small>`; })() : `<small>${x.importado || x.status === 'aprovado' || x.status === 'recusado' ? '—' : 'após aprovar'}</small>`}</span>
        <span class="acts">${x.importado ? `${x.pdf ? `<a class="icone-btn" href="${esc(x.pdf)}" target="_blank" rel="noopener" title="Abrir PDF original" aria-label="Abrir PDF original">${ic('external')}</a>` : ''}` : `
          <button class="icone-btn" title="Enviar no WhatsApp" aria-label="Enviar no WhatsApp" data-acao-l="whats" data-id-l="${x.id}">${ic('whatsapp')}</button>
          <button class="icone-btn" title="Enviar por e-mail" aria-label="Enviar por e-mail" data-acao-l="email" data-id-l="${x.id}">${ic('mail')}</button>
          <button class="icone-btn" title="Baixar PDF" aria-label="Baixar PDF" data-acao-l="pdf" data-id-l="${x.id}">${ic('download')}</button>`}
          <span class="acts-sep" aria-hidden="true"></span>
          <button class="icone-btn" title="Mais ações" aria-label="Mais ações" aria-haspopup="menu" data-mais="${x.id}">${ic('more')}</button></span></div>`).join('');
    $$('[data-acao-l]', el).forEach(b => b.onclick = () => acaoLista(b.dataset.idL, b.dataset.acaoL, b));
    $$('.linha-o[data-id]', el).forEach(r => {
      r.onclick = e => { if (e.target.closest('button,a')) return; location.hash = '#/o/' + r.dataset.id; };
    });
    $$('[data-mais]', el).forEach(b => b.onclick = () => menuMais(b, b.dataset.mais));
  }

  function escolherTipo() {
    dlg.innerHTML = `<div class="dlg"><h2>Novo orçamento</h2><p>Escolha o tipo de projeto. Tudo já vem preenchido com os seus padrões e pode ser alterado.</p>
      <div class="tipos">${Object.entries(WD.TIPOS).map(([k, t]) => `<button class="tipo t--${k}" ${t.ativo ? `data-tipo="${k}"` : 'disabled'}><b><i class="tipo-ponto" aria-hidden="true"></i>${esc(t.nome)}</b><span>${esc(t.desc)}</span></button>`).join('')}</div>
      <div class="acoes"><button class="btn btn--g" data-fechar>Cancelar</button></div></div>`;
    dlg.showModal();
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    $$('[data-tipo]', dlg).forEach(b => b.onclick = async () => {
      dlg.close();
      const o = WD.novoOrcamento(b.dataset.tipo, cfg);
      o.numero = await WD.proximoNumero(todos);
      try { const s = await WD.store.salvar(o); location.hash = '#/o/' + s.id; } catch (e) { erro(e); }
    });
  }

  async function duplicar(id) {
    try {
      const o = await WD.store.obter(id); delete o.id;
      Object.assign(o, { numero: await WD.proximoNumero(todos), status: 'rascunho', escolha: null, data: new Date().toISOString().slice(0, 10), criadoEm: new Date().toISOString(), enviadoEm: null, vistoEm: null, historico: [{ status: 'criado', em: new Date().toISOString(), por: 'voce' }] });
      if (o.interno) delete o.interno.inicio;
      o.cliente = Object.assign({}, o.cliente, { empresa: (o.cliente.empresa || '') + ' (cópia)' });
      const s = await WD.store.salvar(o); toast('Orçamento duplicado'); location.hash = '#/o/' + s.id;
    } catch (e) { erro(e); }
  }
  /* Menu ⋯ da lista: Duplicar e Excluir ficam longe dos botões de uso diário */
  function menuMais(botao, id) {
    document.querySelectorAll('.menu-pdf').forEach(m => m.remove());
    const m = document.createElement('div'); m.className = 'menu-pdf menu-mais'; m.setAttribute('role', 'menu');
    const imp = (lista.find(l => l.id === id) || {}).importado;
    m.innerHTML = (imp ? '' : `<button type="button" role="menuitem" data-m="dup">${ic('copy')}<span>Duplicar<small>Cria um rascunho com o mesmo conteúdo</small></span></button>`) +
      `<button type="button" role="menuitem" data-m="del" class="perigo">${ic('trash')}<span>Excluir<small>Vai para a lixeira, dá para restaurar</small></span></button>`;
    document.body.appendChild(m);
    const r = botao.getBoundingClientRect(); const acima = r.bottom + m.offsetHeight + 12 > innerHeight;
    m.style.top = (acima ? r.top - m.offsetHeight - 6 : r.bottom + 6) + 'px';
    m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
    const fechar = () => { m.remove(); document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', tecla, true); };
    const fora = e => { if (!m.contains(e.target) && !botao.contains(e.target)) fechar(); };
    const tecla = e => { if (e.key === 'Escape') { e.preventDefault(); fechar(); botao.focus(); } };
    setTimeout(() => { document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', tecla, true); });
    m.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; fechar(); b.dataset.m === 'dup' ? duplicar(id) : excluir(id); });
    m.querySelector('button').focus();
  }
  /* Excluir manda para a lixeira; de lá dá para restaurar ou apagar de vez */
  async function excluir(id) {
    const x = lista.find(l => l.id === id); if (!x) return;
    try { await WD.store.excluir(id); } catch (e) { return erro(e); }
    await telaLista();
    toast(`Orçamento ${x.numero || ''} foi para a lixeira`, 'Desfazer', async () => { try { await WD.store.restaurar(id); await telaLista(); toast('Orçamento restaurado'); } catch (e) { erro(e); } }, 8000);
  }

  /* Cliente pediu aprovação pela proposta: você confere e confirma aqui */
  function faixaPedido() {
    const el = $('#faixa-pedido'); if (!el || !atual) return;
    if (ON) { painelFinanceiro(el); return; }
    const ped = atual.escolha && atual.escolha.pedidoEm;
    if (atual.status === 'aprovado') {
      const ap = (atual.escolha && atual.escolha.aprovadoEm) || WD.dataStatus(atual);
      el.innerHTML = `<div class="faixa-pedido faixa-pedido--info"><span class="fp-ic">${ic('check')}</span><div><b>Aprovada${ap ? ' em ' + new Date(ap).toLocaleDateString('pt-BR') : ''}</b><span>O cliente aprovou estes valores e condições. Se mudar algo, avise o cliente antes.</span></div></div>`;
      return;
    }
    if (!ped) { el.innerHTML = ''; return; }
    const c = WD.calcular(atual, atual.escolha);
    el.innerHTML = `<div class="faixa-pedido"><span class="fp-ic">${ic('flag')}</span><div><b>${esc(atual.cliente.contato || atual.cliente.empresa || 'O cliente')} pediu a aprovação em ${new Date(ped).toLocaleDateString('pt-BR')}</b>
      <span>R$ ${brl(c.final, false)}, ${esc(WD.textoForma(c))}${c.mensal ? ` + R$ ${brl(c.mensal, false)}/mês` : ''}. Confirme depois de combinar pelo WhatsApp.</span></div>
      <button class="btn btn--sm btn--p" id="confirmar-ap">${ic('check')}Confirmar aprovação</button></div>`;
    $('#confirmar-ap').onclick = () => {
      atual.status = 'aprovado'; atual.escolha = Object.assign({}, atual.escolha, { aprovadoEm: new Date().toISOString() });
      WD.registrar(atual, 'aprovado', 'voce');
      const s = $('#ed-status'); s.value = 'aprovado'; s.dataset.s = 'aprovado';
      mudou(); faixaPedido(); toast('Proposta aprovada. O prazo começa a contar hoje.');
    };
  }

  /* ---------- Lixeira ---------- */
  async function telaLixeira() {
    marcarNav('lista');
    tela.innerHTML = `<div class="pagina"><p style="color:var(--texto-3)">Carregando…</p></div>`;
    try { await carregarLista(); } catch (e) { return erro(e); }
    tela.innerHTML = `<div class="pagina">
      <div class="cab-pag"><div><p class="sobretitulo"><a href="#/" class="voltar-lista">${ic('back')}Orçamentos</a></p><h1>Lixeira</h1>
        <p class="cab-lead">Orçamentos excluídos ficam aqui até você restaurar ou apagar de vez. O link deles não abre para o cliente.</p></div></div>
      <div class="lista" id="lista-lixeira"></div></div>`;
    const el = $('#lista-lixeira');
    if (!lixeira.length) { el.innerHTML = `<div class="vazio"><h2>A lixeira está vazia</h2><p>Quando você excluir um orçamento, ele aparece aqui.</p></div>`; return; }
    el.innerHTML = `<div class="linha-o linha-lix cab"><span>Cliente</span><span class="col-num">Nº</span><span class="col-status">Status</span><span class="col-valor">Valor</span><span class="col-data">Excluído em</span><span class="col-acts">Ações</span></div>` +
      lixeira.map(x => `<div class="linha-o linha-lix" data-lix="${x.id}">
        <span class="cli"><i class="av t--${esc(x.tipo || 'website')}" aria-hidden="true">${esc(iniciais(x.cliente))}</i><span><b>${esc(x.cliente || 'Sem nome')}</b><span>${tagTipo(x.tipo)}${x.contato ? `<span class="cli-contato"> · ${esc(x.contato)}</span>` : ''}</span></span></span>
        <span class="col-num num">${esc(x.numero || '—')}</span>
        <span class="col-status"><span class="status status--${x.status}">${STATUS[x.status] || x.status}</span></span>
        <span class="col-valor num">R$ ${brl(x.valor, false)}</span>
        <span class="col-data"><b class="num">${new Date(x.excluidoEm).toLocaleDateString('pt-BR')}</b></span>
        <span class="acts"><button class="btn btn--sm btn--g" data-restaurar="${x.id}">${ic('restore')}Restaurar</button>
          <button class="icone-btn perigo" title="Apagar de vez" aria-label="Apagar de vez" data-apagar="${x.id}">${ic('trash')}</button></span></div>`).join('');
    $$('[data-restaurar]', el).forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await WD.store.restaurar(b.dataset.restaurar); toast('Orçamento restaurado'); await telaLixeira(); } catch (e) { b.disabled = false; erro(e); }
    });
    $$('[data-apagar]', el).forEach(b => b.onclick = () => apagarDeVez(lixeira.find(x => x.id === b.dataset.apagar)));
  }
  function apagarDeVez(x) {
    if (!x) return;
    dlg.innerHTML = `<div class="dlg"><h2>Apagar de vez?</h2><p>O orçamento ${esc(x.numero || '')} de <b>${esc(x.cliente || 'Sem nome')}</b> será apagado para sempre. Isso não pode ser desfeito.</p>
      <div class="acoes"><button class="btn btn--g" data-fechar>Cancelar</button><button class="btn btn--apagar" data-ok>${ic('trash')}Apagar de vez</button></div></div>`;
    dlg.showModal();
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    dlg.querySelector('[data-ok]').onclick = async () => {
      dlg.close();
      try { await WD.store.apagarDeVez(x.id); toast('Orçamento apagado'); await telaLixeira(); } catch (e) { erro(e); }
    };
  }

  /* ---------- Editor ---------- */
  let abertasEd = new Set(['cliente']);
  let modoPrev = 'desktop';
  async function telaEditor(id) {
    marcarNav('lista');
    try { atual = await WD.store.obter(id); } catch (e) { return erro(e); }
    if (!atual) { tela.innerHTML = `<div class="pagina"><div class="vazio"><h2>Orçamento não encontrado</h2><p><a href="#/">Voltar para a lista</a></p></div></div>`; return; }
    if (atual.excluidoEm) {
      const idL = atual.id; atual = null;
      tela.innerHTML = `<div class="pagina"><div class="vazio"><h2>Este orçamento está na lixeira</h2><p>Restaure para voltar a editar.</p><p style="margin-top:16px;display:flex;gap:8px;justify-content:center"><a class="btn btn--g" href="#/lixeira">Ver lixeira</a><button class="btn btn--p" id="restaurar-ed">${ic('restore')}Restaurar</button></p></div></div>`;
      $('#restaurar-ed').onclick = async () => { try { await WD.store.restaurar(idL); toast('Orçamento restaurado'); telaEditor(idL); } catch (e) { erro(e); } };
      return;
    }
    if (!todos.length) { try { await carregarLista(); } catch (e) { /* segue */ } }
    sujo = false;
    if (atual.importado) return fichaImportado();
    tela.innerHTML = `<div class="editor" id="editor">
      <section class="form" aria-label="Formulário">
        <div class="form-topo">
          <a class="icone-btn" href="#/" title="Voltar">${ic('back')}</a>
          <div class="tit">${tagTipo(atual.tipo)}<h1 id="ed-tit" class="ed-tit"></h1><span><span class="salvo" id="salvo">Salvo</span><span class="ed-valor num" id="ed-valor"></span></span></div>
          <select id="ed-status" class="sel-status" data-s="${atual.status}" aria-label="Status">${Object.entries(STATUS).map(([k, n]) => `<option value="${k}"${atual.status === k ? ' selected' : ''}>${n}</option>`).join('')}</select>
          <button class="btn btn--sm btn--g alternar-prev" id="ver-prev">${ic('eye')}Ver</button>
          <button class="btn btn--sm btn--p" id="enviar">${ic('send')}Enviar</button>
        </div>
        <div id="faixa-pedido"></div>
        <div id="campos"></div>
      </section>
      <section class="preview" aria-label="Pré-visualização">
        <div class="preview-topo"><span class="rot">Pré-visualização</span>
          <div class="seg"><button data-prev="desktop" class="${modoPrev === 'desktop' ? 'on' : ''}">${ic('monitor')}Computador</button><button data-prev="celular" class="${modoPrev === 'celular' ? 'on' : ''}">${ic('phone')}Celular</button></div>
          <button class="btn btn--sm btn--g" id="pdf">${ic('download')}PDF</button>
          <button class="btn btn--sm btn--g" id="fechar-prev" hidden>${ic('x')}</button>
        </div>
        <div class="palco-prev" id="palco"><iframe id="frame" title="Proposta"></iframe></div>
      </section></div>`;
    const secoes = secoesOrcamento();
    const desenhar = () => {
      $$('#campos details').forEach(d => d.open ? abertasEd.add(d.dataset.sec) : abertasEd.delete(d.dataset.sec));
      const y = $('.form').scrollTop; $('#campos').innerHTML = secoesHTML(secoes, atual, abertasEd); $('.form').scrollTop = y;
    };
    desenhar();
    ligarForm($('#campos'), () => atual, secoes, mudou, desenhar);
    $('#campos').addEventListener('toggle', e => { const d = e.target; if (d.dataset && d.dataset.sec) { d.open ? abertasEd.add(d.dataset.sec) : abertasEd.delete(d.dataset.sec); if (d.open) irPara(d.dataset.sec); } }, true);
    $('#ed-status').onchange = e => {
      const antes = atual.status, depois = e.target.value, nH = (atual.historico || []).length, escAntes = atual.escolha ? Object.assign({}, atual.escolha) : atual.escolha;
      atual.status = depois; e.target.dataset.s = depois; WD.registrar(atual, depois, 'voce');
      if (depois === 'aprovado') atual.escolha = Object.assign({}, atual.escolha, { aprovadoEm: new Date().toISOString() });
      mudou(); faixaPedido();
      toast(`Status: ${STATUS[depois]}`, 'Desfazer', () => {
        if (!atual) return; atual.status = antes; atual.escolha = escAntes; if (Array.isArray(atual.historico)) atual.historico.length = Math.min(atual.historico.length, nH);
        const s = $('#ed-status'); if (s) { s.value = antes; s.dataset.s = antes; } mudou(); faixaPedido(); toast(`Status voltou para ${STATUS[antes]}`);
      }, 7000);
    };
    faixaPedido();
    $('#enviar').onclick = abrirEnvio;
    $('#pdf').onclick = menuPDF;
    $('#ver-prev').onclick = () => { $('#editor').classList.add('ver-prev'); $('#fechar-prev').hidden = false; escalar(); };
    $('#fechar-prev').onclick = () => { $('#editor').classList.remove('ver-prev'); $('#fechar-prev').hidden = true; };
    $$('[data-prev]').forEach(b => b.onclick = () => { modoPrev = b.dataset.prev; $$('[data-prev]').forEach(x => x.classList.toggle('on', x === b)); escalar(); });
    titulo();
    montarPreview();
    window.addEventListener('resize', escalar);
  }
  document.addEventListener('wd-tema', () => { if (atual) atualizarPreview(); });

  /* Seção do formulário → seção da proposta */
  const MAPA_SEC = { cliente: 'capa', capa: 'capa', objetivo: 'objetivo', escopo: 'escopo', etapas: 'processo', valores: 'investimento', incluso: 'incluso', prova: 'portfolio', condicoes: 'condicoes' };
  function irPara(sec) { const f = $('#frame'); const d = f && f.contentDocument; const alvo = d && d.getElementById(MAPA_SEC[sec]); if (alvo) d.defaultView.scrollTo({ top: alvo.offsetTop - 70, behavior: 'smooth' }); }

  function titulo() {
    const t = $('#ed-tit'); if (t) t.textContent = atual.cliente.empresa || 'Novo orçamento';
    const v = $('#ed-valor'); if (v) v.textContent = `${atual.numero || ''} · R$ ${brl(WD.calcular(atual, atual.escolha).final, false)}`;
    const ab = $('#andamento-box'); if (ab) ab.innerHTML = andamentoHTML(atual);
    const cc = $('#comissao-calc');
    if (cc) {
      const it = atual.interno || {}; const pct = Number(it.comissaoPct || 0);
      if (!(pct > 0)) cc.innerHTML = '<span>Sem comissão neste orçamento.</span>';
      else {
        const c0 = WD.calcular(atual, atual.escolha);
        const doCliente = !!(atual.escolha && atual.escolha.pagamento);
        const linhas = c0.formas.map(k => {
          const c = WD.calcular(atual, Object.assign({}, atual.escolha || {}, { pagamento: k }));
          const com = c.final * pct / 100; const on = k === c0.forma;
          return `<div class="com-l${on ? ' on' : ''}"><span>${esc(WD.NOMES_PAG[k])}${on ? (doCliente ? ' <em>escolha do cliente</em>' : ' <em>marcada na proposta</em>') : ''}</span><span class="num">R$ ${brl(c.final)}</span><b class="num">R$ ${brl(com)}</b><span class="num">R$ ${brl(c.final - com)}</span></div>`;
        }).join('');
        const pg = it.comissaoPaga, valorCom = WD.comissao(atual).valor;
        const acerto = atual.status !== 'aprovado' ? '' : pg
          ? `<div class="com-acerto pago"><span>${ic('check')}Comissão paga em <b>${fmtData(pg.em)}</b> · <b class="num">R$ ${brl(pg.valor)}</b></span><button type="button" class="link-btn" id="com-desfazer">Desfazer</button></div>`
          : `<div class="com-acerto"><span>Comissão de <b class="num">R$ ${brl(valorCom)}</b>${it.comissaoPara ? ' para ' + esc(it.comissaoPara) : ''} ainda não paga.</span><button type="button" class="btn btn--sm btn--g" id="com-pagar">${ic('check')}Marcar como paga</button></div>`;
        cc.innerHTML = `<p class="com-t">${pct}% de comissão${it.comissaoPara ? ' para <b>' + esc(it.comissaoPara) + '</b>' : ''}, calculada sobre o que o cliente paga em cada forma de pagamento (sem mensalidades).</p>
          <div class="com-l com-h"><span>Forma</span><span>Cliente paga</span><span>Comissão</span><span>Fica para a Wildner</span></div>${linhas}${acerto}`;
        const bp = $('#com-pagar'); if (bp) bp.onclick = async () => { atual.interno = Object.assign({}, atual.interno, { comissaoPaga: { em: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), valor: Math.round(valorCom * 100) / 100 } }); sujo = true; await salvarAgora(); titulo(); toast('Comissão marcada como paga'); };
        const bd = $('#com-desfazer'); if (bd) bd.onclick = async () => { atual.interno = Object.assign({}, atual.interno); delete atual.interno.comissaoPaga; sujo = true; await salvarAgora(); titulo(); };
      }
    }
  }

  function dataHora(iso) { const d = new Date(iso); return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + (String(iso).length > 10 && !/T12:00:00$/.test(iso) ? ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''); }
  function faltam(iso) { const n = WD.diasAte(iso); return n > 1 ? `faltam ${n} dias` : n === 1 ? 'falta 1 dia' : n === 0 ? 'é hoje' : n === -1 ? 'venceu ontem' : `venceu há ${-n} dias`; }
  function andamentoHTML(o) {
    const h = WD.historico(o);
    const linhas = h.map(e => `<li class="ev ev--${e.status}"><i></i><span><b>${WD.NOMES_STATUS[e.status] || e.status}</b> ${e.por === 'cliente' ? '<em>pelo cliente</em>' : ''}</span><time class="num">${dataHora(e.em)}</time></li>`).join('');
    const cr = (o.status === 'aprovado' || (o.interno && o.interno.inicio)) ? WD.cronograma(o, h) : null;
    let prazo;
    if (cr) prazo = `<div class="crono"><p class="cr-t">Prazo de ${cr.semanas} ${cr.semanas === 1 ? 'semana' : 'semanas'}, a partir de <b>${fmtData(cr.inicio)}</b>${cr.manual ? ' (data definida por você)' : ' (data da aprovação)'}${o.status !== 'aprovado' ? '. Previsão, a proposta ainda não foi aprovada.' : '.'}</p>
      ${cr.etapas.map(e => `<div class="cr-l${e.tipo === 'final' ? ' fim' : ''}"><span>${esc(e.nome || 'Etapa')}</span><span class="num">${fmtData(e.de).replace(/\/\d{4}$/, '')} a ${fmtData(e.ate)}</span></div>`).join('')}
      <div class="cr-l total"><span>Entrega final</span><span class="num"><b>${fmtData(cr.entrega)}</b> · ${faltam(cr.entrega)}</span></div></div>`;
    else prazo = `<p class="cr-t">O cronograma com datas aparece quando a proposta for aprovada: ${WD.semanasTotais(o)} semanas contadas a partir da aprovação. Para simular, preencha o início abaixo.</p>`;
    return `<ol class="tl">${linhas || '<li class="ev"><i></i><span>Sem registros ainda</span></li>'}</ol>${prazo}`;
  }

  function mudou() {
    sujo = true; $('#salvo').textContent = 'Alterações não salvas';
    titulo();
    clearTimeout(timerPrev); timerPrev = setTimeout(atualizarPreview, 250);
    clearTimeout(timerSalvar); timerSalvar = setTimeout(salvarAgora, 1200);
  }
  async function salvarAgora() {
    clearTimeout(timerSalvar);
    if (!sujo || !atual) return;
    const sv = $('#salvo'); if (sv) sv.textContent = 'Salvando…';
    try { const s = await WD.store.salvar(atual); atual.id = s.id; sujo = false; const el = $('#salvo'); if (el) el.textContent = 'Salvo'; }
    catch (e) { erro(e); const el = $('#salvo'); if (el) el.textContent = 'Erro ao salvar'; }
  }
  window.addEventListener('beforeunload', e => { if (sujo) { salvarAgora(); e.preventDefault(); e.returnValue = ''; } });

  function docPreview() {
    const base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><base href="${base}"><meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&family=Playfair+Display:wght@900&display=swap">
      <link rel="stylesheet" href="assets/proposta.css?v=${(document.querySelector('link[href*="admin.css"]').getAttribute('href').split('?v=')[1] || Date.now())}"><style>html{scroll-behavior:auto}#app button,#app label,#app .opcao,#app .extra,#app a:not([href^="#"]){cursor:default}</style></head><body><div id="app"></div></body></html>`;
  }
  function montarPreview() {
    const f = $('#frame');
    f.onload = () => { atualizarPreview(); escalar(); };
    f.srcdoc = docPreview();
  }
  function atualizarPreview() {
    const f = $('#frame'); if (!f) return; const d = f.contentDocument; const app = d && d.getElementById('app'); if (!app) return;
    const y = d.defaultView.scrollY;
    d.documentElement.dataset.tema = WD.tema();
    app.innerHTML = WD.renderProposta(atual, cfg, { semTema: true });
    $$('a[href^="#"]', app).forEach(a => a.addEventListener('click', e => { e.preventDefault(); const t = d.querySelector(a.getAttribute('href')); if (t) d.defaultView.scrollTo({ top: t.offsetTop - 70, behavior: 'smooth' }); }));
    $$('a[target]', app).forEach(a => a.addEventListener('click', e => e.preventDefault()));
    WD.ligarProposta(app, atual, cfg, null);
    // A prévia é só para ver: escolhas, botões e campos não respondem (os links do menu continuam rolando a página)
    if (!app.dataset.soVer) {
      app.dataset.soVer = '1';
      const bloquear = e => { if (e.type === 'click' && e.target.closest('a[href^="#"]')) return; if (e.target.closest('a, button, input, label, select, textarea, .opcao, .extra, [data-aprovar], [data-pagar]')) { e.preventDefault(); e.stopPropagation(); } };
      ['click', 'keydown', 'change'].forEach(t => app.addEventListener(t, ev => { if (t === 'keydown' && ev.key !== ' ' && ev.key !== 'Enter') return; bloquear(ev); }, true));
    }
    d.defaultView.scrollTo(0, y);
  }
  function escalar() {
    const palco = $('#palco'), f = $('#frame'); if (!palco || !f) return;
    const w = modoPrev === 'celular' ? 390 : 1280;
    const k = Math.min(1, (palco.clientWidth - (modoPrev === 'celular' ? 32 : 0)) / w);
    f.style.width = w + 'px'; f.style.height = (palco.clientHeight / k) + 'px';
    f.style.transform = `translateX(-50%) scale(${k})`;
  }

  /* ---------- Envio ---------- */
  function linkCliente() { return location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '') + 'proposta.html?id=' + atual.id; }
  function preencher(t) {
    return String(t || '').replace(/\{contato\}/g, (atual.cliente.contato || '').split(' ')[0] || 'tudo bem').replace(/\{empresa\}/g, atual.cliente.empresa || 'sua empresa').replace(/\{numero\}/g, atual.numero || '').replace(/\{link\}/g, linkCliente());
  }
  function foneCliente() { let n = String(atual.cliente.whatsapp || '').replace(/\D/g, ''); if (n && n.length <= 11) n = '55' + n; return n; }

  async function abrirEnvio(o, canalIni) {
    if (o && o.id) { if (atual !== o) { await salvarAgora(); atual = o; sujo = false; } } else await salvarAgora();
    const m = WD.cfgDoTipo(cfg, atual.tipo).mensagens || WD.CONFIG_PADRAO.mensagens;
    const local = WD.store.modo === 'local';
    const direto = !local && !!WD.store.enviarEmail;
    dlg.innerHTML = `<div class="dlg"><h2>Enviar proposta</h2>
      ${local ? `<p class="aviso-local" style="margin:0"><span class="ponto"></span><span><b>Modo local:</b> o link só abre neste navegador. Envie o PDF até conectar o banco de dados online.</span></p>` : `<p>O cliente abre a proposta pelo link, escolhe a forma de pagamento e aprova. Você acompanha o status aqui.</p>`}
      <div class="link"><input readonly value="${esc(linkCliente())}" id="env-link"><button class="btn btn--g" id="env-copiar">${ic('link')}Copiar</button></div>
      <div class="tabs seg"><button class="on" data-canal="whats">${ic('whats')}WhatsApp</button><button data-canal="email">${ic('mail')}E-mail</button></div>
      <div id="env-whats"><textarea id="env-msg">${esc(preencher(m.whatsapp))}</textarea><p class="dica" style="font-size:12.5px;color:var(--texto-3);margin-top:6px">${atual.cliente.whatsapp ? 'Vai para ' + esc(atual.cliente.whatsapp) : 'Sem WhatsApp do cliente: você escolhe o contato ao abrir.'}</p></div>
      <div id="env-email" hidden><div class="campo" style="margin-bottom:8px"><label for="env-para">Para</label><input type="email" id="env-para" value="${esc(atual.cliente.email || '')}" placeholder="email@cliente.com.br"></div><div class="campo" style="margin-bottom:8px"><label for="env-assunto">Assunto</label><input type="text" id="env-assunto" value="${esc(preencher(m.emailAssunto))}"></div><textarea id="env-corpo" style="min-height:180px">${esc(preencher(m.emailCorpo))}</textarea><p class="dica" style="font-size:12.5px;color:var(--texto-3);margin-top:6px">${direto ? `Sai do seu e-mail ${esc(cfg.empresa.email || 'da empresa')}, com um botão "Ver a proposta". <button type="button" class="link-btn" id="env-mailto">Prefere abrir no seu programa de e-mail?</button>` : 'Abre no seu programa de e-mail.'}</p></div>
      <div class="acoes"><button class="btn btn--g" data-fechar>Fechar</button><button class="btn btn--g" id="env-pdf">${ic('download')}PDF</button><button class="btn btn--p" id="env-ir">${ic('send')}Abrir WhatsApp</button></div></div>`;
    dlg.showModal();
    let canal = 'whats';
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    if (canalIni === 'email') setTimeout(() => { const b = dlg.querySelector('[data-canal="email"]'); if (b) b.click(); });
    $$('[data-canal]', dlg).forEach(b => b.onclick = () => {
      canal = b.dataset.canal; $$('[data-canal]', dlg).forEach(x => x.classList.toggle('on', x === b));
      $('#env-whats').hidden = canal !== 'whats'; $('#env-email').hidden = canal !== 'email';
      $('#env-ir').innerHTML = `${ic('send')}${canal === 'whats' ? 'Abrir WhatsApp' : direto ? 'Enviar e-mail' : 'Abrir e-mail'}`;
    });
    $('#env-copiar').onclick = async () => { try { await navigator.clipboard.writeText(linkCliente()); } catch (e) { $('#env-link').select(); document.execCommand('copy'); } const mudouSt = await marcarEnviado(); toast(mudouSt ? 'Link copiado · proposta marcada como Enviada' : 'Link copiado'); };
    $('#env-pdf').onclick = e => $('#editor') ? menuPDF(e) : WD.menuPDF(e.currentTarget, m => pdfDe(atual, m));
    const abrirMailto = () => { location.href = `mailto:${encodeURIComponent($('#env-para').value.trim())}?subject=${encodeURIComponent($('#env-assunto').value)}&body=${encodeURIComponent($('#env-corpo').value)}`; marcarEnviado(); dlg.close(); };
    const bm = $('#env-mailto'); if (bm) bm.onclick = abrirMailto;
    $('#env-ir').onclick = async () => {
      if (canal === 'whats') { const n = foneCliente(); window.open(`https://wa.me/${n}?text=${encodeURIComponent($('#env-msg').value)}`, '_blank', 'noopener'); marcarEnviado(); dlg.close(); return; }
      if (!direto) return abrirMailto();
      const para = $('#env-para'), bt = $('#env-ir');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para.value.trim())) { para.setCustomValidity('Digite o e-mail do cliente.'); para.reportValidity(); para.oninput = () => para.setCustomValidity(''); return; }
      bt.disabled = true; bt.innerHTML = `${ic('send')}Enviando…`;
      try {
        await WD.store.enviarEmail({ para: para.value.trim(), assunto: $('#env-assunto').value, corpo: $('#env-corpo').value, link: linkCliente() });
        if (!atual.cliente.email) { atual.cliente.email = para.value.trim(); sujo = true; }
        await marcarEnviado(); if (sujo) await salvarAgora();
        dlg.close(); toast(`E-mail enviado para ${para.value.trim()}`, null, null, 4000);
      } catch (e) { bt.disabled = false; bt.innerHTML = `${ic('send')}Enviar e-mail`; toast(e.message || 'Não deu certo. Tente de novo.', null, null, 6000); }
    };
  }
  async function marcarEnviado() {
    if (atual.status !== 'rascunho') return false;
    { atual.status = 'enviado'; atual.enviadoEm = new Date().toISOString(); WD.registrar(atual, 'enviado', 'voce'); const s = $('#ed-status'); if (s) { s.value = 'enviado'; s.dataset.s = 'enviado'; } sujo = true; await salvarAgora(); if (!$('#editor')) telaLista(); return true; }
  }

  /* PDF: imprime a pré-visualização (Salvar como PDF, A4) */
  async function gerarPDF(modo) {
    await salvarAgora();
    const f = $('#frame'); if (!f) return;
    const w = f.contentWindow; const d = f.contentDocument;
    d.title = `Proposta ${atual.numero || ''} - ${atual.cliente.empresa || 'Wildner Design'}${modo === 'pb' ? ' (impressão)' : ''}`;
    const t = document.title; document.title = d.title;
    WD.imprimir(w, modo);
    document.title = t;
  }
  const menuPDF = e => WD.menuPDF(e.currentTarget, gerarPDF);
  /* PDF direto da lista: monta a proposta num quadro escondido e imprime */
  async function pdfDe(o, modo) {
    let f = $('#frame-pdf'); if (f) f.remove();
    f = document.createElement('iframe'); f.id = 'frame-pdf'; f.title = 'PDF';
    f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:900px;border:0';
    document.body.appendChild(f);
    f.onload = async () => {
      const d = f.contentDocument, w = f.contentWindow;
      d.documentElement.dataset.tema = WD.tema();
      d.getElementById('app').innerHTML = WD.renderProposta(o, cfg, { semTema: true });
      WD.ligarProposta(d.getElementById('app'), o, cfg, null);
      try { await d.fonts.ready; } catch (e) { /* segue */ }
      await Promise.all([...d.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
      d.title = `Proposta ${o.numero || ''} - ${(o.cliente && o.cliente.empresa) || 'Wildner Design'}${modo === 'pb' ? ' (impressão)' : ''}`;
      const t = document.title; document.title = d.title;
      WD.imprimir(w, modo);
      document.title = t;
    };
    f.srcdoc = docPreview();
  }
  async function acaoLista(id, tipo, botao) {
    try {
      const o = await WD.store.obter(id); if (!o) return;
      if (tipo === 'pdf') WD.menuPDF(botao, m => pdfDe(o, m));
      else abrirEnvio(o, tipo);
    } catch (e) { erro(e); }
  }

  /* ---------- Configurações ---------- */
  let abertasCfg = new Set(['empresa', 'id-padroes']);
  let modeloCfg = 'website';
  /* Versão em uso: a data da publicação (vem do ?v= dos arquivos) e o ambiente */
  function versaoHTML() {
    const sc = document.querySelector('script[src*="admin.js"]');
    const v = sc && (sc.getAttribute('src').match(/[?&]v=(\d{12})/) || [])[1];
    const quando = v ? `${v.slice(6, 8)}/${v.slice(4, 6)}/${v.slice(0, 4)}, ${v.slice(8, 10)}:${v.slice(10, 12)}` : 'desconhecida';
    const amb = WD.store.modo === 'local' ? 'Modo local' : /nevzjhulmzzwkqbfpcri/.test(WD.SUPABASE_URL || '') ? 'Ambiente de teste' : 'Site oficial';
    const num = `${WD.VERSAO || '4'}-${v ? v.slice(0, 4) : new Date().getFullYear()}`;
    return `<p class="versao"><span class="amb amb--${amb === 'Site oficial' ? 'oficial' : 'teste'}">${amb}</span><b>Versão ${num}</b><span>publicada em ${quando}</span></p>`;
  }
  function telaConfig() {
    marcarNav('config');
    const secoes = secoesConfig(modeloCfg);
    const rascunho = clone(cfg);
    let timer = null;
    tela.innerHTML = `<div class="pagina"><div class="cab-pag"><div><h1>Configurações</h1><p>Padrões que entram em todo orçamento novo. Cada orçamento continua editável.</p>
      <div class="seg seg-modelo" role="tablist" aria-label="Modelo">${Object.entries(WD.TIPOS).filter(([, t]) => t.ativo).map(([k, t]) => `<button role="tab" aria-selected="${modeloCfg === k}" class="${modeloCfg === k ? 'on' : ''}" data-modelo="${k}">${tagTipo(k)}${k === 'website' ? '<small> e dados gerais</small>' : ''}</button>`).join('')}</div></div>
      <div class="acoes"><button class="btn btn--g btn--perigo" id="restaurar">Restaurar padrões</button><span class="salvo" id="cfg-salvo" style="align-self:center">Salvo</span></div></div>
      <div class="cfg"><nav class="cfg-nav" aria-label="Seções das configurações">${secoes.map(s => `<a href="#sec-${s.id}" data-ir="${s.id}">${s.titulo}</a>`).join('')}</nav><div id="cfg-campos"></div></div>${versaoHTML()}</div>`;
    const desenhar = () => { $$('#cfg-campos details').forEach(d => d.open ? abertasCfg.add(d.dataset.sec) : abertasCfg.delete(d.dataset.sec)); $('#cfg-campos').innerHTML = secoesHTML(secoes, rascunho, abertasCfg); };
    desenhar();
    $$('[data-modelo]').forEach(b => b.onclick = () => { if (modeloCfg === b.dataset.modelo) return; clearTimeout(timer); salvar().then(() => { modeloCfg = b.dataset.modelo; telaConfig(); }); });
    $$('[data-ir]').forEach(a => a.onclick = e => { e.preventDefault(); const d = $('#sec-' + a.dataset.ir); d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    const salvar = async () => { try { (rascunho.portfolio || []).forEach(p => { if (!p.id) p.id = novoId(); }); (rascunho.depoimentos || []).forEach(p => { if (!p.id) p.id = novoId(); }); await WD.store.salvarConfig(rascunho); cfg = clone(rascunho); $('#cfg-salvo').textContent = 'Salvo'; } catch (e) { erro(e); } };
    ligarForm($('#cfg-campos'), () => rascunho, secoes, () => { $('#cfg-salvo').textContent = 'Salvando…'; clearTimeout(timer); timer = setTimeout(salvar, 800); }, desenhar);
    $('#restaurar').onclick = async () => {
      if (!confirm('Voltar todas as configurações para o padrão original? Os orçamentos já criados não mudam.')) return;
      Object.keys(rascunho).forEach(k => delete rascunho[k]); Object.assign(rascunho, clone(WD.CONFIG_PADRAO)); await salvar(); desenhar(); toast('Padrões restaurados');
    };
  }

  /* ---------- Orçamentos antigos (importados dos PDFs) ---------- */
  const ST_IMP = ['aprovado', 'recusado', 'semresposta'];
  function fichaImportado() {
    const o = atual, im = o.importado || {};
    const linha = (rot, v) => v ? `<div class="fi-l"><dt>${rot}</dt><dd>${v}</dd></div>` : '';
    tela.innerHTML = `<div class="pagina pagina--estreita">
      <div class="cab-pag"><div><p class="sobretitulo"><a href="#/" class="voltar-lista">${ic('back')}Orçamentos</a></p>
        <h1>${esc(o.cliente.empresa || 'Sem nome')}</h1>
        <p class="cab-lead">${tagTipo(o.tipo)}<span class="tag-imp">Importado</span> Orçamento ${esc(o.numero || '')} de ${fmtData(o.data)}, feito antes deste sistema. Ele fica no histórico e não é enviado para o cliente.</p></div>
        <div class="acoes">${im.pdf ? `<a class="btn btn--p" href="${esc(im.pdf)}" target="_blank" rel="noopener">${ic('external')}Abrir PDF original</a>` : ''}</div></div>
      <section class="painel-num ficha-imp">
        <div class="fi-topo"><label class="fi-st"><span>Status</span><select id="imp-status" class="sel-status" data-s="${o.status}">${ST_IMP.map(k => `<option value="${k}"${o.status === k ? ' selected' : ''}>${STATUS[k]}</option>`).join('')}</select></label>
          <div class="fi-valor"><span>Valor</span><b class="num">R$ ${brl(im.valor || 0, false)}</b></div></div>
        <dl class="fi">
          ${linha('Contato', esc(o.cliente.contato || ''))}
          ${linha('Cidade', esc(im.cidade || ''))}
          ${linha('Serviço', esc(im.servico || ''))}
          ${(im.itens || []).length ? linha('Itens', `<ul class="fi-itens">${im.itens.map(i => `<li><span>${esc(i.nome)}${i.extra ? ` <small>${esc(i.extra)}</small>` : ''}</span><b class="num">${i.valor != null ? 'R$ ' + brl(i.valor, false) : ''}</b></li>`).join('')}</ul>`) : ''}
          ${linha('Prazo', esc(im.prazo || ''))}
          ${linha('Pagamento', esc(im.pagamento || ''))}
          ${linha('Descrição', im.descricao ? `<p class="fi-desc">${esc(im.descricao)}</p>` : '')}
        </dl>
      </section>
      <p class="rodape-lista"><button type="button" class="link-btn perigo" id="imp-excluir">${ic('trash')}Excluir este orçamento</button></p></div>`;
    $('#imp-status').onchange = async e => {
      const s = e.target.value; e.target.dataset.s = s; o.status = s;
      o.historico = (o.historico || []).filter(h => !ST_IMP.includes(h.status)).concat([{ status: s, em: (o.data || '') + 'T12:00:00', por: 'voce' }]);
      try { atual = await WD.store.salvar(o); toast(`Status: ${STATUS[s]}`); } catch (er) { erro(er); }
    };
    $('#imp-excluir').onclick = async () => { const id = o.id; atual = null; location.hash = '#/'; await rotaPronta(); excluir(id); };
  }
  const rotaPronta = () => new Promise(r => setTimeout(r, 400));

  /* Lê o arquivo .json gerado da planilha de conferência e grava os orçamentos.
     Reimportar o mesmo arquivo atualiza (pelo número) em vez de duplicar. */
  function abrirImportar() {
    dlg.innerHTML = `<div class="dlg"><h2>Importar orçamentos antigos</h2>
      <p>Escolha o arquivo <b>.json</b> que eu preparei a partir da planilha de conferência. Eles entram com a marca <b>Importado</b>, não mudam a numeração nova e não aparecem em "Precisa de você".</p>
      <label class="btn btn--g arquivo-imp">${ic('folder')}Escolher arquivo<input type="file" accept=".json,application/json" id="imp-arq" hidden></label>
      <div id="imp-info" aria-live="polite"></div>
      <div class="acoes"><button class="btn btn--g" data-fechar>Cancelar</button><button class="btn btn--p" data-ok disabled>Importar</button></div></div>`;
    dlg.showModal();
    const info = $('#imp-info', dlg), ok = $('[data-ok]', dlg);
    $('[data-fechar]', dlg).onclick = () => dlg.close();
    let itens = [];
    $('#imp-arq', dlg).onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        itens = (Array.isArray(j) ? j : j.orcamentos || []).filter(x => x && x.numero && x.cliente);
        if (!itens.length) throw new Error('vazio');
      } catch (er) { itens = []; ok.disabled = true; info.innerHTML = `<p class="erro-imp">Não consegui ler esse arquivo. Confira se é o .json da importação.</p>`; return; }
      const ja = new Set(todos.filter(x => x.importado).map(x => x.numero));
      const nNovos = itens.filter(x => !ja.has(numImp(x))).length;
      const semSt = itens.filter(x => !ST_IMP.includes(x.status)).length;
      info.innerHTML = `<p><b class="num">${itens.length}</b> orçamentos no arquivo: <b class="num">${nNovos}</b> novos${itens.length - nNovos ? `, <b class="num">${itens.length - nNovos}</b> já importados (serão atualizados)` : ''}.${semSt ? ` ${semSt} sem status marcado entram como "Sem resposta".` : ''}</p>`;
      ok.disabled = false;
    };
    ok.onclick = async () => {
      ok.disabled = true;
      const porNum = new Map(todos.filter(x => x.importado).map(x => [x.numero, x.id]));
      let n = 0, falhas = 0;
      for (const x of itens) {
        try { await WD.store.salvar(montarImportado(x, porNum.get(numImp(x)))); } catch (er) { falhas++; console.error(er); }
        n++; if (n % 5 === 0 || n === itens.length) info.innerHTML = `<p>Gravando ${n} de ${itens.length}…</p><progress max="${itens.length}" value="${n}"></progress>`;
      }
      dlg.close(); soImp = true; await telaLista();
      toast(falhas ? `${itens.length - falhas} importados, ${falhas} com erro` : `${itens.length} orçamentos importados`, null, null, 4000);
    };
  }
  const numImp = x => `${String(x.numero).replace(/\/.*$/, '')}/${String(x.data || '').slice(0, 4) || 'antigo'}`;
  function montarImportado(x, id) {
    const st = ST_IMP.includes(x.status) ? x.status : 'semresposta';
    const em = (x.data || new Date().toISOString().slice(0, 10)) + 'T12:00:00';
    const hist = [{ status: 'criado', em, por: 'voce' }, { status: 'enviado', em, por: 'voce' }];
    hist.push({ status: st, em, por: 'voce' });
    const o = {
      origem: 'importado', numero: numImp(x), tipo: WD.TIPOS[x.tipo] ? x.tipo : 'grafico', status: st,
      data: x.data || '', criadoEm: em, cliente: { empresa: x.cliente || '', contato: x.contato || '' }, historico: hist,
      importado: { valor: Number(x.valor || 0), servico: x.servico || '', descricao: x.descricao || '', itens: x.itens || [], prazo: x.prazo || '', pagamento: x.pagamento || '', cidade: x.cidade || '', pdf: x.pdf || '', arquivo: x.arquivo || '', importadoEm: new Date().toISOString() }
    };
    if (id) o.id = id;
    return o;
  }

  /* ---------- Pagamentos, Clientes e Financeiro ---------- */
  const ON = !!WD.PAGAMENTO_ONLINE;
  const NOMES_PARTE = { entrada: 'Entrada', saldo: 'Saldo', total: 'Total' };
  const NOMES_PG_ST = { pendente: 'Aguardando', pago: 'Pago', vencido: 'Vencido', cancelado: 'Cancelado' };
  const MSG_PAD = {
    pagamento: 'Oi, {contato}! Tudo bem? Vi que você aprovou a proposta {numero}. Para confirmar o projeto e começar o prazo, é só pagar a entrada pelo mesmo link, no Pix, no cartão ou no boleto: {link}',
    saldo: 'Oi, {contato}! Tudo bem? O projeto da {empresa} está pronto! Para eu enviar os arquivos finais, falta só o saldo de {falta}. Você paga pelo mesmo link da proposta: {link}'
  };
  const reais = v => 'R$ ' + brl(v);
  const dataBR = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  /* Status do orçamento com a situação do pagamento, quando houver */
  function statusHTML(x) {
    const sit = x.status === 'aprovado' && x.fin && x.fin.situacao;
    if (sit && sit !== 'aguardando' && WD.NOMES_FIN[sit]) return `<span class="status status--fin-${sit}">${WD.NOMES_FIN[sit]}</span>`;
    return `<span class="status status--${x.status}">${STATUS[x.status] || x.status}</span>`;
  }
  function faltaDe(x) { const f = x.fin || {}; return Math.max(0, Number(f.total || 0) - Number(f.pago || 0)); }
  /* WhatsApp pedindo o pagamento da entrada (tipo 'pagamento') ou do saldo (tipo 'saldo') */
  function linkPagar(x, tipo) {
    let n = String(x.whatsapp || '').replace(/\D/g, ''); if (!n) return '';
    if (n.length <= 11) n = '55' + n;
    const modelo = (cfg.mensagens && cfg.mensagens[tipo]) || MSG_PAD[tipo];
    const txt = modelo.replace(/\{contato\}/g, (x.contato || '').split(' ')[0] || 'tudo bem').replace(/\{empresa\}/g, x.cliente || 'sua empresa').replace(/\{numero\}/g, x.numero || '')
      .replace(/\{falta\}/g, reais(faltaDe(x))).replace(/\{link\}/g, baseLink() + 'proposta.html?id=' + x.id);
    return `https://wa.me/${n}?text=${encodeURIComponent(txt)}`;
  }

  /* Caixa de pagamento no editor: o que foi pago, o que falta e as ações */
  async function painelFinanceiro(el) {
    const o = atual;
    const ped = o.escolha && o.escolha.pedidoEm;
    let pags = [];
    try { pags = await WD.store.listarPagamentos(o.id); } catch (e) { console.warn(e); }
    if (atual !== o) return;
    if (!ped && o.status !== 'aprovado' && !pags.length) { el.innerHTML = ''; return; }
    const R = WD.regrasPagamento(o), fin = o.financeiro || {};
    const pago = pags.filter(p => p.status === 'pago').reduce((t, p) => t + Number(p.valor_base || 0), 0);
    const falta = Math.max(0, R.total - pago);
    const sit = pago <= 0 ? 'aguardando' : falta <= 0.01 ? 'quitado' : fin.situacao === 'pronto' ? 'pronto' : 'entrada';
    /* O aviso do Asaas pode ter chegado depois que este orçamento foi aberto: atualiza antes de salvar por cima */
    if (Math.abs(pago - Number(fin.pago || 0)) > 0.01 || (pago > 0 && o.status !== 'aprovado')) {
      WD.recalcularFinanceiro(o, pags, 'cliente');
      const s = $('#ed-status'); if (s) { s.value = o.status; s.dataset.s = o.status; }
      mudou();
    }
    const titulo = o.status !== 'aprovado' ? `Aprovada pelo cliente em ${dataBR(ped)}, aguardando pagamento` : pago > 0 ? WD.NOMES_FIN[sit] : `Aprovada em ${dataBR((o.escolha || {}).aprovadoEm)}`;
    const sub = o.status !== 'aprovado' ? 'Ele já pode pagar pelo link da proposta. Se pagar por fora, registre o pagamento aqui.'
      : sit === 'quitado' ? 'Tudo recebido.' : sit === 'pronto' ? 'Os arquivos finais saem depois que o saldo cair.'
      : pago > 0 ? `Saldo ${fin.saldoQuando === 'entrega' ? 'combinado para perto da entrega' : 'combinado para logo depois da entrada'}.` : 'Sem pagamento registrado ainda.';
    const x = Object.assign(WD.resumoOrc(o), { fin: { total: R.total, pago } });
    const cob = sit === 'aguardando' ? linkPagar(x, 'pagamento') : sit !== 'quitado' ? linkPagar(x, 'saldo') : '';
    const visiveis = pags.filter(p => p.status !== 'cancelado');
    el.innerHTML = `<section class="fin-box fin-box--${sit}" aria-label="Pagamento">
      <div class="fin-cab"><span class="fp-ic">${ic(sit === 'quitado' ? 'check' : 'wallet')}</span><div><b>${esc(titulo)}</b><span>${esc(sub)}</span></div></div>
      <dl class="fin-nums"><div><dt>Total</dt><dd class="num">${reais(R.total)}</dd></div><div><dt>Recebido</dt><dd class="num">${reais(pago)}</dd></div><div><dt>Falta</dt><dd class="num${falta > 0 ? ' falta' : ''}">${reais(falta)}</dd></div></dl>
      ${visiveis.length ? `<ul class="fin-pags">${visiveis.map(p => `<li><span><b>${NOMES_PARTE[p.parte] || p.parte}</b> · ${WD.NOMES_FORMA[p.forma] || p.forma}${p.parcelas > 1 ? ` em ${p.parcelas}x` : ''}${p.asaas_id ? '' : ' <em>registrado por você</em>'}</span>
        <span class="num">${reais(p.valor)}</span><span class="pg-st pg-st--${p.status}">${NOMES_PG_ST[p.status]}${p.status === 'pago' ? ' ' + dataBR(p.pago_em) : ''}</span>
        ${!p.asaas_id ? `<button type="button" class="icone-btn perigo" title="Apagar este registro" aria-label="Apagar este registro" data-apagar-pg="${p.id}">${ic('trash')}</button>` : '<span></span>'}</li>`).join('')}</ul>` : ''}
      <div class="fin-acoes">
        ${falta > 0.01 ? `<button type="button" class="btn btn--sm btn--g" id="fin-registrar">${ic('plus')}Registrar pagamento</button>` : ''}
        ${sit === 'entrada' ? `<button type="button" class="btn btn--sm btn--g" id="fin-pronto">${ic('flag')}Marcar como pronto</button>` : sit === 'pronto' ? `<button type="button" class="btn btn--sm btn--g" id="fin-pronto">${ic('restore')}Voltar para em andamento</button>` : ''}
        ${cob ? `<a class="btn btn--sm btn--g" href="${esc(cob)}" target="_blank" rel="noopener">${ic('whatsapp')}${sit === 'aguardando' ? 'Cobrar a entrada' : 'Cobrar o saldo'}</a>` : ''}
      </div></section>`;
    const b1 = $('#fin-registrar', el); if (b1) b1.onclick = () => registrarPagamento(pags, falta, pago);
    const b2 = $('#fin-pronto', el); if (b2) b2.onclick = async () => {
      const ia = sit === 'entrada';
      atual.financeiro = Object.assign({}, atual.financeiro, { situacao: ia ? 'pronto' : 'entrada' });
      if (ia) WD.registrar(atual, 'pronto', 'voce');
      mudou(); await salvarAgora(); faixaPedido();
      toast(ia ? 'Marcado como pronto. O cliente vê o aviso do saldo na proposta.' : 'Voltou para em andamento');
    };
    $$('[data-apagar-pg]', el).forEach(b => b.onclick = async () => {
      if (!confirm('Apagar este pagamento registrado por você?')) return;
      try { await WD.store.excluirPagamento(b.dataset.apagarPg); await recalcular(); toast('Registro apagado'); } catch (e) { erro(e); }
    });
  }
  async function recalcular() {
    const pags = await WD.store.listarPagamentos(atual.id);
    WD.recalcularFinanceiro(atual, pags, 'voce');
    const s = $('#ed-status'); if (s) { s.value = atual.status; s.dataset.s = atual.status; }
    mudou(); await salvarAgora(); faixaPedido();
  }
  function registrarPagamento(pags, falta, pago) {
    const R = WD.regrasPagamento(atual);
    const parte = pago > 0 ? 'saldo' : R.temEntrada ? 'entrada' : 'total';
    const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    dlg.innerHTML = `<form class="dlg" method="dialog"><h2>Registrar pagamento</h2><p>Para o que o cliente pagou por fora do link (transferência, dinheiro, outro Pix).</p>
      <div class="dlg-campos">
        <label class="campo m3"><span class="rot">O que foi pago</span><select name="parte">${(pago > 0 ? ['saldo'] : ['entrada', 'total']).map(k => `<option value="${k}"${k === parte ? ' selected' : ''}>${NOMES_PARTE[k]}</option>`).join('')}</select></label>
        <label class="campo m3"><span class="rot">Forma</span><select name="forma"><option value="pix">Pix</option><option value="manual">Transferência ou dinheiro</option><option value="cartao">Cartão</option><option value="boleto">Boleto</option></select></label>
        <label class="campo m3"><span class="rot">Valor recebido</span><div class="prefixo"><span>R$</span><input name="valor" type="text" inputmode="decimal" autocomplete="off" required value="${brl(parte === 'entrada' ? R.entrada : falta)}"></div></label>
        <label class="campo m3"><span class="rot">Data</span><input name="data" type="date" required value="${hoje}" max="${hoje}"></label>
      </div>
      <div class="acoes"><button type="button" class="btn btn--g" data-fechar>Cancelar</button><button class="btn btn--p" data-ok>${ic('check')}Registrar</button></div></form>`;
    dlg.showModal();
    const f = dlg.querySelector('form');
    f.elements.parte.onchange = () => { f.elements.valor.value = brl(f.elements.parte.value === 'entrada' ? R.entrada : falta); };
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    f.onsubmit = async e => {
      e.preventDefault();
      const bruto = String(f.elements.valor.value).trim().replace(/[^\d.,]/g, '');
      const v = Math.round(Number(bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto) * 100) / 100;
      if (!(v > 0)) { f.elements.valor.focus(); return; }
      dlg.close();
      try {
        await WD.store.salvarPagamento({ orcamento_id: atual.id, cliente_id: atual.clienteId || null, parte: f.elements.parte.value, forma: f.elements.forma.value, parcelas: 1, valor: v, valor_base: v, liquido: v, status: 'pago', pago_em: new Date(f.elements.data.value + 'T12:00:00-03:00').toISOString() });
        await recalcular(); toast('Pagamento registrado');
      } catch (er) { erro(er); }
    };
  }

  /* ---------- Clientes (CRM: ficha de cada cliente) ---------- */
  let buscaCli = '';
  async function telaClientes() {
    marcarNav('clientes');
    tela.innerHTML = `<div class="pagina"><p style="color:var(--texto-3)">Carregando…</p></div>`;
    let clis = [], pags = [];
    try { await carregarLista(); [clis, pags] = await Promise.all([WD.store.listarClientes(), WD.store.listarPagamentos()]); } catch (e) { return erro(e); }
    const orcsDe = c => lista.filter(x => !x.importado && (x.clienteId === c.id || (!x.clienteId && norm(x.cliente) && norm(x.cliente) === norm(c.nome))));
    const recebidoDe = c => { const ids = orcsDe(c).map(x => x.id); return pags.filter(p => p.status === 'pago' && (p.cliente_id === c.id || ids.includes(p.orcamento_id))).reduce((t, p) => t + Number(p.valor || 0), 0); };
    const semFicha = [...new Map(lista.filter(x => !x.importado && x.cliente && x.status !== 'rascunho' && !clis.some(c => x.clienteId === c.id || norm(c.nome) === norm(x.cliente))).map(x => [norm(x.cliente), x])).values()];
    tela.innerHTML = `<div class="pagina">
      <div class="cab-pag"><div><h1>Clientes</h1><p>A ficha de cada cliente, com as propostas e o que já pagou.</p></div>
        <div class="acoes">${semFicha.length ? `<button class="btn btn--g" id="cli-importar">${ic('folder')}Criar fichas das propostas <span class="num">(${semFicha.length})</span></button>` : ''}<button class="btn btn--p" id="cli-novo">${ic('plus')}Novo cliente</button></div></div>
      ${clis.length ? `<div class="filtros-linha"><span></span><input class="busca" type="search" id="cli-busca" placeholder="Buscar cliente ou CPF/CNPJ" aria-label="Buscar cliente" value="${esc(buscaCli)}"></div>` : ''}
      <div class="lista" id="cli-lista"></div></div>`;
    const desenhar = () => {
      const q = norm(buscaCli), qd = buscaCli.replace(/\D/g, '');
      const itens = clis.filter(c => !q || norm(`${c.nome} ${c.cidade} ${c.email}`).includes(q) || (qd && String(c.documento || '').includes(qd)));
      const el = $('#cli-lista');
      if (!clis.length) { el.innerHTML = `<div class="vazio"><h2>Nenhum cliente ainda</h2><p>A ficha é criada sozinha quando um cliente paga pela proposta.${semFicha.length ? ' Você também pode criar as fichas a partir das propostas já enviadas.' : ''}</p></div>`; return; }
      if (!itens.length) { el.innerHTML = `<div class="vazio">Nenhum cliente com essa busca.</div>`; return; }
      el.innerHTML = `<div class="linha-c cab"><span>Cliente</span><span>Contato</span><span class="col-n">Propostas</span><span class="col-valor">Recebido</span></div>` + itens.map(c => {
        const os = orcsDe(c), ap = os.filter(x => x.status === 'aprovado').length;
        return `<div class="linha-c" data-cli="${c.id}" tabindex="0" role="button" aria-label="Abrir ficha de ${esc(c.nome)}">
          <span class="cli"><i class="av" aria-hidden="true">${esc(iniciais(c.nome))}</i><span><b>${esc(c.nome)}</b><span>${c.documento ? esc(fmtDoc(c.documento)) : 'Sem CPF/CNPJ'}${c.cidade ? ' · ' + esc(c.cidade) : ''}</span></span></span>
          <span class="col-contato">${c.whatsapp ? `<span>${esc(fone(c.whatsapp))}</span>` : ''}${c.email ? `<span>${esc(c.email)}</span>` : ''}${!c.whatsapp && !c.email ? '<span>—</span>' : ''}</span>
          <span class="col-n num">${os.length}${ap ? `<small>${ap} ${ap === 1 ? 'aprovada' : 'aprovadas'}</small>` : ''}</span>
          <span class="col-valor num">${reais(recebidoDe(c))}</span></div>`;
      }).join('');
      $$('[data-cli]', el).forEach(r => { const abrir = () => fichaCliente(clis.find(c => c.id === r.dataset.cli), orcsDe, pags); r.onclick = abrir; r.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } }; });
    };
    desenhar();
    const bb = $('#cli-busca'); if (bb) bb.oninput = e => { buscaCli = e.target.value; desenhar(); };
    $('#cli-novo').onclick = () => fichaCliente(null, orcsDe, pags);
    const bi = $('#cli-importar'); if (bi) bi.onclick = async () => {
      bi.disabled = true;
      try {
        for (const x of semFicha) {
          const o = await WD.store.obter(x.id); const c = (o && o.cliente) || {};
          const novo = await WD.store.salvarCliente({ nome: c.empresa || x.cliente, email: c.email || null, whatsapp: String(c.whatsapp || '').replace(/\D/g, '') || null, cidade: c.cidade || null, notas: c.contato ? 'Contato: ' + c.contato : null });
          if (o && !o.clienteId) { o.clienteId = novo.id; await WD.store.salvar(o); }
        }
        toast(`${semFicha.length} ${semFicha.length === 1 ? 'ficha criada' : 'fichas criadas'}`); telaClientes();
      } catch (e) { bi.disabled = false; erro(e); }
    };
  }
  function fmtDoc(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    return d;
  }
  function fichaCliente(c, orcsDe, pags) {
    const novo = !c; c = c || { nome: '', documento: '', email: '', whatsapp: '', cidade: '', notas: '' };
    const os = novo ? [] : orcsDe(c);
    const pagosCli = novo ? [] : pags.filter(p => p.status === 'pago' && (p.cliente_id === c.id || os.some(x => x.id === p.orcamento_id)));
    dlg.innerHTML = `<form class="dlg dlg--ficha" method="dialog"><h2>${novo ? 'Novo cliente' : esc(c.nome)}</h2>
      <div class="dlg-campos">
        <label class="campo"><span class="rot">Nome ou razão social</span><input type="text" name="nome" required value="${esc(c.nome)}"></label>
        <label class="campo m3"><span class="rot">CPF ou CNPJ</span><input type="text" name="documento" inputmode="numeric" value="${esc(fmtDoc(c.documento))}"></label>
        <label class="campo m3"><span class="rot">Cidade</span><input type="text" name="cidade" value="${esc(c.cidade || '')}"></label>
        <label class="campo m3"><span class="rot">WhatsApp</span><input type="text" name="whatsapp" inputmode="tel" value="${esc(fone(c.whatsapp))}"></label>
        <label class="campo m3"><span class="rot">E-mail</span><input name="email" type="email" value="${esc(c.email || '')}"></label>
        <label class="campo"><span class="rot">Anotações</span><textarea name="notas" rows="3" placeholder="Como chegou, preferências, datas importantes…">${esc(c.notas || '')}</textarea></label>
      </div>
      ${novo ? '' : `<div class="ficha-hist"><h3>Propostas</h3>${os.length ? `<ul>${os.map(x => `<li><a href="#/o/${x.id}" data-ir-orc>${esc(x.numero || 'Sem número')} · ${WD.nomeTipo(x.tipo)}</a>${statusHTML(x)}<span class="num">${reais(x.valor)}</span></li>`).join('')}</ul>` : '<p>Nenhuma proposta ligada a este cliente.</p>'}
        ${pagosCli.length ? `<h3>Pagamentos</h3><ul>${pagosCli.map(p => `<li><span>${dataBR(p.pago_em)} · ${NOMES_PARTE[p.parte] || p.parte} · ${WD.NOMES_FORMA[p.forma] || p.forma}</span><span class="num">${reais(p.valor)}</span></li>`).join('')}</ul>` : ''}</div>`}
      <div class="acoes">${novo || os.length ? '' : `<button type="button" class="btn btn--g btn--perigo" data-excluir style="margin-right:auto">${ic('trash')}Excluir</button>`}<button type="button" class="btn btn--g" data-fechar>Cancelar</button><button class="btn btn--p">${ic('check')}Salvar</button></div></form>`;
    dlg.showModal();
    const f = dlg.querySelector('form');
    f.elements.whatsapp.oninput = e => { e.target.value = fone(e.target.value); };
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    $$('[data-ir-orc]', dlg).forEach(a => a.onclick = () => dlg.close());
    const bx = dlg.querySelector('[data-excluir]'); if (bx) bx.onclick = async () => { if (!confirm(`Excluir a ficha de ${c.nome}?`)) return; dlg.close(); try { await WD.store.excluirCliente(c.id); toast('Ficha excluída'); telaClientes(); } catch (e) { erro(e); } };
    f.onsubmit = async e => {
      e.preventDefault();
      const nome = f.elements.nome.value.trim(); if (!nome) { f.elements.nome.focus(); return; }
      const doc = f.elements.documento.value.replace(/\D/g, '');
      if (doc && doc.length !== 11 && doc.length !== 14) { f.elements.documento.setCustomValidity('CPF tem 11 números e CNPJ tem 14.'); f.elements.documento.reportValidity(); f.elements.documento.oninput = () => f.elements.documento.setCustomValidity(''); return; }
      dlg.close();
      try {
        await WD.store.salvarCliente(Object.assign({}, novo ? {} : c, { nome, documento: doc || null, cidade: f.elements.cidade.value.trim() || null, whatsapp: f.elements.whatsapp.value.replace(/\D/g, '') || null, email: f.elements.email.value.trim() || null, notas: f.elements.notas.value.trim() || null }));
        toast(novo ? 'Cliente cadastrado' : 'Ficha salva'); telaClientes();
      } catch (er) { erro(er); }
    };
  }

  /* ---------- Financeiro: o que entrou e o que falta receber ---------- */
  let filtroFin = 'pago', filtroCom = 'apagar';
  async function telaFinanceiro() {
    marcarNav('financeiro');
    tela.innerHTML = `<div class="pagina"><p style="color:var(--texto-3)">Carregando…</p></div>`;
    let pags = [];
    try { await carregarLista(); pags = await WD.store.listarPagamentos(); } catch (e) { return erro(e); }
    const orcDe = id => todos.find(x => x.id === id) || {};
    const agora = new Date(Date.now() - 3 * 3600e3), mesAt = agora.toISOString().slice(0, 7), anoAt = mesAt.slice(0, 4);
    const brt = iso => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString();
    const pagos = pags.filter(p => p.status === 'pago' && p.pago_em);
    const soma = (arr, k) => arr.reduce((t, p) => t + Number(p[k] == null ? p.valor : p[k] || 0), 0);
    const doMes = pagos.filter(p => brt(p.pago_em).slice(0, 7) === mesAt), doAno = pagos.filter(p => brt(p.pago_em).slice(0, 4) === anoAt);
    const aReceber = lista.filter(x => x.status === 'aprovado' && x.fin && Number(x.fin.pago) > 0 && faltaDe(x) > 0.01).sort((a, b) => (a.fin.situacao === 'pronto' ? -1 : 0) - (b.fin.situacao === 'pronto' ? -1 : 0));
    const semPagar = lista.filter(x => x.pedidoEm && x.status !== 'aprovado' && x.status !== 'recusado');
    const pendentes = pags.filter(p => p.status === 'pendente');
    const comTodas = lista.filter(x => x.status === 'aprovado' && !x.importado && x.comissao > 0);
    const comPagar = comTodas.filter(x => !x.comissaoPaga);
    const comPagas = comTodas.filter(x => x.comissaoPaga).sort((a, b) => String(b.comissaoPaga.em).localeCompare(String(a.comissaoPaga.em)));
    if (!comPagar.length && comPagas.length) filtroCom = 'pagas';
    const valorPago = x => Number(x.comissaoPaga.valor != null ? x.comissaoPaga.valor : x.comissao);
    const pagasAno = comPagas.filter(x => String(x.comissaoPaga.em).slice(0, 4) === anoAt);
    const nomeMes = agora.toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' });
    tela.innerHTML = `<div class="pagina">
      <div class="cab-pag"><div><h1>Financeiro</h1><p>Entradas dos projetos: o que já caiu e o que ainda falta receber.</p></div>
        <div class="acoes"><button class="btn btn--g" id="fin-csv"${pags.length ? '' : ' disabled'}>${ic('download')}Exportar planilha</button></div></div>
      <section class="painel-num" aria-label="Resumo"><div class="nums">
        <div class="met met--verde"><span>Recebido em ${nomeMes}</span><b class="num">R$ ${brl(soma(doMes), false)}</b><small>${doMes.length} ${doMes.length === 1 ? 'pagamento' : 'pagamentos'} · R$ ${brl(soma(doMes, 'liquido'), false)} líquido</small></div>
        <div class="met"><span>Recebido em ${anoAt}</span><b class="num">R$ ${brl(soma(doAno), false)}</b><small>R$ ${brl(soma(doAno) - soma(doAno, 'liquido'), false)} em taxas</small></div>
        <div class="met"><span>Saldos a receber</span><b class="num">R$ ${brl(aReceber.reduce((t, x) => t + faltaDe(x), 0), false)}</b><small>${aReceber.length} ${aReceber.length === 1 ? 'projeto em andamento' : 'projetos em andamento'}</small></div>
        <div class="met met--neutro"><span>Aprovadas sem pagar</span><b class="num">R$ ${brl(semPagar.reduce((t, x) => t + Number(x.valor || 0), 0), false)}</b><small>${semPagar.length} ${semPagar.length === 1 ? 'proposta' : 'propostas'}</small></div>
      </div></section>
      ${aReceber.length || semPagar.length ? `<section class="painel-num fin-receber" aria-label="A receber"><h2 class="pn-t">A receber</h2><ul>
        ${semPagar.map(x => { const cob = linkPagar(x, 'pagamento'); return `<li><a href="#/o/${x.id}"><b>${esc(x.cliente || 'Sem nome')}</b><span>${esc(x.numero || '')} · aprovou ${ha(x.pedidoEm)}, falta a entrada</span></a><span class="status status--visualizado">Aguardando pagamento</span><span class="num">${reais(x.valor)}</span>${cob ? `<a class="btn btn--sm btn--g" href="${esc(cob)}" target="_blank" rel="noopener">${ic('whatsapp')}Cobrar</a>` : '<span></span>'}</li>`; }).join('')}
        ${aReceber.map(x => { const cob = linkPagar(x, 'saldo'); return `<li><a href="#/o/${x.id}"><b>${esc(x.cliente || 'Sem nome')}</b><span>${esc(x.numero || '')} · saldo ${x.fin.saldoQuando === 'entrega' ? 'perto da entrega' : 'logo após a entrada'}${x.entrega ? `, entrega ${fmtData(x.entrega)}` : ''}</span></a>${statusHTML(x)}<span class="num">${reais(faltaDe(x))}</span>${cob ? `<a class="btn btn--sm btn--g" href="${esc(cob)}" target="_blank" rel="noopener">${ic('whatsapp')}Cobrar</a>` : '<span></span>'}</li>`; }).join('')}
      </ul></section>` : ''}
      ${comTodas.length ? `<section class="painel-num fin-receber fin-com" aria-label="Comissões"><div class="pn-cab"><h2 class="pn-t">Comissões</h2>
        <div class="filtros">${[['apagar', 'A pagar', comPagar.length, comPagar.reduce((t, x) => t + x.comissao, 0)], ['pagas', 'Pagas', comPagas.length, pagasAno.reduce((t, x) => t + valorPago(x), 0)]].map(([k, n, q]) => `<button type="button" class="chip${filtroCom === k ? ' on' : ''}" data-fcom="${k}">${n}<span class="num">${q}</span></button>`).join('')}</div></div>
        <p class="fin-com-tot">${filtroCom === 'apagar' ? (comPagar.length ? `Falta pagar <b class="num">R$ ${brl(comPagar.reduce((t, x) => t + x.comissao, 0))}</b>` : 'Nenhuma comissão pendente.') : `Pago em ${anoAt}: <b class="num">R$ ${brl(pagasAno.reduce((t, x) => t + valorPago(x), 0))}</b>`}</p>
        <ul>${(filtroCom === 'apagar' ? comPagar : comPagas).map(x => filtroCom === 'apagar'
          ? `<li><a href="#/o/${x.id}"><b>${esc(x.comissaoPara || 'Parceiro')}</b><span>${esc(x.cliente || 'Sem nome')} · ${esc(x.numero || '')}${x.fin ? ` · ${WD.NOMES_FIN[x.fin.situacao] || ''}` : ''}</span></a><span></span><span class="num">${reais(x.comissao)}</span><button type="button" class="btn btn--sm btn--g" data-compaga="${x.id}">${ic('check')}Marcar como paga</button></li>`
          : `<li><a href="#/o/${x.id}"><b>${esc(x.comissaoPara || 'Parceiro')}</b><span>${esc(x.cliente || 'Sem nome')} · ${esc(x.numero || '')} · paga em ${fmtData(x.comissaoPaga.em)}</span></a><span></span><span class="num">${reais(valorPago(x))}</span><button type="button" class="btn btn--sm btn--g" data-comdesfaz="${x.id}">Desfazer</button></li>`).join('')}</ul>
      </section>` : ''}
      <div class="filtros-linha"><div class="filtros">${[['pago', 'Recebidos', pagos.length], ['pendente', 'Aguardando', pendentes.length], ['todos', 'Todos', pags.length]].map(([k, n, q]) => `<button class="chip${filtroFin === k ? ' on' : ''}" data-ffin="${k}">${n}<span class="num">${q}</span></button>`).join('')}</div></div>
      <div class="lista" id="fin-lista"></div></div>`;
    const desenhar = () => {
      const itens = pags.filter(p => filtroFin === 'todos' ? true : filtroFin === 'pendente' ? p.status === 'pendente' || p.status === 'vencido' : p.status === 'pago')
        .sort((a, b) => String(b.pago_em || b.criado_em).localeCompare(String(a.pago_em || a.criado_em)));
      const el = $('#fin-lista');
      if (!itens.length) { el.innerHTML = `<div class="vazio"><h2>${pags.length ? 'Nada aqui' : 'Nenhum pagamento ainda'}</h2><p>${pags.length ? 'Nenhum pagamento com esse filtro.' : 'Quando um cliente pagar pela proposta, ou você registrar um pagamento, ele aparece aqui.'}</p></div>`; return; }
      el.innerHTML = `<div class="linha-f cab"><span>Data</span><span>Cliente</span><span>Pagamento</span><span class="col-valor">Valor</span><span class="col-valor">Líquido</span><span>Status</span></div>` + itens.map(p => {
        const x = orcDe(p.orcamento_id);
        return `<a class="linha-f" href="#/o/${p.orcamento_id}"><span class="num">${dataBR(p.pago_em || p.criado_em)}</span>
          <span class="cli-f"><b>${esc(x.cliente || 'Proposta removida')}</b><small class="num">${esc(x.numero || '')}</small></span>
          <span>${NOMES_PARTE[p.parte] || p.parte} · ${WD.NOMES_FORMA[p.forma] || p.forma}${p.parcelas > 1 ? ` ${p.parcelas}x` : ''}</span>
          <span class="col-valor num">${reais(p.valor)}</span><span class="col-valor num">${p.status === 'pago' && p.liquido != null ? reais(p.liquido) : '—'}</span>
          <span><span class="pg-st pg-st--${p.status}">${NOMES_PG_ST[p.status] || p.status}</span></span></a>`;
      }).join('');
    };
    desenhar();
    $$('[data-fcom]').forEach(b => b.onclick = () => { filtroCom = b.dataset.fcom; telaFinanceiro(); });
    $$('[data-comdesfaz]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { const o = await WD.store.obter(b.dataset.comdesfaz); if (!o) return; o.interno = Object.assign({}, o.interno); delete o.interno.comissaoPaga; await WD.store.salvar(o); toast('Comissão voltou para A pagar'); telaFinanceiro(); }
      catch (e) { b.disabled = false; erro(e); }
    });
    $$('[data-compaga]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        const o = await WD.store.obter(b.dataset.compaga); if (!o) return;
        const x = lista.find(z => z.id === o.id);
        o.interno = Object.assign({}, o.interno, { comissaoPaga: { em: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), valor: Math.round(((x && x.comissao) || WD.comissao(o).valor) * 100) / 100 } });
        await WD.store.salvar(o); toast('Comissão marcada como paga'); telaFinanceiro();
      } catch (e) { b.disabled = false; erro(e); }
    });
    $$('[data-ffin]').forEach(b => b.onclick = () => { filtroFin = b.dataset.ffin; $$('[data-ffin]').forEach(z => z.classList.toggle('on', z === b)); desenhar(); });
    $('#fin-csv').onclick = () => {
      const num = v => v == null || v === '' ? '' : Number(v).toFixed(2).replace('.', ',');
      const cel = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      const linhas = [['Data', 'Cliente', 'Proposta', 'Parte', 'Forma', 'Parcelas', 'Valor', 'Taxa', 'Líquido', 'Status']].concat(
        pags.slice().sort((a, b) => String(a.pago_em || a.criado_em).localeCompare(String(b.pago_em || b.criado_em))).map(p => { const x = orcDe(p.orcamento_id); return [dataBR(p.pago_em || p.criado_em), x.cliente || '', x.numero || '', NOMES_PARTE[p.parte] || p.parte, WD.NOMES_FORMA[p.forma] || p.forma, p.parcelas, num(p.valor), num(p.taxa), num(p.liquido), NOMES_PG_ST[p.status] || p.status]; }));
      const csv = '﻿' + linhas.map(l => l.map(cel).join(';')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `financeiro-${mesAt}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
  }

  /* ---------- Pipeline de prospecção e vendas ---------- */
  const ETAPAS = [
    ['abordar', 'A enviar', 'Prévia e mensagem prontas, esperando você enviar'],
    ['abordado', 'Abordado', 'Mensagem enviada, esperando resposta'],
    ['followup', 'Follow-up feito', 'Lembrete enviado. Sem resposta em 7 dias, sai do pipeline'],
    ['conversa', 'Em conversa', 'Respondeu. Eu faço o briefing'],
    ['orcar', 'Fazer orçamento', 'Briefing pronto: sua vez'],
    ['orcamento', 'Orçamento enviado', 'Esperando o cliente decidir'],
    ['fechado', 'Fechado', 'Aprovou a proposta'],
    ['perdido', 'Perdido', 'Não quis ou não respondeu']
  ];
  const NOME_ETAPA = Object.fromEntries(ETAPAS.map(([k, n]) => [k, n]));
  const CAMPOS_BRIEF = [
    ['negocio', 'O negócio'], ['dores', 'Dores e problemas hoje'], ['objetivo', 'Objetivo'], ['publico', 'Público'],
    ['precisa', 'O que precisa'], ['conteudo', 'Textos, fotos e marca'], ['referencias', 'Referências'],
    ['prazo', 'Prazo'], ['verba', 'Verba'], ['decisor', 'Quem decide'], ['obs', 'Outras observações']
  ];
  const NOME_HIST = { abordagem: 'Abordagem', resposta: 'Resposta', followup: 'Follow-up', briefing: 'Briefing', nota: 'Anotação', etapa: 'Etapa', orcamento: 'Orçamento', claude: 'Claude', whatsapp: 'WhatsApp' };
  const POR = { voce: 'você', cliente: 'cliente', claude: 'Claude', marcus: 'você, no app' };
  let leads = [], filtroLeva = 'todas', buscaLead = '', verPerdidos = false;
  const agora = () => new Date().toISOString();
  function hist(l, tipo, texto, por) { l.historico = (l.historico || []).concat([{ em: agora(), tipo, texto, por: por || 'voce' }]); }
  /* A etapa acompanha o orçamento ligado ao lead: enviado → Orçamento enviado; aprovado → Fechado; recusado → Perdido */
  async function sincronizarLeads() {
    const mudou = [];
    leads.forEach(l => {
      if (!l.orcamento_id) return;
      const o = todos.find(x => x.id === l.orcamento_id); if (!o) return;
      const alvo = o.status === 'aprovado' ? 'fechado' : o.status === 'recusado' ? 'perdido' : ['enviado', 'visualizado', 'semresposta'].includes(o.status) ? 'orcamento' : null;
      if (!alvo || alvo === l.etapa || (alvo === 'orcamento' && ['fechado', 'perdido'].includes(l.etapa))) return;
      hist(l, 'etapa', `${NOME_ETAPA[alvo]} (proposta ${o.numero || ''})`, 'voce');
      l.etapa = alvo; l.proximo = alvo === 'orcamento' ? 'Esperando o cliente decidir' : alvo === 'fechado' ? 'Projeto fechado' : 'Cliente recusou a proposta';
      if (alvo === 'perdido') l.motivo_perda = l.motivo_perda || 'Recusou a proposta';
      mudou.push(l);
    });
    for (const l of mudou) { try { Object.assign(l, await WD.store.salvarLead(l)); } catch (e) { console.warn('Lead', e); } }
  }
  function linkWhats(n, txt) { n = String(n || '').replace(/\D/g, ''); if (!n) return ''; if (n.length <= 11) n = '55' + n; return `https://wa.me/${n}${txt ? '?text=' + encodeURIComponent(txt) : ''}`; }
  function linhaTempo(l) {
    if (l.etapa === 'abordado') { const d = diasDesde(l.abordado_em); return l.followups ? `Abordado ${ha(l.abordado_em)} · follow-up no rascunho` : `Abordado ${ha(l.abordado_em)}${d >= 4 ? ' · sem resposta' : ''}`; }
    if (l.etapa === 'followup') { const d = diasDesde(l.followup_em); return `Follow-up ${ha(l.followup_em)}${d >= 7 ? ' · sai na próxima passada' : ` · sai em ${7 - d} dia${7 - d === 1 ? '' : 's'}`}`; }
    if (l.etapa === 'perdido') return l.motivo_perda || ha(l.atualizado_em);
    if (l.etapa === 'conversa') return `Respondeu ${ha(l.respondeu_em)}`;
    if (l.etapa === 'orcar') return `Briefing ${ha(l.briefing_em || l.atualizado_em)}`;
    return ha(l.atualizado_em);
  }

  async function telaPipeline() {
    marcarNav('pipeline');
    tela.innerHTML = `<div class="pagina"><p style="color:var(--texto-3)">Carregando…</p></div>`;
    try { await carregarLista(); leads = await WD.store.listarLeads(); await sincronizarLeads(); } catch (e) { return erro(e); }
    const levas = [...new Set(leads.map(l => l.leva).filter(Boolean))].sort((a, b) => {
      const d = s => { const m = String(s).match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + m[2] + m[1] : ''; }; return d(b).localeCompare(d(a));
    });
    if (filtroLeva !== 'todas' && !levas.includes(filtroLeva)) filtroLeva = 'todas';
    const ativos = leads.filter(l => !['fechado', 'perdido'].includes(l.etapa));
    const suaVez = leads.filter(l => l.etapa === 'orcar' || l.etapa === 'abordar' || (l.rascunho && !['fechado', 'perdido'].includes(l.etapa))).sort((a, b) => (a.etapa === 'orcar' ? 0 : a.rascunho ? 1 : 2) - (b.etapa === 'orcar' ? 0 : b.rascunho ? 1 : 2));
    const fechados = leads.filter(l => l.etapa === 'fechado').length, responderam = leads.filter(l => l.respondeu_em).length, abordados = leads.filter(l => l.abordado_em).length;
    tela.innerHTML = `<div class="pagina pagina--larga">
      <div class="cab-pag"><div><h1>Pipeline</h1><p>Todas as empresas abordadas, de todas as levas, da primeira mensagem ao fechamento.</p></div>
        <div class="acoes"><button class="btn btn--p" id="lead-novo">${ic('plus')}Novo lead</button></div></div>
      <dl class="pl-nums">
        <div><dt>Em andamento</dt><dd class="num">${ativos.length}</dd></div>
        <div><dt>Abordados</dt><dd class="num">${abordados}</dd></div>
        <div><dt>Responderam</dt><dd class="num">${responderam}<small>${abordados ? Math.round(responderam / abordados * 100) : 0}%</small></dd></div>
        <div><dt>Fechados</dt><dd class="num">${fechados}</dd></div>
      </dl>
      ${suaVez.length ? `<section class="pendencias" aria-label="Sua vez no pipeline"><h2 class="pn-t">Sua vez <span class="num">${suaVez.length}</span></h2><ul>${suaVez.slice(0, 6).map(l => `<li class="pd"><button type="button" class="pd-cli" data-lead="${l.id}"><i class="av" aria-hidden="true">${esc(iniciais(l.empresa))}</i><span><b>${esc(l.empresa)}</b><span>${esc(l.etapa === 'orcar' ? 'Briefing pronto: montar o orçamento' : l.rascunho ? (l.etapa === 'abordar' ? 'Abordagem pronta: enviar no WhatsApp' : 'Resposta de WhatsApp pronta para enviar') : 'Prévia pronta: revisar e enviar a abordagem')}</span></span></button>
        <button type="button" class="btn btn--sm ${l.etapa === 'orcar' ? 'btn--p' : 'btn--g'}" data-lead="${l.id}">${l.etapa === 'orcar' ? ic('file') + 'Ver briefing' : l.rascunho ? ic('whatsapp') + (l.etapa === 'abordar' ? 'Enviar' : 'Responder') : 'Abrir'}</button></li>`).join('')}</ul></section>` : ''}
      <div class="filtros-linha"><select id="pl-leva" aria-label="Leva"><option value="todas">Todas as levas</option>${levas.map(v => `<option${v === filtroLeva ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <input class="busca" type="search" id="pl-busca" placeholder="Buscar empresa, cidade ou e-mail" aria-label="Buscar lead" value="${esc(buscaLead)}">
        <label class="pl-perdidos"><input type="checkbox" id="pl-perdidos"${verPerdidos ? ' checked' : ''}> Mostrar encerrados <span class="num">${leads.filter(l => l.etapa === 'perdido').length}</span></label></div>
      <div class="quadro" id="quadro"></div></div>`;
    const desenhar = () => {
      const q = norm(buscaLead);
      const vis = leads.filter(l => (filtroLeva === 'todas' || l.leva === filtroLeva) && (!q || norm(`${l.empresa} ${l.cidade} ${l.email} ${l.segmento} ${l.contato}`).includes(q)));
      const el = $('#quadro');
      if (!leads.length) { el.innerHTML = `<div class="vazio"><h2>Nenhum lead ainda</h2><p>As empresas de cada leva aparecem aqui assim que a prévia e a mensagem ficam prontas.</p></div>`; return; }
      el.innerHTML = ETAPAS.filter(([k]) => k !== 'perdido' || verPerdidos || q).map(([k, nome, desc]) => {
        const col = vis.filter(l => l.etapa === k);
        return `<section class="coluna coluna--${k}" data-coluna="${k}" aria-label="${esc(nome)}"><header><h2>${esc(nome)} <span class="num">${col.length}</span></h2><p>${esc(desc)}</p></header>
          <div class="cards">${col.map(l => `<article class="card-lead${l.etapa === 'orcar' ? ' card-lead--vez' : ''}" draggable="true" data-lead="${l.id}" tabindex="0" role="button" aria-label="Abrir ${esc(l.empresa)}">
            <b>${esc(l.empresa)}</b>
            <span class="cl-meta">${esc([l.cidade, l.segmento].filter(Boolean).join(' · ') || '—')}</span>
            ${l.resumo && ['conversa', 'orcar', 'orcamento'].includes(l.etapa) ? `<span class="cl-resumo">${esc(l.resumo)}</span>` : ''}
            <span class="cl-pe"><span>${esc(linhaTempo(l))}</span>${l.nota ? `<span class="cl-nota" title="Nota no Google">★ ${String(l.nota).replace('.', ',')}</span>` : ''}${l.canal === 'whatsapp' ? `<svg class="i" aria-label="WhatsApp"><use href="#i-whatsapp"/></svg>` : ''}</span>
          </article>`).join('') || '<p class="coluna-vazia">Nenhum</p>'}</div></section>`;
      }).join('');
      $$('[data-lead]', el).forEach(c => { const abrir = () => fichaLead(leads.find(l => l.id === c.dataset.lead)); c.onclick = abrir; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } }; c.ondragstart = e => { e.dataTransfer.setData('text/plain', c.dataset.lead); c.classList.add('arrastando'); }; c.ondragend = () => c.classList.remove('arrastando'); });
      $$('[data-coluna]', el).forEach(col => {
        col.ondragover = e => { e.preventDefault(); col.classList.add('soltar'); };
        col.ondragleave = () => col.classList.remove('soltar');
        col.ondrop = async e => { e.preventDefault(); col.classList.remove('soltar'); const l = leads.find(x => x.id === e.dataTransfer.getData('text/plain')); if (l && l.etapa !== col.dataset.coluna) await moverLead(l, col.dataset.coluna); };
      });
    };
    desenhar();
    $$('.pendencias [data-lead]').forEach(b => b.onclick = () => fichaLead(leads.find(l => l.id === b.dataset.lead)));
    $('#pl-leva').onchange = e => { filtroLeva = e.target.value; desenhar(); };
    $('#pl-busca').oninput = e => { buscaLead = e.target.value; desenhar(); };
    $('#pl-perdidos').onchange = e => { verPerdidos = e.target.checked; desenhar(); };
    $('#lead-novo').onclick = () => fichaLead(null);
  }
  async function moverLead(l, etapa, motivo) {
    const antes = l.etapa;
    l.etapa = etapa;
    if (etapa === 'abordado' && !l.abordado_em) l.abordado_em = agora();
    if (etapa === 'followup' && !l.followup_em) { l.followup_em = agora(); l.followups = Math.max(1, l.followups || 0); }
    if (etapa === 'conversa' && !l.respondeu_em) l.respondeu_em = agora();
    if (etapa === 'perdido' && motivo) l.motivo_perda = motivo;
    hist(l, 'etapa', `De ${NOME_ETAPA[antes]} para ${NOME_ETAPA[etapa]}${motivo ? ': ' + motivo : ''}`);
    try { Object.assign(l, await WD.store.salvarLead(l)); toast(`${l.empresa}: ${NOME_ETAPA[etapa]}`); telaPipeline(); } catch (e) { erro(e); }
  }

  function fichaLead(l) {
    const novo = !l;
    l = l || { empresa: '', etapa: 'abordar', canal: 'email', leva: filtroLeva !== 'todas' ? filtroLeva : '', historico: [] };
    const b = l.briefing || {};
    const temBrief = CAMPOS_BRIEF.some(([k]) => b[k]);
    const orc = l.orcamento_id && todos.find(x => x.id === l.orcamento_id);
    const wa = linkWhats(l.whatsapp);
    const hs = (l.historico || []).slice().reverse();
    dlg.innerHTML = `<form class="dlg dlg--ficha dlg--lead" method="dialog">
      <div class="lead-cab"><div><h2>${novo ? 'Novo lead' : esc(l.empresa)}</h2>${novo ? '' : `<p>${esc([l.segmento, l.cidade, l.leva].filter(Boolean).join(' · '))}</p>`}</div>
        ${novo ? '' : `<span class="etapa etapa--${l.etapa}">${esc(NOME_ETAPA[l.etapa])}</span>`}</div>
      ${novo ? '' : `<div class="lead-links">${l.previa ? `<a class="btn btn--sm btn--g" href="${esc(l.previa)}" target="_blank" rel="noopener">${ic('eye')}Prévia</a>` : ''}${l.site ? `<a class="btn btn--sm btn--g" href="${esc(/^https?:/.test(l.site) ? l.site : 'https://' + l.site)}" target="_blank" rel="noopener">${ic('globe')}Site atual</a>` : ''}${wa ? `<a class="btn btn--sm btn--g" href="${esc(wa)}" target="_blank" rel="noopener">${ic('whatsapp')}WhatsApp</a>` : ''}${l.email ? `<a class="btn btn--sm btn--g" href="mailto:${esc(l.email)}">${ic('mail')}E-mail</a>` : ''}${orc ? `<a class="btn btn--sm btn--g" href="#/o/${orc.id}" data-ir-orc>${ic('file')}Proposta ${esc(orc.numero || '')}</a>` : ''}</div>`}
      ${!novo && (l.proximo || l.resumo) ? `<div class="lead-agora">${l.resumo ? `<p><b>O que disse por último</b>${esc(l.resumo)}</p>` : ''}${l.proximo ? `<p><b>Próximo passo</b>${esc(l.proximo)}</p>` : ''}</div>` : ''}
      ${!novo && l.whatsapp && !['fechado', 'perdido'].includes(l.etapa) ? `<label class="lead-bot"><input type="checkbox" name="bot"${l.bot_pausado ? '' : ' checked'}><span><b>O assistente responde este cliente no WhatsApp</b><small>${l.bot_pausado ? 'Pausado: você assumiu a conversa. Marque para eu voltar a responder.' : 'Se você escrever para ele pelo app, eu paro sozinho.'}</small></span></label>` : ''}
      ${!novo && l.rascunho ? `<div class="rascunho-w"><h3>${ic('whatsapp')}${l.etapa === 'abordar' ? 'Abordagem pronta para enviar' : 'Resposta pronta para enviar'}</h3><p class="rw-txt">${esc(l.rascunho)}</p><div class="rw-acoes">${wa ? `<a class="btn btn--sm btn--p" href="${esc(linkWhats(l.whatsapp, l.rascunho))}" target="_blank" rel="noopener" data-enviar-rasc>${ic('send')}Abrir no WhatsApp</a>` : '<span class="dica">Cadastre o WhatsApp do cliente para enviar com um toque.</span>'}<button type="button" class="btn btn--sm btn--g" data-enviei>${ic('check')}Já enviei</button></div></div>` : ''}
      ${temBrief ? `<div class="briefing"><h3>${ic('target')}Briefing${l.briefing_em ? ` <small>${dataBR(l.briefing_em)}</small>` : ''}</h3><dl>${CAMPOS_BRIEF.filter(([k]) => b[k]).map(([k, n]) => `<div><dt>${n}</dt><dd>${esc(b[k])}</dd></div>`).join('')}</dl></div>` : ''}
      ${!novo && l.etapa === 'orcar' && !orc ? `<div class="lead-acao"><p>Com o briefing pronto, monte o orçamento. Ele já abre com os dados do cliente e o briefing nas observações internas.</p><button type="button" class="btn btn--p" data-criar-orc>${ic('plus')}Criar orçamento</button></div>` : ''}
      ${!novo && !['fechado', 'perdido'].includes(l.etapa) ? `<details class="colar"><summary>${ic('whatsapp')}Colar uma resposta do WhatsApp</summary><p>Cole aqui o que o cliente respondeu. Eu leio na próxima passada, atualizo o resumo e sigo com o briefing.</p><textarea name="colada" rows="4" placeholder="Cole a mensagem do cliente"></textarea><button type="button" class="btn btn--sm btn--g" data-colar>${ic('check')}Guardar resposta</button></details>` : ''}
      <details class="lead-dados"${novo ? ' open' : ''}><summary>Dados da empresa</summary><div class="dlg-campos">
        <label class="campo"><span class="rot">Empresa</span><input type="text" name="empresa" required value="${esc(l.empresa)}"></label>
        <label class="campo m3"><span class="rot">Etapa</span><select name="etapa">${ETAPAS.map(([k, n]) => `<option value="${k}"${l.etapa === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="campo m3"><span class="rot">Leva</span><input type="text" name="leva" value="${esc(l.leva || '')}" placeholder="Ex.: Vidraçarias RS · 16/12/2026"></label>
        <label class="campo m3"><span class="rot">Segmento</span><input type="text" name="segmento" value="${esc(l.segmento || '')}"></label>
        <label class="campo m3"><span class="rot">Cidade</span><input type="text" name="cidade" value="${esc(l.cidade || '')}"></label>
        <label class="campo m3"><span class="rot">Contato</span><input type="text" name="contato" value="${esc(l.contato || '')}"></label>
        <label class="campo m3"><span class="rot">E-mail</span><input type="email" name="email" value="${esc(l.email || '')}"></label>
        <label class="campo m3"><span class="rot">WhatsApp</span><input type="text" name="whatsapp" inputmode="tel" value="${esc(fone(l.whatsapp))}"></label>
        <label class="campo m3"><span class="rot">Instagram</span><input type="text" name="instagram" value="${esc(l.instagram || '')}"></label>
        <label class="campo m3"><span class="rot">Site atual</span><input type="text" name="site" value="${esc(l.site || '')}"></label>
        <label class="campo m3"><span class="rot">Prévia</span><input type="url" name="previa" value="${esc(l.previa || '')}"></label>
        <label class="campo m3"><span class="rot">Nota no Google</span><input type="text" name="nota" inputmode="decimal" value="${esc(l.nota == null ? '' : String(l.nota).replace('.', ','))}"></label>
        <label class="campo m3"><span class="rot">Avaliações</span><input type="number" name="avaliacoes" value="${esc(l.avaliacoes == null ? '' : l.avaliacoes)}"></label>
        <label class="campo"><span class="rot">Principal problema do site</span><input type="text" name="problema" value="${esc(l.problema || '')}"></label>
        <label class="campo"><span class="rot">Anotação</span><textarea name="nota_livre" rows="2" placeholder="Fica no histórico"></textarea></label>
      </div></details>
      ${hs.length ? `<div class="ficha-hist lead-hist"><h3>Histórico</h3><ol>${hs.map(h => `<li><span class="lh-quando">${dataBR(h.em)}</span><span><b>${esc(NOME_HIST[h.tipo] || h.tipo)}</b>${h.por ? ` · ${esc(POR[h.por] || h.por)}` : ''}<br>${esc(h.texto || '')}</span></li>`).join('')}</ol></div>` : ''}
      <div class="acoes">${novo ? '' : `<button type="button" class="btn btn--g btn--perigo" data-excluir style="margin-right:auto">${ic('trash')}Excluir</button>`}${!novo && !['fechado', 'perdido'].includes(l.etapa) ? `<button type="button" class="btn btn--g" data-perdido>${ic('x')}Perdido</button>` : ''}<button type="button" class="btn btn--g" data-fechar>Fechar</button><button class="btn btn--p">${ic('check')}Salvar</button></div></form>`;
    dlg.showModal();
    const f = dlg.querySelector('form');
    f.elements.whatsapp.oninput = e => { e.target.value = fone(e.target.value); };
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    $$('[data-ir-orc]', dlg).forEach(a => a.onclick = () => dlg.close());
    const salvarCom = async extra => {
      const g = n => String(f.elements[n].value || '').trim() || null;
      const nota = g('nota'), etapa = f.elements.etapa.value;
      const dados = { empresa: g('empresa'), leva: g('leva'), segmento: g('segmento'), cidade: g('cidade'), contato: g('contato'), email: g('email'), whatsapp: (g('whatsapp') || '').replace(/\D/g, '') || null, instagram: g('instagram'), site: g('site'), previa: g('previa'), problema: g('problema'), nota: nota ? Number(nota.replace(',', '.')) || null : null, avaliacoes: g('avaliacoes') ? Number(g('avaliacoes')) : null };
      if (!dados.empresa) { f.elements.empresa.focus(); return null; }
      const x = Object.assign({}, l, dados);
      if (!dados.email && dados.whatsapp) x.canal = 'whatsapp'; else if (dados.email) x.canal = x.canal || 'email';
      if (etapa !== l.etapa) { hist(x, 'etapa', novo ? `Criado em ${NOME_ETAPA[etapa]}` : `De ${NOME_ETAPA[l.etapa]} para ${NOME_ETAPA[etapa]}`); x.etapa = etapa; if (etapa === 'abordado' && !x.abordado_em) x.abordado_em = agora(); }
      if (g('nota_livre')) hist(x, 'nota', g('nota_livre'));
      if (f.elements.bot && f.elements.bot.checked === !!x.bot_pausado) { x.bot_pausado = !f.elements.bot.checked; hist(x, 'nota', x.bot_pausado ? 'Assistente pausado no WhatsApp' : 'Assistente voltou a responder no WhatsApp'); }
      if (extra) extra(x);
      return WD.store.salvarLead(x);
    };
    f.onsubmit = async e => { e.preventDefault(); try { const s = await salvarCom(); if (!s) return; dlg.close(); toast(novo ? 'Lead criado' : 'Lead salvo'); telaPipeline(); } catch (er) { erro(er); } };
    const bc = dlg.querySelector('[data-colar]'); if (bc) bc.onclick = async () => {
      const t = String(f.elements.colada.value || '').trim(); if (!t) { f.elements.colada.focus(); return; }
      try {
        await salvarCom(x => {
          hist(x, 'resposta', t, 'cliente');
          x.respondeu_em = x.respondeu_em || agora();
          if (['abordar', 'abordado', 'followup'].includes(x.etapa)) { hist(x, 'etapa', `De ${NOME_ETAPA[x.etapa]} para Em conversa`); x.etapa = 'conversa'; }
          x.proximo = 'Resposta do WhatsApp colada: Claude vai ler e responder';
        });
        dlg.close(); toast('Resposta guardada. Eu sigo a conversa daqui.'); telaPipeline();
      } catch (er) { erro(er); }
    };
    const be = dlg.querySelector('[data-enviei]'); if (be) be.onclick = async () => {
      try { await salvarCom(x => {
        hist(x, 'resposta', x.rascunho, 'voce'); x.rascunho = null; x.proximo = 'Esperando o cliente responder no WhatsApp';
        // Mensagem pronta não é você assumindo a conversa: o assistente segue ativo, mesmo se o eco do WhatsApp chegou antes.
        x.bot_pausado = false;
        // "Já enviei" também move a etapa: abordagem enviada vira Abordado; follow-up enviado vira Follow-up feito.
        if (x.etapa === 'abordar') { hist(x, 'etapa', 'De A enviar para Abordado'); x.etapa = 'abordado'; if (!x.abordado_em) x.abordado_em = agora(); }
        else if (x.etapa === 'abordado' && (x.followups || 0) >= 1) { hist(x, 'etapa', 'De Abordado para Follow-up feito'); x.etapa = 'followup'; x.followup_em = agora(); }
      }); dlg.close(); toast('Marcado como enviado'); telaPipeline(); } catch (er) { erro(er); }
    };
    const bp = dlg.querySelector('[data-perdido]'); if (bp) bp.onclick = async () => {
      const m = prompt('Por que foi perdido? (opcional)', ['abordado', 'followup'].includes(l.etapa) ? 'Sem resposta depois do follow-up' : '');
      if (m === null) return; dlg.close(); await moverLead(l, 'perdido', m.trim());
    };
    const bx = dlg.querySelector('[data-excluir]'); if (bx) bx.onclick = async () => { if (!confirm(`Excluir ${l.empresa} do pipeline? O histórico some junto.`)) return; dlg.close(); try { await WD.store.excluirLead(l.id); toast('Lead excluído'); telaPipeline(); } catch (e) { erro(e); } };
    const bo = dlg.querySelector('[data-criar-orc]'); if (bo) bo.onclick = () => orcamentoDoLead(l);
  }
  /* Cria o orçamento com os dados do lead e o briefing nas observações internas */
  function orcamentoDoLead(l) {
    dlg.innerHTML = `<div class="dlg"><h2>Orçamento para ${esc(l.empresa)}</h2><p>Escolha o tipo de projeto. Os dados do cliente e o briefing já vêm preenchidos.</p>
      <div class="tipos">${Object.entries(WD.TIPOS).map(([k, t]) => `<button class="tipo t--${k}" ${t.ativo ? `data-tipo="${k}"` : 'disabled'}><b><i class="tipo-ponto" aria-hidden="true"></i>${esc(t.nome)}</b><span>${esc(t.desc)}</span></button>`).join('')}</div>
      <div class="acoes"><button class="btn btn--g" data-fechar>Cancelar</button></div></div>`;
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    $$('[data-tipo]', dlg).forEach(bt => bt.onclick = async () => {
      dlg.close();
      try {
        const o = WD.novoOrcamento(bt.dataset.tipo, cfg);
        o.numero = await WD.proximoNumero(todos);
        o.cliente = Object.assign({}, o.cliente, { empresa: l.empresa || '', contato: l.contato || '', email: l.email || '', whatsapp: l.whatsapp || '', cidade: l.cidade || '' });
        const b = l.briefing || {};
        if (b.contexto) o.contexto = b.contexto;
        const txt = CAMPOS_BRIEF.filter(([k]) => b[k]).map(([k, n]) => `${n}: ${b[k]}`).join('\n');
        o.interno = Object.assign({}, o.interno, { obs: ['Briefing do pipeline', txt, l.previa ? 'Prévia: ' + l.previa : ''].filter(Boolean).join('\n') });
        o.leadId = l.id;
        const s = await WD.store.salvar(o);
        l.orcamento_id = s.id; l.proximo = 'Orçamento em rascunho: revisar e enviar';
        hist(l, 'orcamento', `Proposta ${s.numero || ''} criada`);
        await WD.store.salvarLead(l);
        location.hash = '#/o/' + s.id;
      } catch (e) { erro(e); }
    });
  }

  /* ---------- Rotas ---------- */
  function marcarNav(n) { $('#nav').hidden = false; $$('[data-nav]').forEach(a => a.classList.toggle('ativo', a.dataset.nav === n)); }
  async function rota() {
    if (sujo) await salvarAgora();
    window.removeEventListener('resize', escalar);
    atual = null;
    const h = location.hash.replace(/^#/, '') || '/';
    if (h.startsWith('/o/')) return telaEditor(h.slice(3));
    if (h === '/config') return telaConfig();
    if (h === '/lixeira') return telaLixeira();
    if (h === '/pipeline') return telaPipeline();
    if (h === '/clientes') return telaClientes();
    if (h === '/financeiro') return telaFinanceiro();
    return telaLista();
  }

  async function iniciar() {
    const modo = $('#modo');
    modo.className = 'modo' + (WD.store.modo === 'local' ? ' local' : '');
    modo.innerHTML = `<span>${WD.store.modo === 'local' ? 'Modo local' : 'Online'}</span>`;
    if (WD.store.modo === 'supabase') {
      const s = await WD.store.sessao();
      if (!s) return telaLogin();
      $('#sair').hidden = false;
      $('#sair').onclick = async () => { await WD.store.sair(); location.hash = ''; location.reload(); };
    }
    cfg = await WD.carregarConfig();
    window.onhashchange = rota;
    rota();
  }
  iniciar().catch(erro);
})();
