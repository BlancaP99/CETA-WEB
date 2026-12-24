/* CETA · Gestión — ceta.aero/gestion
   Los datos se guardan en Supabase (ver vault.js y supabase/esquema.sql).
   Cada persona entra con su correo; si dos guardan a la vez, los cambios
   de cada una se juntan (ver "varias personas" más abajo).
   El ciclo comercial (tarifas, ofertas, pedidos) está en ciclo.js. */
const $ = (s, el = document) => el.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const eur = n => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n || 0);
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const fdate = d => d ? d.split('-').reverse().join('/') : '';

/* ---------------- datos ---------------- */
function seed() {
  return {
    emisores: [
      {
        id: 'ceta', nombre: 'COMPAÑÍA ESPAÑOLA DE TÉCNICA AERONÁUTICA, S.A.', cif: 'A28102341',
        direccion: 'Calle Cañas, 7 - Nave Ent.', cp: '28043', ciudad: 'Madrid', pais: 'España',
        email: '', telefono: '', web: 'www.ceta.aero', logo: '../IMAGENES/LOGO_AZUL.png', serie: 'CETA',
        pie: 'Compañía Española de Técnica Aeronáutica, S.A. · CIF A28102341 · Inscrita en el Registro Mercantil de Madrid',
        cuentas: [{ id: uid(), banco: '', iban: '', swift: '' }]
      },
      {
        id: 'delta', nombre: 'DELTA', cif: '', direccion: '', cp: '', ciudad: '', pais: 'España',
        email: '', telefono: '', web: '', logo: '', serie: 'DELTA', pie: '',
        cuentas: [{ id: uid(), banco: '', iban: '', swift: '' }]
      }
    ],
    clientes: [
      { id: uid(), nombre: 'EAE', cif: '', direccion: '', cp: '', ciudad: '', pais: 'España', email: '', referencia: 'Contrato 20256222' }
    ],
    facturas: [],
    draft: null
  };
}
let db = null;

/* ---- varias personas con los mismos datos ----
   "base" es la última versión de los datos que conocemos. Si al guardar resulta que otra persona
   los ha cambiado, se juntan las dos versiones registro a registro (factura, oferta, cliente…):
   gana lo que haya cambiado cada uno, y si los dos han tocado lo mismo, lo nuestro.
   El borrador de factura es de cada ordenador (drafts[DEV]), no se comparte. */
const DEV = (() => { let d = localStorage.getItem('ceta-dev'); if (!d) { d = uid() + uid(); localStorage.setItem('ceta-dev', d); } return d; })();
let base = null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pick = (b, o, t) => same(t, b) ? o : same(o, b) ? t : o;
const isList = v => Array.isArray(v) && v.every(x => x && typeof x === 'object' && 'id' in x);
/* Ferias y emails los llevan varias personas a la vez: si dos tocan la misma, se juntan campo a campo y tarea a tarea. */
const POR_DENTRO = ['ferias', 'campanas'];
function mergeList(b = [], o = [], t = [], dentro = false) {
  const B = new Map(b.map(x => [x.id, x])), T = new Map(t.map(x => [x.id, x])), O = new Set(o.map(x => x.id));
  const out = [];
  for (const x of o) { const bx = B.get(x.id), tx = T.get(x.id); if (tx) out.push(dentro && bx && !same(x, bx) && !same(tx, bx) ? merge3(bx, x, tx, true) : pick(bx, x, tx)); else if (!bx || !same(x, bx)) out.push(x); }
  for (const x of t) if (!O.has(x.id)) { const bx = B.get(x.id); if (!bx || !same(x, bx)) out.push(x); }
  return out;
}
function merge3(b, o, t, dentro = false) {
  const out = {};
  for (const k of new Set([...Object.keys(o), ...Object.keys(t)])) {
    const bv = b?.[k], ov = o[k], tv = t[k];
    let v;
    if ((isList(ov) || ov === undefined) && (isList(tv) || tv === undefined)) v = mergeList(bv, ov, tv, dentro || POR_DENTRO.includes(k));
    else if (k === 'drafts') v = merge3(bv || {}, ov || {}, tv || {});
    else if (ov === undefined) v = same(tv, bv) ? undefined : tv;
    else v = pick(bv, ov, tv);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const toFile = () => { const f = { ...db }; f.drafts = { ...(db.drafts || {}), [DEV]: db.draft }; delete f.draft; return f; };
function adopt(merged, theirs) {
  base = structuredClone(theirs);
  merged.draft = merged.drafts?.[DEV] || db.draft;
  db = merged;
  if (typeof migrate === 'function') migrate(db);
  refreshSoon();
}
/* Repinta la pantalla, pero sin quitarle el cursor a quien está escribiendo. */
function refreshSoon() {
  const a = document.activeElement, v = $('#view');
  if (a && v.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))
    v.addEventListener('focusout', () => setTimeout(() => { if (db && !v.contains(document.activeElement)) render(); }, 0), { once: true });
  else if (db) render();
}
/* Cada 15 s mira si otro ordenador ha guardado cambios. */
setInterval(async () => {
  if (!db || saveTimer || writing || document.hidden) return;
  try {
    const theirs = await Vault.peek(); if (!theirs) return;
    const merged = merge3(base, toFile(), theirs), diff = !same(merged, theirs);
    adopt(merged, theirs);
    if (diff) save();
    toast('Datos actualizados con los cambios de otra persona');
  } catch (e) { if (e.code === 'PASS') lockApp(e.message); }
}, 15000);

/* ---- guardado: en cola, para no guardar dos veces a la vez ---- */
let saveTimer = null, writing = null, dirty = false;
function setSaveState(txt, err) { const s = $('#save-state'); s.textContent = txt; s.classList.toggle('err', !!err); }
function writeNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (writing) { dirty = true; return writing; }
  dirty = false; setSaveState('Guardando…');
  writing = (async () => {
    if (!(await checkWrite())) return;
    for (let intento = 0; intento < 4; intento++) {
      const f = toFile();
      try { await Vault.save(f); base = structuredClone(f); setSaveState('Guardado ✓'); return; }
      catch (e) {
        if (e.code !== 'CHANGED') throw e;
        adopt(merge3(base, f, e.theirs), e.theirs);
        toast('Otra persona también ha hecho cambios: se han juntado con los tuyos');
      }
    }
    throw new Error('los datos están cambiando continuamente, inténtalo en un momento');
  })()
    .catch(e => { setSaveState('No se ha podido guardar', true); toast('No se pudo guardar: ' + e.message); if (e.code === 'PASS') lockApp(e.message); })
    .finally(() => { writing = null; if (dirty) writeNow(); });
  return writing;
}
/* (Con Supabase siempre se puede guardar; se mantiene por si en el futuro hiciera falta pedir permiso.) */
async function checkWrite() {
  if (!(await Vault.needsWritePermission())) return true;
  const s = $('#save-state'); s.classList.remove('err');
  s.innerHTML = '<button class="btn small red" id="perm-btn">Permitir guardar cambios</button>';
  $('#perm-btn').onclick = async () => { if ((await Vault.askWritePermission()) === 'granted') writeNow(); };
  return false;
}
const save = () => { if (!db) return; setSaveState('Cambios sin guardar'); clearTimeout(saveTimer); saveTimer = setTimeout(writeNow, 500); };
window.addEventListener('beforeunload', e => { if (saveTimer || writing) { writeNow(); e.preventDefault(); e.returnValue = ''; } });

const emisor = id => db.emisores.find(e => e.id === id);
const cliente = id => db.clientes.find(c => c.id === id);

