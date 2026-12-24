/* CETA · formularios de la web (contacto y boletín).
   1) Frena a los robots antes de que el formulario salga (ni correo ni panel).
   2) Guarda una copia en la base de datos del panel (ceta.aero/gestion → Clientes). Ver supabase/contactos.sql,
      que vuelve a comprobarlo todo por si alguien se salta esta página.
   El correo lo sigue enviando cada página (Formspree) como siempre.
   La clave "publishable" es pública a propósito: desde fuera solo permite enviar, nunca leer. */
(() => {
  const URL_ENVIO = 'https://wwklkllsccuysicdvwoi.supabase.co/rest/v1/rpc/enviar_formulario';
  const CLAVE = 'sb_publishable_B6NPKuL3eF-DBInStAMqEw_48NrrYhj';
  const enWeb = /(^|\.)ceta\.aero$/.test(location.hostname);   // en pruebas locales no se guarda nada
  const inicio = Date.now();
  const tipoDe = f => f?.id === 'contactForm' ? 'contacto' : f?.id === 'newsletterForm' ? 'newsletter' : '';

  // Señales de que hay una persona: teclas, dictado, ratón o dedo de verdad (los robots suelen simularlos y no cuentan).
  let gestos = 0;
  ['pointerdown', 'keydown', 'touchstart', 'click', 'input'].forEach(e => addEventListener(e, ev => { if (ev.isTrusted) gestos++; }, { capture: true, passive: true }));

  // Casilla trampa: nadie la ve; los robots rellenan todo lo que encuentran. (Formspree también descarta si va llena.)
  const poner = () => ['contactForm', 'newsletterForm'].forEach(id => {
    const f = document.getElementById(id); if (!f || f.querySelector('[name="_gotcha"]')) return;
    const d = document.createElement('div');
    d.setAttribute('aria-hidden', 'true');
    d.style.cssText = 'position:absolute!important;left:-9999px!important;width:1px;height:1px;overflow:hidden';
    d.innerHTML = '<label>Website<input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label>';
    f.appendChild(d);
  });
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', poner) : poner();

  // Texto al azar, tipo "SGYpnXOFTbpQuxAkMzDHI": una palabra larga que cambia de mayúsculas a minúsculas sin parar.
  const raro = t => t.replace(/https?:\/\/\S+/g, ' ').split(/[^A-Za-z]+/).some(w => w.length >= 10 && (/([A-Z]+[a-z]+){2}[A-Z]/.test(w) || /([a-z]+[A-Z]+){2}[a-z]/.test(w)));
  const correoRaro = m => { const [u, d] = m.toLowerCase().trim().split('@'); return /^(gmail|googlemail)\.com$/.test(d || '') && u.split('.').length > 4; };

  function avisar(f, texto) {
    let p = f.querySelector('.aviso-envio');
    if (!p) { p = document.createElement('p'); p.className = 'aviso-envio'; p.setAttribute('role', 'alert'); p.style.cssText = 'margin:10px 0 0;font-size:14px;flex-basis:100%;grid-column:1/-1'; f.appendChild(p); }
    p.textContent = texto;
  }

  document.addEventListener('submit', ev => {
    const f = ev.target, tipo = tipoDe(f);
    if (!tipo || !f.checkValidity()) return;
    const d = new FormData(f), v = k => String(d.get(k) || ''), es = document.documentElement.lang === 'es';
    const seg = Math.round((Date.now() - inicio) / 1000);
    const parar = texto => { ev.preventDefault(); ev.stopImmediatePropagation(); avisar(f, texto); };

    if (v('_gotcha') || navigator.webdriver || !gestos || correoRaro(v('email'))
      || ['name', 'company', 'subject', 'message'].filter(k => raro(v(k))).length >= 2)
      return parar(es ? 'No se ha podido enviar. Escríbanos a ceta@ceta.aero.' : 'It could not be sent. Please write to ceta@ceta.aero.');
    if (seg < 3) return parar(es ? 'Espere un par de segundos y vuelva a pulsar enviar.' : 'Please wait a couple of seconds and press send again.');
    f.querySelector('.aviso-envio')?.remove();

    if (!enWeb) return;
    fetch(URL_ENVIO, {
      method: 'POST', keepalive: true,
      headers: { apikey: CLAVE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_datos: {
        tipo, nombre: v('name'), email: v('email'), telefono: v('phone'), empresa: v('company'),
        asunto: v('subject'), mensaje: v('message').slice(0, 5000), idioma: document.documentElement.lang, pagina: location.pathname,
        trampa: v('_gotcha'), seg, gestos
      } })
    }).catch(() => {});
  }, true);   // en captura: antes que el código de la página
})();
