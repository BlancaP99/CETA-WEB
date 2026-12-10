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
export async function textoArticulo(url) {
  const html = await get(url);
  const pick = re => { const m = html.match(re); return m ? m[1] : ''; };
  let main = pick(/<article[^>]*>([\s\S]*?)<\/article>/) || pick(/<main[^>]*>([\s\S]*?)<\/main>/) || pick(/<body[^>]*>([\s\S]*?)<\/body>/) || html;
  main = main.replace(/<(script|style|nav|header|footer|form|svg|noscript)[\s\S]*?<\/\1>/gi, ' ');
  const parrafos = [...main.matchAll(/<(p|h2|h3|li)[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => decode(m[2])).filter(t => t.length > 30);
  const texto = (parrafos.length ? parrafos.join('\n\n') : decode(main));
  const og = (html.match(/<meta property="og:image" content="([^"]+)"/) || [])[1];
  return { texto, imagen: og ? decode(og) : '' };
}