function nextNumber(emisorId, fecha, exceptId) {
  const e = emisor(emisorId); if (!e) return '';
  const prefix = `${e.serie || 'F'}-${(fecha || today()).slice(0, 4)}-`;
  const max = db.facturas
    .filter(f => f.emisorId === emisorId && f.id !== exceptId && f.numero.startsWith(prefix))
    .map(f => parseInt(f.numero.slice(prefix.length), 10) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return prefix + String(max + 1).padStart(3, '0');
}

function newDraft(base) {
  const e = db.emisores[0];
  const d = {
    id: null, emisorId: e?.id, cuentaId: e?.cuentas[0]?.id, clienteId: db.clientes[0]?.id || '',
    fecha: today(), vencimiento: addDays(today(), 30), referencia: db.clientes[0]?.referencia || '',
    formaPago: 'Transferencia bancaria', retencion: 0, notas: '', numeroManual: false,
    lineas: [{ concepto: '', cantidad: 1, precio: 0, iva: 21 }], estado: 'pendiente'
  };
  if (base) Object.assign(d, structuredClone(base), { id: null, numeroManual: false, estado: 'pendiente', fecha: today(), vencimiento: addDays(today(), 30) });
  d.numero = nextNumber(d.emisorId, d.fecha);
  return d;
}

function totals(f) {
  const porIva = {};
  let base = 0;
  for (const l of f.lineas) {
    const imp = r2((+l.cantidad || 0) * (+l.precio || 0));
    base += imp;
    porIva[l.iva] = (porIva[l.iva] || 0) + imp;
  }
  base = r2(base);
  const ivas = Object.entries(porIva).map(([tipo, b]) => ({ tipo: +tipo, base: r2(b), cuota: r2(b * tipo / 100) }));
  const ivaTotal = r2(ivas.reduce((a, i) => a + i.cuota, 0));
  const ret = r2(base * (+f.retencion || 0) / 100);
  return { base, ivas, ivaTotal, ret, total: r2(base + ivaTotal - ret) };
}

/* ---------------- factura (vista A4) ---------------- */
function invoiceHTML(f) {
  const e = emisor(f.emisorId) || {};
  const c = cliente(f.clienteId) || {};
  const cta = (e.cuentas || []).find(x => x.id === f.cuentaId);
  const t = totals(f);
  const addr = o => [o.direccion, [o.cp, o.ciudad].filter(Boolean).join(' '), o.pais].filter(Boolean).map(esc).join('<br>');
  return `
  <div class="inv">
    <div class="inv-top">
      ${e.logo ? `<img class="inv-logo" src="${esc(e.logo)}">` : `<div class="inv-logo-empty">${esc(e.nombre || '')}</div>`}
      <div class="inv-title"><h1>FACTURA</h1><div class="num">Nº <b>${esc(f.numero)}</b></div></div>
    </div>
    <div class="inv-bar"></div>
    <div class="inv-parties">
      <div><h4>Emisor</h4>
        <div class="name">${esc(e.nombre)}</div>
        <p>${e.cif ? 'CIF: ' + esc(e.cif) + '<br>' : ''}${addr(e)}
        ${e.telefono ? '<br>Tel. ' + esc(e.telefono) : ''}${e.email ? '<br>' + esc(e.email) : ''}${e.web ? '<br>' + esc(e.web) : ''}</p>
      </div>
      <div><h4>Facturar a</h4>
        <div class="name">${esc(c.nombre || '—')}</div>
        <p>${c.cif ? 'CIF: ' + esc(c.cif) + '<br>' : ''}${addr(c)}${c.email ? '<br>' + esc(c.email) : ''}</p>
      </div>
    </div>
    <div class="inv-meta">
      <div><h4>Fecha</h4>${fdate(f.fecha)}</div>
      <div><h4>Vencimiento</h4>${fdate(f.vencimiento) || '—'}</div>
      <div><h4>Referencia</h4>${esc(f.referencia) || '—'}</div>
      <div><h4>Forma de pago</h4>${esc(f.formaPago) || '—'}</div>
    </div>
    <table>
      <thead><tr><th>Concepto</th><th class="r">Cant.</th><th class="r">Precio</th><th class="r">IVA</th><th class="r">Importe</th></tr></thead>
      <tbody>${f.lineas.map(l => `<tr><td>${esc(l.concepto) || '&nbsp;'}</td><td class="r">${esc(l.cantidad)}</td><td class="r">${eur(+l.precio)}</td><td class="r">${l.iva}%</td><td class="r">${eur(r2((+l.cantidad || 0) * (+l.precio || 0)))}</td></tr>`).join('')}</tbody>
    </table>
    <div class="inv-totals">
      <div><span>Base imponible</span><span>${eur(t.base)}</span></div>
      ${t.ivas.map(i => `<div><span>IVA ${i.tipo}%${t.ivas.length > 1 ? ' s/ ' + eur(i.base) : ''}</span><span>${eur(i.cuota)}</span></div>`).join('')}
      ${+f.retencion ? `<div><span>Retención IRPF ${f.retencion}%</span><span>−${eur(t.ret)}</span></div>` : ''}
      <div class="total"><span>TOTAL</span><span>${eur(t.total)}</span></div>
    </div>
    ${cta && cta.iban ? `<div class="inv-pay"><h4>Datos para la transferencia</h4>
      ${cta.banco ? esc(cta.banco) + '<br>' : ''}<span class="iban">${esc(cta.iban)}</span>${cta.swift ? '<br>SWIFT/BIC: ' + esc(cta.swift) : ''}
      <br>Concepto: ${esc(f.numero)}</div>` : ''}
    ${f.notas ? `<div class="inv-notes">${esc(f.notas)}</div>` : ''}
    <div class="inv-foot">${esc(e.pie || '')}</div>
  </div>`;
}

function printInvoice(f) {
  $('#print-area').innerHTML = invoiceHTML(f);
  const prev = document.title;
  document.title = `Factura ${f.numero} - ${cliente(f.clienteId)?.nombre || ''}`.trim();
  const imgs = [...$('#print-area').querySelectorAll('img')];
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => {
    window.print();
    document.title = prev;
  });
}

/* ---------------- vistas ---------------- */
let view = 'inicio', curCliente = '';
const PARENT = { editor: 'facturas', oferta: 'ofertas', pedido: 'pedidos', empresas: 'ajustes' };
/* Al recargar la página se vuelve a la misma pantalla (y a la misma oferta, pedido o pestaña de noticias). */
function guardarVista() {
  try {
    sessionStorage.setItem('ceta-vista', JSON.stringify({ v: view, of: typeof curOferta !== 'undefined' ? curOferta : '', pd: typeof curPedido !== 'undefined' ? curPedido : '', nt: newsTab,
      fe: curFeria, ft: feriaTab, cm: curCamp, et: emailTab }));
  } catch {}
}
function vistaGuardada() {
  let s = {}; try { s = JSON.parse(sessionStorage.getItem('ceta-vista') || '{}'); } catch {}
  if (s.nt) newsTab = s.nt;
  if (s.v === 'oferta') { if ((db.ofertas || []).some(o => o.id === s.of)) curOferta = s.of; else return 'ofertas'; }
  if (s.v === 'pedido') { if ((db.pedidos || []).some(p => p.id === s.pd)) curPedido = s.pd; else return 'pedidos'; }
  if (s.et) emailTab = s.et;
  if (s.v === 'feria') { if (feriaDe(s.fe)) { curFeria = s.fe; feriaTab = s.ft || 'resumen'; } else return 'ferias'; }
  if (s.v === 'campana') { if (campana(s.cm)) curCamp = s.cm; else return 'emails'; }
  return s.v && (VIEWS[s.v] || PARENT[s.v]) ? s.v : 'inicio';
}
function go(v) {
  view = v;
  guardarVista();
  document.querySelectorAll('.side nav button').forEach(b => {
    const on = b.dataset.view === (PARENT[v] || v);
    b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  });
  menuMovil(false);
  window.scrollTo(0, 0);
  render();
}
document.querySelectorAll('.side nav button').forEach(b => b.onclick = () => go(b.dataset.view));

/* ciclo.js añade aquí ofertas, pedidos, tarifas y proveedores */
const VIEWS = { editor: renderEditor, facturas: renderFacturas, empresas: renderEmpresas, clientes: renderClientes, noticias: renderNoticias, ajustes: renderAjustes };
function render() { (VIEWS[view] || VIEWS.inicio)(); }

