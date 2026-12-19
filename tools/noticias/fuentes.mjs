// Lectores de las fuentes de noticias. Cada uno devuelve [{ fuente, url, titulo, fecha (YYYY-MM-DD), imagen }].
// Solo se usan las páginas públicas de noticias de cada fabricante.

const UA = 'Mozilla/5.0 (compatible; CETA-noticias/1.0; +https://ceta.aero)';

function errorClaro(e) {
  const c = e.cause?.code || e.code || '';
  if (e.name === 'TimeoutError' || /TIMEOUT/.test(c)) return new Error('la web tarda demasiado en responder; se puede reintentar más tarde');
  if (/ENOTFOUND|EAI_AGAIN/.test(c)) return new Error('no existe esa dirección (revisa el enlace)');
  if (/CERT|TLS|SSL/.test(c)) return new Error('la web tiene un problema con su certificado de seguridad');
  return new Error('la web no deja que se lea automáticamente (corta la conexión). Pega el texto de la noticia a mano');
}
export async function get(url) {
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en,es;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw errorClaro(e); }
  if (!r.ok) {
    if (r.status === 404 || r.status === 410) throw new Error('esa página no existe (error 404): revisa el enlace');
    if ([401, 402, 403, 429].includes(r.status)) throw new Error(`la web no deja leer la página (error ${r.status}). Pega el texto de la noticia a mano`);
    throw new Error(`la web ha respondido con un error (${r.status}); se puede reintentar más tarde`);
  }
  // Algunas webs (p. ej. defensa.com) no usan UTF-8: se respeta la codificación que declaran.
  const buf = Buffer.from(await r.arrayBuffer());
  let cs = ((r.headers.get('content-type') || '').match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) { const ini = buf.subarray(0, 4096).toString('latin1'); cs = (ini.match(/<meta[^>]+charset=["']?([\w-]+)/i) || ini.match(/<\?xml[^>]+encoding=["']([\w-]+)/i) || [])[1]; }
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? (/^([aeiouyn])(acute|grave|uml|circ|tilde)$/i.test(n) ? acento(n) : m))
  .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const ENT = { iexcl: '¡', iquest: '¿', ordm: 'º', ordf: 'ª', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', euro: '€', deg: '°', middot: '·', bull: '•', ccedil: 'ç', Ccedil: 'Ç', szlig: 'ß' };
const MARCA = { acute: '\u0301', grave: '\u0300', uml: '\u0308', circ: '\u0302', tilde: '\u0303' };
function acento(n) { const m = n.match(/^(\w)(\w+)$/); return (m[1] + MARCA[m[2]]).normalize('NFC'); }

const MESES = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/* ---------- AeroVironment: https://www.avinc.com/news/ ---------- */
async function aerovironment() {
  const html = await get('https://www.avinc.com/news/');
  const out = new Map();
  const re = /<article class="card card--news-feed[\s\S]*?<\/article>/g;
  for (const card of html.match(re) || []) {
    const m = card.match(/<a href="(https:\/\/www\.avinc\.com\/(\d{4})\/(\d{2})\/(\d{2})\/[^"]+)"><span>([\s\S]*?)<\/span><\/a>/);
    if (!m) continue;
    const img = card.match(/<img[^>]+src="([^"]+)"/);
    out.set(m[1], { fuente: 'AeroVironment', url: m[1], titulo: decode(m[5]), fecha: iso(m[2], +m[3], +m[4]), imagen: img ? decode(img[1]) : '' });
  }
  // Por si cambia el diseño de las tarjetas: cualquier enlace con fecha en la URL.
  if (!out.size) {
    for (const m of html.matchAll(/<a href="(https:\/\/www\.avinc\.com\/(\d{4})\/(\d{2})\/(\d{2})\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const t = decode(m[5]); if (t && !out.has(m[1])) out.set(m[1], { fuente: 'AeroVironment', url: m[1], titulo: t, fecha: iso(m[2], +m[3], +m[4]), imagen: '' });
    }
  }
  return [...out.values()];
}

/* ---------- TEKEVER: https://www.tekever.com/news/ ---------- */
async function tekever() {
  const html = await get('https://www.tekever.com/news/');
  const out = new Map();
  const re = /<a href="(https:\/\/www\.tekever\.com\/news\/[^"]+)"[^>]*class="news-item[^"]*"[^>]*?(?:style="background-image:\s*url\(([^)]+)\);?")?[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of html.matchAll(re)) {
    const url = m[1], body = m[3];
    const bg = m[0].slice(0, m[0].indexOf('>')).match(/background-image:\s*url\(([^)]+)\)/);
    const d = body.match(/class="news-date">\s*(\d{1,2}) (\w+) (\d{4})/);
    const t = body.match(/class="news-title">([\s\S]*?)<\/h3>/);
    if (!t) continue;
    const fecha = d && MESES[d[2].toLowerCase()] ? iso(d[3], MESES[d[2].toLowerCase()], +d[1]) : '';
    if (!out.has(url)) out.set(url, { fuente: 'TEKEVER', url, titulo: decode(t[1]), fecha, imagen: bg ? decode(bg[1]).replace(/['"]/g, '') : '' });
  }
  return [...out.values()];
}

/* ---------- Red Cat: RSS oficial de notas de prensa ---------- */
async function redcat() {
  const xml = await get('https://ir.redcatholdings.com/news-events/press-releases/rss');
  const out = [];
  for (const it of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
    const tag = n => { const m = it.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)); return m ? decode(m[1]) : ''; };
    const url = tag('link'); if (!url) continue;
    const d = new Date(tag('pubDate').replace(/(\d{1,2} \w{3}) (\d{2}) /, (_, a, y) => `${a} 20${y} `));
    out.push({ fuente: 'Red Cat', url, titulo: tag('title'), fecha: isNaN(d) ? '' : d.toISOString().slice(0, 10), imagen: '' });
  }
  return out;
}

export const FUENTES = { aerovironment, tekever, redcat };

/* Texto principal de un artículo (para que Claude lo resuma). */
export async function textoArticulo(url) { return textoArticuloDesde(await get(url), url); }

/* Imagen principal de una página: og:image / twitter:image, la de los datos estructurados,
   o la primera foto grande del artículo (o su imagen de fondo). */
export function imagenDe(html, base) {
  const abs = u => { try { return new URL(decode(u).trim(), base).href; } catch { return ''; } };
  const malo = u => !u || /^data:|\.svg(\?|$)|logo|icon|avatar|sprite|placeholder|blank\.gif|pixel/i.test(u);
  const metaRe = /<meta\b[^>]*>/gi;
  for (const m of html.matchAll(metaRe)) {
    const tag = m[0];
    const key = (tag.match(/(?:property|name|itemprop)=["']([^"']+)["']/i) || [])[1] || '';
    if (/^(og:image(:url|:secure_url)?|twitter:image(:src)?|image)$/i.test(key)) {
      const c = (tag.match(/content=["']([^"']+)["']/i) || [])[1];
      if (c && !malo(c)) return abs(c);
    }
  }
  const rel = html.match(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i);
  if (rel && !malo(rel[1])) return abs(rel[1]);
  for (const ld of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const m = ld[1].match(/"image"\s*:\s*(?:\{[^}]*?"url"\s*:\s*)?\[?\s*"([^"]+)"/);
    if (m && !malo(m[1])) return abs(m[1].replace(/\\\//g, '/'));
  }
  const zona = (html.match(/<article[\s\S]*?<\/article>/i) || html.match(/<main[\s\S]*?<\/main>/i) || [html])[0];
  for (const zonaHtml of [zona, html]) {
    for (const im of zonaHtml.matchAll(/<img\b[^>]*>/gi)) {
      const t = im[0];
      const src = (t.match(/\b(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i) || [])[1]
        || ((t.match(/\bsrcset=["']([^"']+)["']/i) || [])[1] || '').split(',').pop().trim().split(/\s+/)[0];
      const w = +((t.match(/\bwidth=["']?(\d+)/i) || [])[1] || 0);
      if (!malo(src) && (w === 0 || w >= 300)) return abs(src);
    }
    const bg = zonaHtml.match(/background-image:\s*url\((['"]?)([^'")]+\.(?:jpe?g|png|webp)[^'")]*)\1\)/i);
    if (bg && !malo(bg[2])) return abs(bg[2]);
  }
  return '';
}

export async function textoArticuloDesde(html, base = '') {
  const limpiar = h => h.replace(/<(script|style|nav|header|footer|form|svg|noscript|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const parrafos = h => [...limpiar(h).matchAll(/<(p|h2|h3|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => decode(m[2])).filter(t => t.length > 30);
  // El cuerpo de la noticia: primero el bloque marcado como tal (entry-content, article-body…);
  // si no, el <article> con más texto (algunas webs usan <article> también para las noticias relacionadas),
  // luego <main> y, en último caso, toda la página.
  const candidatos = [];
  const ci = html.search(/<div[^>]+class=["'][^"']*\b(entry-content|article-body|article__body|articleBody|post-content|story-body|field--name-body|cuerpo-noticia|texto-noticia)\b/i);
  if (ci >= 0) { const resto = html.slice(ci); const fin = resto.slice(1).search(/<(article|footer|aside)\b|class=["'][^"']*\b(related|relacionad)/i); candidatos.push(resto.slice(0, fin > 0 ? fin + 1 : 60000)); }
  candidatos.push(...[...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map(m => m[1]).sort((a, b) => parrafos(b).join('').length - parrafos(a).join('').length).slice(0, 1));
  candidatos.push((html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [])[1] || '', (html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || html);
  let lista = [];
  for (const c of candidatos) { if (!c) continue; lista = parrafos(c); if (lista.join(' ').length >= 600) break; }
  // Páginas de producto o webs hechas con bloques <div> en lugar de párrafos: se toman los bloques de texto con frases.
  if (lista.join(' ').length < 600) {
    const cuerpo = limpiar((html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [])[1] || html);
    const bloques = [...new Set(cuerpo.split(/<\/?(?:div|section|p|li|h[1-6]|br|td|span|figcaption)\b[^>]*>/i).map(decode).filter(t => t.length >= 60 && /[.!?]/.test(t)))];
    if (bloques.join(' ').length > lista.join(' ').length) lista = bloques;
  }
  // Webs que pintan el texto con JavaScript: el texto viene dentro de datos JSON en la página.
  if (lista.join(' ').length < 600) {
    const letras = t => (t.match(/[a-záéíóúüñç ]/gi) || []).length / t.length;
    const cadenas = [...html.matchAll(/"((?:[^"\\]|\\.){80,5000})"/g)]
      .map(m => { try { return decode(JSON.parse('"' + m[1] + '"')); } catch { return ''; } })
      .filter(t => t.length >= 80 && /[.!?]/.test(t) && letras(t) > 0.8 && !/[{};=]/.test(t) && (t.match(/ /g) || []).length >= 10 && !/https?:\/\/\S+$/.test(t));
    const unicas = [...new Set(cadenas)];
    if (unicas.join(' ').length > lista.join(' ').length) lista = unicas;
  }
  const texto = lista.length ? lista.join('\n\n') : decode(limpiar(html));
  return { texto, imagen: imagenDe(html, base) };
}

/* ======================================================================
   FUENTES AÑADIDAS DESDE EL PANEL (cualquier web)
   ====================================================================== */
const meta = (html, ...names) => {
  for (const n of names) {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']+)["']`, 'i'))
      || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${n}["']`, 'i'));
    if (m) return decode(m[1]);
  }
  return '';
};
const fechaISO = s => { const d = new Date(s); return s && !isNaN(d) ? d.toISOString().slice(0, 10) : ''; };

/* Fecha escrita dentro del texto de un enlace: "10.15.2026", "16 April 2026", "October 15, 2026", "18 dic 2026". */
const MES3 = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, ene: 1, abr: 4, ago: 8, dic: 12 };
const RE_FECHA = [
  /\b(\d{1,2})\.(\d{1,2})\.(20\d\d)\b/,                                   // 10.15.2026 (EE. UU.)
  /\b(\d{1,2})(?:\s+de)?\s+([a-záéíóú]{3,10})\.?(?:\s+de)?,?\s+(20\d\d)\b/i,  // 16 April 2026 · 18 de diciembre de 2026
  /\b([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d\d)\b/i                           // October 15, 2026
];
function fechaEnTexto(s) {
  let m = s.match(RE_FECHA[0]); if (m && +m[1] <= 12) return { f: iso(m[3], +m[1], +m[2]), txt: m[0] };
  m = s.match(RE_FECHA[1]); if (m && MES3[norm3(m[2])]) return { f: iso(m[3], MES3[norm3(m[2])], +m[1]), txt: m[0] };
  m = s.match(RE_FECHA[2]); if (m && MES3[norm3(m[1])]) return { f: iso(m[3], MES3[norm3(m[1])], +m[2]), txt: m[0] };
  return null;
}
function norm3(w) { return w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().slice(0, 3); }

/* Un artículo concreto: titular, fecha, imagen y texto. */
export async function infoArticulo(url) {
  const html = await get(url);
  const { texto, imagen } = await textoArticuloDesde(html, url);
  const titulo = meta(html, 'og:title', 'twitter:title') || decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]) || url;
  const fecha = fechaISO(meta(html, 'article:published_time', 'date', 'pubdate', 'publish-date', 'DC.date.issued'))
    || fechaISO((html.match(/<time[^>]+datetime=["']([^"']+)["']/i) || [])[1]) || '';
  return { titulo, fecha, imagen, texto };
}

function leerFeed(xml, fuente) {
  const out = [];
  const bloques = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/g) || [];
  for (const it of bloques) {
    const tag = n => { const m = it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`)); return m ? decode(m[1]) : ''; };
    const url = tag('link') || (it.match(/<link[^>]+href=["']([^"']+)["']/) || [])[1] || '';
    if (!url) continue;
    const img = (it.match(/<(?:media:content|media:thumbnail|enclosure)[^>]+url=["']([^"']+\.(?:jpe?g|png|webp)[^"']*)["']/i) || [])[1] || '';
    out.push({ fuente, url: url.trim(), titulo: tag('title'), fecha: fechaISO(tag('pubDate') || tag('published') || tag('updated') || tag('dc:date')), imagen: img });
  }
  return out;
}

/* Una revista o web de noticias: sus artículos más recientes (por RSS si tiene, si no por los enlaces de la página). */
export async function listarRevista(url, fuente) {
  const html = await get(url);
  if (/^\s*(<\?xml|<rss|<feed)/i.test(html)) return leerFeed(html, fuente);
  const feed = (html.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i) || [''])[0].match(/href=["']([^"']+)["']/);
  if (feed) {
    try { const l = leerFeed(await get(new URL(decode(feed[1]), url).href), fuente); if (l.length) return l; } catch { /* sigue con los enlaces */ }
  }
  const base = new URL(url), vistos = new Map();
  for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u; try { u = new URL(decode(m[1]), url); } catch { continue; }
    if (u.host !== base.host || u.pathname === base.pathname || u.pathname.length < 12) continue;
    const inner = m[2];
    // Titular: el encabezado o el elemento "title" de la tarjeta; si no hay, todo el texto del enlace.
    const cab = inner.match(/<(h[1-4])\b[^>]*>([\s\S]*?)<\/\1>/i) || inner.match(/<\w+[^>]+class=["'][^"']*(?:title|heading|headline)[^"']*["'][^>]*>([\s\S]*?)<\/\w+>/i);
    const todo = decode(inner);
    const fe = fechaEnTexto(todo);
    let t = cab ? decode(cab[cab.length - 1]) : todo;
    if (!cab && fe && t.startsWith(fe.txt)) t = t.slice(fe.txt.length).replace(/^[\s•·|–-]+/, '');
    const pareceArticulo = (u.pathname.match(/-/g) || []).length >= 3 || /\/20\d\d\//.test(u.pathname);
    if (!pareceArticulo || t.length < 25 || t.length > 220) continue;
    const href = u.origin + u.pathname;
    const fecha = (u.pathname.match(/\/(20\d\d)\/(\d\d)\/(\d\d)\//) || []).slice(1).join('-') || fe?.f
      || fechaISO((inner.match(/<time[^>]+datetime=["']([^"']+)["']/i) || [])[1]) || '';
    const img = (inner.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i) || [])[1];
    if (!vistos.has(href)) vistos.set(href, { fuente, url: href, titulo: t, fecha, imagen: img && !/^data:/.test(img) ? new URL(decode(img), url).href : '' });
  }
  return [...vistos.values()].slice(0, 40);
}
