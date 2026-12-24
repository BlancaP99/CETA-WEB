/* CETA · Gestión — pantalla de Inicio (lo que hay que hacer hoy), buscador general y menú del móvil. */
function abrirCliente(id) { curCliente = id; go('fichas'); $(`[data-cl="${id}"]`)?.scrollIntoView({ block: 'center' }); }
function abrirContacto(id) { Object.assign(crm, { q: '', estado: '', tipo: '', abierto: id }); go('clientes'); }
const abrirOferta = id => { curOferta = id; go('oferta'); };
const abrirFactura = id => { db.draft = structuredClone(db.facturas.find(f => f.id === id)); save(); go('editor'); };

let acciones = [];
function porHacer() {
  const hoy = today(), l = [];
  const pon = (fecha, tipo, txt, sub, ir) => l.push({ fecha: fecha || '', tipo, txt, sub, ir });
  (crm.lista || []).filter(c => c.estado === 'nuevo' && c.tipo === 'contacto').forEach(c => pon(c.creado.slice(0, 10), 'Web', `Responder a ${c.nombre || c.email}`, c.asunto, () => abrirContacto(c.id)));
  (crm.lista || []).filter(c => c.estado !== 'nuevo' && c.seguimiento && c.seguimiento <= hoy && !['cliente', 'descartado', 'spam'].includes(c.estado)).forEach(c => pon(c.seguimiento, 'Cliente', `Seguimiento de ${c.nombre || c.email}`, c.notas, () => abrirContacto(c.id)));
  db.ofertas.forEach(o => { const e = etapa(o); if (e[1] === 'rojo') pon(o.fecha, 'Oferta', `${o.numero} · ${cliente(o.clienteId)?.nombre || ''}`, e[0], () => abrirOferta(o.id)); });
  db.facturas.filter(f => f.estado !== 'cobrada' && f.vencimiento && f.vencimiento < hoy).forEach(f => pon(f.vencimiento, 'Factura', `Reclamar ${f.numero} · ${cliente(f.clienteId)?.nombre || ''}`, `${eur(totals(f).total)} · vencida`, () => abrirFactura(f.id)));
  db.ferias.filter(feriaEnMarcha).forEach(f => f.tareas.filter(t => !t.hecha && t.fecha && t.fecha <= addDays(hoy, 14)).forEach(t => pon(t.fecha, 'Feria', t.txt || 'Tarea', f.nombre, () => abrirFeria(f.id, 'tareas'))));
  db.campanas.filter(c => c.estado !== 'enviada' && c.fecha && c.fecha <= addDays(hoy, 7)).forEach(c => pon(c.fecha, 'Email', `Enviar «${c.nombre}»`, c.asunto, () => abrirCampana(c.id)));
  return l.sort((a, b) => a.fecha.localeCompare(b.fecha));
}
/* Solo se avisa de las ferias a las que se va, incluidas las recién terminadas (tareas de después). */
const feriaEnMarcha = f => f.estado === 'confirmada' && (!f.fin || f.fin >= addDays(today(), -45));

let inicioTodo = false;
function renderInicio() {
  const v = $('#view'), hoy = today(), h = new Date().getHours();
  acciones = porHacer();
  const pend = db.facturas.filter(f => f.estado !== 'cobrada'), marcha = db.ofertas.filter(o => !['Cobrada ✓', 'Rechazada', 'Borrador'].includes(etapa(o)[0]));
  const nuevos = (crm.lista || []).filter(c => c.estado === 'nuevo' && c.tipo === 'contacto').length;
  const prox = db.ferias.filter(f => feriaActiva(f) && f.inicio).sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  const ver = inicioTodo ? acciones : acciones.slice(0, 8);
  v.innerHTML = `
    <div class="sectionbar"><div><h2>${h < 14 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches'}</h2><span class="hint">${new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
      <div class="actions"><button class="btn primary" data-n="oferta">+ Oferta</button><button class="btn" data-n="factura">+ Factura</button><button class="btn" data-n="email">+ Email</button></div></div>
    <div class="tiles kpis">
      <button class="card" data-ir="clientes"><span class="hint">Contactos nuevos</span><strong>${crm.lista ? nuevos : '—'}</strong><span class="hint">de la web</span></button>
      <button class="card" data-ir="ofertas"><span class="hint">Ofertas en marcha</span><strong>${marcha.length}</strong><span class="hint">${eur(marcha.reduce((a, o) => a + ofTotals(o).pvp, 0))}</span></button>
      <button class="card" data-ir="facturas"><span class="hint">Pendiente de cobro</span><strong>${eur(pend.reduce((a, f) => a + totals(f).total, 0))}</strong><span class="hint">${pend.length} factura${pend.length === 1 ? '' : 's'}</span></button>
      <button class="card" ${prox ? `data-fe="${prox.id}"` : 'data-ir="ferias"'}><span class="hint">Próxima feria</span><strong class="nom">${prox ? esc(prox.nombre) : 'Ninguna'}</strong><span class="hint">${prox ? cuenta(prox) : 'Añadir una'}</span></button>
    </div>
    <div class="card"><h3>Por hacer</h3>
      ${ver.map((a, i) => `<button class="hacer" data-i="${i}"><span class="tag">${a.tipo}</span><span class="t">${esc(a.txt)}<small>${esc(a.sub)}</small></span><span class="${a.fecha < hoy ? 'warn' : 'hint'}">${a.fecha === hoy ? 'Hoy' : fdate(a.fecha)}</span></button>`).join('') || '<p class="hint">Todo al día ✓</p>'}
      ${acciones.length > 8 ? `<button class="btn small" data-mas style="margin-top:12px">${inicioTodo ? 'Ver menos' : `Ver todo (${acciones.length})`}</button>` : ''}</div>`;
  v.oninput = v.onchange = null;
  v.onclick = ev => {
    const t = ev.target.closest('button'); if (!t) return; const ds = t.dataset;
    if (ds.ir) return go(ds.ir);
    if (ds.fe) return abrirFeria(ds.fe);
    if (ds.i) return acciones[+ds.i].ir();
    if (ds.mas !== undefined) { inicioTodo = !inicioTodo; return renderInicio(); }
    if (ds.n === 'oferta') { const o = newOferta(); db.ofertas.push(o); save(); abrirOferta(o.id); }
    if (ds.n === 'factura') { db.draft = newDraft(); save(); go('editor'); }
    if (ds.n === 'email') { emailTab = 'campanas'; campNueva = true; go('emails'); }
  };
}
VIEWS.inicio = renderInicio;

