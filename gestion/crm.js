/* CETA · Gestión — Clientes → "Contactos de la web".
   Todo lo que llega por los formularios de ceta.aero (contacto y boletín), con su seguimiento.
   Va en su propia tabla de Supabase (supabase/contactos.sql), no con el resto de datos del panel. */
const CRM_ESTADOS = { nuevo: ['Nuevo', 'rojo'], contactado: ['Contactado', 'azul'], en_curso: ['En curso', 'naranja'], cliente: ['Cliente', 'verde'], descartado: ['Descartado', 'gris'], spam: ['Spam', 'gris'] };
const CRM_TIPOS = { contacto: 'Formulario de contacto', newsletter: 'Newsletter' };
let crm = { lista: null, error: '', q: '', estado: '', tipo: '', abierto: 0 };

const clientesTabs = on => `<div class="filters tabs">
  <button class="pill ${on === 'contactos' ? 'on' : ''}" data-crmgo="clientes">Contactos de la web</button>
  <button class="pill ${on === 'fichas' ? 'on' : ''}" data-crmgo="fichas">Fichas para facturar (${db.clientes.length})</button></div>`;
document.addEventListener('click', ev => { const b = ev.target.closest?.('[data-crmgo]'); if (b && db) go(b.dataset.crmgo); });

async function crmCargar() {
  try { const l = await Vault.contactos(); if (!db) return; crm.lista = l; crm.error = ''; }
  catch (e) { crm.error = e.message; }
  crmAviso();
}
function crmAviso() {
  const b = document.querySelector('.side nav [data-view="clientes"]');
  const n = (crm.lista || []).filter(c => c.estado === 'nuevo' && c.tipo === 'contacto').length;
  b.querySelector('.nav-n').textContent = n || '';
}
function crmFin() { crm = { lista: null, error: '', q: '', estado: '', tipo: '', abierto: 0 }; crmAviso(); }
/* Cada minuto mira si han llegado formularios nuevos (sin molestar a quien está escribiendo). */
async function crmMirar() {
  if (!db || document.hidden) return;
  const antes = JSON.stringify(crm.lista);
  await crmCargar();
  if (!db || !['clientes', 'inicio'].includes(view) || antes === JSON.stringify(crm.lista)) return;
  refreshSoon();
}
setInterval(crmMirar, 60000);

