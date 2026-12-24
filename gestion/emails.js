/* CETA · Gestión — Email marketing: campañas (generales o de una feria), listas de destinatarios y firma de correo.
   El panel prepara el email y los destinatarios; se envía desde el correo de cada uno (copiar y pegar), porque
   la web no tiene servidor de envío. Quien pide la baja (db.bajas) no vuelve a salir en ninguna lista. */
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const LOTE = 40;   // personas por email en copia oculta
const lugarF = (f, en) => `${f.lugar ? f.lugar + ', ' : ''}${rango(f, en ? 'en' : 'es')}`;
const standF = (f, en) => f.stand ? (en ? ` at stand ${f.stand}` : ` en el stand ${f.stand}`) : (en ? ' at our stand' : ' en nuestro stand');
const PLANTILLAS = {
  fecha: { t: 'Reserva la fecha', d: 'Unos 2 meses antes', f: 1, dias: -60,
    es: f => [`Reserve la fecha: CETA estará en ${f.nombre}`, `Hola {nombre}:\n\nEste año CETA estará en ${f.nombre} (${lugarF(f)}).\n\nEnseñaremos nuestros sistemas aéreos no tripulados y nos encantaría verle allí. Reserve la fecha: en las próximas semanas le enviaremos más información.\n\nUn cordial saludo,`],
    en: f => [`Save the date: CETA at ${f.nombre}`, `Dear {nombre},\n\nCETA will be at ${f.nombre} (${lugarF(f, 1)}).\n\nWe will be showing our unmanned aircraft systems and would be delighted to see you there. Please save the date: more information will follow in the coming weeks.\n\nKind regards,`] },
  invitacion: { t: 'Invitación y reuniones', d: 'Un mes antes, para cerrar citas', f: 1, dias: -30,
    es: f => [`Le invitamos a visitarnos en ${f.nombre}`, `Hola {nombre}:\n\nCETA participa en ${f.nombre} (${lugarF(f)}) y nos gustaría recibirle${standF(f)}.\n\nPodrá ver de cerca nuestros sistemas aéreos no tripulados y hablar con nuestro equipo técnico sobre lo que necesite.\n\n¿Le reservamos un rato? Responda a este correo con el día y la hora que mejor le vengan.\n\nUn cordial saludo,`],
    en: f => [`Visit CETA at ${f.nombre}`, `Dear {nombre},\n\nCETA is taking part in ${f.nombre} (${lugarF(f, 1)}) and we would be pleased to welcome you${standF(f, 1)}.\n\nYou will be able to see our unmanned aircraft systems up close and discuss your needs with our technical team.\n\nWould you like to book a meeting? Just reply to this email with the day and time that suit you best.\n\nKind regards,`] },
  recordatorio: { t: 'Recordatorio', d: 'La semana de antes, con el stand', f: 1, dias: -7,
    es: f => [`Nos vemos en ${f.nombre}`, `Hola {nombre}:\n\nFalta muy poco para ${f.nombre} (${lugarF(f)}). Le esperamos${standF(f)}.\n\nSi todavía no ha reservado su reunión, responda a este correo y le buscamos un hueco.\n\nUn cordial saludo,`],
    en: f => [`See you at ${f.nombre}`, `Dear {nombre},\n\n${f.nombre} is just around the corner (${lugarF(f, 1)}). We look forward to seeing you${standF(f, 1)}.\n\nIf you have not booked a meeting yet, simply reply to this email and we will find you a slot.\n\nKind regards,`] },
  gracias: { t: 'Gracias por la visita', d: 'Los días de después, a los contactos', f: 1, dias: 4, aud: { feria: true },
    es: f => [`Gracias por visitarnos en ${f.nombre}`, `Hola {nombre}:\n\nGracias por pasar a vernos en ${f.nombre}. Fue un placer hablar con usted.\n\nSi necesita más información o una oferta sobre alguno de nuestros sistemas, responda a este correo y se la preparamos.\n\nUn cordial saludo,`],
    en: f => [`Thank you for visiting CETA at ${f.nombre}`, `Dear {nombre},\n\nThank you for stopping by to see us at ${f.nombre}. It was a pleasure talking to you.\n\nIf you would like further information or a quotation for any of our systems, just reply to this email and we will prepare it for you.\n\nKind regards,`] },
  boletin: { t: 'Boletín de noticias', d: 'Novedades de CETA y del sector',
    es: () => ['Novedades de CETA', 'Hola {nombre}:\n\nLe resumimos las últimas novedades de CETA:\n\n• \n• \n• \n\nPuede leer todas nuestras noticias en https://ceta.aero/noticias.html\n\nUn cordial saludo,'],
    en: () => ['News from CETA', 'Dear {nombre},\n\nHere is a summary of the latest news from CETA:\n\n• \n• \n• \n\nYou can read all our news at https://ceta.aero/noticias.html\n\nKind regards,'] },
  producto: { t: 'Presentar un sistema', d: 'Un RPAS o servicio concreto',
    es: () => ['Nuevo sistema disponible en CETA', 'Hola {nombre}:\n\nQueremos presentarle [nombre del sistema], ya disponible a través de CETA.\n\nLo que más destaca:\n\n• \n• \n• \n\nSi quiere la ficha técnica o una demostración, responda a este correo.\n\nUn cordial saludo,'],
    en: () => ['New system available from CETA', 'Dear {nombre},\n\nWe would like to introduce [system name], now available through CETA.\n\nHighlights:\n\n• \n• \n• \n\nIf you would like the data sheet or a demonstration, please reply to this email.\n\nKind regards,'] },
  libre: { t: 'En blanco', d: 'Empieza desde cero', es: () => ['', 'Hola {nombre}:\n\n\n\nUn cordial saludo,'], en: () => ['', 'Dear {nombre},\n\n\n\nKind regards,'] }
};
const CAMP_ESTADOS = { borrador: ['Borrador', 'gris'], lista: ['Lista para enviar', 'azul'], enviada: ['Enviada', 'verde'] };
const FUENTES = { clientes: 'Clientes', newsletter: 'Suscritos al boletín', web: 'Contactos del formulario web', feria: 'Contactos de la feria' };