/* ----- editor ----- */
function renderEditor() {
  const d = db.draft;
  const e = emisor(d.emisorId) || db.emisores[0];
  $('#view').innerHTML = `
  <div class="editor">
    <div class="editor-form">
      <div class="card">
        <h3>${d.id ? 'Editando ' + esc(d.numero) : 'Nueva factura'}</h3>
        <div class="row">
          <div><label>Empresa que factura</label><select data-k="emisorId">${db.emisores.map(x => `<option value="${x.id}" ${x.id === d.emisorId ? 'selected' : ''}>${esc(x.serie || x.nombre)}</option>`).join('')}</select></div>
          <div><label>Cliente</label><select data-k="clienteId"><option value="">— elegir —</option>${db.clientes.map(x => `<option value="${x.id}" ${x.id === d.clienteId ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></div>
        </div>
        <div class="row three">
          <div><label>Nº factura</label><input data-k="numero" value="${esc(d.numero)}"></div>
          <div><label>Fecha</label><input type="date" data-k="fecha" value="${d.fecha}"></div>
          <div><label>Vencimiento</label><input type="date" data-k="vencimiento" value="${d.vencimiento}"></div>
        </div>
        <div class="row">
          <div><label>Referencia / contrato</label><input data-k="referencia" value="${esc(d.referencia)}" placeholder="Ej. Contrato 20256222"></div>
          <div><label>Forma de pago</label><input data-k="formaPago" value="${esc(d.formaPago)}"></div>
        </div>
        <div class="field"><label>Cuenta para la transferencia</label>
          <select data-k="cuentaId">${(e.cuentas || []).map(c => `<option value="${c.id}" ${c.id === d.cuentaId ? 'selected' : ''}>${esc(c.banco || 'Cuenta')} · ${esc(c.iban || 'sin IBAN — rellénalo en Empresas')}</option>`).join('')}</select>
        </div>
      </div>

      <div class="card lines">
        <h3>Conceptos</h3>
        ${d.lineas.map((l, i) => `
          <div class="line">
            <textarea data-line="${i}" data-f="concepto" rows="2" placeholder="Concepto">${esc(l.concepto)}</textarea>
            <div><label>Cant.</label><input data-line="${i}" data-f="cantidad" type="number" step="any" value="${l.cantidad}"></div>
            <div><label>Precio unitario €</label><input data-line="${i}" data-f="precio" type="number" step="0.01" value="${l.precio}"></div>
            <div><label>IVA</label><select data-line="${i}" data-f="iva">${[21, 10, 4, 0].map(v => `<option ${+l.iva === v ? 'selected' : ''} value="${v}">${v}%</option>`).join('')}</select></div>
            <button class="btn ghost small" data-del-line="${i}" title="Quitar">✕</button>
          </div>`).join('')}
        <button class="btn small" id="add-line">+ Añadir concepto</button>
        <div class="row" style="margin-top:16px">
          <div><label>Retención IRPF %</label><input type="number" step="any" data-k="retencion" value="${d.retencion}"><div class="hint">Alquileres a empresas: normalmente 19%</div></div>
          <div></div>
        </div>
        <div class="field"><label>Notas</label><textarea data-k="notas" rows="2">${esc(d.notas)}</textarea></div>
      </div>

      <div class="actions">
        <button class="btn primary" id="save">Guardar</button>
        <button class="btn red" id="pdf">Descargar PDF</button>
        <button class="btn" id="new">Nueva en blanco</button>
      </div>
    </div>
    <div class="preview-wrap" id="preview">${invoiceHTML(d)}</div>
  </div>`;

  const v = $('#view');
  v.oninput = ev => {
    const t = ev.target;
    if (t.dataset.k) {
      const k = t.dataset.k;
      d[k] = k === 'retencion' ? (t.value === '' ? 0 : +t.value) : t.value;
      if (k === 'numero') d.numeroManual = true;
      if (k === 'fecha' && !d.numeroManual) { d.numero = nextNumber(d.emisorId, d.fecha, d.id); $('[data-k=numero]').value = d.numero; }
    } else if (t.dataset.line) {
      const l = d.lineas[+t.dataset.line];
      l[t.dataset.f] = t.dataset.f === 'concepto' ? t.value : t.value;
    }
    save(); $('#preview').innerHTML = invoiceHTML(d);
  };
  v.onchange = ev => {
    const k = ev.target.dataset.k;
    if (k === 'emisorId') {
      const ne = emisor(d.emisorId); d.cuentaId = ne?.cuentas[0]?.id;
      if (!d.numeroManual) d.numero = nextNumber(d.emisorId, d.fecha, d.id);
      save(); renderEditor();
    }
    if (k === 'clienteId') {
      const c = cliente(d.clienteId); if (c?.referencia && !d.referencia) d.referencia = c.referencia;
      save(); renderEditor();
    }
  };
  v.onclick = ev => {
    const t = ev.target;
    if (t.id === 'add-line') { d.lineas.push({ concepto: '', cantidad: 1, precio: 0, iva: d.lineas.at(-1)?.iva ?? 21 }); save(); renderEditor(); }
    if (t.dataset.delLine) { d.lineas.splice(+t.dataset.delLine, 1); if (!d.lineas.length) d.lineas.push({ concepto: '', cantidad: 1, precio: 0, iva: 21 }); save(); renderEditor(); }
    if (t.id === 'save') saveDraft();
    if (t.id === 'pdf') { if (saveDraft(true)) printInvoice(db.facturas.find(f => f.id === db.draft.id)); }
    if (t.id === 'new') { db.draft = newDraft(); save(); renderEditor(); }
  };
}

function saveDraft(quiet) {
  const d = db.draft;
  if (!d.clienteId) { toast('Elige un cliente'); return false; }
  if (!d.numero.trim()) { toast('Falta el número de factura'); return false; }
  const dup = db.facturas.find(f => f.numero === d.numero && f.id !== d.id);
  if (dup) { toast('Ya existe una factura con el nº ' + d.numero); return false; }
  if (!d.id) d.id = uid();
  const copy = structuredClone(d);
  const i = db.facturas.findIndex(f => f.id === d.id);
  if (i >= 0) db.facturas[i] = copy; else db.facturas.push(copy);
  writeNow();
  if (!quiet) toast('Factura ' + d.numero + ' guardada');
  renderEditor();
  return true;
}

/* ----- listado de facturas ----- */
let filtro = { emisor: '', year: String(new Date().getFullYear()) };
function renderFacturas() {
  const years = [...new Set(db.facturas.map(f => f.fecha.slice(0, 4)).concat(filtro.year))].sort().reverse();
  const list = db.facturas
    .filter(f => (!filtro.emisor || f.emisorId === filtro.emisor) && (!filtro.year || f.fecha.startsWith(filtro.year)))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero));
  const sum = list.reduce((a, f) => a + totals(f).total, 0);
  const pend = list.filter(f => f.estado !== 'cobrada').reduce((a, f) => a + totals(f).total, 0);
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Facturas</h2><button class="btn primary" id="go-new">+ Nueva factura</button></div>
    <div class="filters">
      <select id="f-em"><option value="">Todas las empresas</option>${db.emisores.map(e => `<option value="${e.id}" ${filtro.emisor === e.id ? 'selected' : ''}>${esc(e.serie || e.nombre)}</option>`).join('')}</select>
      <select id="f-y">${years.map(y => `<option ${y === filtro.year ? 'selected' : ''}>${y}</option>`).join('')}<option value="" ${!filtro.year ? 'selected' : ''}>Todos los años</option></select>
      <span class="hint" style="margin-left:auto">${list.length} facturas · Total ${eur(sum)} · Pendiente de cobro <b style="color:var(--red)">${eur(pend)}</b></span>
    </div>
    ${list.length ? `<table class="list">
      <thead><tr><th>Nº</th><th>Fecha</th><th>Empresa</th><th>Cliente</th><th>Referencia</th><th style="text-align:right">Total</th><th>Estado</th><th></th></tr></thead>
      <tbody>${list.map(f => `<tr>
        <td><b>${esc(f.numero)}</b></td><td>${fdate(f.fecha)}</td><td>${esc(emisor(f.emisorId)?.serie || '')}</td>
        <td>${esc(cliente(f.clienteId)?.nombre || '—')}</td><td>${esc(f.referencia)}</td>
        <td style="text-align:right">${eur(totals(f).total)}</td>
        <td><button class="pill ${f.estado === 'cobrada' ? 'paid' : 'pend'}" data-toggle="${f.id}">${f.estado === 'cobrada' ? 'Cobrada' : 'Pendiente'}</button></td>
        <td class="actions" style="justify-content:flex-end">
          <button class="btn small" data-open="${f.id}">Abrir</button>
          <button class="btn small" data-dup="${f.id}" title="Crea una nueva igual, con la fecha de hoy">Duplicar</button>
          <button class="btn small" data-pdf="${f.id}">PDF</button>
          <button class="btn ghost small" data-del="${f.id}" title="Borrar">✕</button>
        </td></tr>`).join('')}</tbody></table>`
      : `<div class="empty">Todavía no hay facturas${filtro.year ? ' en ' + filtro.year : ''}.</div>`}`;
  $('#f-em').onchange = e => { filtro.emisor = e.target.value; renderFacturas(); };
  $('#f-y').onchange = e => { filtro.year = e.target.value; renderFacturas(); };
  $('#go-new').onclick = () => { db.draft = newDraft(); save(); go('editor'); };
  $('#view').onclick = ev => {
    const t = ev.target, ds = t.dataset;
    const f = id => db.facturas.find(x => x.id === id);
    if (ds.toggle) { const x = f(ds.toggle); x.estado = x.estado === 'cobrada' ? 'pendiente' : 'cobrada'; save(); renderFacturas(); }
    if (ds.open) { db.draft = structuredClone(f(ds.open)); save(); go('editor'); }
    if (ds.dup) { db.draft = newDraft(f(ds.dup)); save(); go('editor'); toast('Copia creada: revisa fecha y conceptos'); }
    if (ds.pdf) printInvoice(f(ds.pdf));
    if (ds.del && confirm('¿Borrar la factura ' + f(ds.del).numero + '? No se puede deshacer.')) {
      db.facturas = db.facturas.filter(x => x.id !== ds.del);
      if (db.draft.id === ds.del) db.draft = newDraft();
      save(); renderFacturas();
    }
  };
  $('#view').oninput = $('#view').onchange = null;
}

/* ----- empresas (emisores) ----- */
function renderEmpresas() {
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Empresas que facturan</h2>
      <div class="actions"><button class="btn primary" data-guardar>Guardar</button><button class="btn" id="add-em">+ Añadir empresa</button></div></div>
    <div class="grid2">${db.emisores.map(e => `
      <div class="card" data-em="${e.id}">
        <h3>${esc(e.serie || e.nombre || 'Empresa')}</h3>
        <div class="logo-box">
          ${e.logo ? `<img src="${esc(e.logo)}">` : '<span class="hint">Sin logo</span>'}
          <label class="btn small" style="text-transform:none;letter-spacing:0;margin:0;color:var(--ink)">Cambiar logo<input type="file" accept="image/*" data-logo hidden></label>
          ${e.logo ? '<button class="btn ghost small" data-nologo>Quitar</button>' : ''}
        </div>
        <div class="field"><label>Razón social</label><input data-f="nombre" value="${esc(e.nombre)}"></div>
        <div class="row"><div><label>CIF</label><input data-f="cif" value="${esc(e.cif)}"></div><div><label>Serie (prefijo del nº)</label><input data-f="serie" value="${esc(e.serie)}"></div></div>
        <div class="field"><label>Dirección</label><input data-f="direccion" value="${esc(e.direccion)}"></div>
        <div class="row three"><div><label>C.P.</label><input data-f="cp" value="${esc(e.cp)}"></div><div><label>Ciudad</label><input data-f="ciudad" value="${esc(e.ciudad)}"></div><div><label>País</label><input data-f="pais" value="${esc(e.pais)}"></div></div>
        <div class="row three"><div><label>Teléfono</label><input data-f="telefono" value="${esc(e.telefono)}"></div><div><label>Fax</label><input data-f="fax" value="${esc(e.fax || '')}"></div><div><label>Email</label><input data-f="email" value="${esc(e.email)}"></div></div>
        <div class="field"><label>Web</label><input data-f="web" value="${esc(e.web)}"></div>
        <label>Cuentas bancarias</label>
        ${e.cuentas.map(c => `<div class="bank" data-cta="${c.id}">
          <input data-c="banco" placeholder="Banco" value="${esc(c.banco)}">
          <input data-c="iban" placeholder="IBAN" value="${esc(c.iban)}">
          <input data-c="swift" placeholder="SWIFT" value="${esc(c.swift)}">
          <button class="btn ghost small" data-delcta title="Quitar">✕</button></div>`).join('')}
        <button class="btn small" data-addcta>+ Añadir cuenta</button>
        <div class="field" style="margin-top:14px"><label>Texto al pie de la factura</label><textarea data-f="pie" rows="2">${esc(e.pie)}</textarea></div>
        <div class="field"><label>Texto final de las ofertas</label><textarea data-f="textoOferta" rows="4">${esc(e.textoOferta || '')}</textarea></div>
        ${db.emisores.length > 1 ? '<button class="btn ghost small" data-delem>Eliminar empresa</button>' : ''}
      </div>`).join('')}</div>`;

  const v = $('#view');
  const em = el => emisor(el.closest('[data-em]')?.dataset.em);
  v.oninput = ev => {
    const t = ev.target, e = em(t); if (!e) return;
    if (t.dataset.f) e[t.dataset.f] = t.value;
    if (t.dataset.c) e.cuentas.find(c => c.id === t.closest('[data-cta]').dataset.cta)[t.dataset.c] = t.value;
    save();
  };
  v.onchange = ev => {
    const t = ev.target;
    if (t.dataset.logo !== undefined && t.files[0]) {
      const e = em(t), r = new FileReader();
      r.onload = () => { e.logo = r.result; save(); renderEmpresas(); };
      r.readAsDataURL(t.files[0]);
    }
    if (t.dataset.f === 'serie' || t.dataset.f === 'nombre') renderEmpresas();
  };
  v.onclick = ev => {
    const t = ev.target, e = em(t);
    if (t.dataset.nologo !== undefined) { e.logo = ''; save(); renderEmpresas(); }
    if (t.dataset.addcta !== undefined) { e.cuentas.push({ id: uid(), banco: '', iban: '', swift: '' }); save(); renderEmpresas(); }
    if (t.dataset.delcta !== undefined) { const id = t.closest('[data-cta]').dataset.cta; if (e.cuentas.length > 1) { e.cuentas = e.cuentas.filter(c => c.id !== id); save(); renderEmpresas(); } }
    if (t.dataset.delem !== undefined) {
      if (db.facturas.some(f => f.emisorId === e.id)) return toast('Tiene facturas: no se puede eliminar');
      if (confirm('¿Eliminar ' + (e.serie || e.nombre) + '?')) { db.emisores = db.emisores.filter(x => x !== e); if (db.draft.emisorId === e.id) db.draft = newDraft(); save(); renderEmpresas(); }
    }
    if (t.id === 'add-em') { db.emisores.push({ id: uid(), nombre: '', cif: '', direccion: '', cp: '', ciudad: '', pais: 'España', email: '', telefono: '', web: '', logo: '', serie: 'NUEVA', pie: '', cuentas: [{ id: uid(), banco: '', iban: '', swift: '' }] }); save(); renderEmpresas(); }
  };
}

/* ----- clientes ----- */
function renderClientes() {
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Clientes</h2><div class="actions"><button class="btn" id="ex-open">📄 Sacar datos de facturas u ofertas antiguas</button><button class="btn primary" id="add-cl">+ Añadir cliente</button></div></div>
    ${typeof clientesTabs === 'function' ? clientesTabs('fichas') : ''}
    <div id="ex-box"></div>
    ${db.clientes.length > 5 ? '<div class="filters"><input id="cl-q" placeholder="Buscar cliente…" aria-label="Buscar cliente" style="flex:1"></div>' : ''}
    <div class="fichas">${[...db.clientes].sort((a, b) => !!a.nombre - !!b.nombre || a.nombre.localeCompare(b.nombre)).map(c => `
      <details class="card ficha" data-cl="${c.id}" ${c.id === curCliente || !c.nombre ? 'open' : ''}>
        <summary><b>${esc(c.nombre || 'Cliente nuevo')}</b><span class="hint">${esc([c.cif, c.ciudad, c.email].filter(Boolean).join(' · '))}</span></summary>
        <div class="field"><label>Razón social</label><input data-f="nombre" value="${esc(c.nombre)}"></div>
        <div class="row"><div><label>CIF / NIF</label><input data-f="cif" value="${esc(c.cif)}"></div><div><label>Email</label><input data-f="email" value="${esc(c.email)}"></div></div>
        <div class="field"><label>Dirección</label><input data-f="direccion" value="${esc(c.direccion)}"></div>
        <div class="row three"><div><label>C.P.</label><input data-f="cp" value="${esc(c.cp)}"></div><div><label>Ciudad</label><input data-f="ciudad" value="${esc(c.ciudad)}"></div><div><label>País</label><input data-f="pais" value="${esc(c.pais)}"></div></div>
        <div class="row"><div><label>Referencia habitual (contrato, pedido…)</label><input data-f="referencia" value="${esc(c.referencia)}"></div><div><label>IVA habitual %</label><input data-f="iva" type="number" step="any" value="${esc(c.iva ?? 21)}"></div></div>
        <div class="field"><label>Usuario final habitual (para los pedidos a proveedores)</label><textarea data-f="usuarioFinal" rows="2">${esc(c.usuarioFinal || '')}</textarea></div>
        <div class="actions"><button class="btn primary small" data-guardar>Guardar</button><button class="btn ghost small" data-delcl>Eliminar cliente</button></div>
      </details>`).join('') || '<div class="empty">Sin clientes todavía.</div>'}</div>`;
  if (typeof exRender === 'function') exRender();
  const v = $('#view');
  const cl = el => cliente(el.closest('[data-cl]')?.dataset.cl);
  v.oninput = ev => {
    if (ev.target.id === 'cl-q') {
      const q = norm(ev.target.value);
      return v.querySelectorAll('[data-cl]').forEach(d => { const c = cliente(d.dataset.cl); d.hidden = !norm([c.nombre, c.cif, c.email, c.ciudad].join(' ')).includes(q); });
    }
    const c = cl(ev.target), k = ev.target.dataset.f; if (c && k) { c[k] = k === 'iva' ? +ev.target.value || 0 : ev.target.value; save(); } };
  v.onchange = null;
  v.onclick = ev => {
    const t = ev.target;
    if (t.id === 'ex-open') { ex.open = true; exRender(); return; }
    if (t.id === 'add-cl') { db.clientes.unshift({ id: uid(), nombre: '', cif: '', direccion: '', cp: '', ciudad: '', pais: 'España', email: '', referencia: '', iva: 21, usuarioFinal: '' }); save(); renderClientes(); $('[data-cl] input').focus(); }
    const sum = t.closest('summary'); if (sum) curCliente = sum.parentElement.open ? '' : sum.parentElement.dataset.cl;
    if (t.dataset.delcl !== undefined) {
      const c = cl(t);
      if (db.facturas.some(f => f.clienteId === c.id)) return toast('Tiene facturas: no se puede eliminar');
      if ((db.ofertas || []).some(o => o.clienteId === c.id)) return toast('Tiene ofertas: no se puede eliminar');
      if (confirm('¿Eliminar ' + (c.nombre || 'este cliente') + '?')) { db.clientes = db.clientes.filter(x => x !== c); save(); renderClientes(); }
    }
  };
}

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); }


