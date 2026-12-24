/* CETA · Gestión — ciclo comercial
   Tarifa del proveedor (Excel, en $) → Oferta al cliente (€, con margen) → aceptada →
   Pedido de compra al proveedor → recepción del material → Factura al cliente.
   Todo vive en el mismo archivo cifrado que las facturas (db.proveedores, db.tarifas, db.ofertas, db.pedidos). */

/* ---------------- utilidades ---------------- */
const usd = n => '$ ' + new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const money = (n, cur) => cur === 'EUR' ? eur(n) : usd(n);
const num2 = n => new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const numUS = n => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const pct = n => n == null || !isFinite(n) ? '—' : new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(n) + ' %';
const fdateUS = d => { if (!d) return ''; const [y, m, dd] = d.split('-'); return `${m}/${dd}/${y}`; };
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const proveedor = id => db.proveedores.find(p => p.id === id);
const tarifa = id => db.tarifas.find(t => t.id === id);
const oferta = id => db.ofertas.find(o => o.id === id);
const pedido = id => db.pedidos.find(p => p.id === id);
const tarifasDe = provId => db.tarifas.filter(t => t.proveedorId === provId).sort((a, b) => (b.anio || 0) - (a.anio || 0) || (b.importada || '').localeCompare(a.importada || ''));

function nextSerial(list, prefix, fecha, exceptId) {
  const p = prefix + (fecha || today()).slice(0, 4) + '-';
  const max = list.filter(x => x.id !== exceptId && (x.numero || '').startsWith(p))
    .map(x => parseInt(x.numero.slice(p.length), 10) || 0).reduce((a, b) => Math.max(a, b), 0);
  return p + String(max + 1).padStart(4, '0');
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function printDoc(html, title) {
  $('#print-area').innerHTML = html;
  const prev = document.title; document.title = title;
  const imgs = [...$('#print-area').querySelectorAll('img')];
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => { window.print(); document.title = prev; });
}

/* ---------------- datos nuevos en archivos antiguos ---------------- */
const CETA_TEXTO = 'Compañía Española de Técnica Aeronáutica (CETA, S.A.) se especializa en la comercialización y promoción de marcas, productos y servicios aeronáuticos de defensa y seguridad. Además, ofrecemos servicios de gestión del ciclo de vida de equipos aeronáuticos, conforme a nuestra Política de Calidad detallada en nuestra página web (www.ceta.aero). Como cliente o proveedor, te instamos a revisar minuciosamente estas condiciones antes de utilizar los servicios de CETA. Al optar por nuestros servicios, aceptas los términos y condiciones mencionados. Agradecemos tu atención y confianza en nuestra empresa.';
function migrate(d) {
  d.proveedores ||= []; d.tarifas ||= []; d.ofertas ||= []; d.pedidos ||= [];
  d.ferias ||= []; d.campanas ||= []; d.bajas ||= []; d.firmas ||= [];
  d.prefs = Object.assign({ cambio: 1.08, margen: 20, comercial: '' }, d.prefs);
  const c = d.emisores.find(e => e.id === 'ceta');
  if (c) { c.telefono ||= '(+34) 911 400 181'; c.fax ??= '(+34) 911 400 182'; c.email ||= 'ceta@ceta.aero'; c.textoOferta ??= CETA_TEXTO; }
  d.emisores.forEach(e => { e.fax ??= ''; e.textoOferta ??= ''; });
  d.clientes.forEach(x => { x.iva ??= 21; x.usuarioFinal ??= ''; });
}

/* ---------------- lector de Excel (se carga solo cuando hace falta) ---------------- */
let xlLoading = null;
const loadExcel = () => xlLoading ||= new Promise((res, rej) => {
  if (window.ExcelJS) return res(window.ExcelJS);
  const s = document.createElement('script'); s.src = 'lib/exceljs.min.js';
  s.onload = () => res(window.ExcelJS);
  s.onerror = () => { xlLoading = null; rej(new Error('No se pudo cargar el lector de Excel')); };
  document.head.appendChild(s);
});

/* ======================================================================
   TARIFAS — importar el Excel anual de cada proveedor
   Reconoce las cabeceras (P/N, NSN, NCAGE, DENOMINACIÓN, DESCRIPTION, UNIT PRICE…),
   las secciones (repuestos, gimbals, reparaciones), los tramos de precio por cantidad
   y los estados (OBSOLETE - SEE PN…, NO BID, NOT REPAIRABLE…).
   ====================================================================== */
