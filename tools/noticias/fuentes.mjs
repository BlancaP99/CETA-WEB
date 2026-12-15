// Lectores de las fuentes de noticias. Cada uno devuelve [{ fuente, url, titulo, fecha (YYYY-MM-DD), imagen }].
// Solo se usan las páginas públicas de noticias de cada fabricante.

const UA = 'Mozilla/5.0 (compatible; CETA-noticias/1.0; +https://ceta.aero)';

export async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, redirect: 'follow' });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}

const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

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
  const pick = re => { const m = html.match(re); return m ? m[1] : ''; };
  let main = pick(/<article[^>]*>([\s\S]*?)<\/article>/) || pick(/<main[^>]*>([\s\S]*?)<\/main>/) || pick(/<body[^>]*>([\s\S]*?)<\/body>/) || html;
  main = main.replace(/<(script|style|nav|header|footer|form|svg|noscript)[\s\S]*?<\/\1>/gi, ' ');
  const parrafos = [...main.matchAll(/<(p|h2|h3|li)[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => decode(m[2])).filter(t => t.length > 30);
  const texto = (parrafos.length ? parrafos.join('\n\n') : decode(main));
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
    const t = decode(m[2]);
    const pareceArticulo = (u.pathname.match(/-/g) || []).length >= 3 || /\/20\d\d\//.test(u.pathname);
    if (!pareceArticulo || t.length < 25 || t.length > 220) continue;
    const href = u.origin + u.pathname;
    if (!vistos.has(href)) vistos.set(href, { fuente, url: href, titulo: t, fecha: (u.pathname.match(/\/(20\d\d)\/(\d\d)\/(\d\d)\//) || []).slice(1).join('-'), imagen: '' });
  }
  return [...vistos.values()].slice(0, 40);
}