/* ----- ajustes ----- */
function renderAjustes() {
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Ajustes</h2></div>
    <div class="grid2">
      <div class="card">
        <h3>Datos</h3>
        <p>Los datos están en la base de datos de CETA en Supabase (servidores en Europa). Has entrado como:</p>
        <p><b>${esc(Vault.userEmail())}</b></p>
        <p class="hint">Para que entre otra persona: créale un usuario en Supabase (Authentication → Users → Add user) y añade su correo a la tabla <b>miembros</b>. Supabase guarda además una copia por hora durante 90 días.</p>
        <div class="actions" style="margin-top:14px">
          <button class="btn" id="aj-copy">Descargar copia de seguridad</button><span class="hint">Los archivos subidos a Ferias no van en esta copia.</span>
        </div>
      </div>
      <div class="card">
        <h3>Empresas que facturan</h3>
        <p>Datos fiscales, logos, cuentas bancarias y textos de CETA y DELTA que salen en facturas, ofertas y pedidos.</p>
        <button class="btn" id="aj-emp">Editar empresas</button>
      </div>
      <div class="card">
        <h3>Publicación en la web</h3>
        <p class="hint">Se configura una sola vez. La clave se guarda con los datos de CETA y solo la ven los usuarios con acceso.</p>
        <div class="row"><div><label>Repositorio</label><input id="gh-repo" value="${esc(ghCfg().repo || 'BlancaP99/CETA-WEB')}"></div><div><label>Rama</label><input id="gh-rama" value="${esc(ghCfg().rama || 'master')}"></div></div>
        <div class="field"><label>Clave de acceso de GitHub</label><input id="gh-token" type="password" autocomplete="off" placeholder="${ghCfg().token ? '•••••••• (guardada)' : 'github_pat_…'}"></div>
        <div class="actions"><button class="btn primary" id="gh-save">Guardar y probar</button>${ghCfg().token ? '<button class="btn ghost" id="gh-del">Quitar clave</button>' : ''}</div>
      </div>
      <div class="card">
        <h3>Cambiar mi contraseña</h3>
        <div class="field"><label>Nueva contraseña</label><input type="password" id="aj-p1" autocomplete="new-password"></div>
        <div class="field"><label>Repítela</label><input type="password" id="aj-p2" autocomplete="new-password"></div>
        <p class="hint">Mínimo 10 caracteres. Mejor una frase fácil de recordar.</p>
        <button class="btn primary" id="aj-pass">Cambiar contraseña</button>
      </div>
    </div>`;
  const v = $('#view');
  v.oninput = v.onchange = null;
  v.onclick = async ev => {
    const t = ev.target;
    if (t.id === 'gh-save') {
      const tok = $('#gh-token').value.trim();
      db.github = { repo: $('#gh-repo').value.trim(), rama: $('#gh-rama').value.trim() || 'master', token: tok || ghCfg().token || '' };
      if (!db.github.token) return toast('Pega la clave de acceso');
      try { await loadNews(); writeNow(); toast('Conectado con la web ✓'); renderAjustes(); }
      catch (e) { toast('No funciona: ' + e.message); }
    }
    if (t.id === 'gh-del' && confirm('¿Quitar la clave de GitHub?')) { delete db.github; writeNow(); renderAjustes(); }
    if (t.id === 'aj-emp') go('empresas');
    if (t.id === 'aj-copy') { await writeNow(); Vault.exportCopy(toFile()); toast('Copia descargada'); }
    if (t.id === 'aj-pass') {
      const p1 = $('#aj-p1').value, p2 = $('#aj-p2').value;
      if (p1.length < 10) return toast('La contraseña debe tener al menos 10 caracteres');
      if (p1 !== p2) return toast('Las dos contraseñas no coinciden');
      try { await Vault.changePassword(p1); toast('Contraseña cambiada'); renderAjustes(); }
      catch (e) { toast('No se pudo cambiar: ' + e.message); }
    }
  };
}

/* ---------------- entrada con correo y contraseña ---------------- */
const lockBody = () => $('#lock-body');
const lockMsg = (m = '') => { $('#lock-msg').textContent = m; };
let recovering = /type=recovery/.test(location.hash);

async function showLock(msg = '') {
  document.body.classList.add('locked');
  lockMsg(msg);
  if (!Vault.supported()) {
    lockBody().innerHTML = '<p>No se ha podido cargar la conexión con la base de datos. Recarga la página.</p>';
    return;
  }
  if (recovering) return lockNewPassword();
  let mail = '';
  try { mail = await Vault.currentUser(); } catch {}
  mail && !msg ? afterLogin() : lockLogin();
}

function lockLogin() {
  const last = localStorage.getItem('ceta-email') || '';
  lockBody().innerHTML = `
    <form id="lf">
      <div class="field"><label>Correo</label><input type="email" id="le" autocomplete="username" value="${esc(last)}"></div>
      <div class="field"><label>Contraseña</label><input type="password" id="lp" autocomplete="current-password"></div>
      <button class="btn primary" type="submit">Entrar</button>
    </form>
    <button class="link" id="l-forgot">He olvidado mi contraseña</button>`;
  (last ? $('#lp') : $('#le')).focus();
  $('#lf').onsubmit = async ev => {
    ev.preventDefault(); lockMsg('');
    const mail = $('#le').value.trim(), pass = $('#lp').value;
    if (!mail || !pass) return lockMsg('Escribe tu correo y tu contraseña');
    busy(true);
    try { await Vault.signIn(mail, pass); localStorage.setItem('ceta-email', mail); await afterLogin(); }
    catch (e) { lockMsg(e.message); $('#lp') && $('#lp').select(); }
    finally { busy(false); }
  };
  $('#l-forgot').onclick = async () => {
    const mail = $('#le').value.trim();
    if (!mail) return lockMsg('Escribe primero tu correo');
    busy(true);
    try { await Vault.resetPassword(mail); lockMsg('Te hemos enviado un correo con un enlace para poner una contraseña nueva.'); }
    catch (e) { lockMsg(e.message); }
    finally { busy(false); }
  };
}

/* Después de entrar: comprobar acceso y cargar los datos. */
async function afterLogin() {
  busy(true);
  try {
    if (!(await Vault.isMember())) {
      await Vault.lock();
      lockLogin();
      return lockMsg('Tu usuario no tiene acceso a los datos de CETA. Pide que te añadan.');
    }
    const data = await Vault.load();
    db = data || await Vault.start(seed());   // la primera vez se crean los datos en Supabase
    enterApp();
  } catch (e) {
    if (e.code === 'PASS') { await Vault.lock(); lockLogin(); }
    lockMsg(e.message);
  } finally { busy(false); }
}

/* Se llega aquí desde el enlace del correo de "he olvidado mi contraseña". */
function lockNewPassword() {
  document.body.classList.add('locked');
  lockBody().innerHTML = `
    <form id="lf">
      <p class="hint">Escribe tu contraseña nueva.</p>
      <div class="field"><label>Contraseña nueva</label><input type="password" id="lp" autocomplete="new-password"></div>
      <div class="field"><label>Repítela</label><input type="password" id="lp2" autocomplete="new-password"></div>
      <button class="btn primary" type="submit">Guardar y entrar</button>
    </form>`;
  $('#lp').focus();
  $('#lf').onsubmit = async ev => {
    ev.preventDefault(); lockMsg('');
    const p1 = $('#lp').value, p2 = $('#lp2').value;
    if (p1.length < 10) return lockMsg('Mínimo 10 caracteres. Mejor una frase fácil de recordar.');
    if (p1 !== p2) return lockMsg('Las dos contraseñas no coinciden');
    busy(true);
    try {
      await Vault.changePassword(p1);
      recovering = false; history.replaceState(null, '', location.pathname);
      await Vault.currentUser(); await afterLogin();
    } catch (e) { lockMsg(e.message); }
    finally { busy(false); }
  };
}
Vault.supported() && Vault.onRecovery(() => { recovering = true; db = null; lockNewPassword(); });

function busy(on) { lockBody().querySelectorAll('button, input').forEach(el => el.disabled = on); if (on) lockMsg('Un momento…'); else if ($('#lock-msg').textContent === 'Un momento…') lockMsg(''); }

function enterApp() {
  base = structuredClone(db);
  db.draft = db.drafts?.[DEV] || db.draft || null;
  if (typeof migrate === 'function') migrate(db);
  if (!db.draft) db.draft = newDraft();
  document.body.classList.remove('locked');
  lockBody().innerHTML = ''; lockMsg('');
  setSaveState('Guardado ✓');
  checkWrite();
  go(vistaGuardada());
  if (typeof crmMirar === 'function') crmMirar();
  resetIdle();
}

async function lockApp(msg) {
  if (db && (saveTimer || writing)) await writeNow();
  await Vault.lock(); db = null; base = null;
  if (typeof crmFin === 'function') crmFin();
  $('#view').innerHTML = ''; $('#print-area').innerHTML = '';
  clearTimeout(idleTimer);
  showLock(msg);
}
$('#lock-btn').onclick = () => lockApp();

/* Aviso de versión nueva del panel: si se ha publicado una versión nueva mientras está abierto
   (o el navegador ha usado una copia guardada), se avisa con un botón para recargar. */
const MI_VERSION = (document.querySelector('script[src*="app.js?v="]')?.src.match(/v=(\d+)/) || [])[1] || '';
async function comprobarVersion() {
  try {
    const html = await (await fetch(location.pathname + '?nv=' + Date.now(), { cache: 'no-store' })).text();
    const v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (v && MI_VERSION && v !== MI_VERSION && !$('#nueva-version')) {
      const b = document.createElement('div');
      b.id = 'nueva-version';
      b.innerHTML = 'Hay una versión nueva del panel. <button class="btn small primary">Recargar</button>';
      b.querySelector('button').onclick = async () => { if (db) await writeNow(); location.replace(location.pathname + '?v=' + v); };
      document.body.appendChild(b);
    }
  } catch {}
}
comprobarVersion(); setInterval(comprobarVersion, 5 * 60 * 1000);

/* Botón "Guardar" (los cambios también se guardan solos medio segundo después de escribir). */
document.addEventListener('click', async ev => {
  if (!ev.target.closest('[data-guardar]') || !db) return;
  await writeNow();
  if (!$('#save-state').classList.contains('err')) toast('Guardado ✓');
});

/* Se cierra sola tras 30 minutos sin usarla. */
let idleTimer = null;
function resetIdle() { clearTimeout(idleTimer); if (db) idleTimer = setTimeout(() => lockApp('Sesión cerrada por inactividad'), 30 * 60 * 1000); }
['mousemove', 'keydown', 'click'].forEach(ev => window.addEventListener(ev, resetIdle, { passive: true }));

showLock();

/* ======================================================================
   NOTICIAS — borradores preparados cada mañana en GitHub; aquí se aprueban.
   La clave de GitHub se guarda con los datos de CETA (solo la ven los usuarios con acceso).
   ====================================================================== */
const NEWS_PATH = 'datos-noticias/noticias.json';
let news = null;            // { data, sha }
let newsTab = 'borrador';

const b64enc = s => { const b = new TextEncoder().encode(s); let t = ''; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(t); };
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));
const ghCfg = () => db.github || {};
const ghReady = () => !!(ghCfg().token && ghCfg().repo);

async function gh(method, path, body) {
  const { repo, token } = ghCfg();
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 401) throw new Error('La clave de GitHub no es válida o ha caducado (Ajustes).');
  if (r.status === 404) throw Object.assign(new Error('No encontrado'), { status: 404 });
  if (!r.ok) throw Object.assign(new Error(`GitHub respondió ${r.status}`), { status: r.status });
  return r.json();
}
async function loadNews() {
  const branch = ghCfg().rama || 'master';
  try {
    const j = await gh('GET', `${NEWS_PATH}?ref=${encodeURIComponent(branch)}`);
    news = { data: JSON.parse(b64dec(j.content)), sha: j.sha };
  } catch (e) {
    if (e.status === 404) news = { data: { vistas: [], items: [] }, sha: null };
    else throw e;
  }
  return news;
}
/* Cambia una noticia y la sube. Siempre parte de la versión más reciente (la búsqueda diaria también escribe). */
async function changeNews(id, fn, message) {
  return changeNewsData(d => {
    const item = d.items.find(n => n.id === id);
    if (!item) throw new Error('Esa noticia ya no existe');
    fn(item);
  }, message);
}
async function changeNewsData(fn, message) {
  for (let intento = 0; intento < 3; intento++) {
    await loadNews();
    fn(news.data);
    try {
      const j = await gh('PUT', NEWS_PATH, { message, content: b64enc(JSON.stringify(news.data, null, 2) + '\n'), sha: news.sha || undefined, branch: ghCfg().rama || 'master' });
      news.sha = j.content.sha;
      return;
    } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
  }
  throw new Error('Otra persona estaba cambiando las noticias. Inténtalo de nuevo.');
}

const slugify = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(.{70}).*$/, (m, c) => m[70] === '-' ? c : c.replace(/-[^-]*$/, ''));
const MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLarga = iso => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} de ${MESES_ES[+m - 1]} de ${y}`; };

