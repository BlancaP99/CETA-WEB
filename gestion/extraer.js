/* CETA · Gestión — sacar datos de facturas y ofertas antiguas
   Se sube un PDF, Word (.docx) o Excel (.xlsx) y se buscan:
   - los datos del cliente (razón social, CIF/NIF, dirección, C.P., ciudad, email)
   - las cuentas bancarias (IBAN y SWIFT) de la empresa que factura (CETA o DELTA)
   Todo se lee en el navegador (el documento no se sube a ningún sitio) y nada se guarda
   hasta que la persona revisa los datos y pulsa "Guardar". */

/* ---------------- leer el texto del documento ---------------- */
let pdfLib = null;
async function loadPdf() {
  if (pdfLib) return pdfLib;
  const m = await import(new URL('lib/pdfjs/pdf.min.mjs', location.href).href);
  m.GlobalWorkerOptions.workerSrc = new URL('lib/pdfjs/pdf.worker.min.mjs', location.href).href;
  return pdfLib = m;
}

/* PDF: se ordena por columnas (en las facturas el emisor y el cliente suelen ir uno al lado del otro). */
async function textoPDF(file) {
  const pdf = await (await loadPdf()).getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const out = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 6); n++) {
    const items = (await (await pdf.getPage(n)).getTextContent()).items
      .filter(i => i.str && i.str.trim()).map(i => ({ x: i.transform[4], y: i.transform[5], w: i.width || 0, s: i.str }));
    // filas
    const rows = [];
    for (const it of items.sort((a, b) => b.y - a.y || a.x - b.x)) {
      let r = rows.find(r => Math.abs(r.y - it.y) < 3);
      if (!r) rows.push(r = { y: it.y, it: [] });
      r.it.push(it);
    }
    // trozos de cada fila (se cortan donde hay mucho hueco)
    const segs = [];
    for (const r of rows) {
      r.it.sort((a, b) => a.x - b.x);
      let cur = null;
      for (const it of r.it) {
        if (cur && it.x - cur.end < 18) { cur.s += (it.x - cur.end > 1.5 ? ' ' : '') + it.s; cur.end = it.x + it.w; }
        else { cur && segs.push(cur); cur = { x: it.x, y: r.y, end: it.x + it.w, s: it.s }; }
      }
      cur && segs.push(cur);
    }
    // columnas: trozos que empiezan más o menos a la misma altura horizontal
    const cols = [];
    for (const s of [...segs].sort((a, b) => a.x - b.x)) {
      let c = cols.find(c => Math.abs(c.x - s.x) < 30);
      if (!c) cols.push(c = { x: s.x, s: [] });
      c.s.push(s);
    }
    for (const c of cols.sort((a, b) => a.x - b.x)) {
      c.s.sort((a, b) => b.y - a.y);
      let prev = null;
      for (const s of c.s) { if (prev && prev.y - s.y > 30) out.push(''); out.push(s.s.replace(/\s+/g, ' ').trim()); prev = s; }
      out.push('');
    }
  }
  return out.join('\n');
}

/* Word .docx: es un zip; se lee word/document.xml (y cabeceras y pies, donde suele ir el IBAN). */
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), files = {};
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('El archivo Word está dañado o no es .docx');
  let p = dv.getUint32(eocd + 16, true);
  const n = dv.getUint16(eocd + 10, true);
  for (let k = 0; k < n && dv.getUint32(p, true) === 0x02014b50; k++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
    files[name] = async () => {
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const data = u8.subarray(start, start + size);
      if (method === 0) return new TextDecoder().decode(data);
      const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(ds).text();
    };
    p += 46 + nl + el + cl;
  }
  return files;
}
async function textoDOCX(file) {
  const files = await unzip(await file.arrayBuffer());
  const names = Object.keys(files).filter(f => /^word\/(document|header\d*|footer\d*)\.xml$/.test(f)).sort((a, b) => (a === 'word/document.xml' ? -1 : 0) - (b === 'word/document.xml' ? -1 : 0));
  if (!names.length) throw new Error('No parece un documento de Word (.docx)');
  const out = [];
  for (const f of names) {
    const xml = new DOMParser().parseFromString(await files[f](), 'application/xml');
    for (const par of xml.getElementsByTagName('w:p')) {
      let t = '';
      for (const el of par.getElementsByTagName('*')) {
        if (el.tagName === 'w:t') t += el.textContent;
        else if (el.tagName === 'w:tab') t += '   ';
        else if (el.tagName === 'w:br') t += '\n';
      }
      out.push(t.trim());
    }
    out.push('');
  }
  return out.join('\n');
}