/* ---------------- buscador (Ctrl+K) ---------------- */
let busRes = [], busSel = 0;
function buscarTodo(q) {
  const w = norm(q).split(/\s+/).filter(Boolean), out = []; if (!w.length) return out;
  const pon = (tipo, txt, sub, extra, ir) => { if (w.every(x => norm([tipo, txt, sub, extra].join(' ')).includes(x))) out.push({ tipo, txt, sub, ir }); };
  document.querySelectorAll('.side nav button').forEach(b => pon('Ir a', b.dataset.t, '', '', () => go(b.dataset.view)));
  db.ferias.forEach(f => pon('Feria', f.nombre, rango(f), f.lugar, () => abrirFeria(f.id)));
  db.clientes.forEach(c => pon('Cliente', c.nombre, c.cif, c.email + ' ' + c.ciudad, () => abrirCliente(c.id)));
  db.ofertas.forEach(o => pon('Oferta', o.numero, cliente(o.clienteId)?.nombre || '', etapa(o)[0], () => abrirOferta(o.id)));
  db.pedidos.forEach(p => pon('Pedido', p.numero, proveedor(p.proveedorId)?.nombre || '', '', () => { curPedido = p.id; go('pedido'); }));
  db.facturas.forEach(f => pon('Factura', f.numero, cliente(f.clienteId)?.nombre || '', f.referencia, () => abrirFactura(f.id)));
  db.campanas.forEach(c => pon('Email', c.nombre, c.asunto, '', () => abrirCampana(c.id)));
  db.proveedores.forEach(p => pon('Proveedor', p.nombre, '', '', () => go('proveedores')));
  (crm.lista || []).filter(c => c.estado !== 'spam').forEach(c => pon('Contacto web', c.nombre || c.email, c.empresa, c.email + ' ' + c.asunto, () => abrirContacto(c.id)));
  db.ferias.forEach(f => f.contactos.forEach(c => pon('Contacto de feria', c.nombre || c.email, c.empresa, c.email + ' ' + f.nombre, () => abrirFeria(f.id, 'contactos'))));
  return out.slice(0, 12);
}
const busIn = $('#bus'), busBox = $('#bus-res');
function pintaBus() {
  if (!db) return;
  busRes = buscarTodo(busIn.value); busSel = Math.min(busSel, Math.max(0, busRes.length - 1));
  busBox.hidden = !busIn.value.trim();
  busBox.innerHTML = busRes.map((r, i) => `<button class="${i === busSel ? 'on' : ''}" data-i="${i}"><span class="tag">${r.tipo}</span><span>${esc(r.txt || 'Sin nombre')} <small>${esc(r.sub)}</small></span></button>`).join('') || '<p class="hint">No se ha encontrado nada.</p>';
}
function busCerrar() { busIn.value = ''; busBox.hidden = true; busBox.innerHTML = ''; busSel = 0; }
busIn.oninput = () => { busSel = 0; pintaBus(); };
busIn.onkeydown = ev => {
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); busSel = (busSel + (ev.key === 'ArrowDown' ? 1 : -1) + busRes.length) % (busRes.length || 1); pintaBus(); }
  if (ev.key === 'Enter' && busRes[busSel]) { const r = busRes[busSel]; busCerrar(); busIn.blur(); r.ir(); }
  if (ev.key === 'Escape') { busCerrar(); busIn.blur(); }
};
busBox.onclick = ev => { const b = ev.target.closest('button'); if (b) { const r = busRes[+b.dataset.i]; busCerrar(); r.ir(); } };
document.addEventListener('click', ev => { if (!ev.target.closest('.bus')) busBox.hidden = true; });
document.addEventListener('keydown', ev => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k' && db) { ev.preventDefault(); busIn.focus(); busIn.select(); } });

/* ---------------- menú en el móvil ---------------- */
const menuMovil = on => { document.body.classList.toggle('menu', on); $('#menu-btn').setAttribute('aria-expanded', String(on)); };
$('#menu-btn').onclick = () => menuMovil(!document.body.classList.contains('menu'));
$('#velo').onclick = () => menuMovil(false);
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') menuMovil(false); });

/* En los listados, pulsar en cualquier parte de la fila la abre. */
document.addEventListener('click', ev => {
  if (ev.target.closest('button, a, input, select, textarea, label') || String(getSelection())) return;
  ev.target.closest('table.list tr')?.querySelector('[data-open]')?.click();
});