async function renderNoticias() {
  const v = $('#view');
  v.oninput = v.onchange = null;
  if (!ghReady()) {
    v.innerHTML = `<div class="sectionbar"><h2>Noticias</h2></div>
      <div class="card empty">Para ver y publicar noticias hace falta conectar la web una sola vez en <b>Ajustes → Publicación en la web</b>.</div>`;
    v.onclick = null; return;
  }
  v.innerHTML = `<div class="sectionbar"><h2>Noticias</h2></div><div class="empty">Cargando noticias…</div>`;
  try { await loadNews(); } catch (e) { v.innerHTML = `<div class="sectionbar"><h2>Noticias</h2></div><div class="card empty">No se pudieron cargar: ${esc(e.message)}</div>`; return; }
  drawNoticias();
}

/* Mientras haya algo en marcha (una fuente que se está leyendo o una publicación en LinkedIn),
   la lista se actualiza sola cada 20 segundos y avisa cuando llega el borrador. */
let newsTimer = null;
function vigilarNoticias() {
  clearTimeout(newsTimer);
  const d = news.data;
  const enMarcha = (d.fuentes || []).some(f => f.estado === 'pendiente' || (f.tipo !== 'puntual' && !f.revisada))
    || d.items.some(n => n.linkedin?.estado === 'pendiente');
  if (!enMarcha) return;
  newsTimer = setTimeout(async () => {
    if (view !== 'noticias' || !db) return;
    const el = document.activeElement;
    if (el && $('#view').contains(el) && /INPUT|TEXTAREA|SELECT/.test(el.tagName)) return vigilarNoticias();
    const antes = news.data.items.filter(n => n.estado === 'borrador').length;
    try { await loadNews(); } catch { return vigilarNoticias(); }
    const ahora = news.data.items.filter(n => n.estado === 'borrador').length;
    drawNoticias();
    if (ahora > antes) toast(`${ahora - antes === 1 ? 'Ha llegado un borrador nuevo' : `Han llegado ${ahora - antes} borradores nuevos`} a Pendientes`);
  }, 20000);
}