async function textoXLSX(file) {
  const X = await loadExcel();
  const wb = new X.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const out = [];
  wb.worksheets.slice(0, 3).forEach(ws => {
    ws.eachRow({ includeEmpty: false }, row => {
      const cells = row.values.slice(1).map(cellVal).filter(x => x !== '' && x != null).map(String);
      cells.forEach(c => out.push(c));
    });
    out.push('');
  });
  return out.join('\n');
}

async function leerDocumento(file) {
  const n = file.name.toLowerCase();
  if (n.endsWith('.pdf')) return textoPDF(file);
  if (n.endsWith('.docx')) return textoDOCX(file);
  if (/\.xls[xm]$/.test(n)) return textoXLSX(file);
  if (n.endsWith('.doc') || n.endsWith('.xls')) throw new Error('Es un formato antiguo de Office: ábrelo y guárdalo como PDF o como .docx / .xlsx');
  throw new Error('Formato no admitido: sube PDF, Word (.docx) o Excel (.xlsx)');
}

/* ---------------- buscar los datos en el texto ---------------- */
const BANCOS = { '0049': 'Banco Santander', '0030': 'Banco Santander', '0075': 'Banco Santander', '0182': 'BBVA', '2100': 'CaixaBank', '2038': 'CaixaBank', '0081': 'Banco Sabadell', '0128': 'Bankinter', '1465': 'ING', '0019': 'Deutsche Bank', '3058': 'Cajamar', '2085': 'Ibercaja', '2095': 'Kutxabank', '2103': 'Unicaja', '0073': 'Openbank', '0239': 'EVO Banco', '0487': 'Banco Mare Nostrum', '3025': "Caixa d'Enginyers", '0186': 'Banco Mediolanum', '2080': 'Abanca', '0238': 'Banco Pastor', '0061': 'Banca March', '3035': 'Caja Laboral', '0234': 'Banco Caminos', '3008': 'Caja Rural', '0128 ': 'Bankinter' };
const mod97 = s => { let r = 0; for (const ch of s) r = (r * 10 + +ch) % 97; return r; };
const ibanNum = s => (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => c.charCodeAt(0) - 55);
const ibanOk = s => /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s) && mod97(ibanNum(s)) === 1;
const ibanFmt = s => s.replace(/(.{4})/g, '$1 ').trim();
const ccc2iban = ccc => { const chk = 98 - mod97(ccc + '142800'); return 'ES' + String(chk).padStart(2, '0') + ccc; };
const cccOk = c => {
  const w = [1, 2, 4, 8, 5, 10, 9, 7, 3, 6];
  const dc = d => { const r = 11 - d.split('').reduce((a, x, i) => a + +x * w[i], 0) % 11; return r === 11 ? 0 : r === 10 ? 1 : r; };
  return dc('00' + c.slice(0, 8)) === +c[8] && dc(c.slice(10)) === +c[9];
};