let curCamp = '', emailTab = 'campanas', firmaFeria = '', curFirma = '', campNueva = false;
const campana = id => db.campanas.find(c => c.id === id);
function textoPlantilla(c) { const p = PLANTILLAS[c.plantilla] || PLANTILLAS.libre; return p[c.idioma]((p.f && feriaDe(c.feriaId)) || { nombre: 'la feria' }); }
function nuevaCampana(plantilla, feriaId = '') {
  const p = PLANTILLAS[plantilla], f = feriaDe(feriaId);
  const c = { id: uid(), plantilla, nombre: p.t + (f ? ' · ' + f.nombre : ''), feriaId, idioma: 'es', fecha: f && p.dias ? fechaTarea(f, p.dias) : '', estado: 'borrador',
    audiencia: p.aud || { clientes: true, newsletter: !p.f }, extra: '', excluidos: [], modo: 'uno', enviados: [], creada: today(), auto: true };   // auto: nadie ha tocado el texto, sigue los datos de la feria
  [c.asunto, c.cuerpo] = textoPlantilla(c);
  db.campanas.push(c); save();
  return c;
}
function abrirCampana(id) { curCamp = id; go('campana'); if (!crm.lista && !crm.error) crmCargar().then(() => { if (db && view === 'campana') pintaDest(); }); }