function drawNoticias() {
  vigilarNoticias();
  const items = news.data.items;
  const count = e => items.filter(n => n.estado === e).length;
  const list = items.filter(n => n.estado === newsTab)
    .sort((a, b) => newsTab === 'publicada' ? (b.publicada || '').localeCompare(a.publicada || '')
      : newsTab === 'programada' ? (a.programada || '').localeCompare(b.programada || '')
      : (b.fechaOriginal || '').localeCompare(a.fechaOriginal || ''));
  const stars = n => n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '';
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Noticias</h2>
      <div class="actions"><button class="btn small" id="nw-reload">Actualizar</button></div></div>
    <div class="filters tabs">
      <button class="pill ${newsTab === 'borrador' ? 'on' : ''}" data-tab="borrador">Pendientes (${count('borrador')})</button>
      <button class="pill ${newsTab === 'programada' ? 'on' : ''}" data-tab="programada">Programadas (${count('programada')})</button>
      <button class="pill ${newsTab === 'publicada' ? 'on' : ''}" data-tab="publicada">Publicadas (${count('publicada')})</button>
      <button class="pill ${newsTab === 'descartada' ? 'on' : ''}" data-tab="descartada">Descartadas (${count('descartada')})</button>
      <button class="pill ${newsTab === 'fuentes' ? 'on' : ''}" data-tab="fuentes">Fuentes (${3 + (news.data.fuentes || []).length})</button>
    </div>
    ${newsTab === 'fuentes' ? fuentesHTML() : list.length ? list.map(n => `
      <div class="card news" data-id="${esc(n.id)}">
        <div class="news-side">
          ${n.imagen ? `<img src="${esc(n.imagen)}" alt="">` : '<div class="news-noimg">Sin imagen</div>'}
          <div class="hint"><b>${esc(n.fuente)}</b> · ${fechaLarga(n.fechaOriginal)}</div>
          <a class="hint" href="${esc(n.url)}" target="_blank" rel="noopener">Ver noticia original ↗</a>
          ${n.relevancia ? `<div class="stars" title="Interés para CETA">${stars(n.relevancia)}</div><div class="hint">${esc(n.motivo || '')}</div>` : ''}
          ${n.estado === 'publicada' ? `<div class="hint">Publicada el ${fechaLarga(n.publicada)}</div>${linkedinHTML(n)}` : ''}
          ${n.estado === 'programada' ? `<div class="li-st ok">🕒 Se publicará el ${fechaHora(n.programada)}</div>${n.programaLinkedin ? '<div class="hint">…y a la vez en LinkedIn</div>' : ''}` : ''}
        </div>
        <div class="news-main">
          <div class="field"><label>Titular</label><input data-n="titulo" value="${esc(n.titulo)}"></div>
          <div class="field"><label>Entradilla</label><textarea data-n="entradilla" rows="2">${esc(n.entradilla)}</textarea></div>
          <div class="field"><label>Texto (deja una línea en blanco entre párrafos)</label><textarea data-n="cuerpo" rows="7">${esc((n.cuerpo || []).join('\n\n'))}</textarea></div>
          <div class="field"><label>Imagen (dirección web, opcional)</label><input data-n="imagen" value="${esc(n.imagen)}"></div>
          <div class="actions">
            ${n.estado === 'borrador' ? '<button class="btn primary" data-act="publicar">Publicar en la web</button><button class="btn" data-act="programar">🕒 Programar</button><button class="btn" data-act="descartar">Descartar</button>' : ''}
            ${n.estado === 'programada' ? '<button class="btn primary" data-act="guardar">Guardar cambios</button><button class="btn" data-act="programar">🕒 Cambiar fecha</button><button class="btn" data-act="publicar">Publicar ahora</button><button class="btn" data-act="desprogramar">Quitar programación</button>' : ''}
            ${n.estado === 'publicada' ? `<button class="btn primary" data-act="guardar">Guardar cambios en la web</button>${!n.linkedin || n.linkedin.estado === 'error' ? `<button class="btn li" data-act="linkedin">${n.linkedin ? 'Reintentar en LinkedIn' : 'Publicar en LinkedIn'}</button><button class="btn" data-act="li-programar">🕒 Programar en LinkedIn</button>` : ''}<button class="btn" data-act="retirar">Retirar de la web</button>` : ''}
            ${n.estado === 'descartada' ? '<button class="btn" data-act="recuperar">Volver a pendientes</button>' : ''}
            <button class="btn" data-act="pdf">PDF</button>
          </div>
          ${progBox(n)}
        </div>
      </div>`).join('')
      : `<div class="empty">${newsTab === 'borrador' ? 'No hay noticias pendientes. Cada mañana se buscan noticias nuevas.' : 'Nada por aquí.'}</div>`}`;

  const v = $('#view');
  v.onclick = async ev => {
    const t = ev.target;
    if (t.dataset.tab) { newsTab = t.dataset.tab; guardarVista(); drawNoticias(); return; }
    if (t.id === 'nw-reload') { renderNoticias(); return; }
    if (t.id === 'fu-add' || t.dataset.fudel || t.dataset.fure || t.dataset.fupeg !== undefined || t.dataset.fupegok) return fuentesClick(t);
    const act = t.dataset.act; if (!act) return;
    const card = t.closest('[data-id]'), id = card.dataset.id;
    if (act === 'programar' || act === 'li-programar') {
      const box = card.querySelector('.prog-box');
      const nuevo = act === 'programar' ? 'web' : 'li';
      box.hidden = !box.hidden && box.dataset.modo === nuevo;   // el mismo botón lo abre y lo cierra
      box.dataset.modo = nuevo;
      box.querySelector('.prog-li').hidden = box.dataset.modo === 'li' ? false : !box.querySelector('[data-p="conLi"]').checked;
      box.querySelector('.prog-conli').hidden = box.dataset.modo === 'li';
      box.querySelector('[data-act="prog-ok"]').textContent = box.dataset.modo === 'li' ? 'Programar en LinkedIn' : 'Programar publicación';
      return;
    }
    const val = k => card.querySelector(`[data-n="${k}"]`).value.trim();
    const edits = item => {
      item.titulo = val('titulo'); item.entradilla = val('entradilla'); item.imagen = val('imagen');
      item.cuerpo = val('cuerpo').split(/\n\s*\n/).map(p => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
    };
    let cuando = '', progLi = null;
    if (act === 'prog-ok') {
      const box = card.querySelector('.prog-box'), modo = box.dataset.modo;
      const d = new Date(box.querySelector('[data-p="cuando"]').value);
      if (isNaN(d)) return toast('Elige el día y la hora');
      if (d < new Date(Date.now() + 60000)) return toast('La fecha tiene que ser en el futuro');
      if (modo === 'web' && (!val('titulo') || !val('cuerpo'))) return toast('Falta el titular o el texto');
      cuando = d.toISOString();
      const conLi = modo === 'li' || box.querySelector('[data-p="conLi"]').checked;
      progLi = conLi ? { texto: box.querySelector('[data-p="liTexto"]').value.trim() } : null;
      t.dataset.modo = modo;
    }
    if (act === 'pdf') { const n = { ...news.data.items.find(x => x.id === id) }; edits(n); printNews(n); return; }
    if ((act === 'publicar' || act === 'guardar') && (!val('titulo') || !val('cuerpo'))) return toast('Falta el titular o el texto');
    if (act === 'retirar' && !confirm('¿Quitar esta noticia de la web?')) return;
    let liTexto = '';
    if (act === 'linkedin') {
      const n = news.data.items.find(x => x.id === id);
      liTexto = prompt('Texto de la publicación en LinkedIn (debajo se añade el enlace a la noticia en ceta.aero). Puedes cambiarlo:', n.linkedin?.texto || `${val('titulo')}\n\n${val('entradilla')}`);
      if (liTexto === null) return;
    }
    const modo = t.dataset.modo;
    const msgs = { 'prog-ok': modo === 'li' ? 'Programar en LinkedIn' : 'Programar noticia', desprogramar: 'Quitar programación', 'li-cancelar': 'Cancelar LinkedIn programado', publicar: 'Publicar noticia', guardar: 'Actualizar noticia', descartar: 'Descartar noticia', retirar: 'Retirar noticia', recuperar: 'Recuperar noticia', linkedin: 'LinkedIn' };
    card.querySelectorAll('button').forEach(b => b.disabled = true);
    try {
      await changeNews(id, item => {
        if (act === 'publicar' || act === 'guardar' || (act === 'prog-ok' && modo === 'web')) edits(item);
        const ponSlug = () => {
          const used = new Set(news.data.items.filter(x => x !== item).map(x => x.slug).filter(Boolean));
          let s = slugify(item.titulo) || item.id, k = 2; while (used.has(s)) s = slugify(item.titulo) + '-' + k++;
          item.slug = s;
        };
        if (act === 'publicar') {
          if (item.estado === 'programada' && item.programaLinkedin) item.linkedin = { estado: 'pendiente', texto: item.programaLinkedin.texto, pedida: new Date().toISOString() };
          item.estado = 'publicada'; item.publicada = new Date().toISOString();
          delete item.programada; delete item.programaLinkedin;
          ponSlug();
        }
        if (act === 'prog-ok' && modo === 'web') { item.estado = 'programada'; item.programada = cuando; item.programaLinkedin = progLi; ponSlug(); }
        if (act === 'prog-ok' && modo === 'li') item.linkedin = { estado: 'programada', cuando, texto: progLi.texto, pedida: new Date().toISOString() };
        if (act === 'desprogramar') { item.estado = 'borrador'; delete item.programada; delete item.programaLinkedin; }
        if (act === 'li-cancelar') delete item.linkedin;
        if (act === 'descartar') item.estado = 'descartada';
        if (act === 'linkedin') item.linkedin = { estado: 'pendiente', texto: liTexto.trim(), pedida: new Date().toISOString() };
        if (act === 'retirar' || act === 'recuperar') { item.estado = act === 'retirar' ? 'descartada' : 'borrador'; }
      }, `${msgs[act]}: ${val('titulo').slice(0, 60)}`);
      toast({ 'prog-ok': `Programada para el ${fechaHora(cuando)}`, desprogramar: 'Vuelve a estar pendiente', 'li-cancelar': 'Publicación en LinkedIn cancelada', linkedin: 'Enviada: saldrá en LinkedIn en un par de minutos', publicar: 'Publicada. Aparecerá en ceta.aero en unos minutos', guardar: 'Cambios enviados a la web', descartar: 'Descartada', retirar: 'Retirada de la web', recuperar: 'Vuelve a estar pendiente' }[act]);
      if (act === 'prog-ok' && modo === 'web') newsTab = 'programada';
      drawNoticias();
    } catch (e) { toast(e.message); card.querySelectorAll('button').forEach(b => b.disabled = false); }
  };
  v.onchange = ev => {
    if (ev.target.dataset.p === 'conLi') ev.target.closest('.prog-box').querySelector('.prog-li').hidden = !ev.target.checked;
  };
}

/* ---- programar ---- */
const fechaHora = iso => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const localInput = d => { const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function progBox(n) {
  const def = n.programada ? new Date(n.programada) : (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; })();
  const liTxt = n.programaLinkedin?.texto || n.linkedin?.texto || `${n.titulo}\n\n${n.entradilla}`;
  return `<div class="prog-box" hidden data-modo="web">
    <div class="row"><div><label>Día y hora (hora de España)</label><input type="datetime-local" data-p="cuando" value="${localInput(def)}" min="${localInput(new Date())}"></div></div>
    <label class="check prog-conli"><input type="checkbox" data-p="conLi" ${n.programaLinkedin ? 'checked' : ''}> Publicar también en LinkedIn a la misma hora</label>
    <div class="field prog-li" hidden><label>Texto para LinkedIn (debajo se añade el enlace a la noticia)</label><textarea data-p="liTexto" rows="4">${esc(liTxt)}</textarea></div>
    <p class="hint">Se publica sola a esa hora (con unos minutos de margen). Puedes cambiarla o quitarla cuando quieras.</p>
    <button class="btn primary" data-act="prog-ok">Programar publicación</button>
  </div>`;
}

/* ---- LinkedIn ---- */
function linkedinHTML(n) {
  const enlace = `https://ceta.aero/noticia-${n.slug || n.id}.html`;
  const share = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(enlace)}`;
  const li = n.linkedin;
  const est = !li ? '' : li.estado === 'publicada' ? `<div class="li-st ok">En LinkedIn ✓${li.post ? ` · <a href="https://www.linkedin.com/feed/update/${esc(li.post)}" target="_blank" rel="noopener">ver</a>` : ''}</div>`
    : li.estado === 'pendiente' ? '<div class="li-st">LinkedIn: publicando… (pulsa Actualizar en un par de minutos)</div>'
    : li.estado === 'programada' ? `<div class="li-st ok">🕒 LinkedIn: el ${fechaHora(li.cuando)}</div><button class="link" data-act="li-cancelar">Cancelar</button>`
    : `<div class="li-st err">LinkedIn: ${esc(li.error || 'error')}</div>`;
  return `${est}<a class="hint" href="${share}" target="_blank" rel="noopener">Compartir en LinkedIn a mano ↗</a>`;
}

/* ---- fuentes de noticias ---- */
const FIJAS = [['AeroVironment', 'https://www.avinc.com/news/'], ['TEKEVER', 'https://www.tekever.com/news/'], ['Red Cat', 'https://ir.redcatholdings.com/news-events/press-releases']];
function fuentesHTML() {
  fuTipo = 'puntual';
  const fu = news.data.fuentes || [];
  const estado = f => f.tipo === 'puntual'
    ? (f.estado === 'pendiente' ? 'Leyendo… el borrador aparecerá en Pendientes en unos minutos' : f.estado === 'hecha' ? 'Hecho: borrador creado en Pendientes' : 'Error: ' + esc(f.error || ''))
    : (f.estado === 'error' ? 'Error: ' + esc(f.error || '') : f.revisada ? `Revisada el ${fechaLarga(f.revisada)}${f.ultimas ? ' · ' + esc(f.ultimas) : ''}` : 'Se revisará en unos minutos');
  return `
    <div class="card">
      <h3>Añadir una fuente</h3>
      <div class="field"><label>Dirección web (URL)</label><input id="fu-url" placeholder="https://… (un artículo, la página de noticias de una revista o su RSS)"></div>
      <div class="field"><label>Texto de la noticia (opcional)</label><textarea id="fu-texto" rows="3" placeholder="Solo para artículos de webs que no dejan leerlos: copia aquí el texto de la noticia"></textarea></div>
      <div class="row"><div><label>Nombre (opcional)</label><input id="fu-nombre" placeholder="Ej. Infodefensa"></div>
        <div><label>Tipo</label><div class="seg fu-tipo"><button class="on" data-futipo="puntual">Artículo concreto (una vez)</button><button data-futipo="diaria">Revista o web (cada día)</button><button data-futipo="semanal">Cada semana</button></div></div></div>
      <p class="hint"><b>Artículo concreto:</b> se lee una sola vez y se prepara el borrador en unos minutos. <b>Revista o web:</b> se miran sus artículos nuevos y se preparan borradores solo de los que interesan a CETA (como mucho 2 al día, o 3 a la semana).</p>
      <button class="btn primary" id="fu-add">Añadir</button>
    </div>
    <div class="card"><h3>Fuentes</h3>
      <table class="list"><thead><tr><th>Fuente</th><th>Tipo</th><th>Estado</th><th></th></tr></thead><tbody>
        ${FIJAS.map(([n, u]) => `<tr><td><b>${n}</b><br><a class="hint" href="${u}" target="_blank" rel="noopener">${u}</a></td><td>Cada día</td><td class="hint">Fija</td><td></td></tr>`).join('')}
        ${fu.map(f => `<tr><td><b>${esc(f.nombre || f.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0])}</b><br><a class="hint" href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.url.length > 70 ? f.url.slice(0, 70) + '…' : f.url)}</a></td>
          <td>${f.tipo === 'puntual' ? 'Artículo' : f.tipo === 'diaria' ? 'Cada día' : 'Cada semana'}</td><td class="hint">${estado(f)}</td>
          <td class="actions" style="justify-content:flex-end">${f.estado === 'error' && f.tipo === 'puntual' ? `<button class="btn small" data-fupeg="${f.id}">Pegar texto</button>` : ''}${f.estado === 'error' ? `<button class="btn small" data-fure="${f.id}">Reintentar</button>` : ''}<button class="btn ghost small" data-fudel="${f.id}" title="Quitar">✕</button></td></tr>
          ${fuPegar === f.id ? `<tr><td colspan="4"><div class="field"><label>Abre el enlace, copia el texto de la noticia y pégalo aquí</label><textarea id="fu-peg-txt" rows="6"></textarea></div>
            <div class="actions"><button class="btn primary small" data-fupegok="${f.id}">Preparar el borrador</button><button class="btn ghost small" data-fupeg="">Cancelar</button></div></td></tr>` : ''}`).join('')}
      </tbody></table></div>`;
}
let fuTipo = 'puntual', fuPegar = '';
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-futipo]'); if (!b) return;
  fuTipo = b.dataset.futipo; document.querySelectorAll('[data-futipo]').forEach(x => x.classList.toggle('on', x === b));
});
async function fuentesClick(t) {
  try {
    if (t.id === 'fu-add') {
      const url = $('#fu-url').value.trim(), nombre = $('#fu-nombre').value.trim(), texto = fuTipo === 'puntual' ? $('#fu-texto').value.trim() : '';
      if (!/^https?:\/\/\S+\.\S+/.test(url)) return toast('Escribe una dirección web completa (https://…)');
      t.disabled = true;
      await changeNewsData(d => {
        d.fuentes ||= [];
        if (d.fuentes.some(f => f.url === url)) throw new Error('Esa fuente ya está añadida');
        d.fuentes.push({ id: uid(), url, nombre, tipo: fuTipo, estado: 'pendiente', creada: new Date().toISOString(), ...(texto ? { texto } : {}) });
      }, `Nueva fuente de noticias: ${nombre || url}`.slice(0, 90));
      toast(fuTipo === 'puntual' ? 'Añadido: el borrador aparecerá en Pendientes en unos minutos' : `Añadida: se revisa ahora y después cada ${fuTipo === 'diaria' ? 'día' : 'semana'}`);
    }
    if (t.dataset.fudel && confirm('¿Quitar esta fuente? Las noticias ya creadas no se borran.'))
      await changeNewsData(d => { d.fuentes = (d.fuentes || []).filter(f => f.id !== t.dataset.fudel); }, 'Quitar fuente de noticias');
    if (t.dataset.fupeg !== undefined) { fuPegar = t.dataset.fupeg; drawNoticias(); if (fuPegar) $('#fu-peg-txt').focus(); return; }
    if (t.dataset.fupegok) {
      const texto = $('#fu-peg-txt').value.trim();
      if (texto.length < 200) return toast('Pega el texto completo de la noticia');
      t.disabled = true;
      await changeNewsData(d => { const f = (d.fuentes || []).find(x => x.id === t.dataset.fupegok); if (f) Object.assign(f, { texto, estado: 'pendiente', error: '', revisada: '' }); }, 'Texto pegado para una fuente de noticias');
      fuPegar = ''; toast('Recibido: el borrador aparecerá en Pendientes en unos minutos');
    }
    if (t.dataset.fure)
      await changeNewsData(d => { const f = (d.fuentes || []).find(x => x.id === t.dataset.fure); if (f) { f.estado = 'pendiente'; f.error = ''; f.revisada = ''; } }, 'Reintentar fuente de noticias');
    drawNoticias();
  } catch (e) { toast(e.message); t.disabled = false; }
}

/* PDF de la noticia en papel de CETA */
function printNews(n) {
  const e = db.emisores.find(x => x.id === 'ceta') || db.emisores[0] || {};
  $('#print-area').innerHTML = `
  <div class="inv newsdoc">
    <div class="inv-top">
      <img class="inv-logo" src="../IMAGENES/LOGO_AZUL.png">
      <div class="inv-title"><h1>NOTICIAS</h1><div class="num">${fechaLarga((n.publicada || new Date().toISOString()))}</div></div>
    </div>
    <div class="inv-bar"></div>
    <div class="nd-src">${esc(n.fuente)}</div>
    <h2 class="nd-title">${esc(n.titulo)}</h2>
    <p class="nd-lead">${esc(n.entradilla)}</p>
    ${n.imagen ? `<img class="nd-img" src="${esc(n.imagen)}">` : ''}
    ${(n.cuerpo || []).map(p => `<p class="nd-p">${esc(p)}</p>`).join('')}
    <p class="nd-ref">Fuente: ${esc(n.fuente)} — ${esc(n.tituloOriginal || '')}<br>${esc(n.url || '')}</p>
    <div class="inv-foot">${esc(e.nombre || 'CETA')} · ${esc([e.direccion, e.cp, e.ciudad].filter(Boolean).join(', '))} · www.ceta.aero</div>
  </div>`;
  const prev = document.title; document.title = 'CETA - ' + n.titulo.slice(0, 80);
  const imgs = [...$('#print-area').querySelectorAll('img')];
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => { window.print(); document.title = prev; });
}
