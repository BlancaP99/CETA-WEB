/* CETA · Gestión — Ferias de defensa: calendario del año y, para cada feria, sus datos, tareas,
   documentos, emails, contactos y gastos. Todo en db.ferias; los archivos, en el almacén privado
   de Supabase (supabase/documentos.sql). */
const FERIA_ESTADOS = { idea: ['Por decidir', 'gris'], confirmada: ['Vamos', 'azul'], hecha: ['Terminada', 'verde'], descartada: ['No vamos', 'gris'] };
const DOC_ESTADOS = { falta: ['Falta', 'rojo'], curso: ['En curso', 'naranja'], listo: ['Listo', 'verde'] };
/* Ferias del sector para añadir con un clic. "ok" = fecha comprobada en la web oficial (diciembre de 2026). */
const FERIAS_SECTOR = [
  { nombre: 'IDEX 2027', lugar: 'ADNEC, Abu Dabi (EAU)', inicio: '2027-01-25', fin: '2027-01-29', web: 'https://www.idexuae.ae' },
  { nombre: 'XPONENTIAL Europe 2027', lugar: 'Messe Düsseldorf (Alemania)', inicio: '2027-03-16', fin: '2027-03-18', web: 'https://www.xponential-europe.com', ok: 1 },
  { nombre: 'FEINDEF 2027', lugar: 'IFEMA Madrid', inicio: '2027-05-18', fin: '2027-05-20', web: 'https://www.feindef.com', ok: 1 },
  { nombre: 'Paris Air Show 2027', lugar: 'París-Le Bourget (Francia)', inicio: '2027-06-14', fin: '2027-06-20', web: 'https://www.siae.fr/en/', ok: 1 },
  { nombre: 'DSEI UK 2027', lugar: 'Excel London (Reino Unido)', inicio: '2027-09-07', fin: '2027-09-10', web: 'https://www.dsei.co.uk', ok: 1 },
  { nombre: 'Milipol Paris 2027', lugar: 'París (Francia)', inicio: '2027-11-16', fin: '2027-11-19', web: 'https://www.milipol.com' },
  { nombre: 'ILA Berlin 2028', lugar: 'Berlin ExpoCenter Airport (Alemania)', inicio: '2028-05-17', fin: '2028-05-21', web: 'https://www.ila-berlin.de', ok: 1 },
  { nombre: 'SOFINS 2027', lugar: 'Francia', inicio: '', fin: '', web: 'https://sofins-2027.fr' },
  { nombre: 'UNVEX (próxima edición)', lugar: 'España', inicio: '', fin: '', web: 'https://unvex.es' },
  { nombre: 'Eurosatory 2028', lugar: 'París (Francia)', inicio: '', fin: '', web: 'https://www.eurosatory.com' }
];
/* Tareas de partida: días antes (−) del primer día o después (+) del último. */
const FERIA_TAREAS = [
  ['Stand', [[-180, 'Reservar el espacio y firmar el contrato'], [-120, 'Pedir presupuestos de diseño y montaje'], [-90, 'Aprobar el diseño del stand'], [-45, 'Contratar electricidad, internet y mobiliario'], [-30, 'Enviar logo y ficha de CETA para el catálogo de la feria']]],
  ['Material', [[-60, 'Actualizar catálogos y fichas de RPAS (español e inglés)'], [-45, 'Pedir a los proveedores equipos o maquetas para exponer'], [-30, 'Imprimir catálogos, tarjetas y roll-ups'], [-21, 'Preparar vídeo o presentación para la pantalla']]],
  ['Viaje', [[-90, 'Reservar hotel y transporte del equipo'], [-30, 'Pedir acreditaciones del equipo'], [-20, 'Revisar permisos y seguro del material expuesto'], [-10, 'Organizar el envío del material al recinto'], [-5, 'Hacer el horario de turnos en el stand']]],
  ['Emails', [[-60, 'Enviar «Reserva la fecha» a clientes'], [-30, 'Enviar la invitación y pedir reuniones'], [-30, 'Poner la firma de correo con la feria'], [-7, 'Enviar el recordatorio con el número de stand'], [-21, 'Publicar la participación en Noticias y LinkedIn']]],
  ['Después', [[2, 'Pasar aquí los contactos y tarjetas recogidas'], [4, 'Enviar el agradecimiento a los contactos'], [14, 'Llamar a los contactos más interesados'], [21, 'Cerrar gastos y anotar qué mejorar']]]
];
const FERIA_DOCS = ['Contrato y factura del organizador', 'Manual del expositor', 'Plano y diseño del stand', 'Catálogos de RPAS', 'Dossier de empresa', 'Tarjetas de visita', 'Roll-up y vinilos', 'Acreditaciones', 'Seguro', 'Reservas de hotel y viaje'];
const FERIA_GASTOS = ['Suelo y stand', 'Diseño y montaje', 'Material impreso', 'Transporte del material', 'Viaje y hotel', 'Invitaciones y catering'];