/* ---------------- destinatarios ---------------- */
const correosDe = s => String(s || '').split(/[\s,;<>"]+/).filter(x => EMAIL_RE.test(x)).map(x => x.toLowerCase());
const estaBaja = e => db.bajas.some(b => b.id === e);
function destinatarios(c) {
  const m = new Map(), a = c.audiencia || {};
  const pon = (email, nombre, empresa, de) => { for (const e of correosDe(email)) if (!m.has(e) && !estaBaja(e)) m.set(e, { email: e, nombre: nombre || '', empresa: empresa || '', de }); };
  if (a.feria) feriaDe(c.feriaId)?.contactos.forEach(x => pon(x.email, x.nombre, x.empresa, 'Feria'));
  if (a.web) (crm.lista || []).filter(x => x.tipo === 'contacto' && !['descartado', 'spam'].includes(x.estado)).forEach(x => pon(x.email, x.nombre, x.empresa, 'Formulario'));
  if (a.clientes) db.clientes.forEach(x => pon(x.email, '', x.nombre, 'Cliente'));
  if (a.newsletter) (crm.lista || []).filter(x => x.tipo === 'newsletter' && !['descartado', 'spam'].includes(x.estado)).forEach(x => pon(x.email, '', '', 'Boletín'));
  pon(c.extra, '', '', 'Añadido');
  return [...m.values()];
}
const pendientes = c => destinatarios(c).filter(d => !c.excluidos.includes(d.email) && !c.enviados.some(x => x.id === d.email));

/* ---------------- el email ---------------- */
function rellena(txt, d) {
  const n = d?.nombre || '', e = d?.empresa || '';
  return String(txt).replace(/^(Hola|Estimad[oa]s?|Dear)\s+\{nombre\}/gmi, (m, s) => n ? `${s} ${n}` : e && /dear/i.test(s) ? `${s} ${e} team` : /dear/i.test(s) ? 'Dear Sir or Madam' : s)
    .replace(/\{nombre\}/g, n).replace(/\{empresa\}/g, e);
}
const enlaza = s => esc(s).replace(/(https?:\/\/[^\s]+[^\s.,;:)])/g, '<a href="$1" style="color:#0a1f5c">$1</a>');
const LOGO_WEB = 'https://ceta.aero/IMAGENES/logo-email.png';
const DIR_CETA = 'Compañía Española de Técnica Aeronáutica, S.A. · C/ Cañas, 7, 28043 Madrid · ceta@ceta.aero';
const bajaTxt = en => en ? 'If you do not wish to receive further emails from us, reply with the word UNSUBSCRIBE.' : 'Si no quiere recibir más correos nuestros, responda con la palabra BAJA.';
function bannerFeria(f, en) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse"><tr><td bgcolor="#0a1f5c" style="background:#0a1f5c;padding:14px 18px;color:#ffffff;font-family:Arial,sans-serif;font-size:13px;line-height:1.5">
    <span style="font-size:16px;font-weight:bold;color:#ffffff">${en ? 'See you at' : 'Nos vemos en'} ${esc(f.nombre)}</span><br><span style="color:#ffffff">${esc([rango(f, en ? 'en' : 'es'), f.lugar, f.stand && 'Stand ' + f.stand].filter(Boolean).join(' · '))}</span></td></tr></table>`;
}
function emailHTML(c, d) {
  const en = c.idioma === 'en', f = feriaDe(c.feriaId);
  const ps = rellena(c.cuerpo, d).split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).map(p => `<p style="margin:0 0 16px">${enlaza(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;border-collapse:collapse;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1f2e;background:#ffffff">
    <tr><td style="padding:22px 24px 18px"><img src="${LOGO_WEB}" width="190" alt="CETA" style="display:block;border:0;width:190px;height:auto"></td></tr>
    <tr><td style="padding:0 24px"><div style="border-top:2px solid #0a1f5c;font-size:0;line-height:0">&nbsp;</div></td></tr>
    <tr><td style="padding:22px 24px 6px">${ps}<p style="margin:0 0 20px"><b>CETA</b><br><a href="https://ceta.aero" style="color:#0a1f5c">ceta.aero</a> · +34 911 400 181</p></td></tr>
    ${f && c.plantilla !== 'gracias' ? `<tr><td style="padding:0 24px 20px">${bannerFeria(f, en)}</td></tr>` : ''}
    <tr><td style="padding:14px 24px 22px;border-top:1px solid #e5e7eb;font-size:11px;line-height:1.5;color:#6b7280">${esc(DIR_CETA)}<br>${bajaTxt(en)} <a href="https://ceta.aero/politica-de-privacidad.html" style="color:#6b7280">${en ? 'Privacy policy' : 'Política de privacidad'}</a></td></tr></table>`;
}
const emailTXT = (c, d) => `${rellena(c.cuerpo, d)}\n\nCETA · ceta.aero · +34 911 400 181\n\n${DIR_CETA}\n${bajaTxt(c.idioma === 'en')}`;
async function copiaRica(html, txt) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([txt], { type: 'text/plain' }) })]);
    return true;
  } catch { toast('El navegador no ha dejado copiar. Prueba con Chrome o Edge.'); return false; }
}
function abreCorreo(q) { const a = document.createElement('a'); a.href = 'mailto:' + q; a.click(); }

/* ---------------- pantallas ---------------- */
function listaCampanas(l) {
  return `<table class="list"><thead><tr><th>Email</th><th>Feria</th><th>Fecha</th><th>Enviados</th><th>Estado</th><th></th></tr></thead><tbody>${[...l].sort((a, b) => (b.fecha || b.creada).localeCompare(a.fecha || a.creada)).map(c => {
    const tarde = c.estado !== 'enviada' && c.fecha && c.fecha < today(), e = CAMP_ESTADOS[c.estado];
    return `<tr><td><b>${esc(c.nombre || 'Sin nombre')}</b><div class="hint">${esc(c.asunto)}</div></td><td>${esc(feriaDe(c.feriaId)?.nombre || '—')}</td><td class="${tarde ? 'warn' : ''}">${fdate(c.fecha) || '—'}</td><td>${c.enviados.length || '—'}</td>
      <td><span class="chip ${e[1]}">${e[0]}</span></td><td class="r"><button class="btn small" data-open="${c.id}" data-camp="${c.id}">Abrir</button></td></tr>`; }).join('')}</tbody></table>`;
}
function renderEmails() {
  const v = $('#view'), T = { campanas: 'Emails', listas: 'Destinatarios', firma: 'Firma de correo' };
  v.innerHTML = `<div class="sectionbar"><h2>Email marketing</h2>${emailTab === 'campanas' ? '<button class="btn primary" id="em-new">+ Nuevo email</button>' : ''}</div>
    <div class="subtabs">${Object.entries(T).map(([k, t]) => `<button class="${k === emailTab ? 'on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div>
    ${({ campanas: eCampanas, listas: eListas, firma: eFirma })[emailTab]()}`;
  const fi = () => db.firmas.find(x => x.id === curFirma);
  v.oninput = ev => { const k = ev.target.dataset.fi; if (k && fi()) { fi()[k] = ev.target.value; save(); $('#fi-prev').innerHTML = firmaHTML(fi()); } };
  v.onchange = ev => {
    if (ev.target.id === 'fi-sel') { curFirma = ev.target.value; renderEmails(); }
    if (ev.target.id === 'fi-fer') { firmaFeria = ev.target.value; $('#fi-prev').innerHTML = firmaHTML(fi()); }
  };
  v.onclick = async ev => {
    const t = ev.target.closest('button'); if (!t) return; const ds = t.dataset;
    if (ds.tab) { emailTab = ds.tab; guardarVista(); return renderEmails(); }
    if (t.id === 'em-new') { campNueva = !campNueva; return renderEmails(); }
    if (ds.pl) { campNueva = false; return abrirCampana(nuevaCampana(ds.pl).id); }
    if (ds.irferias !== undefined) return go('ferias');
    if (ds.camp) return abrirCampana(ds.camp);
    if (t.id === 'ba-add') {
      const l = correosDe($('#ba-txt').value); if (!l.length) return toast('Escribe un email');
      l.forEach(e => { if (!estaBaja(e)) db.bajas.push({ id: e, fecha: today() }); }); save(); toast('Ya no recibirá más emails'); return renderEmails();
    }
    if (ds.unbaja) { if (confirm(`¿Volver a enviar emails a ${ds.unbaja}? Hazlo solo si lo ha pedido.`)) { db.bajas = db.bajas.filter(b => b.id !== ds.unbaja); save(); renderEmails(); } return; }
    if (ds.csv) return bajarCSV(FUENTES[ds.csv], [['Email', 'email'], ['Nombre', 'nombre'], ['Empresa', 'empresa']], destinatarios({ audiencia: { [ds.csv]: true } }));
    if (t.id === 'fi-new') { const x = { id: uid(), nombre: '', cargo: '', movil: '', email: Vault.userEmail() || '' }; db.firmas.push(x); curFirma = x.id; save(); renderEmails(); return $('[data-fi=nombre]').focus(); }
    if (t.id === 'fi-del' && confirm('¿Borrar esta firma?')) { db.firmas = db.firmas.filter(x => x.id !== curFirma); curFirma = ''; save(); return renderEmails(); }
    if (t.id === 'fi-copy' && fi() && await copiaRica(firmaHTML(fi()), firmaTXT(fi()))) toast('Firma copiada: pégala en los ajustes de tu correo');
  };
  if (!crm.lista && !crm.error) crmCargar().then(() => { if (db && view === 'emails' && emailTab === 'listas') renderEmails(); });
}
function eCampanas() {
  const g = Object.entries(PLANTILLAS).filter(([, p]) => !p.f);
  return `${campNueva || !db.campanas.length ? `<div class="card"><h3>¿Qué quieres enviar?</h3><div class="sug">${g.map(([k, p]) => `<div><div><b>${p.t}</b><div class="hint">${p.d}</div></div><button class="btn small" data-pl="${k}">Empezar</button></div>`).join('')}
      <div><div><b>Email de una feria</b><div class="hint">Invitación, recordatorio o agradecimiento</div></div><button class="btn small" data-irferias>Ir a Ferias</button></div></div></div>` : ''}
    ${db.campanas.length ? listaCampanas(db.campanas) : ''}`;
}
function eListas() {
  const n = k => destinatarios({ audiencia: { [k]: true } }).length;
  return `<div class="grid-2"><div class="card"><h3>A quién podéis escribir</h3><div class="sug">${['clientes', 'newsletter', 'web'].map(k => `<div><div><b>${FUENTES[k]}</b><div class="hint">${k !== 'clientes' && !crm.lista ? esc(crm.error || 'Cargando…') : `${n(k)} con email`}</div></div><button class="btn small" data-csv="${k}">Exportar</button></div>`).join('')}</div>
      <p class="hint" style="margin-top:14px">Salen solas de Clientes y de los formularios de la web. Para publicidad general, usad los suscritos al boletín y los clientes; quien solo ha hecho una consulta no ha pedido recibir publicidad.</p></div>
    <div class="card"><h3>Bajas</h3><p class="hint">Si alguien responde BAJA, apúntalo aquí y no volverá a salir en ningún envío.</p><div class="inl"><input id="ba-txt" type="email" placeholder="email@empresa.com" aria-label="Email"><button class="btn" id="ba-add">Dar de baja</button></div>
      ${db.bajas.map(b => `<div class="pv-t"><span>${esc(b.id)} <span class="hint">${fdate(b.fecha)}</span></span><button class="btn ghost small" data-unbaja="${esc(b.id)}">Quitar</button></div>`).join('')}</div></div>`;
}
/* ---- firma ---- */
function firmaHTML(x) {
  const f = feriaDe(firmaFeria);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="460" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#1a1f2e">
    <tr><td style="padding:0 0 10px"><b style="font-size:15px;color:#0a1f5c">${esc(x.nombre || 'Nombre y apellidos')}</b>${x.cargo ? `<br>${esc(x.cargo)}` : ''}</td></tr>
    <tr><td style="padding:0 0 10px"><img src="${LOGO_WEB}" width="160" alt="CETA" style="display:block;border:0;width:160px;height:auto"></td></tr>
    <tr><td style="padding:0 0 12px;font-size:12px;color:#4b5563">${[x.movil && 'M. ' + esc(x.movil), 'T. +34 911 400 181'].filter(Boolean).join(' · ')}<br>${x.email ? `<a href="mailto:${esc(x.email)}" style="color:#0a1f5c">${esc(x.email)}</a> · ` : ''}<a href="https://ceta.aero" style="color:#0a1f5c">ceta.aero</a><br>C/ Cañas, 7 · 28043 Madrid</td></tr>
    ${f ? `<tr><td>${bannerFeria(f)}</td></tr>` : ''}</table>`;
}
const firmaTXT = x => [x.nombre, x.cargo, 'CETA', x.movil, '+34 911 400 181', x.email, 'ceta.aero'].filter(Boolean).join('\n');
function eFirma() {
  if (!db.firmas.some(x => x.id === curFirma)) curFirma = db.firmas[0]?.id || '';
  const x = db.firmas.find(y => y.id === curFirma), fs = db.ferias.filter(feriaActiva);
  if (!x) return '<div class="card empty">Crea una firma para cada persona de CETA. Puede llevar el aviso de la próxima feria.<br><br><button class="btn primary" id="fi-new">+ Crear firma</button></div>';
  return `<div class="grid-2"><div class="card"><h3>Datos</h3>
      <div class="row"><div><label>Persona</label><select id="fi-sel">${db.firmas.map(y => `<option value="${y.id}" ${y.id === curFirma ? 'selected' : ''}>${esc(y.nombre || 'Sin nombre')}</option>`).join('')}</select></div>
        <div><label>Aviso de feria</label><select id="fi-fer"><option value="">Sin aviso</option>${fs.map(f => `<option value="${f.id}" ${f.id === firmaFeria ? 'selected' : ''}>${esc(f.nombre)}</option>`).join('')}</select></div></div>
      <div class="row"><div><label>Nombre y apellidos</label><input data-fi="nombre" value="${esc(x.nombre)}"></div><div><label>Cargo</label><input data-fi="cargo" value="${esc(x.cargo)}"></div></div>
      <div class="row"><div><label>Móvil</label><input data-fi="movil" value="${esc(x.movil)}"></div><div><label>Email</label><input data-fi="email" value="${esc(x.email)}"></div></div>
      <div class="actions"><button class="btn small" id="fi-new">+ Otra persona</button><button class="btn ghost small" id="fi-del">Borrar firma</button></div></div>
    <div class="card"><h3>Así queda</h3><div id="fi-prev" class="mailprev">${firmaHTML(x)}</div><div class="actions" style="margin-top:16px"><button class="btn primary" id="fi-copy">Copiar firma</button></div>
      <p class="hint">Pégala en <b>Outlook</b>: Configuración → Firmas. En <b>Gmail</b>: Configuración → Ver todos los ajustes → Firma.</p></div></div>`;
}

/* ---- una campaña ---- */
function renderCampana() {
  const c = campana(curCamp); if (!c) return go('emails');
  const v = $('#view'), f = feriaDe(c.feriaId), a = c.audiencia ||= {};
  if (c.auto && !c.enviados.length) { const [as, cu] = textoPlantilla(c); if (as !== c.asunto || cu !== c.cuerpo) { c.asunto = as; c.cuerpo = cu; save(); } }
  v.innerHTML = `
    <div class="sectionbar"><h2><button class="btn small back" data-volver>← ${f ? esc(f.nombre) : 'Emails'}</button> ${esc(c.nombre || 'Email')}</h2><div class="actions"><span class="chip ${CAMP_ESTADOS[c.estado][1]}">${CAMP_ESTADOS[c.estado][0]}</span><button class="btn small" data-dup>Duplicar</button><button class="btn ghost small" data-borrar>Borrar</button></div></div>
    <div class="grid-2"><div>
      <div class="card"><h3>1 · Escribe el email</h3>
        <div class="row"><div><label>Nombre (solo lo veis vosotros)</label><input data-k="nombre" value="${esc(c.nombre)}"></div><div><label>Feria</label><select data-k="feriaId"><option value="">Ninguna</option>${db.ferias.map(x => `<option value="${x.id}" ${x.id === c.feriaId ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></div></div>
        <div class="row"><div><label>Fecha prevista</label><input type="date" data-k="fecha" value="${c.fecha}"></div><div><label>Idioma</label><select data-k="idioma"><option value="es" ${c.idioma === 'es' ? 'selected' : ''}>Español</option><option value="en" ${c.idioma === 'en' ? 'selected' : ''}>Inglés</option></select></div></div>
        <div class="field"><label>Asunto</label><input data-k="asunto" value="${esc(c.asunto)}"></div>
        <div class="field"><label>Texto</label><textarea data-k="cuerpo" rows="14">${esc(c.cuerpo)}</textarea><div class="hint">{nombre} y {empresa} se cambian solos por los de cada persona.</div></div></div>
      <div class="card"><h3>2 · Elige a quién</h3>
        ${Object.entries(FUENTES).filter(([k]) => k !== 'feria' || f).map(([k, t]) => `<label class="check fila"><input type="checkbox" data-aud="${k}" ${a[k] ? 'checked' : ''}> ${k === 'feria' ? 'Contactos de ' + esc(f.nombre) : t}</label>`).join('')}
        <div class="field" style="margin-top:10px"><label>Otros emails</label><textarea data-k="extra" rows="2" placeholder="Separados por comas o en líneas distintas">${esc(c.extra)}</textarea></div></div>
      <div class="card"><h3>3 · Envía</h3><div id="ca-dest"></div></div>
    </div><div><div class="card mail-card"><h3>Así lo verán</h3><div class="hint" id="ca-as"></div><div id="ca-prev" class="mailprev"></div></div></div></div>`;
  const prev = () => { const d = pendientes(c)[0] || destinatarios(c)[0]; $('#ca-as').innerHTML = `Asunto: <b>${esc(rellena(c.asunto, d)) || '—'}</b>`; $('#ca-prev').innerHTML = emailHTML(c, c.modo === 'uno' ? d : null); };
  prev(); pintaDest();
  v.oninput = ev => { const t = ev.target, k = t.dataset.k; if (!k || t.tagName === 'SELECT' || t.type === 'date') return; c[k] = t.value; if (k === 'asunto' || k === 'cuerpo') c.auto = false; save(); if (k === 'extra') pintaDest(); prev(); };
  v.onchange = ev => {
    const t = ev.target, ds = t.dataset;
    if (ds.aud) { a[ds.aud] = t.checked; save(); pintaDest(); return prev(); }
    if (ds.ex) { c.excluidos = t.checked ? c.excluidos.filter(e => e !== ds.ex) : [...c.excluidos, ds.ex]; save(); pintaDest(); return prev(); }
    if (ds.k === 'idioma' || ds.k === 'feriaId') {
      c[ds.k] = t.value;
      if (!c.auto && ds.k === 'idioma' && confirm('¿Cambiar también el texto por el de la plantilla en ese idioma? Se pierde lo que hayas escrito.')) c.auto = true;
      if (c.auto) [c.asunto, c.cuerpo] = textoPlantilla(c);
      save(); return renderCampana();
    }
    if (ds.k === 'fecha') { c.fecha = t.value; save(); }
    if (ds.k === 'nombre') renderCampana();
  };
  v.onclick = async ev => {
    const t = ev.target.closest('button'); if (!t) return; const ds = t.dataset;
    const marca = l => { l.forEach(e => { if (!c.enviados.some(x => x.id === e)) c.enviados.push({ id: e, fecha: today() }); }); c.estado = pendientes(c).length ? 'lista' : 'enviada'; save(); renderCampana(); };
    if (ds.volver !== undefined) return f ? abrirFeria(f.id, 'emails') : go('emails');
    if (ds.dup !== undefined) { const n = { ...structuredClone(c), id: uid(), nombre: c.nombre + ' (copia)', estado: 'borrador', enviados: [], fecha: '', creada: today() }; db.campanas.push(n); save(); return abrirCampana(n.id); }
    if (ds.borrar !== undefined) { if (confirm('¿Borrar este email? No se puede recuperar.')) { db.campanas = db.campanas.filter(x => x !== c); save(); f ? abrirFeria(f.id, 'emails') : go('emails'); } return; }
    if (ds.modo) { c.modo = ds.modo; save(); pintaDest(); return prev(); }
    if (ds.prep) {
      if (!c.asunto.trim()) return toast('Falta el asunto');
      const uno = c.modo === 'uno', l = pendientes(c), g = uno ? l.filter(d => d.email === ds.prep) : l.slice(0, LOTE), d = uno ? g[0] : null;
      if (!g.length) return;
      if (/\[[^\]]+\]/.test(c.cuerpo + c.asunto) && !confirm('En el texto queda algo entre [corchetes] sin rellenar. ¿Seguir?')) return;
      if (!(await copiaRica(emailHTML(c, d), emailTXT(c, d)))) return;
      const as = encodeURIComponent(rellena(c.asunto, d));
      abreCorreo(uno ? `${encodeURIComponent(d.email)}?subject=${as}` : `?bcc=${g.map(x => encodeURIComponent(x.email)).join(',')}&subject=${as}`);
      toast('Email copiado: pégalo en el mensaje (Ctrl+V) y envíalo');
      return;
    }
    if (ds.env) return marca(ds.env === '*' ? pendientes(c).slice(0, LOTE).map(d => d.email) : [ds.env]);
  };
}
function pintaDest() {
  const c = campana(curCamp), box = $('#ca-dest'); if (!c || !box) return;
  const todos = destinatarios(c), pend = pendientes(c), uno = c.modo === 'uno';
  const cargando = (c.audiencia.web || c.audiencia.newsletter) && !crm.lista;
  box.innerHTML = `<div class="filters"><div class="seg"><button class="${uno ? 'on' : ''}" data-modo="uno">Uno a uno</button><button class="${uno ? '' : 'on'}" data-modo="grupo">En grupo</button></div>
      <span class="hint">${uno ? 'Cada persona recibe el suyo, con su nombre.' : `En copia oculta, de ${LOTE} en ${LOTE}. Nadie ve a los demás.`}</span></div>
    ${cargando ? `<p class="hint">${esc(crm.error || 'Cargando los contactos de la web…')}</p>` : ''}
    ${todos.length ? `<p><b>${pend.length}</b> por enviar · ${c.enviados.length} enviados</p>
      ${!uno && pend.length ? `<div class="actions" style="margin-bottom:12px"><button class="btn primary" data-prep="*">Copiar y abrir mi correo (${Math.min(LOTE, pend.length)})</button><button class="btn" data-env="*">Marcar como enviado</button></div>` : ''}
      <div class="dest">${todos.map(d => { const env = c.enviados.some(x => x.id === d.email), ex = c.excluidos.includes(d.email);
        return `<div class="${env ? 'env' : ex ? 'ex' : ''}"><label class="check"><input type="checkbox" data-ex="${esc(d.email)}" ${ex ? '' : 'checked'} ${env ? 'disabled' : ''}><span>${esc(d.nombre || d.empresa || d.email)}<small>${esc(d.nombre || d.empresa ? d.email : '')} ${d.de}</small></span></label>
          ${env ? '<span class="chip verde">Enviado</span>' : uno && !ex ? `<span class="actions"><button class="btn small primary" data-prep="${esc(d.email)}">Preparar</button><button class="btn small" data-env="${esc(d.email)}" title="Marcar como enviado">Enviado ✓</button></span>` : ''}</div>`; }).join('')}</div>
      <p class="hint">«${uno ? 'Preparar' : 'Copiar y abrir mi correo'}» copia el email con su diseño y abre tu correo con el asunto y la dirección puestos. Solo tienes que pegar y enviar.</p>`
    : cargando ? '' : '<p class="hint">Todavía no hay nadie con email en lo que has elegido.</p>'}`;
}

function bajarCSV(nombre, cols, filas) {
  // Lo escribe gente de fuera: se neutraliza lo que Excel pudiera tomar por una fórmula.
  const cel = x => { let s = String(x ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  if (!filas.length) return toast('No hay nadie en esta lista');
  download(new Blob(['\ufeff' + [cols.map(c => cel(c[0])), ...filas.map(r => cols.map(c => cel(r[c[1]])))].map(r => r.join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${nombre.replace(/[\\/:*?"<>|]/g, '')} ${today()}.csv`);
}

VIEWS.emails = renderEmails; VIEWS.campana = renderCampana; PARENT.campana = 'emails';
