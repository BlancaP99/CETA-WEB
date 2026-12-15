/* CETA · idiomas de la web (español / inglés).
   ARCHIVO GENERADO por tools/i18n/generar.py a partir de tools/i18n/textos_*.py: no editar a mano.
   - La web está escrita en inglés; aquí están las traducciones al español (y al revés para los textos
     que están escritos en español).
   - Idioma por defecto: español. El selector ES / EN se añade solo al menú y se recuerda en el navegador.
   - Lo que vaya en <span class="i18n-es"> / <span class="i18n-en"> se muestra solo en ese idioma
     (lo usan las noticias). */
(() => {
  const EN_ES = /*EN_ES*/{};
  const ES_EN = /*ES_EN*/{};
  const KEY = 'ceta-lang';
  let lang = 'es';
  try { lang = localStorage.getItem(KEY) || (new URLSearchParams(location.search).get('lang')) || 'es'; } catch (_) {}
  if (lang !== 'en') lang = 'es';

  const root = document.documentElement;
  root.lang = lang;
  root.classList.add('i18n-wait');
  const st = document.createElement('style');
  st.textContent = `.i18n-wait body{visibility:hidden}
    html[lang="es"] .i18n-en, html[lang="en"] .i18n-es{display:none!important}
    .lang-switch{display:flex!important;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
    .lang-switch a{opacity:.55;cursor:pointer;display:inline-block!important;width:auto!important;padding:4px 4px!important}
    .lang-switch a.on{opacity:1;font-weight:700}
    .lang-switch span{opacity:.5}`;
  document.head.appendChild(st);

  const norm = s => s.replace(/​/g, '').replace(/\s+/g, ' ').trim();
  const tr = o => { const k = norm(o); if (!k) return null; return lang === 'es' ? EN_ES[k] || null : ES_EN[k] || null; };
  const orig = new WeakMap();
  const ATTRS = ['placeholder', 'alt', 'title', 'aria-label', 'value'];
  let titulo = null;

  function textNode(n) {
    let o = orig.get(n); if (o === undefined) { o = n.nodeValue; orig.set(n, o); }
    const t = tr(o);
    const v = t ? o.replace(/^(\s*)[\s\S]*?(\s*)$/, (m, a, b) => a + t + b) : o;
    if (n.nodeValue !== v) n.nodeValue = v;
  }
  function element(el) {
    let o = orig.get(el);
    if (o === undefined) {
      o = {};
      for (const a of ATTRS) if (el.hasAttribute(a) && !(a === 'value' && !/^(submit|button)$/i.test(el.type || ''))) o[a] = el.getAttribute(a);
      orig.set(el, o);
    }
    for (const a in o) { const t = tr(o[a]); const v = t || o[a]; if (el.getAttribute(a) !== v) el.setAttribute(a, v); }
  }
  function apply(node) {
    if (!node) return;
    if (node.nodeType === 3) return textNode(node);
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(node.tagName)) return;
    element(node);
    const w = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.nodeType === 1 && /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    let n; while ((n = w.nextNode())) n.nodeType === 3 ? textNode(n) : element(n);
  }
  function applyTitle() {
    if (titulo === null) titulo = document.title;
    document.title = tr(titulo) || titulo;
  }

  function switcher() {
    const menu = document.getElementById('mainMenu') || document.querySelector('nav ul');
    if (!menu || menu.querySelector('.lang-switch')) return;
    const li = document.createElement('li');
    li.className = 'lang-switch';
    li.innerHTML = '<a data-lang="es" href="#">ES</a><span>/</span><a data-lang="en" href="#">EN</a>';
    li.addEventListener('click', ev => { const a = ev.target.closest('[data-lang]'); if (!a) return; ev.preventDefault(); setLang(a.dataset.lang); });
    menu.appendChild(li);
    mark();
  }
  const mark = () => document.querySelectorAll('.lang-switch [data-lang]').forEach(a => a.classList.toggle('on', a.dataset.lang === lang));

  function setLang(l) {
    lang = l === 'en' ? 'en' : 'es';
    try { localStorage.setItem(KEY, lang); } catch (_) {}
    root.lang = lang;
    apply(document.body); applyTitle(); mark();
  }
  window.cetaSetLang = setLang;
  window.cetaT = s => tr(String(s)) || s;

  function start() {
    switcher();
    apply(document.body); applyTitle();
    root.classList.remove('i18n-wait');
    new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(apply); }).observe(document.body, { childList: true, subtree: true });
  }
  setTimeout(() => root.classList.remove('i18n-wait'), 2000);   // por si algo falla, la página se ve igual
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
