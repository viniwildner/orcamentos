/* Motor de rolagem dos modelos: cada [data-cena] recebe --p (0 a 1) conforme a
   rolagem, e marca com .ativo o passo da vez. Sem bibliotecas. */
(() => {
  const calmo = matchMedia('(prefers-reduced-motion: reduce)');
  const estreito = matchMedia('(max-width: 800px), (max-aspect-ratio: 1/1)');
  const cenas = [...document.querySelectorAll('[data-cena]')].map(el => {
    const listas = [...el.querySelectorAll('[data-grupo]')].map(g => [...g.children]);
    const grupos = listas.length ? listas : [[...el.querySelectorAll('.passo')]];
    const n = grupos[0].length;
    const cortes = el.dataset.passos ? el.dataset.passos.split(',').map(Number)
      : 'iguais' in el.dataset ? Array.from({ length: n }, (_, i) => i / n) : null;
    return { el, grupos, cortes, p: -1, passo: -1 };
  });
  const trilho = document.querySelector('.trilho');
  const obras = trilho && trilho.closest('[data-cena]');
  let rodando = false;

  function medir() {
    document.documentElement.classList.toggle('calmo', calmo.matches);
    if (obras) {
      const solto = calmo.matches || estreito.matches;
      const sobra = Math.max(0, trilho.scrollWidth - innerWidth);
      obras.style.height = solto ? '' : innerHeight + sobra + 'px';
      obras.style.setProperty('--sobra', solto ? '0px' : -sobra + 'px');
    }
    pedir();
  }
  function quadro() {
    rodando = false;
    let falta = false;
    for (const c of cenas) {
      const r = c.el.getBoundingClientRect();
      const curso = r.height - innerHeight;
      const alvo = curso > 0 ? Math.min(1, Math.max(0, -r.top / curso)) : 0;
      const perto = r.bottom > -innerHeight && r.top < innerHeight * 2;
      let p = c.p < 0 || !perto ? alvo : c.p + (alvo - c.p) * .18;
      if (Math.abs(alvo - p) < .0004) p = alvo; else falta = true;
      if (p !== c.p) { c.p = p; c.el.style.setProperty('--p', p.toFixed(4)); }
      if (c.cortes) {
        let i = 0;
        c.cortes.forEach((x, k) => { if (p >= x) i = k; });
        if (i !== c.passo) {
          c.passo = i;
          c.el.dataset.passo = i;
          c.grupos.forEach(g => g.forEach((e, k) => {
            e.classList.toggle('ativo', k === i);
            e.classList.toggle('passou', k < i);
            const b = e.querySelector('button');
            if (b) b.setAttribute('aria-current', k === i);
          }));
        }
      }
    }
    if (falta) pedir();
  }
  function pedir() { if (!rodando) { rodando = true; requestAnimationFrame(quadro); } }

  document.querySelectorAll('[data-ir]').forEach(b => b.addEventListener('click', () => {
    const c = cenas.find(c => c.el.contains(b));
    if (calmo.matches) return;
    const topo = c.el.getBoundingClientRect().top + scrollY;
    const n = c.cortes.length;
    scrollTo({ top: topo + (c.el.offsetHeight - innerHeight) * ((+b.dataset.ir + .5) / n), behavior: 'smooth' });
  }));

  const f = document.querySelector('form[data-wa]');
  if (f) f.addEventListener('submit', e => {
    e.preventDefault();
    const d = new FormData(f);
    const t = `Olá, ${f.dataset.empresa}! Sou ${d.get('nome')}. Preciso de: ${d.get('assunto')}.` + (d.get('msg') ? `\n${d.get('msg')}` : '');
    if (!f.dataset.wa) { location.href = `mailto:${f.dataset.email}?subject=${encodeURIComponent('Pedido de orçamento')}&body=${encodeURIComponent(t)}`; return; }
    open(`https://wa.me/${f.dataset.wa}?text=${encodeURIComponent(t)}`, '_blank', 'noopener');
  });

  addEventListener('scroll', pedir, { passive: true });
  addEventListener('resize', medir);
  addEventListener('load', medir);
  calmo.addEventListener('change', medir);
  medir();
})();