const crmFecha = iso => new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function crmFiltrados() {
  const w = norm(crm.q).split(/\s+/).filter(Boolean);
  return (crm.lista || []).filter(c => (crm.estado ? c.estado === crm.estado : c.estado !== 'spam') && (!crm.tipo || c.tipo === crm.tipo)
    && w.every(x => norm([c.nombre, c.empresa, c.email, c.telefono, c.asunto, c.mensaje, c.notas].join(' ')).includes(x)));
}
function crmTabla() {
  const l = crmFiltrados();
  if (!l.length) return `<div class="card empty">${crm.estado === 'spam' ? 'No hay spam.' : crm.lista.length ? 'Nada con ese filtro.' : 'Todavía no ha llegado ningún formulario.'}</div>`;
  return `<table class="list crm"><thead><tr><th>Fecha</th><th>Contacto</th><th>Origen</th><th>Asunto</th><th>Próximo paso</th><th>Estado</th></tr></thead><tbody>
    ${l.map(c => {
      const tarde = c.seguimiento && c.seguimiento < today() && !['cliente', 'descartado', 'spam'].includes(c.estado);
      return `<tr data-c="${c.id}" class="crm-row ${c.id === crm.abierto ? 'sel' : ''}">
        <td>${crmFecha(c.creado)}</td><td><button class="crm-name" data-abrir>${esc(c.nombre || c.email)}</button><div class="hint">${esc([c.empresa, c.nombre ? c.email : ''].filter(Boolean).join(' · '))}</div></td>
        <td class="hint">${CRM_TIPOS[c.tipo]}</td><td>${esc(c.asunto)}</td>
        <td class="${tarde ? 'warn' : ''}">${c.seguimiento ? fdate(c.seguimiento) : '—'}</td>
        <td><span class="chip ${CRM_ESTADOS[c.estado][1]}">${CRM_ESTADOS[c.estado][0]}</span></td></tr>
      ${c.id === crm.abierto ? `<tr data-c="${c.id}" class="crm-det"><td colspan="6"><div class="grid-2">
        <div>
          <div class="kv">
            <div><span>Email</span><b>${esc(c.email)}</b></div>
            ${[['Teléfono', c.telefono], ['Empresa', c.empresa], ['Idioma', c.idioma === 'en' ? 'Inglés' : c.idioma === 'es' ? 'Español' : ''], ['Página', c.pagina]].filter(x => x[1]).map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('')}
          </div>
          ${c.mensaje ? `<label style="margin-top:14px">Mensaje</label><div class="crm-msg">${esc(c.mensaje)}</div>` : ''}
        </div>
        <div>
          <div class="row"><div><label>Estado</label><select data-cf="estado">${Object.entries(CRM_ESTADOS).map(([k, v]) => `<option value="${k}" ${k === c.estado ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
            <div><label>Próximo paso (fecha)</label><input type="date" data-cf="seguimiento" value="${c.seguimiento || ''}"></div></div>
          <div class="field"><label>Notas de seguimiento</label><textarea data-cf="notas" rows="5" placeholder="Qué se ha hablado, qué hay que enviar…">${esc(c.notas)}</textarea></div>
          <div class="actions"><a class="btn primary small" href="mailto:${encodeURIComponent(c.email)}${c.asunto ? '?subject=' + encodeURIComponent('Re: ' + c.asunto) : ''}">Responder por email</a>
            <button class="btn small" data-ficha>Crear ficha para facturar</button><button class="btn small" data-spam>${c.estado === 'spam' ? 'No es spam' : 'Es spam'}</button><button class="btn ghost small" data-borrar>Borrar</button></div>
        </div></div></td></tr>` : ''}`; }).join('')}
  </tbody></table>`;
}

async function renderContactos() {
  const v = $('#view');
  const cab = `<div class="sectionbar"><h2>Clientes</h2>${crm.lista?.length ? '<button class="btn" id="crm-csv">Exportar a Excel (CSV)</button>' : ''}</div>${clientesTabs('contactos')}`;
  v.oninput = v.onchange = v.onclick = null;
  if (!crm.lista && !crm.error) {
    v.innerHTML = cab + '<div class="empty">Cargando contactos…</div>';
    await crmCargar();
    if (db && view === 'clientes') renderContactos();
    return;
  }
  if (!crm.lista) {
    v.innerHTML = cab + `<div class="card empty">${esc(crm.error)}<br><br><button class="btn" id="crm-re">Reintentar</button></div>`;
    v.onclick = ev => { if (ev.target.id === 'crm-re') { crm.error = ''; renderContactos(); } };
    return;
  }
  const n = e => crm.lista.filter(c => e ? c.estado === e : c.estado !== 'spam').length;
  v.innerHTML = cab + `
    <div class="filters tabs crm-f">${[['', 'Todos'], ...Object.entries(CRM_ESTADOS).map(([k, x]) => [k, x[0]])].map(([k, t]) => `<button class="pill ${crm.estado === k ? 'on' : ''}" data-est="${k}">${t} (${n(k)})</button>`).join('')}</div>
    <div class="filters"><input id="crm-q" placeholder="Buscar por nombre, empresa, email o mensaje…" value="${esc(crm.q)}" style="flex:1">
      <select id="crm-tipo"><option value="">Todos los formularios</option>${Object.entries(CRM_TIPOS).map(([k, t]) => `<option value="${k}" ${k === crm.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div id="crm-res">${crmTabla()}</div>`;
  const de = el => crm.lista.find(c => c.id === +el.closest('[data-c]')?.dataset.c);
  v.oninput = ev => { if (ev.target.id === 'crm-q') { crm.q = ev.target.value; $('#crm-res').innerHTML = crmTabla(); } };
  v.onchange = async ev => {
    const t = ev.target;
    if (t.id === 'crm-tipo') { crm.tipo = t.value; $('#crm-res').innerHTML = crmTabla(); return; }
    const k = t.dataset.cf, c = k && de(t); if (!c) return;
    const antes = c[k]; c[k] = t.value || (k === 'seguimiento' ? null : '');
    try { await Vault.cambiarContacto(c.id, { [k]: c[k] }); toast('Guardado ✓'); }
    catch (e) { c[k] = antes; toast('No se ha guardado: ' + e.message); if (k === 'notas') return; }
    crmAviso(); if (k !== 'notas' && view === 'clientes') renderContactos();
  };
  v.onclick = async ev => {
    const t = ev.target;
    if (t.dataset.est !== undefined) { crm.estado = t.dataset.est; return renderContactos(); }
    if (t.id === 'crm-csv') return crmCSV();
    const c = de(t); if (!c) return;
    if (t.dataset.ficha !== undefined) return crmFicha(c);
    if (t.dataset.spam !== undefined) {
      const e = c.estado === 'spam' ? 'nuevo' : 'spam';
      try { await Vault.cambiarContacto(c.id, { estado: e }); c.estado = e; crm.abierto = 0; crmAviso(); renderContactos(); toast(e === 'spam' ? 'A Spam. Lo que envíe ese correo irá ahí directamente' : 'Vuelve a Nuevo'); } catch (x) { toast(x.message); }
      return;
    }
    if (t.dataset.borrar !== undefined) {
      if (!confirm(`¿Borrar para siempre a ${c.nombre || c.email}? No se puede recuperar.`)) return;
      try { await Vault.borrarContacto(c.id); crm.lista = crm.lista.filter(x => x !== c); crmAviso(); renderContactos(); } catch (e) { toast(e.message); }
      return;
    }
    if (t.closest('.crm-row')) { crm.abierto = crm.abierto === c.id ? 0 : c.id; $('#crm-res').innerHTML = crmTabla(); }
  };
}
/* Pasa el contacto a una ficha de cliente (la que usan ofertas y facturas). */
async function crmFicha(c) {
  if (db.clientes.some(x => norm(x.email) === norm(c.email))) toast('Ya tenía ficha con ese email');
  else {
    db.clientes.unshift({ id: uid(), nombre: c.empresa || c.nombre, cif: '', direccion: '', cp: '', ciudad: '', pais: 'España', email: c.email, referencia: '', iva: 21, usuarioFinal: '' });
    save(); toast('Ficha creada: completa el CIF y la dirección');
  }
  try { await Vault.cambiarContacto(c.id, { estado: 'cliente' }); c.estado = 'cliente'; crmAviso(); } catch (e) { toast(e.message); }
  go('fichas');
}
function crmCSV() {
  // Lo escribe gente de fuera: se neutraliza lo que Excel pudiera tomar por una fórmula.
  const cel = x => { let s = String(x ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const cols = [['Fecha', c => crmFecha(c.creado)], ['Formulario', c => CRM_TIPOS[c.tipo]], ['Nombre', c => c.nombre], ['Empresa', c => c.empresa], ['Email', c => c.email], ['Teléfono', c => c.telefono],
    ['Asunto', c => c.asunto], ['Mensaje', c => c.mensaje], ['Idioma', c => c.idioma], ['Estado', c => CRM_ESTADOS[c.estado][0]], ['Próximo paso', c => c.seguimiento], ['Notas', c => c.notas]];
  const txt = [cols.map(c => cel(c[0])), ...crmFiltrados().map(c => cols.map(k => cel(k[1](c))))].map(r => r.join(';')).join('\r\n');
  download(new Blob(['\ufeff' + txt], { type: 'text/csv;charset=utf-8' }), `Contactos web CETA ${today()}.csv`);
}

VIEWS.clientes = renderContactos;
VIEWS.fichas = renderClientes;
PARENT.fichas = 'clientes';
