/* CETA · formularios de la web (contacto y boletín).
   Cada página sigue enviando el formulario por correo (Formspree) como siempre; además, aquí se guarda
   una copia en la base de datos del panel (ceta.aero/gestion → Clientes). Ver supabase/contactos.sql.
   Si esta copia fallara, el correo llega igual y el visitante no nota nada.
   La clave "publishable" es pública a propósito: desde fuera solo permite enviar, nunca leer. */
(() => {
  const URL_ENVIO = 'https://wwklkllsccuysicdvwoi.supabase.co/rest/v1/rpc/enviar_formulario';
  const CLAVE = 'sb_publishable_B6NPKuL3eF-DBInStAMqEw_48NrrYhj';
  const enWeb = /(^|\.)ceta\.aero$/.test(location.hostname);   // en pruebas locales no se guarda nada

  document.addEventListener('submit', ev => {
    const f = ev.target;
    const tipo = f.id === 'contactForm' ? 'contacto' : f.id === 'newsletterForm' ? 'newsletter' : '';
    if (!tipo || !enWeb || !f.checkValidity()) return;
    const d = new FormData(f), v = k => String(d.get(k) || '');
    fetch(URL_ENVIO, {
      method: 'POST', keepalive: true,
      headers: { apikey: CLAVE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_datos: {
        tipo, nombre: v('name'), email: v('email'), telefono: v('phone'), empresa: v('company'),
        asunto: v('subject'), mensaje: v('message').slice(0, 5000), idioma: document.documentElement.lang, pagina: location.pathname
      } })
    }).catch(() => {});
  }, true);   // en captura: antes de que la página vacíe el formulario
})();