let curFeria = '', feriaTab = 'resumen', feriaAnio = '', feriaSug = false, tareaFiltro = false;
const feriaDe = id => db.ferias.find(f => f.id === id);
const dia = d => new Date(d + 'T12:00:00');
const diasHasta = d => Math.round((dia(d) - dia(today())) / 864e5);
function rango(f, idioma = 'es') {
  if (!f.inicio) return idioma === 'en' ? 'dates to be confirmed' : 'fecha por confirmar';
  return new Intl.DateTimeFormat(idioma === 'en' ? 'en-GB' : 'es-ES', { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(dia(f.inicio), dia(f.fin || f.inicio)).replace(/\u2009/g, '');
}
const feriaEstado = f => f.estado === 'confirmada' && f.fin && f.fin < today() ? 'hecha' : f.estado;
const feriaActiva = f => ['idea', 'confirmada'].includes(feriaEstado(f));
function cuenta(f) {
  if (!f.inicio) return 'Sin fecha';
  const n = diasHasta(f.inicio);
  return n > 1 ? `Faltan ${n} días` : n === 1 ? 'Es mañana' : (f.fin || f.inicio) >= today() ? 'En marcha' : 'Terminada';
}
const fechaTarea = (f, dias) => !f.inicio ? '' : addDays(dias < 0 ? f.inicio : (f.fin || f.inicio), dias);
const progreso = f => ({ h: f.tareas.filter(t => t.hecha).length, n: f.tareas.length });
const barra = f => { const p = progreso(f); return `<div class="prog"><i style="width:${p.n ? Math.round(p.h / p.n * 100) : 0}%"></i></div>`; };
const urlOk = u => /^https?:\/\//i.test(u || '') ? u : u ? 'https://' + String(u).replace(/^[a-z][a-z0-9+.-]*:/i, '') : '';

function nuevaFeria(x = {}) {
  const f = {
    id: uid(), nombre: x.nombre || '', lugar: x.lugar || '', inicio: x.inicio || '', fin: x.fin || '', web: x.web || '', estado: 'idea',
    fechaSegura: !!x.ok, stand: '', responsable: '', equipo: '', objetivo: '', notas: '', contactos: [],
    docs: FERIA_DOCS.map(nombre => ({ id: uid(), nombre, estado: 'falta', enlace: '', archivo: '', archivoNombre: '' })),
    gastos: FERIA_GASTOS.map(concepto => ({ id: uid(), concepto, previsto: 0, real: 0, pagado: false }))
  };
  f.tareas = FERIA_TAREAS.flatMap(([area, l]) => l.map(([dias, txt]) => ({ id: uid(), area, txt, dias, fecha: fechaTarea(f, dias), quien: '', hecha: false })));
  db.ferias.push(f); save();
  return f;
}
function abrirFeria(id, tab = 'resumen') { curFeria = id; feriaTab = tab; tareaFiltro = false; go('feria'); }

/* ---------------- calendario y lista ---------------- */
function renderFerias() {
  const v = $('#view'), hoy = today();
  const orden = [...db.ferias].sort((a, b) => (a.inicio || '9').localeCompare(b.inicio || '9'));
  const activas = orden.filter(feriaActiva), resto = orden.filter(f => !feriaActiva(f)).reverse();
  if (!feriaAnio) feriaAnio = (activas.find(f => f.inicio)?.inicio || hoy).slice(0, 4);
  const faltan = FERIAS_SECTOR.filter(s => !db.ferias.some(f => norm(f.nombre) === norm(s.nombre)));
  const sug = feriaSug || !db.ferias.length;
  const mes = i => {
    const k = `${feriaAnio}-${String(i + 1).padStart(2, '0')}`;
    const fs = orden.filter(f => f.inicio && f.estado !== 'descartada' && f.inicio.slice(0, 7) <= k && (f.fin || f.inicio).slice(0, 7) >= k);
    const cs = db.campanas.filter(c => (c.fecha || '').startsWith(k));
    return `<div class="mes ${hoy.startsWith(k) ? 'hoy' : ''}"><b>${new Date(2020, i, 1).toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')}</b>
      ${fs.map(f => `<button class="ev ${feriaEstado(f)}" data-f="${f.id}">${f.inicio.startsWith(k) ? +f.inicio.slice(8) + ' · ' : ''}${esc(f.nombre)}</button>`).join('')}
      ${cs.map(c => `<button class="ev mail" data-camp="${c.id}">${+c.fecha.slice(8)} · ✉ ${esc(c.nombre)}</button>`).join('')}</div>`;
  };
  const tarjeta = f => {
    const e = FERIA_ESTADOS[feriaEstado(f)], p = progreso(f), tarde = f.tareas.filter(t => !t.hecha && t.fecha && t.fecha < hoy).length;
    return `<button class="card feria" data-f="${f.id}">
      <span class="feria-top"><span class="chip ${e[1]}">${e[0]}</span><span class="hint">${feriaActiva(f) ? cuenta(f) : ''}</span></span>
      <strong>${esc(f.nombre || 'Sin nombre')}</strong>
      <span class="hint">${rango(f)}${f.inicio && !f.fechaSegura ? ' (por confirmar)' : ''}<br>${esc(f.lugar) || '&nbsp;'}</span>
      ${barra(f)}<span class="hint">${p.h} de ${p.n} tareas${tarde && feriaActiva(f) ? ` · <span class="warn">${tarde} con retraso</span>` : ''}</span></button>`;
  };
  v.innerHTML = `
    <div class="sectionbar"><h2>Ferias</h2><div class="actions">${db.ferias.length ? `<button class="btn" id="fe-sug">${sug ? 'Ocultar ferias del sector' : 'Ver ferias del sector'}</button>` : ''}<button class="btn primary" id="fe-new">+ Nueva feria</button></div></div>
    <div class="card"><div class="cal-h"><button class="btn small" data-an="-1" aria-label="Año anterior">‹</button><h3>${feriaAnio}</h3><button class="btn small" data-an="1" aria-label="Año siguiente">›</button></div>
      <div class="cal">${Array.from({ length: 12 }, (_, i) => mes(i)).join('')}</div></div>
    ${sug && faltan.length ? `<div class="card"><h3>Ferias del sector</h3><p class="hint">Añade las que os interesen: se crean ya con sus tareas, documentos y gastos.</p>
      <div class="sug">${faltan.map(s => `<div><div><b>${esc(s.nombre)}</b><div class="hint">${rango(s)} · ${esc(s.lugar)}${s.inicio && !s.ok ? ' · <span class="warn">confirmar la fecha</span>' : ''}</div></div>
        <button class="btn small" data-sug="${FERIAS_SECTOR.indexOf(s)}">Añadir</button></div>`).join('')}</div></div>` : ''}
    ${activas.length ? `<div class="tiles">${activas.map(tarjeta).join('')}</div>` : ''}
    ${resto.length ? `<details class="fold-l"><summary>Terminadas y descartadas (${resto.length})</summary><div class="tiles">${resto.map(tarjeta).join('')}</div></details>` : ''}`;
  v.oninput = v.onchange = null;
  v.onclick = ev => {
    const t = ev.target.closest('button'); if (!t) return; const ds = t.dataset;
    if (ds.f) return abrirFeria(ds.f);
    if (ds.camp) return abrirCampana(ds.camp);
    if (ds.an) { feriaAnio = String(+feriaAnio + +ds.an); return renderFerias(); }
    if (ds.sug) { const f = nuevaFeria(FERIAS_SECTOR[+ds.sug]); feriaSug = true; if (f.inicio) feriaAnio = f.inicio.slice(0, 4); toast(`${f.nombre} añadida`); return renderFerias(); }
    if (t.id === 'fe-sug') { feriaSug = !sug; return renderFerias(); }
    if (t.id === 'fe-new') { abrirFeria(nuevaFeria().id); $('[data-k=nombre]').focus(); }
  };
}

/* ---------------- una feria ---------------- */
const FERIA_TABS = { resumen: 'Resumen', tareas: 'Tareas', docs: 'Documentos', emails: 'Emails', contactos: 'Contactos', gastos: 'Gastos' };
function renderFeria() {
  const f = feriaDe(curFeria); if (!f) return go('ferias');
  const v = $('#view'), p = progreso(f);
  const n = { tareas: p.n - p.h, docs: f.docs.filter(d => d.estado !== 'listo').length, emails: db.campanas.filter(c => c.feriaId === f.id).length, contactos: f.contactos.length };
  v.innerHTML = `
    <div class="sectionbar"><h2><button class="btn small back" data-volver>← Ferias</button> ${esc(f.nombre || 'Nueva feria')}</h2>
      <div class="actions"><span class="chip ${FERIA_ESTADOS[feriaEstado(f)][1]}">${FERIA_ESTADOS[feriaEstado(f)][0]}</span><span class="hint">${rango(f)}${feriaActiva(f) && f.inicio ? ' · <b>' + cuenta(f) + '</b>' : ''}</span></div></div>
    <div class="subtabs">${Object.entries(FERIA_TABS).map(([k, t]) => `<button class="${k === feriaTab ? 'on' : ''}" data-tab="${k}">${t}${n[k] ? ` <i>${n[k]}</i>` : ''}</button>`).join('')}</div>
    <div id="fe-body">${({ resumen: fResumen, tareas: fTareas, docs: fDocs, emails: fEmails, contactos: fContactos, gastos: fGastos })[feriaTab](f)}</div>`;
  const de = (el, k) => f[k].find(x => x.id === el.closest('[data-id]')?.dataset.id);
  v.oninput = ev => {
    const t = ev.target, ds = t.dataset;
    if (t.type === 'file' || t.type === 'checkbox' || t.tagName === 'SELECT' || t.type === 'date') return;
    if (ds.k) f[ds.k] = t.value;
    else if (ds.l) { const x = de(t, ds.l); if (!x) return; x[ds.c] = t.type === 'number' ? +t.value || 0 : t.value; if (ds.l === 'gastos') $('#ga-tot').innerHTML = gastosTot(f); }
    else return;
    save();
  };
  v.onchange = ev => {
    const t = ev.target, ds = t.dataset;
    if (t.type === 'file') return subirDoc(f, de(t, 'docs'), t.files[0]);
    if (ds.k && (t.type === 'date' || t.tagName === 'SELECT')) {
      f[ds.k] = t.value;
      if (ds.k === 'inicio' && f.inicio && (!f.fin || f.fin < f.inicio)) f.fin = f.inicio;
      if (ds.k === 'inicio' || ds.k === 'fin') {
        if (f.inicio && f.fin < f.inicio) { f.fin = f.inicio; toast('El último día no puede ser antes del primero'); }
        f.fechaSegura = true;
        f.tareas.forEach(x => { if (!x.hecha && x.dias != null) x.fecha = fechaTarea(f, x.dias); });
      }
      save(); return renderFeria();
    }
    if (ds.k === 'nombre') return renderFeria();
    if (ds.l && (t.type === 'date' || t.type === 'checkbox' || t.tagName === 'SELECT')) {
      const x = de(t, ds.l); if (!x) return;
      x[ds.c] = t.type === 'checkbox' ? t.checked : t.value;
      if (ds.l === 'tareas' && ds.c === 'fecha') x.dias = null;     // fecha puesta a mano: ya no se mueve con la feria
      save(); return renderFeria();
    }
    if (t.id === 'ta-pend') { tareaFiltro = t.checked; renderFeria(); }
  };
  v.onclick = async ev => {
    const t = ev.target.closest('button, a[data-abrir]'); if (!t) return; const ds = t.dataset;
    if (ds.volver !== undefined) return go('ferias');
    if (ds.tab) { feriaTab = ds.tab; guardarVista(); return renderFeria(); }
    if (ds.addt) { const x = { id: uid(), area: ds.addt, txt: '', dias: null, fecha: '', quien: '', hecha: false }; f.tareas.push(x); save(); renderFeria(); return $(`[data-id="${x.id}"] [data-c=txt]`)?.focus(); }
    if (t.id === 'do-add') { const x = { id: uid(), nombre: '', estado: 'falta', enlace: '', archivo: '', archivoNombre: '' }; f.docs.push(x); save(); renderFeria(); return $(`[data-id="${x.id}"] [data-c=nombre]`).focus(); }
    if (t.id === 'ga-add') { const x = { id: uid(), concepto: '', previsto: 0, real: 0, pagado: false }; f.gastos.push(x); save(); renderFeria(); return $(`[data-id="${x.id}"] [data-c=concepto]`).focus(); }
    if (ds.quitar) {
      const x = de(t, ds.quitar);
      if (x.archivo) { if (!confirm(`¿Borrar «${x.nombre}» y su archivo? No se puede recuperar.`)) return; try { await Vault.borrarDocs([x.archivo]); } catch (e) { return toast(e.message); } }
      else if (ds.quitar === 'contactos' && !confirm(`¿Borrar a ${x.nombre || x.email}?`)) return;
      f[ds.quitar] = f[ds.quitar].filter(y => y !== x); save(); return renderFeria();
    }
    if (ds.verdoc !== undefined) return verDoc(de(t, 'docs'));
    if (ds.plantilla) return abrirCampana(nuevaCampana(ds.plantilla, f.id).id);
    if (ds.camp) return abrirCampana(ds.camp);
    if (ds.firma !== undefined) { firmaFeria = f.id; emailTab = 'firma'; return go('emails'); }
    if (t.id === 'co-add') return addContacto(f);
    if (t.id === 'co-csv') return bajarCSV(`Contactos ${f.nombre}`, [['Nombre', 'nombre'], ['Empresa', 'empresa'], ['Email', 'email'], ['Teléfono', 'telefono'], ['Interés', 'interes'], ['Nota', 'nota']], f.contactos);
    if (ds.ficha !== undefined) {
      const c = de(t, 'contactos');
      if (c.email && db.clientes.some(x => norm(x.email) === norm(c.email))) return toast('Ya tiene ficha en Clientes');
      const id = uid();
      db.clientes.unshift({ id, nombre: c.empresa || c.nombre, cif: '', direccion: '', cp: '', ciudad: '', pais: 'España', email: c.email, referencia: '', iva: 21, usuarioFinal: '' });
      save(); return abrirCliente(id);
    }
    if (t.id === 'fe-del') {
      const arch = f.docs.map(d => d.archivo).filter(Boolean);
      if (!confirm(`¿Borrar ${f.nombre || 'esta feria'} con sus tareas, ${arch.length ? arch.length + ' archivos, ' : ''}contactos y gastos? No se puede recuperar.`)) return;
      try { if (arch.length) await Vault.borrarDocs(arch); } catch (e) { return toast(e.message); }
      db.ferias = db.ferias.filter(x => x.id !== f.id); db.campanas.forEach(c => { if (c.feriaId === f.id) c.feriaId = ''; });
      save(); go('ferias');
    }
  };
}

const lineaTarea = (t, conArea) => `<div class="tarea ${t.hecha ? 'ok' : ''}" data-id="${t.id}">
  <input type="checkbox" data-l="tareas" data-c="hecha" ${t.hecha ? 'checked' : ''} aria-label="Hecha">
  ${conArea ? `<span>${esc(t.txt)}</span>` : `<textarea class="lim" rows="1" data-l="tareas" data-c="txt" placeholder="¿Qué hay que hacer?" aria-label="Tarea">${esc(t.txt)}</textarea>`}
  ${conArea ? `<span class="tag">${esc(t.area)}</span>` : `<input class="lim q" data-l="tareas" data-c="quien" value="${esc(t.quien)}" placeholder="Quién" aria-label="Quién">`}
  <input type="date" class="lim ${!t.hecha && t.fecha && t.fecha < today() ? 'warn' : ''}" data-l="tareas" data-c="fecha" value="${t.fecha}" aria-label="Fecha">
  ${conArea ? '' : '<button class="btn ghost small" data-quitar="tareas" title="Quitar" aria-label="Quitar tarea">✕</button>'}</div>`;

function fResumen(f) {
  const prox = f.tareas.filter(t => !t.hecha).sort((a, b) => (a.fecha || '9').localeCompare(b.fecha || '9')).slice(0, 6), p = progreso(f);
  return `<div class="grid-2">
    <div class="card"><h3>Datos</h3>
      <div class="field"><label>Nombre</label><input data-k="nombre" value="${esc(f.nombre)}" placeholder="Ej. FEINDEF 2027"></div>
      <div class="row three"><div><label>Estado</label><select data-k="estado">${Object.entries(FERIA_ESTADOS).map(([k, e]) => `<option value="${k}" ${k === f.estado ? 'selected' : ''}>${e[0]}</option>`).join('')}</select></div>
        <div><label>Primer día</label><input type="date" data-k="inicio" value="${f.inicio}"></div><div><label>Último día</label><input type="date" data-k="fin" value="${f.fin}"></div></div>
      ${f.inicio && !f.fechaSegura ? '<p class="hint warn">Fecha por confirmar en la web oficial.</p>' : ''}
      <div class="row"><div><label>Lugar</label><input data-k="lugar" value="${esc(f.lugar)}"></div><div><label>Pabellón y stand</label><input data-k="stand" value="${esc(f.stand)}" placeholder="Ej. Pabellón 8 · 8C12"></div></div>
      <div class="row"><div><label>Responsable</label><input data-k="responsable" value="${esc(f.responsable)}"></div><div><label>Quién va</label><input data-k="equipo" value="${esc(f.equipo)}"></div></div>
      <div class="field"><label>Web de la feria ${f.web ? `<a class="lnk" href="${esc(urlOk(f.web))}" target="_blank" rel="noopener">abrir ↗</a>` : ''}</label><input data-k="web" value="${esc(f.web)}"></div>
      <div class="field"><label>Qué queremos conseguir</label><textarea data-k="objetivo" rows="2">${esc(f.objetivo)}</textarea></div>
      <div class="field"><label>Notas</label><textarea data-k="notas" rows="3">${esc(f.notas)}</textarea></div>
      <button class="btn ghost small" id="fe-del">Borrar feria</button></div>
    <div><div class="card"><h3>Lo siguiente</h3>${barra(f)}<p class="hint">${p.h} de ${p.n} tareas hechas</p>
        ${prox.map(t => lineaTarea(t, true)).join('') || '<p class="hint">Todo hecho ✓</p>'}<button class="btn small" data-tab="tareas" style="margin-top:12px">Ver todas</button></div>
      <div class="card"><h3>Gastos</h3><div class="kv" id="ga-tot">${gastosTot(f)}</div></div></div></div>`;
}
function fTareas(f) {
  const areas = [...new Set([...FERIA_TAREAS.map(a => a[0]), ...f.tareas.map(t => t.area)])];
  return `<div class="filters"><label class="check"><input type="checkbox" id="ta-pend" ${tareaFiltro ? 'checked' : ''}> Solo pendientes</label><span class="hint">Si cambias la fecha de la feria, las tareas se mueven solas.</span></div>
    ${areas.map(a => { const l = f.tareas.filter(t => t.area === a && (!tareaFiltro || !t.hecha)).sort((x, y) => (x.fecha || '9').localeCompare(y.fecha || '9'));
      return `<div class="card"><h3>${esc(a)}</h3>${l.map(t => lineaTarea(t)).join('')}<button class="btn small" data-addt="${esc(a)}" style="margin-top:10px">+ Tarea</button></div>`; }).join('')}`;
}
function fDocs(f) {
  return `<div class="card"><h3>Documentos del stand y de la feria</h3>
    ${f.docs.map(d => `<div class="docu" data-id="${d.id}">
      <select class="st ${DOC_ESTADOS[d.estado][1]}" data-l="docs" data-c="estado" aria-label="Estado">${Object.entries(DOC_ESTADOS).map(([k, e]) => `<option value="${k}" ${k === d.estado ? 'selected' : ''}>${e[0]}</option>`).join('')}</select>
      <input class="lim" data-l="docs" data-c="nombre" value="${esc(d.nombre)}" placeholder="Nombre del documento" aria-label="Documento">
      <input class="lim" data-l="docs" data-c="enlace" value="${esc(d.enlace)}" placeholder="Pega un enlace (opcional)" aria-label="Enlace">
      <span class="actions">${d.archivo || d.enlace ? `<button class="btn small" data-verdoc title="${esc(d.archivoNombre || d.enlace)}">Abrir</button>` : ''}
        <label class="btn small">${d.archivo ? 'Cambiar' : 'Subir archivo'}<input type="file" hidden></label><button class="btn ghost small" data-quitar="docs" title="Quitar" aria-label="Quitar documento">✕</button></span></div>`).join('')}
    <button class="btn small" id="do-add" style="margin-top:12px">+ Documento</button><span class="hint"> &nbsp;Hasta 50 MB por archivo. Solo los ve quien entra en el panel.</span></div>`;
}
async function subirDoc(f, d, file) {
  if (!d || !file) return;
  if (file.size > 50 * 1048576) return toast('El archivo pasa de 50 MB: súbelo a OneDrive y pega el enlace');
  toast('Subiendo ' + file.name + '…');
  try {
    const limpio = file.name.normalize('NFD').replace(/[^\w.\- ]/g, '').replace(/\s+/g, '-').slice(-80) || 'archivo';
    const ruta = `ferias/${f.id}/${uid()}-${limpio}`, viejo = d.archivo;
    await Vault.subirDoc(ruta, file);
    // Mientras se subía han podido llegar cambios de otra persona: se busca de nuevo el documento.
    const dd = feriaDe(f.id)?.docs.find(x => x.id === d.id);
    if (!dd) { await Vault.borrarDocs([ruta]); return toast('Ese documento se ha borrado mientras se subía'); }
    dd.archivo = ruta; dd.archivoNombre = file.name; if (dd.estado === 'falta') dd.estado = 'listo';
    await writeNow();
    if (viejo) Vault.borrarDocs([viejo]).catch(() => {});
    toast('Archivo guardado ✓');
  } catch (e) { toast(e.message); }
  if (view === 'feria') renderFeria();
}
async function verDoc(d) {
  if (!d.archivo) return window.open(urlOk(d.enlace), '_blank', 'noopener');
  const w = window.open('', '_blank');
  try { const u = await Vault.urlDoc(d.archivo); if (w) { w.opener = null; w.location = u; } else location.href = u; }
  catch (e) { w?.close(); toast(e.message); }
}
function fEmails(f) {
  const l = db.campanas.filter(c => c.feriaId === f.id);
  return `<div class="card"><h3>Preparar un email</h3><div class="sug">${['fecha', 'invitacion', 'recordatorio', 'gracias'].map(k => `<div><div><b>${PLANTILLAS[k].t}</b><div class="hint">${PLANTILLAS[k].d}</div></div><button class="btn small" data-plantilla="${k}">Preparar</button></div>`).join('')}
      <div><div><b>Firma de correo</b><div class="hint">Tu firma con el aviso «Nos vemos en ${esc(f.nombre || 'la feria')}»</div></div><button class="btn small" data-firma>Hacer firma</button></div></div></div>
    ${l.length ? `<div class="card"><h3>Emails de esta feria</h3>${listaCampanas(l)}</div>` : ''}`;
}
function fContactos(f) {
  return `<div class="card"><h3>Añadir contacto</h3><div class="alta">
      <input id="co-nombre" placeholder="Nombre"><input id="co-empresa" placeholder="Empresa o unidad"><input id="co-email" type="email" placeholder="Email"><input id="co-telefono" type="tel" placeholder="Teléfono">
      <select id="co-interes"><option value="Alto">Interés alto</option><option value="Medio" selected>Interés medio</option><option value="Bajo">Interés bajo</option></select>
      <input id="co-nota" placeholder="De qué hablasteis"><button class="btn primary" id="co-add">Añadir</button></div></div>
    ${f.contactos.length ? `<div class="filters"><button class="btn small" data-plantilla="gracias">✉ Preparar agradecimiento</button><button class="btn small" id="co-csv">Exportar a Excel (CSV)</button></div>
    <table class="list"><thead><tr><th>Contacto</th><th>Email y teléfono</th><th>Interés</th><th>Nota</th><th></th></tr></thead><tbody>${f.contactos.map(c => `<tr data-id="${c.id}"><td><b>${esc(c.nombre)}</b><div class="hint">${esc(c.empresa)}</div></td><td>${esc(c.email)}<div class="hint">${esc(c.telefono)}</div></td>
      <td><span class="chip ${{ Alto: 'verde', Medio: 'azul' }[c.interes] || 'gris'}">${esc(c.interes)}</span></td><td><input class="lim" data-l="contactos" data-c="nota" value="${esc(c.nota)}" placeholder="Nota" aria-label="Nota"></td>
      <td><div class="actions" style="justify-content:flex-end"><button class="btn small" data-ficha>Crear cliente</button><button class="btn ghost small" data-quitar="contactos" title="Borrar" aria-label="Borrar contacto">✕</button></div></td></tr>`).join('')}</tbody></table>` : '<div class="card empty">Aquí irán las personas que conozcáis en la feria.<br>Se pueden apuntar desde el móvil, en el propio stand.</div>'}`;
}
function addContacto(f) {
  const c = { id: uid(), fecha: today() };
  for (const k of ['nombre', 'empresa', 'email', 'telefono', 'interes', 'nota']) c[k] = $('#co-' + k).value.trim();
  if (!c.nombre && !c.email && !c.empresa) return toast('Escribe al menos el nombre');
  if (c.email && !EMAIL_RE.test(c.email)) return toast('Revisa el email');
  f.contactos.unshift(c); save(); renderFeria(); $('#co-nombre').focus(); toast('Contacto añadido');
}
function gastosTot(f) {
  const s = k => f.gastos.reduce((a, g) => a + (+g[k] || 0), 0), pr = s('previsto'), re = s('real');
  return `<div><span>Previsto</span><b>${eur(pr)}</b></div><div><span>Gastado</span><b>${eur(re)}</b></div><div><span>${re > pr ? 'Te has pasado' : 'Queda'}</span><b class="${re > pr ? 'warn' : ''}">${eur(Math.abs(pr - re))}</b></div>`;
}
function fGastos(f) {
  return `<div class="grid-2"><div class="card"><h3>Gastos</h3><div class="gasto gh"><span>Concepto</span><span>Previsto €</span><span>Real €</span><span>Pagado</span><span></span></div>
    ${f.gastos.map(g => `<div class="gasto" data-id="${g.id}"><input class="lim" data-l="gastos" data-c="concepto" value="${esc(g.concepto)}" placeholder="Concepto" aria-label="Concepto">
      <input type="number" step="any" min="0" data-l="gastos" data-c="previsto" value="${g.previsto || ''}" aria-label="Previsto"><input type="number" step="any" min="0" data-l="gastos" data-c="real" value="${g.real || ''}" aria-label="Real">
      <input type="checkbox" data-l="gastos" data-c="pagado" ${g.pagado ? 'checked' : ''} aria-label="Pagado"><button class="btn ghost small" data-quitar="gastos" title="Quitar" aria-label="Quitar gasto">✕</button></div>`).join('')}
    <button class="btn small" id="ga-add" style="margin-top:12px">+ Gasto</button></div>
    <div class="card"><h3>Total</h3><div class="kv" id="ga-tot">${gastosTot(f)}</div></div></div>`;
}

VIEWS.ferias = renderFerias; VIEWS.feria = renderFeria; PARENT.feria = 'ferias';