const ESTADOS = { ok: 'Disponible', obsoleto: 'Obsoleto', nobid: 'Sin oferta (no bid)', nodisponible: 'No disponible como repuesto', noreparable: 'No reparable', otro: 'Ver nota', sinprecio: 'Sin precio' };
const cellVal = v => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ('result' in v) return cellVal(v.result);
    if (v.richText) return v.richText.map(t => t.text).join('');
    if ('text' in v) return String(v.text);
    return '';
  }
  return typeof v === 'string' ? v.trim() : v;
};
const normPN = s => String(s ?? '').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
const toInt = s => +String(s).replace(/[.,]/g, '');
function parseTier(h) {
  const t = String(h).replace(/\s+/g, ' ');
  let m = t.match(/(\d[\d.,]*)\s*[-–]\s*(\d[\d.,]*)/); if (m) return { d: toInt(m[1]), h: toInt(m[2]) };
  m = t.match(/(\d[\d.,]*)\s*\+/); if (m) return { d: toInt(m[1]), h: null };
  return { d: 1, h: null };
}
function clasificar(txt) {
  const t = String(txt).toUpperCase();
  const m = t.match(/SEE\s*(?:P\/?N)?\s*#?\s*([A-Z0-9][A-Z0-9\-\/]*)/);
  if (/NOT REPAIRABLE/.test(t)) return { estado: 'noreparable' };
  if (/OBSOLETE/.test(t)) return { estado: 'obsoleto', sust: m ? normPN(m[1]) : '' };
  if (/NO BID/.test(t)) return { estado: 'nobid' };
  if (/NOT AVAILABLE/.test(t)) return { estado: 'nodisponible' };
  return { estado: 'otro' };
}
function parseSheet(ws) {
  const rows = [];
  ws.eachRow({ includeEmpty: false }, row => rows.push(row.values.slice(1).map(cellVal)));
  const isTxt = x => typeof x === 'string' && x !== '';
  let cols = null, seccion = '', tipo = 'repuesto', moneda = '';
  const tierSets = [];   // tablas de tramos vistas (para las que repiten "UNIT PRICE" sin decir los tramos)
  const productos = [], notas = [];
  for (const c of rows) {
    const filled = c.map((x, j) => [x, j]).filter(([x]) => x !== '' && x != null);
    if (!filled.length) continue;
    const texts = filled.map(([x]) => String(x));
    // título de sección (celdas combinadas: el mismo texto repetido)
    if (new Set(texts).size === 1 && filled.length >= 3 && isTxt(filled[0][0])) {
      seccion = texts[0]; tipo = /REPAIR|REPARAC/i.test(seccion) ? 'reparacion' : 'repuesto'; continue;
    }
    // fila de cabeceras
    const find = re => c.findIndex(x => isTxt(x) && re.test(x));
    const pnI = find(/^(P\/?N|PART\s*(NO\.?|NUMBER)|REFERENCIA|REF\.?)$/i);
    const found = { pn: pnI, nsn: find(/^(NSN|NOC)$/i), ncage: find(/^NCAGE$/i), den: find(/^DENOMINACI/i), desc: find(/^(DESCRIPTION|DESCRIPCI)/i) };
    const ident = new Set(Object.values({ ...(cols || {}), ...Object.fromEntries(Object.entries(found).filter(([, j]) => j >= 0)) }).filter(j => typeof j === 'number'));
    const priceCols = filled.filter(([x, j]) => isTxt(x) && /PRICE|PRECIO/i.test(x) && !ident.has(j)).map(([, j]) => j);
    if (priceCols.length && (pnI >= 0 || cols)) {
      cols = { ...(cols || {}) };
      for (const k in found) if (found[k] >= 0) cols[k] = found[k];
      if (pnI < 0 && !priceCols.includes(filled[0][1])) seccion = texts[0];
      const hdr = priceCols.map(j => c[j]).join(' ');
      if (/EUR|€/i.test(hdr)) moneda = 'EUR'; else if (/USD|\$/.test(hdr)) moneda ||= 'USD';
      tipo = /REPAIR|REPARAC/i.test(seccion + ' ' + hdr) ? 'reparacion' : 'repuesto';
      const tiers = priceCols.map(j => ({ col: j, ...parseTier(c[j]) }));
      if (tiers.length > 1) tierSets.push(tiers);
      cols.tiers = tiers;
      // "UNIT PRICE" sin tramos: si debajo hay varios precios por fila, se usan los tramos de una tabla anterior
      cols.pend = tipo === 'repuesto' && tiers.length === 1 && !/\d/.test(c[tiers[0].col]);
      continue;
    }
    if (!cols) continue;
    const pnRaw = c[cols.pn];
    if (pnRaw !== '' && pnRaw != null && filled.length > 1) {
      if (cols.pend) {
        const c0 = cols.tiers[0].col; let n = 0; while (typeof c[c0 + n] === 'number') n++;
        if (n) { if (n > 1) cols.tiers = [...tierSets].reverse().find(ts => ts[0].col === c0 && ts.length === n) || cols.tiers; cols.pend = false; }
      }
      const tramos = []; let nota = '';
      for (const t of cols.tiers) {
        const v = c[t.col];
        if (typeof v === 'number') tramos.push({ d: t.d, h: t.h, p: r2(v) });
        else if (isTxt(v) && !nota) nota = v;
      }
      const g = k => cols[k] != null && cols[k] >= 0 ? String(c[cols[k]] ?? '').trim() : '';
      const cl = tramos.length ? { estado: 'ok' } : nota ? clasificar(nota) : { estado: 'sinprecio' };
      productos.push({ seccion: seccion.trim(), tipo, nsn: normPN(g('nsn')), ncage: g('ncage'), pn: normPN(pnRaw), den: g('den'), desc: g('desc'), tramos, estado: cl.estado, nota, sust: cl.sust || '' });
      continue;
    }
    if (productos.length) { const n = texts.filter(x => isNaN(+x)).join(' ').trim(); if (n) notas.push(n); }
  }
  return { productos, notas, moneda: moneda || 'USD' };
}
const tierPrice = (tramos, q) => {
  if (!tramos?.length) return null;
  const s = [...tramos].sort((a, b) => a.d - b.d);
  return s.find(t => q >= t.d && (t.h == null || q <= t.h)) || (q < s[0].d ? s[0] : s[s.length - 1]);
};
const tierLabel = t => !t ? '' : t.h == null ? (t.d > 1 ? `${t.d}+ uds` : '') : `${t.d}–${t.h} uds`;
function compararTarifas(nueva, vieja) {
  const key = p => p.tipo + '|' + p.pn;
  const old = new Map(vieja.productos.map(p => [key(p), p]));
  let sube = 0, baja = 0, igual = 0, sum = 0, n = 0; const nuevos = [], ahoraNo = [];
  for (const p of nueva.productos) {
    const o = old.get(key(p));
    if (!o) { nuevos.push(p); continue; }
    const a = o.tramos[0]?.p, b = p.tramos[0]?.p;
    if (a && b) { if (b > a + 0.005) sube++; else if (b < a - 0.005) baja++; else igual++; sum += b / a - 1; n++; }
    if (o.estado === 'ok' && p.estado !== 'ok') ahoraNo.push(p);
  }
  return { sube, baja, igual, media: n ? sum / n * 100 : 0, nuevos, ahoraNo };
}

let tf = { tarifaId: '', q: '', seccion: '', soloDisp: false, imp: null };

async function leerExcelTarifa(file, provId) {
  if (!/\.xls[xm]$/i.test(file.name)) throw new Error('Tiene que ser un Excel moderno (.xlsx). Si es .xls, ábrelo en Excel y guárdalo como .xlsx.');
  const X = await loadExcel();
  const wb = new X.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const hojas = wb.worksheets.map(w => w.name);
  const yearOf = n => +(String(n).match(/(20\d\d)/) || [])[1] || 0;
  const hoja = [...hojas].sort((a, b) => yearOf(b) - yearOf(a))[0] || hojas[0];
  tf.imp = { file: file.name, wb, hojas, hoja, proveedorId: provId || '', fijo: !!provId };
  analizarHoja();
}
function analizarHoja() {
  const imp = tf.imp;
  const parsed = parseSheet(imp.wb.getWorksheet(imp.hoja));
  const txt = parsed.notas.join(' ');
  const anio = +(String(imp.hoja).match(/(20\d\d)/) || txt.match(/valid\D*\d{1,2}\/\d{1,2}\/(20\d\d)/i) || [])[1] || new Date().getFullYear();
  const conocido = db.proveedores.find(p => p.nombre && new RegExp(p.nombre.split(/\s+/)[0], 'i').test(txt + ' ' + imp.file));
  const guess = (txt.match(/([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?) Terms and Conditions/) || [])[1] || '';
  Object.assign(imp, {
    parsed, anio, moneda: parsed.moneda,
    proveedorId: imp.proveedorId || conocido?.id || (db.proveedores.length ? db.proveedores[0].id : 'new'),
    nuevoNombre: imp.nuevoNombre || guess,
    nombre: imp.nombre || imp.file.replace(/\.xls[xm]$/i, '')
  });
  if (!imp.fijo && !conocido && guess && !db.proveedores.some(p => norm(p.nombre) === norm(guess))) imp.proveedorId = 'new';
}
function importCard() {
  const imp = tf.imp, P = imp.parsed.productos;
  const cnt = e => P.filter(p => p.estado === e).length;
  const secciones = [...new Set(P.map(p => p.seccion))];
  const previa = imp.proveedorId !== 'new' ? tarifasDe(imp.proveedorId).find(t => t.anio < imp.anio) : null;
  const cmp = previa ? compararTarifas({ productos: P }, previa) : null;
  const repetida = imp.proveedorId !== 'new' && tarifasDe(imp.proveedorId).find(t => t.anio === imp.anio);
  return `
  <div class="card imp">
    <h3>Importar «${esc(imp.file)}»${imp.fijo ? ` · tarifa de ${esc(proveedor(imp.proveedorId)?.nombre || '')}` : ''}</h3>
    <div class="row three">
      <div><label>Hoja del Excel</label><select id="im-hoja">${imp.hojas.map(h => `<option ${h === imp.hoja ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></div>
      <div><label>Proveedor</label><select id="im-prov">${db.proveedores.map(p => `<option value="${p.id}" ${p.id === imp.proveedorId ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}<option value="new" ${imp.proveedorId === 'new' ? 'selected' : ''}>+ Proveedor nuevo…</option></select></div>
      <div><label>Año de la tarifa</label><input id="im-anio" type="number" value="${imp.anio}"></div>
    </div>
    ${imp.proveedorId === 'new' ? `<div class="field"><label>Nombre del proveedor nuevo</label><input id="im-nuevo" value="${esc(imp.nuevoNombre)}" placeholder="Ej. AeroVironment"></div>` : ''}
    <div class="row"><div><label>Nombre de la tarifa (sale como referencia en los pedidos)</label><input id="im-nombre" value="${esc(imp.nombre)}"></div>
      <div><label>Moneda de los precios</label><select id="im-moneda">${['USD', 'EUR'].map(m => `<option ${m === imp.moneda ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
    <div class="stats">
      <div><b>${P.length}</b><span>productos</span></div>
      <div><b>${cnt('ok')}</b><span>con precio</span></div>
      <div><b>${cnt('obsoleto')}</b><span>obsoletos</span></div>
      <div><b>${cnt('nobid') + cnt('nodisponible') + cnt('noreparable')}</b><span>sin oferta / no reparables</span></div>
      <div><b>${P.filter(p => p.tipo === 'reparacion').length}</b><span>precios de reparación</span></div>
    </div>
    <p class="hint"><b>Secciones:</b> ${secciones.map(esc).join(' · ') || '—'}</p>
    ${cmp ? `<div class="cmp"><b>Comparado con la tarifa ${previa.anio}:</b> ${cmp.sube} suben, ${cmp.baja} bajan, ${cmp.igual} igual · subida media ${pct(cmp.media)}
      ${cmp.nuevos.length ? `<br>Nuevos: ${cmp.nuevos.slice(0, 12).map(p => esc(p.pn)).join(', ')}${cmp.nuevos.length > 12 ? '…' : ''}` : ''}
      ${cmp.ahoraNo.length ? `<br><span class="warn">Ya no disponibles: ${cmp.ahoraNo.slice(0, 12).map(p => esc(p.pn)).join(', ')}${cmp.ahoraNo.length > 12 ? '…' : ''}</span>` : ''}</div>` : ''}
    ${imp.parsed.notas.length ? `<details><summary class="hint">Notas de la tarifa (${imp.parsed.notas.length})</summary><ul class="hint">${imp.parsed.notas.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
    ${P.length ? productTable(P.slice(0, 8), imp.moneda) + (P.length > 8 ? `<p class="hint">… y ${P.length - 8} más.</p>` : '') : '<div class="empty">No se han encontrado productos en esta hoja. Prueba con otra hoja o pásame el Excel para adaptar el lector.</div>'}
    ${repetida ? `<p class="warn">Ya hay una tarifa ${imp.anio} de este proveedor: se sustituirá por esta.</p>` : ''}
    <div class="actions"><button class="btn primary" id="im-save" ${P.length ? '' : 'disabled'}>Guardar tarifa</button><button class="btn" id="im-cancel">Cancelar</button></div>
  </div>`;
}
function productTable(list, moneda) {
  return `<table class="list prod"><thead><tr><th>P/N</th><th>Denominación / descripción</th><th>NSN</th><th>Sección</th><th class="r">Precio</th></tr></thead><tbody>
    ${list.map(p => `<tr class="${p.estado === 'ok' ? '' : 'off'}">
      <td><b>${esc(p.pn)}</b></td>
      <td>${esc(p.den)}${p.den && p.desc ? '<br>' : ''}<span class="hint">${esc(p.desc)}</span></td>
      <td class="hint">${esc(p.nsn)}</td>
      <td class="hint">${p.tipo === 'reparacion' ? '<span class="tag">Reparación</span> ' : ''}${esc(p.seccion)}</td>
      <td class="r">${p.estado === 'ok' ? p.tramos.map(t => `${money(t.p, moneda)}${p.tramos.length > 1 ? ` <span class="hint">${tierLabel(t)}</span>` : ''}`).join('<br>')
        : `<span class="tag st-${p.estado}">${ESTADOS[p.estado]}</span>${p.sust ? `<br><span class="hint">→ ${esc(p.sust)}</span>` : ''}`}</td></tr>`).join('')}
  </tbody></table>`;
}

function renderTarifas() {
  const v = $('#view');
  const list = [...db.tarifas].sort((a, b) => (proveedor(a.proveedorId)?.nombre || '').localeCompare(proveedor(b.proveedorId)?.nombre || '') || b.anio - a.anio);
  if (!tarifa(tf.tarifaId)) tf.tarifaId = list[0]?.id || '';
  const t = tarifa(tf.tarifaId);
  let prods = [];
  if (t) {
    const words = norm(tf.q).split(/\s+/).filter(Boolean);
    prods = t.productos.filter(p => (!tf.seccion || p.seccion === tf.seccion) && (!tf.soloDisp || p.estado === 'ok') &&
      words.every(w => norm(p.pn + ' ' + p.den + ' ' + p.desc + ' ' + p.nsn).includes(w)));
  }
  v.innerHTML = `
    <div class="sectionbar"><h2>Tarifas de proveedores</h2>
      <label class="btn primary">Importar tarifa (Excel)<input type="file" id="tf-file" accept=".xlsx,.xlsm" hidden></label></div>
    ${tf.imp ? importCard() : ''}
    ${list.length ? `<table class="list"><thead><tr><th>Proveedor</th><th>Tarifa</th><th>Año</th><th>Productos</th><th>Importada</th><th></th></tr></thead><tbody>
      ${list.map(x => `<tr class="${x.id === tf.tarifaId ? 'sel' : ''}"><td><b>${esc(proveedor(x.proveedorId)?.nombre || '—')}</b></td><td>${esc(x.nombre)}</td><td>${x.anio}</td>
        <td>${x.productos.length} <span class="hint">(${x.productos.filter(p => p.estado === 'ok').length} con precio)</span></td><td>${fdate(x.importada)}</td>
        <td class="actions" style="justify-content:flex-end"><button class="btn small" data-ver="${x.id}">Ver</button><button class="btn ghost small" data-del="${x.id}" title="Borrar">✕</button></td></tr>`).join('')}
      </tbody></table>`
      : tf.imp ? '' : `<div class="card empty">Todavía no hay tarifas.<br>Importa el Excel que os manda cada proveedor cada año (por ejemplo «CETA Spain Price List» de AeroVironment).</div>`}
    ${t ? `<div class="card" style="margin-top:16px">
      <h3>${esc(proveedor(t.proveedorId)?.nombre || '')} · ${esc(t.nombre)}</h3>
      <div class="filters">
        <input id="tf-q" placeholder="Buscar por P/N, nombre, descripción o NSN…" value="${esc(tf.q)}" style="flex:1">
        <select id="tf-sec"><option value="">Todas las secciones</option>${[...new Set(t.productos.map(p => p.seccion))].map(s => `<option ${s === tf.seccion ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" id="tf-disp" ${tf.soloDisp ? 'checked' : ''}> Solo con precio</label>
      </div>
      <div id="tf-res">${productTable(prods.slice(0, 300), t.moneda)}${prods.length > 300 ? `<p class="hint">Mostrando 300 de ${prods.length}. Afina la búsqueda.</p>` : ''}</div>
      ${t.notas?.length ? `<details><summary class="hint">Notas de la tarifa</summary><ul class="hint">${t.notas.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
    </div>` : ''}`;

  $('#tf-file').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try { toast('Leyendo el Excel…'); await leerExcelTarifa(f); renderTarifas(); }
    catch (e) { toast(e.message); }
  };
  v.oninput = ev => {
    const id = ev.target.id;
    if (id === 'tf-q') { tf.q = ev.target.value; const pos = ev.target.selectionStart; renderTarifas(); const q = $('#tf-q'); q.focus(); q.setSelectionRange(pos, pos); }
    if (id === 'im-nuevo') tf.imp.nuevoNombre = ev.target.value;
    if (id === 'im-nombre') tf.imp.nombre = ev.target.value;
  };
  v.onchange = ev => {
    const id = ev.target.id, val = ev.target.value;
    if (id === 'tf-sec') { tf.seccion = val; renderTarifas(); }
    if (id === 'tf-disp') { tf.soloDisp = ev.target.checked; renderTarifas(); }
    if (id === 'im-hoja') { tf.imp.hoja = val; analizarHoja(); renderTarifas(); }
    if (id === 'im-prov') { tf.imp.proveedorId = val; renderTarifas(); }
    if (id === 'im-anio') { tf.imp.anio = +val; renderTarifas(); }
    if (id === 'im-moneda') tf.imp.moneda = val;
  };
  v.onclick = ev => {
    const t = ev.target, ds = t.dataset;
    if (ds.ver) { tf.tarifaId = ds.ver; tf.q = ''; tf.seccion = ''; renderTarifas(); }
    if (ds.del) {
      const x = tarifa(ds.del);
      if (confirm(`¿Borrar la tarifa «${x.nombre}»? Las ofertas ya hechas no cambian.`)) { db.tarifas = db.tarifas.filter(y => y !== x); save(); renderTarifas(); }
    }
    if (t.id === 'im-cancel') { const d = tf.imp?.fijo; tf.imp = null; d ? go('proveedores') : renderTarifas(); }
    if (t.id === 'im-save') {
      const imp = tf.imp;
      let provId = imp.proveedorId;
      if (provId === 'new') {
        const nombre = (imp.nuevoNombre || '').trim(); if (!nombre) return toast('Escribe el nombre del proveedor');
        const p = nuevoProveedor(nombre, imp.moneda, imp.parsed.notas); db.proveedores.push(p); provId = p.id;
      }
      const prev = tarifasDe(provId).find(x => x.anio === imp.anio);
      if (prev) db.tarifas = db.tarifas.filter(x => x !== prev);
      const nueva = { id: uid(), proveedorId: provId, nombre: imp.nombre.trim() || imp.file, anio: imp.anio, moneda: imp.moneda, importada: today(), archivo: imp.file, hoja: imp.hoja, notas: imp.parsed.notas, productos: imp.parsed.productos };
      db.tarifas.push(nueva);
      tf.imp = null; tf.tarifaId = nueva.id; tf.q = ''; tf.seccion = '';
      const desdeProv = imp.fijo;
      writeNow(); toast(`Tarifa guardada en ${proveedor(provId)?.nombre || 'el proveedor'}: ${nueva.productos.length} productos`);
      desdeProv ? go('proveedores') : renderTarifas();
    }
  };
}

/* ======================================================================
   PROVEEDORES
   ====================================================================== */
function nuevoProveedor(nombre = '', moneda = 'USD', notas = []) {
  const txt = notas.join(' ');
  const dias = +(txt.match(/Lead\s*time:?\s*(\d+)/i) || [])[1] || 180;
  const fca = (notas.find(n => /Shipping Terms|Incoterm/i.test(n)) || '').replace(/^.*?(Shipping Terms|Incoterms?)\s*:?\s*/i, '').replace(/\.$/, '');
  return {
    id: uid(), nombre, direccion: '', cp: '', ciudad: '', pais: '', email: '', telefono: '', moneda,
    condicionesPago: 'Net 30 days from the date of invoice',
    plazoDias: dias,
    plazoTexto: `Delivery Time = ${dias} days After Acknowledgement of Order (AAO), but please ship as soon as possible; no partial shipments.`,
    incoterm: fca.trim(), envio: '',
    observaciones: /AeroVironment Terms/i.test(txt) ? 'This Purchase Order is governed by AV Terms and Conditions – UAS Products and Services dated 101716. All CoCs/Inventory lists/ Invoices related with this order should reference this PO.' : ''
  };
}
function renderProveedores() {
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Proveedores</h2><button class="btn primary" id="add-pv">+ Añadir proveedor</button></div>
    <p class="hint" style="margin-top:-6px">Estos datos salen en los pedidos de compra (en inglés).</p>
    <div class="grid2">${db.proveedores.map(p => `
      <div class="card" data-pv="${p.id}">
        <h3>${esc(p.nombre || 'Proveedor nuevo')} <span class="hint">· ${tarifasDe(p.id).length} tarifas · ${db.pedidos.filter(x => x.proveedorId === p.id).length} pedidos</span></h3>
        <div class="row"><div><label>Nombre</label><input data-f="nombre" value="${esc(p.nombre)}"></div><div><label>Moneda</label><select data-f="moneda">${['USD', 'EUR'].map(m => `<option ${m === p.moneda ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
        <div class="field"><label>Dirección</label><input data-f="direccion" value="${esc(p.direccion)}"></div>
        <div class="row three"><div><label>Ciudad, estado y C.P.</label><input data-f="ciudad" value="${esc(p.ciudad)}" placeholder="Simi Valley CA 93065"></div><div><label>País</label><input data-f="pais" value="${esc(p.pais)}"></div><div><label>Email</label><input data-f="email" value="${esc(p.email)}"></div></div>
        <div class="row"><div><label>Condiciones de pago</label><input data-f="condicionesPago" value="${esc(p.condicionesPago)}"></div><div><label>Plazo de entrega (días)</label><input data-f="plazoDias" type="number" value="${esc(p.plazoDias)}"></div></div>
        <div class="field"><label>Texto del plazo de entrega</label><textarea data-f="plazoTexto" rows="2">${esc(p.plazoTexto)}</textarea></div>
        <div class="row"><div><label>Incoterm (Terms of Delivery)</label><input data-f="incoterm" value="${esc(p.incoterm)}" placeholder="FCA, Simi Valley, CA"></div><div><label>Cuenta de envío (FedEx/DHL)</label><input data-f="envio" value="${esc(p.envio)}" placeholder="FEDEX # …"></div></div>
        <div class="field"><label>Observaciones fijas del pedido</label><textarea data-f="observaciones" rows="3">${esc(p.observaciones)}</textarea></div>
        <div class="pv-tar">
          <label>Tarifas / lista de productos</label>
          ${tarifasDe(p.id).map(t => `<div class="pv-t"><span><b>${t.anio}</b> · ${esc(t.nombre)} <span class="hint">· ${t.productos.length} productos · subida el ${fdate(t.importada)}</span></span><button class="btn small" data-vertar="${t.id}">Ver productos</button></div>`).join('') || '<p class="hint">Todavía no tiene tarifa. Sube el Excel de precios y sus productos aparecerán al hacer ofertas.</p>'}
          <label class="btn small">⬆ Subir tarifa (Excel)<input type="file" data-tfprov="${p.id}" accept=".xlsx,.xlsm" hidden></label>
        </div>
        <div class="actions" style="margin-top:12px"><button class="btn primary small" data-guardar>Guardar</button><button class="btn ghost small" data-delpv>Eliminar proveedor</button></div>
      </div>`).join('') || '<div class="card empty">Sin proveedores. Se crean solos al importar una tarifa, o añádelos aquí.</div>'}</div>`;
  const v = $('#view');
  const pv = el => proveedor(el.closest('[data-pv]')?.dataset.pv);
  v.oninput = v.onchange = async ev => {
    const prov = ev.target.dataset.tfprov;
    if (prov && ev.type === 'change') {
      const f = ev.target.files[0]; if (!f) return;
      try { toast('Leyendo el Excel…'); await leerExcelTarifa(f, prov); go('tarifas'); }
      catch (e) { toast(e.message); }
      return;
    }
    const p = pv(ev.target), k = ev.target.dataset.f; if (p && k) { p[k] = k === 'plazoDias' ? +ev.target.value || 0 : ev.target.value; save(); }
  };
  v.onclick = ev => {
    const t = ev.target;
    if (t.dataset.vertar) { tf.tarifaId = t.dataset.vertar; tf.q = ''; tf.seccion = ''; go('tarifas'); }
    if (t.id === 'add-pv') { db.proveedores.unshift(nuevoProveedor()); save(); renderProveedores(); $('[data-pv] input').focus(); }
    if (t.dataset.delpv !== undefined) {
      const p = pv(t);
      if (db.tarifas.some(x => x.proveedorId === p.id) || db.pedidos.some(x => x.proveedorId === p.id) || db.ofertas.some(x => x.proveedorId === p.id)) return toast('Tiene tarifas, ofertas o pedidos: no se puede eliminar');
      if (confirm('¿Eliminar ' + (p.nombre || 'este proveedor') + '?')) { db.proveedores = db.proveedores.filter(x => x !== p); save(); renderProveedores(); }
    }
  };
}

/* ======================================================================
   OFERTAS
   ====================================================================== */
let curOferta = null;
const TERMINOS = [['alcance', 'Alcance'], ['plazo', 'Plazo de entrega'], ['lugar', 'Lugar de entrega'], ['condicion', 'Condición del material'], ['documentacion', 'Documentación'], ['garantia', 'Garantía'], ['pedidoMinimo', 'Pedido mínimo'], ['formaPago', 'Forma de pago']];

function newOferta() {
  const prov = db.proveedores[0], t = prov ? tarifasDe(prov.id)[0] : null, ce = emisor('ceta') || db.emisores[0];
  const o = {
    id: uid(), numero: '', fecha: today(), clienteId: '', comercial: db.prefs.comercial,
    proveedorId: prov?.id || '', tarifaId: t?.id || '', moneda: t?.moneda || prov?.moneda || 'USD',
    cambio: db.prefs.cambio, margen: db.prefs.margen, iva: 21, usuarioFinal: '',
    presupuesto: '', ajusteLinea: '', estado: 'borrador', emisorId: ce?.id, cuentaId: ce?.cuentas[0]?.id || '',
    terminos: { alcance: '', plazo: '150 días', lugar: 'Instalaciones de CETA S.A. en Madrid', condicion: 'Nuevo de fábrica', documentacion: 'Certificado de Conformidad', garantia: '12 meses', pedidoMinimo: 'N/A', formaPago: 'La habitual con la Administración.' },
    notas: '', lineas: []
  };
  o.numero = nextSerial(db.ofertas, 'Q', o.fecha);
  return o;
}
function recalc(o) {
  const cambio = o.moneda === 'EUR' ? 1 : (+o.cambio || 1);
  for (const l of o.lineas) {
    if (!l.costeManual && l.tramos?.length) { const t = tierPrice(l.tramos, +l.cant || 1); l.coste = t.p; l.tramo = tierLabel(t); }
    if (l.costeManual) l.tramo = '';
    l.costeEur = (+l.coste || 0) / cambio;
    if (!l.fijo) l.pvp = r2(l.costeEur * (1 + (+l.margen || 0) / 100));
    l.margenReal = l.costeEur ? (l.pvp / l.costeEur - 1) * 100 : null;
  }
}
function ofTotals(o) {
  let pvp = 0, coste = 0, costeEur = 0;
  for (const l of o.lineas) { const q = +l.cant || 0; pvp += r2((+l.pvp || 0) * q); coste += (+l.coste || 0) * q; costeEur += (l.costeEur || 0) * q; }
  pvp = r2(pvp); const iva = r2(pvp * (+o.iva || 0) / 100);
  return { pvp, coste: r2(coste), costeEur: r2(costeEur), benef: r2(pvp - costeEur), margen: costeEur ? (pvp / costeEur - 1) * 100 : null, iva, total: r2(pvp + iva) };
}
/* Ajusta el precio de una línea para que el total cuadre con el presupuesto del cliente (nunca por encima). */
function ajustarPresupuesto(o) {
  const target = +o.presupuesto; if (!target || !o.lineas.length) return null;
  const l = o.lineas.find(x => x.id === o.ajusteLinea) || o.lineas[o.lineas.length - 1];
  const q = +l.cant || 1;
  const otros = o.lineas.filter(x => x !== l).reduce((a, x) => a + r2((+x.pvp || 0) * (+x.cant || 0)), 0);
  l.pvp = Math.floor(((target - otros) / q) * 100 + 1e-6) / 100; l.fijo = true;
  recalc(o);
  return { linea: l, resto: r2(target - ofTotals(o).pvp) };
}
const lineaDesdeProducto = (o, p, tarifaId) => ({
  id: uid(), pn: p.pn, nsn: p.nsn, ncage: p.ncage, den: p.den, desc: p.desc || p.den, descEN: p.desc || p.den,
  grupo: p.tipo === 'reparacion' ? 'Reparación' : 'Suministro', cant: 1, tramos: p.tramos, costeManual: !p.tramos.length, coste: 0,
  margen: +o.margen || 0, fijo: false, sn: '', tarifaId, seccion: p.seccion
});

/* --- seguimiento: en qué punto del ciclo está cada oferta --- */
const facturadoLinea = id => db.facturas.reduce((a, f) => a + f.lineas.filter(l => l.ofertaLineaId === id).reduce((s, l) => s + (+l.cantidad || 0), 0), 0);
function recibidoLinea(o, ol) {
  return db.pedidos.filter(p => p.ofertaId === o.id).reduce((a, p) => a + p.lineas.filter(l => l.ofertaLineaId === ol.id).reduce((s, l) => s + (+l.recibido || 0), 0), 0);
}
function etapa(o) {
  if (o.estado === 'rechazada') return ['Rechazada', 'gris'];
  if (o.estado === 'borrador') return ['Borrador', 'gris'];
  if (o.estado === 'enviada') return ['Enviada · esperando respuesta', 'azul'];
  const ps = db.pedidos.filter(p => p.ofertaId === o.id);
  if (!ps.length) return ['Aceptada · falta el pedido al proveedor', 'rojo'];
  const tot = o.lineas.reduce((a, l) => a + (+l.cant || 0), 0);
  const rec = o.lineas.reduce((a, l) => a + Math.min(+l.cant || 0, recibidoLinea(o, l)), 0);
  const fac = o.lineas.reduce((a, l) => a + facturadoLinea(l.id), 0);
  const facts = db.facturas.filter(f => f.ofertaId === o.id);
  if (tot && fac >= tot) return facts.every(f => f.estado === 'cobrada') ? ['Cobrada ✓', 'verde'] : ['Facturada · pendiente de cobro', 'naranja'];
  if (rec > fac) return [`Recibido${rec < tot ? ' en parte' : ''} · falta facturar`, 'rojo'];
  const parte = fac ? `Facturado ${fac} de ${tot} uds · ` : '';
  if (ps.every(p => p.estado === 'borrador')) return [`Pedido ${ps.map(p => p.numero).join(', ')} sin enviar`, 'rojo'];
  const pend = ps.flatMap(p => p.lineas.filter(l => (+l.recibido || 0) < (+l.cant || 0)).map(l => l.fechaReq)).filter(Boolean).sort();
  if (pend[0] && pend[0] < today()) return [`${parte}Retrasado · se esperaba el ${fdate(pend[0])}`, 'rojo'];
  return [`${parte}${parte ? 'el resto' : 'Pedido hecho ·'} llega hacia el ${fdate(pend[0]) || '—'}`, 'azul'];
}

let ofFiltro = { year: String(new Date().getFullYear()), abiertas: false };
function renderOfertas() {
  const years = [...new Set(db.ofertas.map(o => o.fecha.slice(0, 4)).concat(ofFiltro.year))].sort().reverse();
  const list = db.ofertas.filter(o => !ofFiltro.year || o.fecha.startsWith(ofFiltro.year))
    .map(o => ({ o, et: etapa(o), t: ofTotals(o) }))
    .filter(x => !ofFiltro.abiertas || !['Cobrada ✓', 'Rechazada'].includes(x.et[0]))
    .sort((a, b) => b.o.fecha.localeCompare(a.o.fecha) || b.o.numero.localeCompare(a.o.numero));
  const acept = list.filter(x => !['borrador', 'enviada', 'rechazada'].includes(x.o.estado));
  const sum = (arr, k) => arr.reduce((a, x) => a + x.t[k], 0);
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Ofertas</h2><button class="btn primary" id="of-new">+ Nueva oferta</button></div>
    <div class="filters">
      <select id="of-y">${years.map(y => `<option ${y === ofFiltro.year ? 'selected' : ''}>${y}</option>`).join('')}<option value="" ${!ofFiltro.year ? 'selected' : ''}>Todos los años</option></select>
      <label class="check"><input type="checkbox" id="of-ab" ${ofFiltro.abiertas ? 'checked' : ''}> Solo las que están en marcha</label>
      <span class="hint" style="margin-left:auto">Ofertado ${eur(sum(list, 'pvp'))} · Aceptado <b>${eur(sum(acept, 'pvp'))}</b> · Beneficio previsto de lo aceptado <b>${eur(sum(acept, 'benef'))}</b></span>
    </div>
    ${list.length ? `<table class="list"><thead><tr><th>Nº</th><th>Fecha</th><th>Cliente</th><th>Proveedor</th><th class="r">Importe</th><th class="r">Beneficio</th><th>Situación</th><th></th></tr></thead><tbody>
      ${list.map(({ o, et, t }) => `<tr>
        <td><b>${esc(o.numero)}</b></td><td>${fdate(o.fecha)}</td><td>${esc(cliente(o.clienteId)?.nombre || '—')}</td><td>${esc(proveedor(o.proveedorId)?.nombre || '—')}</td>
        <td class="r">${eur(t.pvp)}</td><td class="r hint">${eur(t.benef)}</td>
        <td><span class="chip ${et[1]}">${esc(et[0])}</span></td>
        <td class="actions" style="justify-content:flex-end"><button class="btn small" data-open="${o.id}">Abrir</button><button class="btn small" data-pdf="${o.id}">PDF</button><button class="btn ghost small" data-del="${o.id}" title="Borrar">✕</button></td></tr>`).join('')}
      </tbody></table>`
      : `<div class="card empty">No hay ofertas${ofFiltro.year ? ' en ' + ofFiltro.year : ''}.${db.tarifas.length ? '' : '<br>Empieza importando la tarifa del proveedor en <b>Tarifas</b>.'}</div>`}`;
  $('#of-y').onchange = e => { ofFiltro.year = e.target.value; renderOfertas(); };
  $('#of-ab').onchange = e => { ofFiltro.abiertas = e.target.checked; renderOfertas(); };
  const v = $('#view'); v.oninput = v.onchange = null;
  v.onclick = ev => {
    const t = ev.target, ds = t.dataset;
    if (t.id === 'of-new') { const o = newOferta(); db.ofertas.push(o); curOferta = o.id; save(); go('oferta'); }
    if (ds.open) { curOferta = ds.open; go('oferta'); }
    if (ds.pdf) printOferta(oferta(ds.pdf));
    if (ds.del) {
      const o = oferta(ds.del);
      if (db.pedidos.some(p => p.ofertaId === o.id) || db.facturas.some(f => f.ofertaId === o.id)) return toast('Tiene pedidos o facturas: no se puede borrar');
      if (confirm(`¿Borrar la oferta ${o.numero}?`)) { db.ofertas = db.ofertas.filter(x => x !== o); save(); renderOfertas(); }
    }
  };
}

function renderOferta() {
  const o = oferta(curOferta); if (!o) return go('ofertas');
  recalc(o);
  const prov = proveedor(o.proveedorId), tars = prov ? tarifasDe(prov.id) : [], e = emisor(o.emisorId) || emisor('ceta') || db.emisores[0];
  const ped = db.pedidos.filter(p => p.ofertaId === o.id);
  const isUSD = o.moneda !== 'EUR', cur = o.moneda || 'USD';
  const lineRow = (l, i) => `
    <tr data-l="${l.id}">
      <td class="n">${i + 1}</td>
      <td><input data-lf="pn" value="${esc(l.pn)}" class="pn"></td>
      <td><textarea data-lf="desc" rows="2">${esc(l.desc)}</textarea>
        <div class="hint">${[l.den && l.den !== l.desc ? esc(l.den) : '', l.tramo ? 'tramo ' + esc(l.tramo) : '', l.costeManual && l.tramos?.length ? '<a href="#" data-retarifa>volver al precio de tarifa</a>' : ''].filter(Boolean).join(' · ')}</div>
        ${l.grupo === 'Reparación' ? `<input data-lf="sn" value="${esc(l.sn)}" placeholder="Nº de serie (S/N) de las piezas a reparar" class="sn">` : ''}</td>
      <td><select data-lf="grupo">${['Suministro', 'Reparación'].map(g => `<option ${g === l.grupo ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td><input data-lf="cant" type="number" step="any" min="0" value="${l.cant}" class="q"></td>
      <td><input data-lf="coste" type="number" step="0.01" value="${r2(+l.coste || 0)}" class="m"></td>
      ${isUSD ? `<td class="r" data-o="costeEur">${num2(l.costeEur)}</td>` : ''}
      <td><input data-lf="margen" type="number" step="any" value="${l.fijo ? (l.margenReal == null ? '' : r2(l.margenReal)) : l.margen}" class="q"></td>
      <td><input data-lf="pvp" type="number" step="0.01" value="${r2(+l.pvp || 0)}" class="m"></td>
      <td class="r" data-o="tot">${num2(r2(l.pvp * (+l.cant || 0)))}</td>
      <td class="r hint" data-o="ben">${num2(r2(l.pvp * (+l.cant || 0)) - l.costeEur * (+l.cant || 0))}</td>
      <td><button class="btn ghost small" data-dl title="Quitar">✕</button></td>
    </tr>`;
  $('#view').innerHTML = `
    <div class="sectionbar"><h2><button class="btn ghost small back" data-go="ofertas">← Ofertas</button> Oferta ${esc(o.numero)}</h2>
      <div class="actions">
        <button class="btn primary" data-guardar>Guardar</button>
        <div class="seg">${[['borrador', 'Borrador'], ['enviada', 'Enviada'], ['aceptada', 'Aceptada'], ['rechazada', 'Rechazada']].map(([k, n]) => `<button class="${o.estado === k ? 'on' : ''}" data-estado="${k}">${n}</button>`).join('')}</div>
      </div></div>
    ${o.estado === 'aceptada' ? `<div class="banner">${ped.length ? `Pedido al proveedor: ${ped.map(p => `<button class="btn small" data-verped="${p.id}">${esc(p.numero)}</button>`).join(' ')} · <span class="chip ${etapa(o)[1]}">${esc(etapa(o)[0])}</span>`
      : `Oferta aceptada. Siguiente paso: <button class="btn primary small" id="mk-po">Crear pedido de compra a ${esc(prov?.nombre || 'proveedor')}</button>`}</div>` : ''}
    <div class="grid-2">
      <div class="card"><h3>Datos de la oferta</h3>
        <div class="row three"><div><label>Nº oferta</label><input data-k="numero" value="${esc(o.numero)}"></div><div><label>Fecha</label><input type="date" data-k="fecha" value="${o.fecha}"></div><div><label>Comercial</label><input data-k="comercial" value="${esc(o.comercial)}"></div></div>
        <div class="row"><div><label>Cliente</label><select data-k="clienteId"><option value="">— elegir —</option>${db.clientes.map(c => `<option value="${c.id}" ${c.id === o.clienteId ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select></div>
          <div><label>Empresa que oferta</label><select data-k="emisorId">${db.emisores.map(x => `<option value="${x.id}" ${x.id === o.emisorId ? 'selected' : ''}>${esc(x.serie || x.nombre)}</option>`).join('')}</select></div></div>
        <div class="row"><div><label>Proveedor</label><select data-k="proveedorId"><option value="">— ninguno —</option>${db.proveedores.map(p => `<option value="${p.id}" ${p.id === o.proveedorId ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></div>
          <div><label>Tarifa</label><select data-k="tarifaId"><option value="">— sin tarifa —</option>${tars.map(t => `<option value="${t.id}" ${t.id === o.tarifaId ? 'selected' : ''}>${t.anio} · ${esc(t.nombre)}</option>`).join('')}</select></div></div>
        <div class="row three">
          <div><label>Cambio${isUSD ? ` (1 € = ? ${cur})` : ''}</label><input data-k="cambio" type="number" step="0.0001" value="${o.cambio}" ${isUSD ? '' : 'disabled'}></div>
          <div><label>Margen por defecto %</label><div class="inl"><input data-k="margen" type="number" step="any" value="${o.margen}"><button class="btn small" id="mg-all" title="Poner este margen en todas las líneas">↓ todas</button></div></div>
          <div><label>IVA %</label><input data-k="iva" type="number" step="any" value="${o.iva}"></div></div>
        <div class="field"><label>Usuario final (pasa al pedido al proveedor)</label><textarea data-k="usuarioFinal" rows="2" placeholder="SPANISH AIR FORCE (EADA)&#10;ALA 15 - B.A. ZARAGOZA…">${esc(o.usuarioFinal)}</textarea></div>
      </div>
      <div class="card"><h3>Términos y condiciones</h3>
        ${TERMINOS.map(([k, n]) => `<div class="tc"><label>${n}</label><input data-t="${k}" value="${esc(o.terminos[k])}"></div>`).join('')}
        <div class="tc"><label>Datos bancarios</label><select data-k="cuentaId"><option value="">— no poner —</option>${(e?.cuentas || []).map(c => `<option value="${c.id}" ${c.id === o.cuentaId ? 'selected' : ''}>${esc(c.iban || '(sin IBAN: rellénalo en Ajustes → Empresas)')}</option>`).join('')}</select></div>
        <div class="field" style="margin-top:10px"><label>Notas (salen en la oferta)</label><textarea data-k="notas" rows="2">${esc(o.notas)}</textarea></div>
      </div>
    </div>

    <div class="card">
      <h3>Productos</h3>
      <div class="picker">
        <input id="pk-q" placeholder="${o.tarifaId ? `Productos de ${esc(prov?.nombre || '')}: pulsa aquí para verlos o escribe P/N, nombre o descripción…` : !o.proveedorId ? 'Elige arriba el proveedor para ver sus productos' : `${esc(prov?.nombre || 'Este proveedor')} no tiene tarifa: súbela en Proveedores`}" ${o.tarifaId ? '' : 'disabled'} autocomplete="off">
        <div id="pk-res" class="pk-res"></div>
        <button class="btn small" id="add-free">+ Línea libre</button>
      </div>
      ${o.lineas.length ? `<div class="tscroll"><table class="lt"><thead><tr><th>#</th><th>P/N</th><th>Descripción (la que sale en la oferta)</th><th>Grupo</th><th>Cant.</th><th>Coste ud. ${cur}</th>${isUSD ? '<th>Coste ud. €</th>' : ''}<th>Margen %</th><th>Precio ud. €</th><th>Total €</th><th>Beneficio €</th><th></th></tr></thead>
        <tbody>${o.lineas.map(lineRow).join('')}</tbody></table></div>` : '<div class="empty" style="padding:24px">Añade productos buscándolos en la tarifa.</div>'}
    </div>

    <div class="grid-2">
      <div class="card"><h3>Cuentas (no salen en la oferta)</h3><div id="of-cuentas"></div>
        <div class="actions" style="margin-top:12px"><button class="btn" id="of-xls">Exportar cuentas a Excel</button></div></div>
      <div class="card"><h3>Ajustar a un presupuesto</h3>
        <p class="hint">Si el cliente tiene un presupuesto cerrado (p. ej. 300.000 €), se ajusta el precio de una línea para que el total cuadre, sin pasarse.</p>
        <div class="row"><div><label>Presupuesto €</label><input data-k="presupuesto" type="number" step="0.01" value="${esc(o.presupuesto)}"></div>
          <div><label>Ajustar con la línea</label><select data-k="ajusteLinea">${o.lineas.map((l, i) => `<option value="${l.id}" ${l.id === o.ajusteLinea || (!o.ajusteLinea && i === o.lineas.length - 1) ? 'selected' : ''}>${i + 1} · ${esc(l.pn || l.desc.slice(0, 30))}</option>`).join('')}</select></div></div>
        <button class="btn primary" id="of-ajustar" ${o.lineas.length ? '' : 'disabled'}>Ajustar</button> <span id="aj-msg" class="hint"></span>
      </div>
    </div>

    <div class="actions">
      <button class="btn red" id="of-pdf">Descargar PDF</button>
      <button class="btn" id="of-dup">Duplicar</button>
      ${o.estado === 'aceptada' && !ped.length ? '<button class="btn primary" id="mk-po2">Crear pedido al proveedor</button>' : ''}
    </div>
    <details class="card" style="margin-top:16px" id="of-prev-box"><summary><b>Vista previa de la oferta</b></summary><div class="preview-wrap" id="of-prev"></div></details>`;
  pintarCuentas(o);

  const v = $('#view');
  const L = el => o.lineas.find(l => l.id === el.closest('[data-l]')?.dataset.l);
  const refresh = () => {
    recalc(o);
    v.querySelectorAll('tr[data-l]').forEach(tr => {
      const l = o.lineas.find(x => x.id === tr.dataset.l); if (!l) return;
      const set = (k, val) => { const el = tr.querySelector(`[data-lf="${k}"]`); if (el && el !== document.activeElement) el.value = val; };
      set('coste', r2(+l.coste || 0)); set('pvp', r2(+l.pvp || 0)); set('margen', l.fijo ? (l.margenReal == null ? '' : r2(l.margenReal)) : l.margen);
      const out = (k, val) => { const el = tr.querySelector(`[data-o="${k}"]`); if (el) el.textContent = val; };
      out('costeEur', num2(l.costeEur)); out('tot', num2(r2(l.pvp * (+l.cant || 0)))); out('ben', num2(r2(l.pvp * (+l.cant || 0)) - l.costeEur * (+l.cant || 0)));
    });
    pintarCuentas(o);
    if ($('#of-prev-box').open) $('#of-prev').innerHTML = ofertaHTML(o);
    save();
  };
  v.oninput = ev => {
    const t = ev.target;
    if (t.id === 'pk-q') return buscarProducto(o, t.value);
    if (t.dataset.t) { o.terminos[t.dataset.t] = t.value; return refresh(); }
    if (t.dataset.k) {
      const k = t.dataset.k;
      if (['proveedorId', 'tarifaId', 'clienteId', 'emisorId', 'ajusteLinea'].includes(k)) return;   // en onchange
      o[k] = ['cambio', 'margen', 'iva'].includes(k) ? +t.value || 0 : t.value;
      if (k === 'cambio') db.prefs.cambio = o.cambio;
      if (k === 'margen') db.prefs.margen = o.margen;
      if (k === 'comercial') db.prefs.comercial = o.comercial;
      return refresh();
    }
    const l = L(t); if (!l) return;
    const f = t.dataset.lf;
    if (f === 'cant') l.cant = +t.value || 0;
    else if (f === 'coste') { l.coste = +t.value || 0; l.costeManual = true; }
    else if (f === 'margen') { l.margen = +t.value || 0; l.fijo = false; }
    else if (f === 'pvp') { l.pvp = +t.value || 0; l.fijo = true; }
    else l[f] = t.value;
    refresh();
  };
  v.onchange = ev => {
    const t = ev.target, k = t.dataset.k;
    if (k === 'proveedorId') { o.proveedorId = t.value; const tt = tarifasDe(t.value)[0]; o.tarifaId = tt?.id || ''; o.moneda = tt?.moneda || proveedor(t.value)?.moneda || 'USD'; save(); renderOferta(); }
    if (k === 'tarifaId') { o.tarifaId = t.value; o.moneda = tarifa(t.value)?.moneda || o.moneda; save(); renderOferta(); }
    if (k === 'clienteId') { o.clienteId = t.value; const c = cliente(t.value); if (c) { o.iva = c.iva ?? o.iva; if (!o.usuarioFinal) o.usuarioFinal = c.usuarioFinal || ''; } save(); renderOferta(); }
    if (k === 'emisorId') { o.emisorId = t.value; o.cuentaId = emisor(t.value)?.cuentas[0]?.id || ''; save(); renderOferta(); }
    if (k === 'ajusteLinea') { o.ajusteLinea = t.value; save(); }
    if (k === 'numero') { if (db.ofertas.some(x => x !== o && x.numero === o.numero)) toast('Ya hay otra oferta con el nº ' + o.numero); }
    if (k === 'fecha' && !o.numero) { o.numero = nextSerial(db.ofertas, 'Q', o.fecha, o.id); renderOferta(); }
    if (t.dataset.lf === 'grupo') renderOferta();
  };
  v.onclick = ev => {
    const t = ev.target, ds = t.dataset;
    if (t.id === 'pk-q') return buscarProducto(o, t.value);
    if (!t.closest('.picker') && $('#pk-res')) $('#pk-res').innerHTML = '';
    if (ds.go) return go(ds.go);
    if (ds.estado) { o.estado = ds.estado; save(); renderOferta(); return; }
    const pk = t.closest('[data-pk]'); if (pk) return elegirProducto(o, +pk.dataset.pk);
    if (t.id === 'add-free') { o.lineas.push({ id: uid(), pn: '', nsn: '', ncage: '', den: '', desc: '', descEN: '', grupo: 'Suministro', cant: 1, tramos: [], costeManual: true, coste: 0, margen: +o.margen || 0, fijo: false, sn: '' }); save(); renderOferta(); }
    if (ds.dl !== undefined) { const l = L(t); o.lineas = o.lineas.filter(x => x !== l); save(); renderOferta(); }
    if (ds.retarifa !== undefined) { ev.preventDefault(); const l = L(t); l.costeManual = false; save(); renderOferta(); }
    if (t.id === 'mg-all') { o.lineas.forEach(l => { l.margen = +o.margen || 0; l.fijo = false; }); save(); renderOferta(); toast('Margen aplicado a todas las líneas'); }
    if (t.id === 'of-ajustar') {
      if (!+o.presupuesto) return toast('Escribe el presupuesto');
      const r = ajustarPresupuesto(o); save(); renderOferta();
      const m = r.linea.margenReal;
      $('#aj-msg').innerHTML = `Línea «${esc(r.linea.pn || r.linea.desc.slice(0, 30))}» a ${eur(r.linea.pvp)}/ud.${r.resto ? ` Quedan ${eur(r.resto)} sin repartir (no divide exacto).` : ' Cuadra exacto.'}${m != null && m < 0 ? ' <b class="warn">¡Esa línea queda por debajo del coste!</b>' : ''}`;
    }
    if (t.id === 'of-pdf') printOferta(o);
    if (t.id === 'of-dup') { const c = structuredClone(o); Object.assign(c, { id: uid(), fecha: today(), estado: 'borrador' }); c.numero = nextSerial(db.ofertas, 'Q', c.fecha); c.lineas.forEach(l => l.id = uid()); db.ofertas.push(c); curOferta = c.id; save(); renderOferta(); toast('Copia creada: ' + c.numero); }
    if (t.id === 'mk-po' || t.id === 'mk-po2') { const p = pedidoDesdeOferta(o); db.pedidos.push(p); curPedido = p.id; writeNow(); go('pedido'); toast('Pedido ' + p.numero + ' preparado: revísalo'); }
    if (ds.verped) { curPedido = ds.verped; go('pedido'); }
  };
  $('#of-prev-box').ontoggle = () => { if ($('#of-prev-box').open) $('#of-prev').innerHTML = ofertaHTML(o); };
  $('#of-xls').onclick = () => exportCuentas(o).catch(e => toast(e.message));
}
function pintarCuentas(o) {
  const t = ofTotals(o), cur = o.moneda || 'USD', bajo = o.lineas.filter(l => l.margenReal != null && l.margenReal < 0);
  $('#of-cuentas').innerHTML = `<div class="kv">
    <div><span>Coste del proveedor</span><b>${money(t.coste, cur)}</b></div>
    ${cur !== 'EUR' ? `<div><span>Coste en euros (1 € = ${o.cambio} ${cur})</span><b>${eur(t.costeEur)}</b></div>` : ''}
    <div><span>Venta (sin IVA)</span><b>${eur(t.pvp)}</b></div>
    <div class="big"><span>Beneficio</span><b>${eur(t.benef)}</b></div>
    <div><span>Margen medio sobre coste</span><b>${pct(t.margen)}</b></div>
    <div><span>IVA ${o.iva}%</span><b>${eur(t.iva)}</b></div>
    <div><span>Total oferta</span><b>${eur(t.total)}</b></div>
  </div>${bajo.length ? `<p class="warn">Hay ${bajo.length} línea(s) por debajo del coste.</p>` : ''}`;
}

/* --- buscador de productos de la tarifa --- */
function buscarProducto(o, q) {
  const t = tarifa(o.tarifaId), box = $('#pk-res');
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!t) { box.innerHTML = ''; return; }
  const all = t.productos.map((p, i) => [p, i]).filter(([p]) => words.length ? words.every(w => norm(p.pn + ' ' + p.den + ' ' + p.desc + ' ' + p.nsn).includes(w)) : p.estado === 'ok');
  const res = all.slice(0, words.length ? 40 : 60);
  const head = `<div class="pk-head">${esc(proveedor(t.proveedorId)?.nombre || '')} · tarifa ${t.anio} · ${words.length ? `${all.length} encontrados` : `${all.length} productos con precio`}${all.length > res.length ? ` (se ven ${res.length}, escribe para afinar)` : ''}</div>`;
  box.innerHTML = head + (res.length ? res.map(([p, i]) => `<button class="pk-item ${p.estado === 'ok' ? '' : 'off'}" data-pk="${i}">
      <b>${esc(p.pn)}</b> ${esc(p.den || p.desc)} <span class="hint">${p.tipo === 'reparacion' ? '· REPARACIÓN ' : ''}${p.den ? '· ' + esc(p.desc) : ''}</span>
      <span class="pk-p">${p.estado === 'ok' ? money(p.tramos[0].p, t.moneda) + (p.tramos.length > 1 ? ' <span class="hint">(1 ud)</span>' : '') : esc(ESTADOS[p.estado]) + (p.sust ? ' → ' + esc(p.sust) : '')}</span></button>`).join('')
    : '<div class="hint" style="padding:10px">Nada encontrado en esta tarifa.</div>');
}
function elegirProducto(o, i) {
  const t = tarifa(o.tarifaId); let p = t.productos[i];
  if (p.estado === 'obsoleto' && p.sust) {
    const s = t.productos.find(x => x.pn === p.sust && x.tipo === p.tipo && x.estado === 'ok') || t.productos.find(x => x.pn === p.sust && x.estado === 'ok');
    if (s) { toast(`${p.pn} está obsoleto: se añade el sustituto ${s.pn}`); p = s; }
    else return toast(`${p.pn} está obsoleto y su sustituto ${p.sust} no tiene precio en esta tarifa`);
  } else if (p.estado !== 'ok' && p.estado !== 'sinprecio') return toast(`No se puede ofertar: ${p.nota || ESTADOS[p.estado]}`);
  o.lineas.push(lineaDesdeProducto(o, p, t.id));
  save(); renderOferta();
  const q = $('#pk-q'); q.focus();
}

/* --- membrete de CETA, igual que en sus documentos --- */
function membrete(e) {
  return `<div class="lh">
    ${e.logo ? `<img class="lh-logo" src="${esc(e.logo)}">` : `<div class="inv-logo-empty">${esc(e.nombre)}</div>`}
    <div class="lh-info">
      <div>${esc(e.direccion)}<br>${esc([e.cp, e.ciudad].filter(Boolean).join(' - '))}${e.pais ? ' - ' + esc(e.pais === 'España' ? 'SPAIN' : e.pais.toUpperCase()) : ''}<br>${e.cif ? 'CIF/VAT no. ES ' + esc(e.cif) : ''}</div>
      <div>${e.telefono ? `<span class="r">T</span> ${esc(e.telefono)}<br>` : ''}${e.fax ? `<span class="r">F</span> ${esc(e.fax)}<br>` : ''}${e.email ? `<span class="r">${esc(e.email)}</span><br>` : ''}${e.web ? `<span class="r">${esc(e.web)}</span>` : ''}</div>
    </div></div><div class="lh-dots"></div>`;
}
const grupos = lineas => { const g = []; for (const l of lineas) { let x = g.find(y => y.n === l.grupo); if (!x) g.push(x = { n: l.grupo, l: [] }); x.l.push(l); } return g; };

function ofertaHTML(o) {
  const e = emisor(o.emisorId) || emisor('ceta') || db.emisores[0] || {}, c = cliente(o.clienteId) || {}, t = ofTotals(o);
  const cta = (e.cuentas || []).find(x => x.id === o.cuentaId);
  const addr = [c.direccion, [c.cp, c.ciudad].filter(Boolean).join(' '), c.pais].filter(Boolean).map(esc).join('<br>');
  return `<div class="inv doc">
    ${membrete(e)}
    <div class="doc-party"><h4>Cliente</h4>${esc(c.nombre || '—')}<br>${addr}${c.cif ? '<br>NIF: ' + esc(c.cif) : ''}</div>
    <h1 class="doc-title">Oferta ${esc(o.numero)}</h1>
    <div class="doc-meta"><div><h4>Fecha de la oferta:</h4>${fdate(o.fecha)}</div><div>${o.comercial ? `<h4 style="display:inline">Comercial:</h4> ${esc(o.comercial)}` : ''}</div></div>
    <table class="doc-t"><thead><tr><th>P/N</th><th>Descripción</th><th class="r">Ctd</th><th class="r">P. Unitario</th><th class="r">Importe</th></tr></thead><tbody>
      ${grupos(o.lineas).map(g => `<tr class="grp"><td colspan="5">${g.n === 'Reparación' ? 'Reparación de Equipo' : 'Suministro Equipo'}</td></tr>
        ${g.l.map(l => `<tr><td>${esc(l.pn)}</td><td>${esc(l.desc)}${l.sn ? `<br><span class="sn">S/N: ${esc(l.sn)}</span>` : ''}</td><td class="r">${num2(+l.cant)}</td><td class="r">${eur(l.pvp)}</td><td class="r">${eur(r2(l.pvp * (+l.cant || 0)))}</td></tr>`).join('')}
        <tr class="sub"><td colspan="4" class="r">Importe neto</td><td class="r">${eur(g.l.reduce((a, l) => a + r2(l.pvp * (+l.cant || 0)), 0))}</td></tr>`).join('')}
    </tbody></table>
    <div class="doc-tot"><div class="b"><span>Importe neto</span><span>${num2(t.pvp)}</span></div><div><span>Impuestos${+o.iva ? ` (IVA ${o.iva}%)` : ''}</span><span>${eur(t.iva)}</span></div><div class="t"><span>Total</span><span>${num2(t.total)}</span></div></div>
    <div class="doc-tc"><h4>Términos y Condiciones</h4>
      ${TERMINOS.filter(([k]) => o.terminos[k]).map(([k, n]) => `<div><span>${n}:</span> ${esc(o.terminos[k])}</div>`).join('')}
      ${cta?.iban ? `<div><span>Datos bancarios:</span> ${esc(cta.iban.replace(/\s+/g, ''))}</div>` : ''}
    </div>
    ${o.notas ? `<div class="doc-notes">${esc(o.notas)}</div>` : ''}
    ${e.textoOferta ? `<p class="doc-legal">${esc(e.textoOferta)}</p>` : ''}
  </div>`;
}
function printOferta(o) { recalc(o); printDoc(ofertaHTML(o), `Oferta ${o.numero} - ${cliente(o.clienteId)?.nombre || ''}`.trim()); }

/* --- cuentas internas a Excel (como el Excel que hacíais a mano) --- */
async function exportCuentas(o) {
  if (!o.lineas.length) return toast('La oferta no tiene productos');
  recalc(o);
  const X = await loadExcel(), wb = new X.Workbook(), ws = wb.addWorksheet('Cuentas');
  const cur = o.moneda || 'USD', c = cliente(o.clienteId), t = ofTotals(o);
  ws.addRow([`Oferta ${o.numero} · ${c?.nombre || ''} · ${fdate(o.fecha)} · ${proveedor(o.proveedorId)?.nombre || ''}`]).font = { bold: true, size: 13 };
  ws.addRow([`Cambio: 1 € =`, +o.cambio || 1, cur]);
  ws.addRow([]);
  const hdr = ws.addRow(['Nº', 'NSN', 'NCAGE', 'P/N', 'DENOMINACIÓN', 'DESCRIPCIÓN', 'CANTIDAD', `COSTE UD. ${cur}`, `COSTE TOTAL ${cur}`, 'COSTE TOTAL €', 'PRECIO UD. €', 'TOTAL VENTA €', 'BENEFICIO €', 'MARGEN S/ COSTE']);
  hdr.eachCell(cl => { cl.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1F5C' } }; cl.alignment = { wrapText: true, vertical: 'middle' }; });
  const first = 5;
  o.lineas.forEach((l, i) => {
    const r = first + i, q = +l.cant || 0;
    ws.addRow([i + 1, l.nsn || '', l.ncage || '', l.pn, l.den || '', l.descEN || l.desc, q, +l.coste || 0,
      { formula: `G${r}*H${r}`, result: (+l.coste || 0) * q }, { formula: `I${r}/$B$2`, result: l.costeEur * q },
      +l.pvp || 0, { formula: `G${r}*K${r}`, result: r2(l.pvp * q) }, { formula: `L${r}-J${r}`, result: r2(l.pvp * q) - l.costeEur * q },
      { formula: `IF(J${r}=0,"",L${r}/J${r}-1)`, result: l.costeEur ? l.pvp / l.costeEur - 1 : '' }]);
  });
  const last = first + o.lineas.length - 1, tr = last + 1;
  const tot = ws.addRow(['', '', '', '', 'TOTAL', '', '', '', { formula: `SUM(I${first}:I${last})`, result: t.coste }, { formula: `SUM(J${first}:J${last})`, result: t.costeEur }, '',
    { formula: `SUM(L${first}:L${last})`, result: t.pvp }, { formula: `SUM(M${first}:M${last})`, result: t.benef }, { formula: `IF(J${tr}=0,"",L${tr}/J${tr}-1)`, result: t.costeEur ? t.pvp / t.costeEur - 1 : '' }]);
  tot.font = { bold: true };
  if (+o.presupuesto) { ws.addRow([]); ws.addRow(['', '', '', '', 'Presupuesto del cliente', '', '', '', '', '', '', +o.presupuesto]); ws.addRow(['', '', '', '', 'Diferencia', '', '', '', '', '', '', { formula: `L${tr + 2}-L${tr}`, result: r2(+o.presupuesto - t.pvp) }]); }
  const fmtCur = cur === 'EUR' ? '#,##0.00 "€"' : '"$" #,##0.00';
  ['H', 'I'].forEach(k => ws.getColumn(k).numFmt = fmtCur);
  ['J', 'K', 'L', 'M'].forEach(k => ws.getColumn(k).numFmt = '#,##0.00 "€"');
  ws.getColumn('N').numFmt = '0.0%';
  [5, 16, 8, 13, 34, 40, 10, 14, 16, 16, 14, 16, 14, 12].forEach((w, i) => ws.getColumn(i + 1).width = w);
  ws.getCell('B2').numFmt = '0.0000';
  download(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Cuentas ${o.numero}${c ? ' - ' + c.nombre.replace(/[\\/:*?"<>|]/g, '') : ''}.xlsx`);
}

/* ======================================================================
   PEDIDOS DE COMPRA AL PROVEEDOR (en inglés, como los PO actuales) + recepción
   ====================================================================== */
let curPedido = null;
function shipTo(e, prov) {
  return [`${e.nombre} - ${e.direccion}, ${e.cp} ${e.ciudad}, ${e.pais === 'España' ? 'SPAIN' : (e.pais || '').toUpperCase()}`.toUpperCase(), prov?.envio || ''].filter(Boolean).join(' ');
}
function nuevoPedido(prov, o) {
  const e = emisor('ceta') || db.emisores[0] || {};
  const t = o ? tarifa(o.tarifaId) : (prov ? tarifasDe(prov.id)[0] : null);
  return {
    id: uid(), numero: nextSerial(db.pedidos, 'PO', today()), fecha: today(), proveedorId: prov?.id || '', ofertaId: o?.id || '',
    representante: o?.comercial || db.prefs.comercial, moneda: o?.moneda || prov?.moneda || 'USD', estado: 'borrador', fechaRecepcion: '',
    lineas: [], notas: '', usuarioFinal: o?.usuarioFinal || '',
    condicionesPago: prov?.condicionesPago || 'Net 30 days from the date of invoice', plazoTexto: prov?.plazoTexto || '',
    envio: shipTo(e, prov), incoterm: prov?.incoterm || '', observaciones: prov?.observaciones || '', quotationRef: t?.nombre || ''
  };
}
function pedidoDesdeOferta(o) {
  const prov = proveedor(o.proveedorId), p = nuevoPedido(prov, o);
  const fechaReq = addDays(today(), +prov?.plazoDias || 180);
  p.lineas = o.lineas.map(l => ({ id: uid(), ofertaLineaId: l.id, pn: l.pn, desc: l.descEN || l.desc, grupo: l.grupo === 'Reparación' ? 'Repair & Return' : 'Spares', fechaReq, cant: +l.cant || 0, precio: +l.coste || 0, sn: l.sn || '', recibido: 0 }));
  const rep = p.lineas.filter(l => l.grupo === 'Repair & Return' && l.sn);
  if (rep.length) p.notas = 'REPAIR & RETURN\n\n' + rep.map(l => `${l.desc.toUpperCase()} (P/N ${l.pn}): SN ${l.sn}.`).join('\n\n');
  return p;
}
const pedTotal = p => r2(p.lineas.reduce((a, l) => a + r2((+l.precio || 0) * (+l.cant || 0)), 0));
const pedRecep = p => { const tot = p.lineas.reduce((a, l) => a + (+l.cant || 0), 0), rec = p.lineas.reduce((a, l) => a + Math.min(+l.recibido || 0, +l.cant || 0), 0); return { tot, rec }; };
function porFacturar(p) {
  const o = oferta(p.ofertaId); if (!o) return [];
  return p.lineas.map(l => {
    const ol = o.lineas.find(x => x.id === l.ofertaLineaId); if (!ol) return null;
    const q = Math.min(+l.recibido || 0, +ol.cant || 0) - facturadoLinea(ol.id);
    return q > 0 ? { ol, q } : null;
  }).filter(Boolean);
}
function facturarPedido(p) {
  const o = oferta(p.ofertaId); const items = porFacturar(p);
  if (!items.length) return toast('No hay material recibido pendiente de facturar');
  const d = newDraft();
  if (emisor(o.emisorId)) { d.emisorId = o.emisorId; d.cuentaId = o.cuentaId || emisor(o.emisorId).cuentas[0]?.id; }
  const c = cliente(o.clienteId);
  Object.assign(d, { clienteId: o.clienteId, referencia: [`Oferta ${o.numero}`, c?.referencia].filter(Boolean).join(' · '), ofertaId: o.id, pedidoId: p.id, formaPago: o.terminos.formaPago || d.formaPago });
  d.lineas = items.map(({ ol, q }) => ({ concepto: `${ol.pn ? ol.pn + ' — ' : ''}${ol.desc}${ol.sn ? ' (S/N ' + ol.sn + ')' : ''}`, cantidad: q, precio: ol.pvp, iva: +o.iva || 0, ofertaLineaId: ol.id }));
  d.numero = nextNumber(d.emisorId, d.fecha);
  db.draft = d; save(); go('editor');
  toast('Factura preparada con lo recibido: revísala y pulsa Guardar');
}

function renderPedidos() {
  const list = [...db.pedidos].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero));
  $('#view').innerHTML = `
    <div class="sectionbar"><h2>Pedidos a proveedores</h2><button class="btn primary" id="pd-new">+ Pedido sin oferta</button></div>
    <p class="hint" style="margin-top:-6px">Lo normal es crearlos desde una oferta aceptada (botón «Crear pedido al proveedor»).</p>
    ${list.length ? `<table class="list"><thead><tr><th>Nº</th><th>Fecha</th><th>Proveedor</th><th>Oferta</th><th class="r">Importe</th><th>Llegada prevista</th><th>Recepción</th><th></th></tr></thead><tbody>
      ${list.map(p => { const r = pedRecep(p), o = oferta(p.ofertaId), req = p.lineas.map(l => l.fechaReq).filter(Boolean).sort()[0];
        const st = p.estado === 'borrador' ? ['Sin enviar', 'gris'] : r.rec >= r.tot && r.tot ? ['Recibido ✓', 'verde'] : r.rec ? [`Recibido ${r.rec}/${r.tot}`, 'naranja'] : req && req < today() ? ['Retrasado', 'rojo'] : ['En camino', 'azul'];
        return `<tr><td><b>${esc(p.numero)}</b></td><td>${fdate(p.fecha)}</td><td>${esc(proveedor(p.proveedorId)?.nombre || '—')}</td>
          <td>${o ? `<a href="#" data-of="${o.id}">${esc(o.numero)}</a>` : '—'}</td><td class="r">${money(pedTotal(p), p.moneda)}</td><td>${fdate(req) || '—'}</td>
          <td><span class="chip ${st[1]}">${st[0]}</span></td>
          <td class="actions" style="justify-content:flex-end"><button class="btn small" data-open="${p.id}">Abrir</button><button class="btn small" data-pdf="${p.id}">PDF</button><button class="btn ghost small" data-del="${p.id}" title="Borrar">✕</button></td></tr>`; }).join('')}
      </tbody></table>` : '<div class="card empty">Todavía no hay pedidos.</div>'}`;
  const v = $('#view'); v.oninput = v.onchange = null;
  v.onclick = ev => {
    const t = ev.target, ds = t.dataset;
    if (t.id === 'pd-new') { const p = nuevoPedido(db.proveedores[0]); db.pedidos.push(p); curPedido = p.id; save(); go('pedido'); }
    if (ds.open) { curPedido = ds.open; go('pedido'); }
    if (ds.of) { ev.preventDefault(); curOferta = ds.of; go('oferta'); }
    if (ds.pdf) printPedido(pedido(ds.pdf));
    if (ds.del) {
      const p = pedido(ds.del);
      if (p.lineas.some(l => +l.recibido)) return toast('Ya tiene material recibido: no se puede borrar');
      if (confirm(`¿Borrar el pedido ${p.numero}?`)) { db.pedidos = db.pedidos.filter(x => x !== p); save(); renderPedidos(); }
    }
  };
}

function renderPedido() {
  const p = pedido(curPedido); if (!p) return go('pedidos');
  const o = oferta(p.ofertaId), r = pedRecep(p), pf = porFacturar(p);
  const TXT = [['notas', 'Notas (Repair & Return, nº de serie…)', 4], ['usuarioFinal', 'End user & address', 3], ['condicionesPago', 'Payment terms', 1], ['plazoTexto', 'Delivery time', 2], ['envio', 'Ship to', 2], ['incoterm', 'Terms of delivery', 1], ['observaciones', 'Observations', 3], ['quotationRef', 'Quotation ref.', 1]];
  $('#view').innerHTML = `
    <div class="sectionbar"><h2><button class="btn ghost small back" data-go="pedidos">← Pedidos</button> Pedido ${esc(p.numero)}</h2>
      <div class="actions"><button class="btn primary" data-guardar>Guardar</button><div class="seg">${[['borrador', 'Sin enviar'], ['enviado', 'Enviado al proveedor']].map(([k, n]) => `<button class="${p.estado === k ? 'on' : ''}" data-estado="${k}">${n}</button>`).join('')}</div></div></div>
    ${o ? `<div class="banner">De la oferta <button class="btn small" data-of="${o.id}">${esc(o.numero)}</button> a ${esc(cliente(o.clienteId)?.nombre || '—')} ·
      Recibido ${r.rec} de ${r.tot} uds
      ${pf.length ? ` · <button class="btn primary small" id="pd-fact">Facturar lo recibido (${pf.reduce((a, x) => a + x.q, 0)} uds)</button>` : ''}</div>` : ''}
    <div class="grid-2">
      <div class="card"><h3>Datos del pedido</h3>
        <div class="row three"><div><label>Nº pedido</label><input data-k="numero" value="${esc(p.numero)}"></div><div><label>Fecha</label><input type="date" data-k="fecha" value="${p.fecha}"></div><div><label>Purchase representative</label><input data-k="representante" value="${esc(p.representante)}"></div></div>
        <div class="row"><div><label>Proveedor</label><select data-k="proveedorId"><option value="">— elegir —</option>${db.proveedores.map(x => `<option value="${x.id}" ${x.id === p.proveedorId ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></div>
          <div><label>Moneda</label><select data-k="moneda">${['USD', 'EUR'].map(m => `<option ${m === p.moneda ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
      </div>
      <div class="card"><h3>Recepción del material</h3>
        <p class="hint">Cuando llegue, apunta en cada línea cuántas unidades han llegado (columna «Recibido»), o pulsa «Ha llegado todo».</p>
        <div class="row"><div><label>Fecha de recepción</label><input type="date" data-k="fechaRecepcion" value="${p.fechaRecepcion || ''}"></div><div style="align-self:end"><button class="btn" id="pd-all">Ha llegado todo</button></div></div>
      </div>
    </div>
    <div class="card"><h3>Líneas</h3>
      <div class="tscroll"><table class="lt"><thead><tr><th>P/N</th><th>Description</th><th>Group</th><th>Date req.</th><th>Qty</th><th>Unit price</th><th>Amount</th><th>S/N</th><th>Recibido</th><th></th></tr></thead><tbody>
      ${p.lineas.map(l => `<tr data-l="${l.id}">
        <td><input data-lf="pn" value="${esc(l.pn)}" class="pn"></td><td><textarea data-lf="desc" rows="2">${esc(l.desc)}</textarea></td>
        <td><select data-lf="grupo">${['Spares', 'Repair & Return'].map(g => `<option ${g === l.grupo ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
        <td><input type="date" data-lf="fechaReq" value="${l.fechaReq || ''}"></td>
        <td><input data-lf="cant" type="number" step="any" value="${l.cant}" class="q"></td>
        <td><input data-lf="precio" type="number" step="0.01" value="${l.precio}" class="m"></td>
        <td class="r" data-o="imp">${money(r2(l.precio * l.cant), p.moneda)}</td>
        <td><input data-lf="sn" value="${esc(l.sn)}" class="pn"></td>
        <td><input data-lf="recibido" type="number" step="any" min="0" value="${l.recibido || 0}" class="q ${+l.recibido >= +l.cant ? 'okv' : ''}"></td>
        <td><button class="btn ghost small" data-dl title="Quitar">✕</button></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="6" class="r"><b>Total</b></td><td class="r" id="pd-tot"><b>${money(pedTotal(p), p.moneda)}</b></td><td colspan="3"></td></tr></tfoot></table></div>
      <button class="btn small" id="pd-add">+ Línea</button>
    </div>
    <div class="card"><h3>Textos del pedido (en inglés)</h3>
      <div class="grid-2 tight">${TXT.map(([k, n, rows]) => `<div class="field"><label>${n}</label><textarea data-k="${k}" rows="${rows}">${esc(p[k])}</textarea></div>`).join('')}</div>
    </div>
    <div class="actions"><button class="btn red" id="pd-pdf">Descargar PDF</button></div>
    <details class="card" style="margin-top:16px" id="pd-prev-box"><summary><b>Vista previa del pedido</b></summary><div class="preview-wrap" id="pd-prev"></div></details>`;

  const v = $('#view');
  const L = el => p.lineas.find(l => l.id === el.closest('[data-l]')?.dataset.l);
  const refresh = () => {
    v.querySelectorAll('tr[data-l]').forEach(tr => { const l = p.lineas.find(x => x.id === tr.dataset.l); if (l) tr.querySelector('[data-o="imp"]').textContent = money(r2(l.precio * l.cant), p.moneda); });
    $('#pd-tot').innerHTML = `<b>${money(pedTotal(p), p.moneda)}</b>`;
    if ($('#pd-prev-box').open) $('#pd-prev').innerHTML = pedidoHTML(p);
    save();
  };
  v.oninput = ev => {
    const t = ev.target;
    if (t.dataset.k && !['proveedorId', 'moneda'].includes(t.dataset.k)) { p[t.dataset.k] = t.value; return refresh(); }
    const l = L(t); if (!l) return;
    const f = t.dataset.lf;
    l[f] = ['cant', 'precio', 'recibido'].includes(f) ? +t.value || 0 : t.value;
    if (f === 'recibido') { if (!p.fechaRecepcion && l.recibido) p.fechaRecepcion = today(); t.classList.toggle('okv', +l.recibido >= +l.cant); }
    refresh();
  };
  v.onchange = ev => {
    const t = ev.target, k = t.dataset.k;
    if (k === 'proveedorId') { const prov = proveedor(t.value); p.proveedorId = t.value; if (prov) Object.assign(p, { moneda: prov.moneda, condicionesPago: prov.condicionesPago, plazoTexto: prov.plazoTexto, incoterm: prov.incoterm, observaciones: prov.observaciones, envio: shipTo(emisor('ceta') || db.emisores[0], prov) }); save(); renderPedido(); }
    if (k === 'moneda') { p.moneda = t.value; save(); renderPedido(); }
    if (t.dataset.lf === 'recibido') renderPedido();
  };
  v.onclick = ev => {
    const t = ev.target, ds = t.dataset;
    if (ds.go) return go(ds.go);
    if (ds.of) { curOferta = ds.of; return go('oferta'); }
    if (ds.estado) { p.estado = ds.estado; save(); renderPedido(); }
    if (t.id === 'pd-add') { p.lineas.push({ id: uid(), pn: '', desc: '', grupo: 'Spares', fechaReq: addDays(today(), +proveedor(p.proveedorId)?.plazoDias || 180), cant: 1, precio: 0, sn: '', recibido: 0 }); save(); renderPedido(); }
    if (ds.dl !== undefined) { const l = L(t); if (+l.recibido) return toast('Esa línea ya tiene material recibido'); p.lineas = p.lineas.filter(x => x !== l); save(); renderPedido(); }
    if (t.id === 'pd-all') { p.lineas.forEach(l => l.recibido = l.cant); p.fechaRecepcion ||= today(); if (p.estado === 'borrador') p.estado = 'enviado'; save(); renderPedido(); toast('Marcado como recibido'); }
    if (t.id === 'pd-fact') facturarPedido(p);
    if (t.id === 'pd-pdf') printPedido(p);
  };
  $('#pd-prev-box').ontoggle = () => { if ($('#pd-prev-box').open) $('#pd-prev').innerHTML = pedidoHTML(p); };
}

function pedidoHTML(p) {
  const e = emisor('ceta') || db.emisores[0] || {}, prov = proveedor(p.proveedorId) || {};
  const m = n => p.moneda === 'EUR' ? numUS(n) + ' €' : usd(n);
  const br = s => esc(s).replace(/\n/g, '<br>');
  return `<div class="inv doc">
    ${membrete(e)}
    <div class="doc-2">
      <div class="doc-party"><h4>Supplier</h4>${esc(prov.nombre || '—')}<br>${[prov.direccion, prov.ciudad, prov.pais].filter(Boolean).map(esc).join('<br>')}</div>
      <div class="doc-party"><h4>Shipping address:</h4>${esc(e.nombre === 'COMPAÑÍA ESPAÑOLA DE TÉCNICA AERONÁUTICA, S.A.' ? 'Compañía Española de Técnica Aeronáutica' : e.nombre)}<br>${esc(e.direccion)}<br>${esc(e.cp)} ${esc(e.ciudad)}<br>${e.pais === 'España' ? 'Spain' : esc(e.pais)}${e.telefono ? '<br>☏ ' + esc(e.telefono) : ''}</div>
    </div>
    <h1 class="doc-title">Purchase Order #${esc(p.numero)}</h1>
    <div class="doc-meta"><div><h4>Purchase Representative:</h4>${esc(p.representante)}</div><div><h4>Order Date:</h4>${fdateUS(p.fecha)}</div></div>
    <table class="doc-t"><thead><tr><th>P/N</th><th>Description</th><th>Date Req.</th><th class="r">Qty</th><th class="r">Unit Price</th><th class="r">Amount</th></tr></thead><tbody>
      ${grupos(p.lineas).map(g => `<tr class="grp"><td colspan="6">${esc(g.n)}</td></tr>
        ${g.l.map(l => `<tr><td>${esc(l.pn)}</td><td>${esc(l.desc)}</td><td>${fdateUS(l.fechaReq)}</td><td class="r">${numUS(+l.cant)}</td><td class="r">${m(+l.precio)}</td><td class="r">${m(r2(l.precio * l.cant))}</td></tr>`).join('')}`).join('')}
      <tr class="sub"><td colspan="5" class="r">Subtotal</td><td class="r">${m(pedTotal(p))}</td></tr>
    </tbody></table>
    <div class="doc-tot"><div class="b"><span>Untaxed Amount</span><span>${m(pedTotal(p))}</span></div><div><span>VAT 0%</span><span>${m(0)}</span></div><div class="t"><span>Total</span><span>${m(pedTotal(p))}</span></div></div>
    <div class="doc-txt">
      ${p.notas ? `<p>${br(p.notas)}</p>` : ''}
      ${p.usuarioFinal ? `<p>End User: ${esc(p.usuarioFinal.split('\n')[0])}</p>` : ''}
      ${p.condicionesPago ? `<p>Payment Terms: ${esc(p.condicionesPago)}${p.plazoTexto ? '<br>Delivery time: ' + esc(p.plazoTexto) : ''}</p>` : ''}
      ${p.envio ? `<p>Ship to : ${esc(p.envio)}</p>` : ''}
      ${p.incoterm ? `<p>Terms of Delivery is ${esc(p.incoterm)}</p>` : ''}
      ${p.observaciones ? `<p>Observations:<br>${br(p.observaciones)}</p>` : ''}
      ${p.quotationRef ? `<p>Quotation ref: ${esc(p.quotationRef)}</p>` : ''}
      ${p.usuarioFinal ? `<p class="soft">END USER &amp; ADDRESS<br>${br(p.usuarioFinal)}</p>` : ''}
    </div>
  </div>`;
}
function printPedido(p) { printDoc(pedidoHTML(p), `Pedido de compra - ${p.numero}`); }

Object.assign(VIEWS, { ofertas: renderOfertas, oferta: renderOferta, pedidos: renderPedidos, pedido: renderPedido, tarifas: renderTarifas, proveedores: renderProveedores });