const RE_CIF = /\b(?:ES[\s\-]?)?([ABCDEFGHJKLMNPQRSUVW])[\s\-.]?(\d{7})[\s\-.]?([0-9A-J])\b/g;
const RE_NIF = /\b(\d{8})[\s\-]?([TRWAGMYFPDXBNJZSQVHLCKE])\b/g;
const RE_NIE = /\b([XYZ])[\s\-]?(\d{7})[\s\-]?([A-Z])\b/g;
const RE_DIR = /(?:^|[\s,(])(C\/|C\.\/|Calle|Avda\.?|Av\.|Avenida|Paseo|P[ºo°]\.?|Plaza|Pza\.?|Ctra\.?|Carretera|Camino|Pol[ií]gono|Pol\.|Ronda|Traves[ií]a|Glorieta|Parque|Base A[ée]rea|B\.A\.|Acuartelamiento|Cuartel|Apartado|Street|St\.|Avenue|Ave\.|Road|Blvd)(?=[\s.,]|$)/i;
const RE_CP = /\b(\d{5})\s*[-–,]?\s*([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñü.'\- ]{2,40}?)(?=\s*(?:\(|,|-|–|\||$|Tel|T\b|Telf|Tfno|España|Spain|SPAIN|ESPAÑA))/m;
const RE_EMAIL = /[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+/g;
const RE_LABEL = /^\s*(cliente|customer|client|facturar a|factura a|bill to|billed to|sold to|destinatario|raz[oó]n social|a la atenci[oó]n de|attn\.?|para)\s*[:.\-]?\s*(.*)$/i;
const RE_EMPRESA = /\b(S\.?\s?A\.?U?|S\.?\s?L\.?U?|S\.?\s?L\.?L\.?|S\.?\s?COOP\.?|MINISTERIO|EJ[EÉ]RCITO|ARMADA|AGENCIA|MANDO|JEFATURA|DIRECCI[OÓ]N|SUBDIRECCI[OÓ]N|CENTRO|UNIVERSIDAD|INSTITUTO|AYUNTAMIENTO|GUARDIA CIVIL|POLIC[IÍ]A|FUNDACI[OÓ]N|ASOCIACI[OÓ]N|LTD|LIMITED|INC|CORP|GMBH|S\.?R\.?L|S\.?P\.?A|B\.?V|AG|LLC)\b/i;
const NO_NOMBRE = /^(cif|nif|vat|c\.i\.f|n\.i\.f|tel|telf|tfno|fax|email|e-mail|www|http|factura|invoice|fecha|date|n[ºo°]|p[aá]gina|page|iban|swift|bic|cuenta|total|iva|base|forma de pago|oferta|offer|quotation|pedido|order|ref|referencia|cantidad|precio|descripci|concepto)/i;

function analizarTexto(texto) {
  const lines = texto.split('\n').map(l => l.trim());
  const flat = texto.replace(/\s+/g, ' ');
  const propios = db.emisores.map(e => ({ e, cif: (e.cif || '').replace(/[^A-Z0-9]/gi, '').toUpperCase(), cp: e.cp, dom: (e.email || '').split('@')[1] || (e.web || '').replace(/^www\./, ''), nom: norm(e.nombre).slice(0, 25) }));
  const esPropioCIF = c => propios.some(p => p.cif && p.cif.endsWith(c.slice(-9)));
  const esPropioMail = m => propios.some(p => p.dom && m.toLowerCase().endsWith('@' + p.dom.toLowerCase())) || /@ceta\.aero$/i.test(m);

  // ¿de qué empresa nuestra es el documento?
  const emisorDoc = propios.find(p => (p.cif && flat.toUpperCase().replace(/[\s\-.]/g, '').includes(p.cif)) || (p.nom && norm(flat).includes(p.nom)))?.e || null;

  // CIF / NIF en cada línea
  const ids = [];
  lines.forEach((l, i) => {
    for (const re of [RE_CIF, RE_NIF, RE_NIE]) {
      re.lastIndex = 0; let m;
      while ((m = re.exec(l))) { const v = m.slice(1).join('').toUpperCase(); if (!ids.some(x => x.v === v)) ids.push({ v, i }); }
    }
  });
  const ajenos = ids.filter(x => !esPropioCIF(x.v));

  // dónde está el cliente: etiqueta "Cliente:"… o el primer CIF que no es nuestro
  let ancla = -1, nombre = '';
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(RE_LABEL);
    if (!m) continue;
    const resto = m[2].replace(/^[:\s]+/, '').trim();
    if (resto && !NO_NOMBRE.test(resto) && !/^\d/.test(resto)) nombre = resto;
    else { const nx = lines.slice(i + 1, i + 4).find(x => x && !NO_NOMBRE.test(x)); if (nx) nombre = nx; }
    if (nombre) { ancla = i; break; }
  }
  const cifCli = ajenos.find(x => ancla < 0 || Math.abs(x.i - ancla) <= 8) || ajenos[0];
  if (ancla < 0 && cifCli) ancla = cifCli.i;

  const cerca = (re, ok = () => true, rango = 7) => {
    if (ancla < 0) return null;
    for (let d = 0; d <= rango; d++) for (const i of [ancla + d, ancla - d]) {
      const l = lines[i]; if (l == null) continue;
      const m = l.match(re); if (m && ok(m, l)) return { m, l, i };
    }
    return null;
  };

  // nombre junto al CIF si no había etiqueta
  if (!nombre && cifCli) {
    const linea = lines[cifCli.i];
    const antes = linea.split(/\b(?:CIF|NIF|C\.I\.F\.?|N\.I\.F\.?|VAT)\b/i)[0].replace(/[-–:,|]+\s*$/, '').trim();
    if (antes.length > 3 && !NO_NOMBRE.test(antes) && /[A-Za-z]{3}/.test(antes)) nombre = antes;
    else {
      const cand = [];
      for (let i = cifCli.i - 1; i >= Math.max(0, cifCli.i - 5); i--) {
        const l = lines[i]; if (!l) break;
        if (NO_NOMBRE.test(l) || RE_DIR.test(l) || RE_CP.test(l) || l.includes('@') || !/[A-Za-z]{3}/.test(l)) continue;
        cand.push(l);
      }
      nombre = cand.find(l => RE_EMPRESA.test(l)) || cand[cand.length - 1] || '';
    }
  }
  nombre = nombre.replace(/\s{2,}/g, ' ').replace(/[,;:]$/, '').trim();

  const dir = cerca(RE_DIR, (m, l) => !propios.some(p => p.e.direccion && norm(l).includes(norm(p.e.direccion).slice(0, 12))));
  const cp = cerca(RE_CP, m => !propios.some(p => p.cp === m[1]));
  const mail = cerca(RE_EMAIL, m => !esPropioMail(m[0]), 10);
  const pais = /\b(SPAIN|ESPAÑA|España|Spain)\b/.test(cp?.l || '') || cp || (cifCli && /^[A-Z]\d{7}|\d{8}/.test(cifCli.v)) ? 'España' : '';

  // cuentas bancarias
  const cuentas = [];
  const addIban = (iban, nota) => {
    if (!ibanOk(iban) || cuentas.some(c => c.iban.replace(/\s/g, '') === iban)) return;
    const idx = lines.findIndex(l => l.replace(/[\s\-]/g, '').toUpperCase().includes(iban.slice(4, 12)));
    const zona = lines.slice(Math.max(0, idx - 3), idx + 4).join(' ');
    const sw = (zona.match(/\b(?:SWIFT|BIC)\b[^A-Z0-9]{0,15}([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/i) || flat.match(/\b(?:SWIFT|BIC)\b[^A-Z0-9]{0,15}([A-Z]{4}ES[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/i) || [])[1] || '';
    const banco = iban.startsWith('ES') ? BANCOS[iban.slice(4, 8)] || '' : '';
    cuentas.push({ iban: ibanFmt(iban), swift: sw.toUpperCase(), banco, nota });
  };
  const up = flat.toUpperCase();
  let m; const reI = /\b([A-Z]{2}\d{2})((?:[ \-]?[A-Z0-9]){10,32})/g;
  while ((m = reI.exec(up))) {
    const raw = (m[1] + m[2]).replace(/[ \-]/g, '');
    for (let L = Math.min(34, raw.length); L >= 15; L--) if (ibanOk(raw.slice(0, L))) { addIban(raw.slice(0, L), ''); break; }
  }
  const reC = /\b(\d{4})[ \-]?(\d{4})[ \-]?(\d{2})[ \-]?(\d{10})\b|\b(\d{4}) (\d{4}) (\d{4}) (\d{4}) (\d{4})\b/g;
  while ((m = reC.exec(flat))) {
    const ccc = m.slice(1).filter(Boolean).join('');
    if (ccc.length === 20 && cccOk(ccc)) addIban(ccc2iban(ccc), 'IBAN calculado a partir del número de cuenta');
  }

  return {
    emisorId: emisorDoc?.id || '',
    cliente: {
      nombre, cif: cifCli?.v || '',
      direccion: dir ? dir.l.replace(RE_CP, '').replace(/[-–,]\s*$/, '').trim() : '',
      cp: cp?.m[1] || '', ciudad: cp ? cp.m[2].replace(/[\s\-–,]+$/, '').trim() : '',
      pais, email: mail?.m[0] || ''
    },
    cuentas
  };
}

/* ---------------- pantalla: en Clientes ---------------- */
const ex = { open: false, items: [] };
const CAMPOS = [['nombre', 'Razón social'], ['cif', 'CIF / NIF'], ['direccion', 'Dirección'], ['cp', 'C.P.'], ['ciudad', 'Ciudad'], ['pais', 'País'], ['email', 'Email']];

function buscarClienteExistente(c) {
  const cif = (c.cif || '').toUpperCase();
  return db.clientes.find(x => cif && (x.cif || '').replace(/[^A-Z0-9]/gi, '').toUpperCase().endsWith(cif.slice(-9)))
    || db.clientes.find(x => c.nombre && norm(x.nombre) && (norm(x.nombre) === norm(c.nombre) || norm(c.nombre).startsWith(norm(x.nombre) + ' ')));
}

async function exAdd(files) {
  for (const file of files) {
    const it = { id: uid(), file: file.name, estado: 'leyendo' };
    ex.items.unshift(it); exRender();
    try {
      it.texto = await leerDocumento(file);
      if (it.texto.replace(/\s/g, '').length < 30) throw new Error('No tiene texto que se pueda leer (parece un escaneo o una foto). Si tienes el original en Word o PDF, súbelo.');
      it.datos = analizarTexto(it.texto);
      const ya = buscarClienteExistente(it.datos.cliente);
      it.destino = ya ? ya.id : 'nuevo';
      it.form = { ...it.datos.cliente };
      if (ya) for (const [k] of CAMPOS) if (!it.form[k]) it.form[k] = ya[k] || '';
      it.cuentas = it.datos.cuentas.map(c => ({ ...c, usar: !db.emisores.some(e => (e.cuentas || []).some(x => x.iban.replace(/\s/g, '') === c.iban.replace(/\s/g, ''))) }));
      it.emisorId = it.datos.emisorId || db.emisores[0]?.id || '';
      it.estado = 'listo';
    } catch (e) { it.estado = 'error'; it.error = e.message; }
    exRender();
  }
}

function exCard(it) {
  if (it.estado === 'leyendo') return `<div class="card ex-card"><h3>${esc(it.file)}</h3><p class="hint">Leyendo…</p></div>`;
  if (it.estado === 'error') return `<div class="card ex-card" data-ex="${it.id}"><h3>${esc(it.file)}</h3><p class="warn">${esc(it.error)}</p><button class="btn small" data-exdel>Quitar</button></div>`;
  if (it.estado === 'hecho') return `<div class="card ex-card" data-ex="${it.id}"><h3>${esc(it.file)} ✓</h3><p class="hint">${esc(it.hecho)}</p><button class="btn small" data-exdel>Quitar</button></div>`;
  const ya = it.destino !== 'nuevo' ? cliente(it.destino) : null;
  const hay = Object.values(it.datos.cliente).some(Boolean);
  return `<div class="card ex-card" data-ex="${it.id}">
    <h3>${esc(it.file)}</h3>
    <p class="found">${hay ? 'Revisa lo que se ha encontrado y corrige lo que haga falta antes de guardar.' : 'No se han encontrado datos del cliente en este documento. Puedes rellenarlos a mano o mirar el texto leído abajo.'}</p>
    <div class="field"><label>Guardar como</label><select data-exk="destino"><option value="nuevo" ${it.destino === 'nuevo' ? 'selected' : ''}>Cliente nuevo</option><option value="no" ${it.destino === 'no' ? 'selected' : ''}>No guardar el cliente (solo las cuentas)</option>${db.clientes.map(c => `<option value="${c.id}" ${c.id === it.destino ? 'selected' : ''}>Actualizar: ${esc(c.nombre || '(sin nombre)')}</option>`).join('')}</select></div>
    ${it.destino === 'no' ? '' : `<div class="grid-ex">${CAMPOS.map(([k, n]) => `<div class="field"><label>${n}${ya && ya[k] && ya[k] !== it.form[k] ? ` <span class="hint">(ahora: ${esc(ya[k])})</span>` : ''}</label><input data-exf="${k}" value="${esc(it.form[k])}"></div>`).join('')}</div>`}
    ${it.cuentas.length ? `<div class="ibans"><label>Cuentas bancarias encontradas · añadir a <select data-exk="emisorId">${db.emisores.map(e => `<option value="${e.id}" ${e.id === it.emisorId ? 'selected' : ''}>${esc(e.serie || e.nombre)}</option>`).join('')}</select></label>
      ${it.cuentas.map((c, j) => `<label class="check"><input type="checkbox" data-excta="${j}" ${c.usar ? 'checked' : ''}> <b>${esc(c.iban)}</b> ${c.swift ? '· SWIFT ' + esc(c.swift) : ''} ${c.banco ? '· ' + esc(c.banco) : ''} ${c.nota ? `<span class="hint">(${esc(c.nota)})</span>` : ''} ${c.usar ? '' : '<span class="hint">(ya está guardada)</span>'}</label>`).join('')}</div>` : ''}
    <details><summary class="hint">Ver el texto leído del documento</summary><pre>${esc(it.texto.slice(0, 6000))}</pre></details>
    <div class="actions" style="margin-top:12px"><button class="btn primary small" data-exsave>Guardar</button><button class="btn ghost small" data-exdel>Descartar</button></div>
  </div>`;
}

function exGuardar(it) {
  const hechos = [];
  if (it.destino !== 'no') {
    const f = it.form;
    if (!f.nombre.trim()) return toast('Falta la razón social del cliente');
    let c = it.destino === 'nuevo' ? null : cliente(it.destino);
    if (!c) { c = { id: uid(), nombre: '', cif: '', direccion: '', cp: '', ciudad: '', pais: 'España', email: '', referencia: '', iva: 21, usuarioFinal: '' }; db.clientes.push(c); hechos.push('cliente creado'); }
    else hechos.push('cliente actualizado');
    for (const [k] of CAMPOS) if (f[k].trim()) c[k] = f[k].trim();
  }
  const e = emisor(it.emisorId);
  const nuevas = it.cuentas.filter(c => c.usar);
  if (e && nuevas.length) {
    e.cuentas ||= [];
    for (const c of nuevas) {
      if (e.cuentas.some(x => x.iban.replace(/\s/g, '') === c.iban.replace(/\s/g, ''))) continue;
      const vacia = e.cuentas.find(x => !x.iban);
      if (vacia) Object.assign(vacia, { iban: c.iban, swift: vacia.swift || c.swift, banco: vacia.banco || c.banco });
      else e.cuentas.push({ id: uid(), banco: c.banco, iban: c.iban, swift: c.swift });
    }
    hechos.push(`${nuevas.length} cuenta(s) añadida(s) a ${e.serie || e.nombre}`);
  }
  if (!hechos.length) return toast('No hay nada marcado para guardar');
  it.estado = 'hecho'; it.hecho = hechos.join(' · ');
  writeNow(); toast('Guardado ✓');
  renderClientes();
}

function exRender() {
  const box = $('#ex-box'); if (!box) return;
  if (!ex.open) { box.innerHTML = ''; return; }
  box.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <h3>Sacar datos de facturas y ofertas antiguas</h3>
      <p class="hint">Sube PDFs, Word (.docx) o Excel (.xlsx) de facturas u ofertas ya hechas. Se buscan los datos del cliente (razón social, CIF, dirección, email) y las cuentas bancarias (IBAN/SWIFT). Se leen aquí mismo, en tu navegador, y no se guarda nada hasta que lo revisas y pulsas <b>Guardar</b>.</p>
      <label class="dz" id="ex-dz">Arrastra aquí los documentos o <u>pulsa para elegirlos</u> (puedes elegir varios)<input type="file" id="ex-file" accept=".pdf,.docx,.xlsx,.xlsm,.doc,.xls" multiple hidden></label>
      <div class="actions"><button class="btn ghost small" id="ex-close">Cerrar</button></div>
    </div>
    ${ex.items.map(exCard).join('')}`;
  const dz = $('#ex-dz');
  $('#ex-file').onchange = e => { exAdd([...e.target.files]); e.target.value = ''; };
  dz.ondragover = e => { e.preventDefault(); dz.classList.add('over'); };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = e => { e.preventDefault(); dz.classList.remove('over'); exAdd([...e.dataTransfer.files]); };
  const item = el => ex.items.find(x => x.id === el.closest('[data-ex]')?.dataset.ex);
  box.oninput = ev => { const it = item(ev.target), k = ev.target.dataset.exf; if (it && k) it.form[k] = ev.target.value; ev.stopPropagation(); };
  box.onchange = ev => {
    ev.stopPropagation();
    const it = item(ev.target); if (!it) return;
    const ds = ev.target.dataset;
    if (ds.exk === 'destino') {
      it.destino = ev.target.value;
      it.form = { ...it.datos.cliente };
      const ya = cliente(it.destino); if (ya) for (const [k] of CAMPOS) if (!it.form[k]) it.form[k] = ya[k] || '';
      exRender();
    }
    if (ds.exk === 'emisorId') it.emisorId = ev.target.value;
    if (ds.excta != null) it.cuentas[+ds.excta].usar = ev.target.checked;
  };
  box.onclick = ev => {
    const t = ev.target;
    if (t.id === 'ex-close') { ex.open = false; ex.items = ex.items.filter(x => x.estado === 'listo' || x.estado === 'leyendo'); exRender(); }
    const it = item(t); if (!it) return;
    if (t.dataset.exdel !== undefined) { ex.items = ex.items.filter(x => x !== it); exRender(); }
    if (t.dataset.exsave !== undefined) exGuardar(it);
  };
}
