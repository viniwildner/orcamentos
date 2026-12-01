/* Tela de pagamento da proposta (Asaas): o que pagar, como pagar e os dados para a cobrança.
   Abre depois que o cliente aprova. O valor final é sempre calculado de novo no servidor. */
window.WD = window.WD || {};

(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = n => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ic = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const dig = s => String(s || '').replace(/\D/g, '');
  const fmtData = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '';

  function docValido(v) {
    const d = dig(v);
    if (d.length === 11) {
      if (/^(\d)\1+$/.test(d)) return false;
      const calc = n => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
      return calc(9) === +d[9] && calc(10) === +d[10];
    }
    if (d.length === 14) {
      if (/^(\d)\1+$/.test(d)) return false;
      const calc = n => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < n; i++) s += +d[i] * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
      return calc(12) === +d[12] && calc(13) === +d[13];
    }
    return false;
  }
  function mascaraDoc(v) {
    const d = dig(v).slice(0, 14);
    if (d.length <= 11) return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
  }

  /* Abre a folha de pagamento. id = id da proposta. */
  WD.abrirPagamento = async function (o, cfg, origem, aoMudar) {
    const id = o.id || new URLSearchParams(location.search).get('id');
    const R = WD.regrasPagamento(o);
    const cli = o.cliente || {};
    const est = { parte: R.temEntrada ? 'entrada' : 'total', forma: 'pix', parcelas: R.nMax, saldoQuando: 'logo', sit: null, enviando: false, timer: null };
    const pref = o.escolha && o.escolha.pagamento;
    if (pref === 'avista') { est.parte = 'total'; est.forma = 'pix'; }
    if (pref === 'cartao') { est.parte = 'total'; est.forma = 'cartao'; }

    const d = document.createElement('dialog');
    d.className = 'pg'; d.setAttribute('aria-labelledby', 'pg-t');
    d.innerHTML = `<div class="pg__in"><div class="pg__cab"><div><p class="pg__num">Proposta ${esc(o.numero || '')}</p><h2 id="pg-t">Pagamento</h2></div>
      <button type="button" class="pg__x" data-fechar aria-label="Fechar">${ic('x')}</button></div><div class="pg__corpo" aria-live="polite"><p class="pg__carregando">Carregando…</p></div></div>`;
    document.body.appendChild(d);
    const corpo = d.querySelector('.pg__corpo');
    const parar = () => { clearInterval(est.timer); est.timer = null; };
    d.addEventListener('close', () => { parar(); d.remove(); if (origem && origem.isConnected) origem.focus(); if (est.mudou && aoMudar) aoMudar(); });
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-fechar]')) d.close(); });
    d.showModal();

    try { est.sit = await WD.store.situacaoPagamento(id); }
    catch (e) { corpo.innerHTML = `<p class="pg__erro">${esc(e.message || e)}</p>`; return; }
    if (est.sit.pendente) return mostrarCobranca(est.sit.pendente);
    if (est.sit.restante <= 0.01) return mostrarPago();
    if (est.sit.pago > 0) est.parte = 'saldo';
    formulario();

    function valorBase() { return est.parte === 'entrada' ? R.entrada : est.parte === 'total' ? R.total : est.sit.restante; }
    function valorFinal(forma, n) {
      const b = valorBase();
      if (forma === 'pix') return est.parte === 'total' && R.desc ? R.pix : b;
      if (forma === 'cartao') return WD.valorCartao(cfg, b, n);
      return b;
    }
    function nCartao() { return est.parte === 'entrada' ? 1 : R.nMax; }

    function formulario(msgErro) {
      const saldo = R.total - R.entrada;
      const n = Math.min(est.parcelas, nCartao());
      const opsParc = Array.from({ length: nCartao() }, (_, i) => i + 1).map(k => { const v = valorFinal('cartao', k); return `<option value="${k}"${k === n ? ' selected' : ''}>${k === 1 ? `À vista · R$ ${brl(v)}` : `${k}x de R$ ${brl(v / k)} · total R$ ${brl(v)}`}</option>`; }).join('');
      const forma = (k, t, desc, valor, selo) => `<label class="pg-op${est.forma === k ? ' on' : ''}"><input type="radio" name="forma" value="${k}"${est.forma === k ? ' checked' : ''}><span class="pg-op__m"></span><span class="pg-op__t"><b>${t}${selo ? ` <span class="selo">${selo}</span>` : ''}</b><small>${desc}</small></span><span class="pg-op__v num">${valor}</span></label>`;
      const cartaoV = valorFinal('cartao', n);
      corpo.innerHTML = `<form class="pg-form" novalidate>
        ${est.parte === 'saldo' ? `<section class="pg-sec"><h3>O que falta pagar</h3>
          <div class="pg-saldo"><span>Saldo do projeto</span><b class="num">R$ ${brl(est.sit.restante)}</b></div>
          ${est.sit.saldoQuando === 'entrega' ? '<p class="pg-nota">Você escolheu pagar o saldo perto da entrega, mas pode pagar quando quiser.</p>' : ''}</section>`
        : R.temEntrada ? `<section class="pg-sec"><h3>O que você quer pagar agora?</h3>
          <div class="pg-ops">
            <label class="pg-op${est.parte === 'entrada' ? ' on' : ''}"><input type="radio" name="parte" value="entrada"${est.parte === 'entrada' ? ' checked' : ''}><span class="pg-op__m"></span><span class="pg-op__t"><b>Só a entrada</b><small>${R.entradaPct}% do projeto. Já confirma o início e o prazo começa a contar.</small></span><span class="pg-op__v num">R$ ${brl(R.entrada)}</span></label>
            <label class="pg-op${est.parte === 'total' ? ' on' : ''}"><input type="radio" name="parte" value="total"${est.parte === 'total' ? ' checked' : ''}><span class="pg-op__m"></span><span class="pg-op__t"><b>Tudo de uma vez</b><small>${R.desc ? `No Pix sai por R$ ${brl(R.pix)}, com ${R.desc}% de desconto.` : 'E não se preocupa mais com isso.'}</small></span><span class="pg-op__v num">R$ ${brl(R.total)}</span></label>
          </div>
          ${est.parte === 'entrada' ? `<fieldset class="pg-quando"><legend>E o saldo de <b class="num">R$ ${brl(saldo)}</b>, quando prefere pagar?</legend>
            <label class="pg-chip${est.saldoQuando === 'logo' ? ' on' : ''}"><input type="radio" name="quando" value="logo"${est.saldoQuando === 'logo' ? ' checked' : ''}>Logo depois da entrada</label>
            <label class="pg-chip${est.saldoQuando === 'entrega' ? ' on' : ''}"><input type="radio" name="quando" value="entrega"${est.saldoQuando === 'entrega' ? ' checked' : ''}>Alguns dias antes da entrega</label>
            <p class="pg-nota">${est.saldoQuando === 'entrega' ? 'A gente avisa quando o projeto estiver pronto. Os arquivos finais são enviados depois do pagamento do saldo.' : 'Logo depois da entrada, esta tela mostra o saldo para você pagar.'} O saldo pode ser em até ${R.nMax}x no cartão.</p>
          </fieldset>` : ''}</section>`
        : `<section class="pg-sec"><h3>Valor do projeto</h3><div class="pg-saldo"><span>Total</span><b class="num">R$ ${brl(R.total)}</b></div></section>`}

        <section class="pg-sec"><h3>Como prefere pagar?</h3>
          <div class="pg-ops">
            ${forma('pix', 'Pix', est.parte === 'total' && R.desc ? `Com ${R.desc}% de desconto. Confirma na hora.` : 'Confirma na hora.', `R$ ${brl(valorFinal('pix'))}`, 'Melhor opção')}
            ${forma('cartao', 'Cartão de crédito', est.parte === 'entrada' ? 'À vista. Inclui as taxas do cartão.' : `Em até ${R.nMax}x. Inclui as taxas do cartão.`, est.forma === 'cartao' && n > 1 ? `${n}x R$ ${brl(cartaoV / n)}` : `R$ ${brl(cartaoV)}`)}
            ${forma('boleto', 'Boleto', 'À vista, vence em 3 dias. Compensa em até 2 dias úteis.', `R$ ${brl(valorFinal('boleto'))}`)}
          </div>
          ${est.forma === 'cartao' && nCartao() > 1 ? `<label class="pg-campo pg-parc"><span>Parcelas</span><select name="parcelas">${opsParc}</select></label>` : ''}
        </section>

        <section class="pg-sec"><h3>Dados para a cobrança</h3>
          <div class="pg-campos">
            <label class="pg-campo pg-campo--l"><span>Nome completo ou razão social</span><input name="nome" autocomplete="name" required value="${esc(cli.empresa || cli.contato || '')}"></label>
            <label class="pg-campo"><span>CPF ou CNPJ</span><input name="documento" inputmode="numeric" autocomplete="off" required placeholder="000.000.000-00" value=""></label>
            <label class="pg-campo"><span>WhatsApp</span><input name="whatsapp" inputmode="tel" autocomplete="tel" value="${esc(cli.whatsapp || '')}"></label>
            <label class="pg-campo pg-campo--l"><span>E-mail para o recibo</span><input name="email" type="email" autocomplete="email" value="${esc(cli.email || '')}"></label>
          </div>
          <p class="pg-nota">${ic('shield')}O pagamento é processado pelo Asaas, com segurança. Os dados do cartão são digitados na página deles, nunca aqui.</p>
        </section>
        ${msgErro ? `<p class="pg__erro" role="alert">${esc(msgErro)}</p>` : ''}
        <div class="pg-rodape"><div><small>Você paga agora</small><b class="num">R$ ${brl(est.forma === 'cartao' ? cartaoV : valorFinal(est.forma))}</b></div>
          <button class="btn btn--p" type="submit"${est.enviando ? ' disabled' : ''}>${est.enviando ? 'Gerando…' : est.forma === 'pix' ? 'Gerar Pix' : est.forma === 'boleto' ? 'Gerar boleto' : 'Pagar com cartão'}</button></div>
      </form>`;
      const f = corpo.querySelector('form');
      if (est.dados) Object.entries(est.dados).forEach(([k, v]) => { if (f.elements[k]) f.elements[k].value = v; });
      const doc = f.elements.documento;
      doc.addEventListener('input', () => { const p = doc.selectionStart === doc.value.length; doc.value = mascaraDoc(doc.value); if (p) doc.selectionStart = doc.selectionEnd = doc.value.length; doc.removeAttribute('aria-invalid'); });
      const guardar = () => { est.dados = { nome: f.elements.nome.value, documento: doc.value, whatsapp: f.elements.whatsapp.value, email: f.elements.email.value }; };
      f.addEventListener('change', e => {
        const t = e.target; guardar();
        if (t.name === 'parte') { est.parte = t.value; if (est.parte === 'entrada') est.parcelas = 1; else est.parcelas = R.nMax; }
        else if (t.name === 'forma') est.forma = t.value;
        else if (t.name === 'quando') est.saldoQuando = t.value;
        else if (t.name === 'parcelas') est.parcelas = Number(t.value);
        else return;
        const foco = t.name; formulario();
        const el = corpo.querySelector(`[name="${foco}"]${t.type === 'radio' ? `[value="${t.value}"]` : ''}`); if (el) el.focus();
      });
      f.addEventListener('submit', async e => {
        e.preventDefault(); guardar();
        if (!f.elements.nome.value.trim()) { f.elements.nome.focus(); return formulario('Informe o nome ou a razão social.'); }
        if (!docValido(doc.value)) { formulario('Confira o CPF ou CNPJ. Ele é obrigatório para gerar a cobrança.'); const x = corpo.querySelector('[name=documento]'); x.setAttribute('aria-invalid', 'true'); x.focus(); return; }
        est.enviando = true; formulario();
        try {
          const r = await WD.store.cobrar(id, { parte: est.parte, forma: est.forma, parcelas: est.forma === 'cartao' ? Math.min(est.parcelas, nCartao()) : 1, saldoQuando: est.saldoQuando, cliente: { nome: est.dados.nome.trim(), documento: dig(est.dados.documento), whatsapp: est.dados.whatsapp, email: est.dados.email.trim(), cidade: cli.cidade || '' } });
          est.enviando = false; est.mudou = true;
          mostrarCobranca(r);
        } catch (er) { est.enviando = false; formulario(er.message || 'Não foi possível gerar a cobrança.'); }
      });
    }

    function mostrarCobranca(p) {
      const nomeParte = p.parte === 'entrada' ? 'Entrada' : p.parte === 'saldo' ? 'Saldo' : 'Pagamento total';
      let meio = '';
      if (p.forma === 'pix') meio = `<div class="pg-pix">${p.qr ? `<img src="data:image/png;base64,${esc(p.qr)}" alt="QR Code do Pix" width="220" height="220">` : `<div class="pg-pix__sim">QR Code<br><small>(simulação)</small></div>`}
          <ol class="pg-passos"><li>Abra o app do seu banco e escolha pagar com Pix.</li><li>Aponte a câmera para o QR Code ou use o código abaixo.</li><li>Esta tela confirma sozinha quando o pagamento cair.</li></ol></div>
          <label class="pg-campo pg-copia"><span>Pix copia e cola</span><span class="pg-copia__l"><input readonly value="${esc(p.copiaCola || '')}"><button type="button" class="btn btn--s" data-copiar>${ic('copy')}Copiar</button></span></label>`;
      else if (p.forma === 'boleto') meio = `${p.linhaDigitavel ? `<label class="pg-campo pg-copia"><span>Linha digitável</span><span class="pg-copia__l"><input readonly value="${esc(p.linhaDigitavel)}"><button type="button" class="btn btn--s" data-copiar>${ic('copy')}Copiar</button></span></label>` : ''}
          <p class="pg-nota">Vence em ${fmtData(p.vencimento)}. Depois do pagamento, o banco leva até 2 dias úteis para compensar. A gente avisa quando cair.</p>
          ${p.link ? `<a class="btn btn--s" href="${esc(p.link)}" target="_blank" rel="noopener">${ic('download')}Abrir o boleto</a>` : ''}`;
      else meio = `<p class="pg-nota">Você vai para a página segura do Asaas para digitar os dados do cartão. Quando terminar, volte para esta aba: ela confirma sozinha.</p>
          ${p.link ? `<a class="btn btn--p" href="${esc(p.link)}" target="_blank" rel="noopener">${ic('shield')}Pagar com cartão</a>` : ''}`;
      corpo.innerHTML = `<div class="pg-cob">
        <div class="pg-saldo"><span>${nomeParte}${p.forma === 'cartao' && p.parcelas > 1 ? ` em ${p.parcelas}x` : ''} · ${WD.NOMES_FORMA[p.forma] || p.forma}</span><b class="num">R$ ${brl(p.valor)}</b></div>
        ${meio}
        <p class="pg-espera"><span class="pg-ponto" aria-hidden="true"></span>Aguardando o pagamento…</p>
        <div class="pg-acoes">${p.simulado ? `<button type="button" class="btn btn--s" data-simular>Simular pagamento (teste)</button>` : ''}<button type="button" class="btn-link" data-trocar>Trocar a forma de pagamento</button></div>
      </div>`;
      corpo.querySelectorAll('[data-copiar]').forEach(b => b.onclick = async () => {
        const inp = b.parentNode.querySelector('input'); inp.select();
        try { await navigator.clipboard.writeText(inp.value); } catch (e) { document.execCommand('copy'); }
        b.innerHTML = `${ic('check')}Copiado`; setTimeout(() => { if (b.isConnected) b.innerHTML = `${ic('copy')}Copiar`; }, 2500);
      });
      const sim = corpo.querySelector('[data-simular]'); if (sim) sim.onclick = async () => { await WD.store.simularPago(p.pagamentoId); conferir(); };
      corpo.querySelector('[data-trocar]').onclick = () => { parar(); est.forma = p.forma; est.parte = p.parte; formulario(); };
      parar();
      est.timer = setInterval(conferir, p.forma === 'boleto' ? 30000 : 5000);
    }

    async function conferir() {
      try {
        const s = await WD.store.situacaoPagamento(id);
        const novoPago = s.pago > (est.sit ? est.sit.pago : 0) + 0.001;
        est.sit = s;
        if (novoPago) { est.mudou = true; parar(); mostrarPago(); }
      } catch (e) { /* tenta de novo no próximo ciclo */ }
    }

    function mostrarPago() {
      const s = est.sit, quit = s.restante <= 0.01;
      corpo.innerHTML = `<div class="pg-ok"><span class="pg-ok__i">${ic('check')}</span>
        <h3>${quit ? 'Tudo pago!' : 'Pagamento confirmado!'}</h3>
        <p>${quit ? 'Obrigado! O projeto está quitado.' : `Seu projeto está confirmado e o prazo já está contando. Em até 3 dias úteis a gente marca a reunião de imersão.${s.restante > 0 ? ` Falta R$ ${brl(s.restante)} de saldo${s.saldoQuando === 'entrega' ? ', para pagar perto da entrega' : ''}.` : ''}`}</p>
        <div class="pg-acoes">${!quit && s.saldoQuando !== 'entrega' ? `<button type="button" class="btn btn--p" data-saldo>Pagar o saldo agora</button>` : ''}<button type="button" class="btn btn--s" data-fechar>Fechar</button></div></div>`;
      const b = corpo.querySelector('[data-saldo]'); if (b) b.onclick = () => { est.parte = 'saldo'; est.forma = 'pix'; est.parcelas = R.nMax; formulario(); };
    }
  };
})();
