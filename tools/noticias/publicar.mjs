// Genera en la web las noticias APROBADAS de datos-noticias/noticias.json:
//  - una página por noticia:  noticia-<id>.html  (con la cabecera y el pie de noticias.html)
//  - el listado en noticias.html, entre las marcas CETA-NOTICIAS:INICIO / FIN
// Las retiradas o descartadas desaparecen de la web. Sin dependencias.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.CETA_WEB_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = path.join(ROOT, 'datos-noticias', 'noticias.json');
const LISTA = path.join(ROOT, 'noticias.html');
const INI = '<!-- CETA-NOTICIAS:INICIO -->', FIN = '<!-- CETA-NOTICIAS:FIN -->';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLarga = iso => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} de ${MESES[+m - 1]} de ${y}`; };
const pagina = n => `noticia-${n.slug || n.id}.html`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dateEN = iso => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
// Texto en los dos idiomas: la web enseña solo el elegido (ver i18n.js). Si aún no hay versión inglesa, sale el español.
const bi = (es, en, tag = 'span') => en ? `<${tag} class="i18n-es">${es}</${tag}><${tag} class="i18n-en">${en}</${tag}>` : es;
const en = (n, k) => n.en && n.en[k] ? n.en[k] : '';

const datos = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const publicadas = datos.items.filter(n => n.estado === 'publicada')
  .sort((a, b) => (b.publicada || '').localeCompare(a.publicada || ''));

let lista = fs.readFileSync(LISTA, 'utf8');

/* ---------- estilos comunes de las noticias ---------- */
const CSS = `<style>
  .ceta-news{width:min(1200px,92vw);margin:0 auto 40px;position:relative;z-index:2}
  .ceta-news-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:22px}
  .ceta-card{display:flex;flex-direction:column;background:rgba(0,20,50,.55);border:1px solid rgba(255,255,255,.14);border-radius:14px;overflow:hidden;color:#fff;text-decoration:none;transition:transform .2s,border-color .2s}
  .ceta-card:hover{transform:translateY(-3px);border-color:rgba(255,255,255,.4)}
  .ceta-card img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;background:#0a1f44}
  .ceta-card .ph{aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#0a1f5c,#002856)}
  .ceta-card .ph img{width:45%;aspect-ratio:auto;background:none;opacity:.9}
  .ceta-card .b{padding:18px 20px 22px}
  .ceta-card .meta{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#aee1ff;margin-bottom:8px}
  .ceta-card h3{margin:0 0 10px;font-size:19px;line-height:1.3}
  .ceta-card p{margin:0;font-size:15px;color:rgba(255,255,255,.85)}
  .ceta-article{width:min(820px,92vw);margin:0 auto 60px;position:relative;z-index:2;color:#fff}
  .ceta-article .meta{font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:#aee1ff}
  .ceta-article h1{font-size:clamp(26px,3.6vw,40px);line-height:1.2;margin:10px 0 18px}
  .ceta-article .lead{font-size:20px;color:rgba(255,255,255,.95);margin:0 0 24px}
  .ceta-article img{width:100%;border-radius:12px;margin:0 0 24px}
  .ceta-article p{font-size:18px;line-height:1.65;color:rgba(255,255,255,.9)}
  .ceta-article .src{margin-top:30px;padding-top:16px;border-top:1px solid rgba(255,255,255,.2);font-size:15px;color:rgba(255,255,255,.75)}
  .ceta-article .src a{color:#aee1ff}
  .ceta-back{display:inline-block;margin-bottom:22px;color:#aee1ff;text-decoration:none;font-size:15px}
</style>`;

/* ---------- listado en noticias.html ---------- */
const tarjetas = publicadas.map(n => `
      <a class="ceta-card" href="${pagina(n)}">
        ${n.imagen ? `<img src="${esc(n.imagen)}" alt="" loading="lazy">` : '<div class="ph"><img src="IMAGENES/LOGO_BLANCO.png" alt=""></div>'}
        <div class="b">
          <div class="meta">${esc(n.fuente)} · ${bi(fechaLarga(n.publicada), dateEN(n.publicada))}</div>
          <h3>${bi(esc(n.titulo), esc(en(n, 'titulo')))}</h3>
          <p>${bi(esc(n.entradilla), esc(en(n, 'entradilla')))}</p>
        </div>
      </a>`).join('');
const bloque = `${INI}
  ${CSS}
  <section class="ceta-news">
    <div class="ceta-news-grid">${tarjetas}
    </div>
  </section>
  ${FIN}`;

if (lista.includes(INI)) {
  lista = lista.slice(0, lista.indexOf(INI)) + bloque + lista.slice(lista.indexOf(FIN) + FIN.length);
} else {
  // Primera vez: el listado va justo antes del feed de LinkedIn.
  const ancla = '<!-- LINKEDIN FEED -->';
  if (!lista.includes(ancla)) throw new Error('No encuentro dónde poner las noticias en noticias.html');
  lista = lista.replace(ancla, bloque + '\n\n  ' + ancla);
}
if (!publicadas.length) lista = lista.replace(/<section class="ceta-news">[\s\S]*?<\/section>/, '<section class="ceta-news"></section>');
fs.writeFileSync(LISTA, lista);

/* ---------- una página por noticia ---------- */
// Se usa noticias.html como plantilla: misma cabecera, estilos, pie y scripts.
const plantilla = fs.readFileSync(LISTA, 'utf8');
const iHero = plantilla.indexOf('<!-- HERO -->'), iPie = plantilla.indexOf('<!-- FOOTER');
if (iHero < 0 || iPie < 0) throw new Error('noticias.html no tiene las marcas HERO / FOOTER');

const hechas = new Set();
for (const n of publicadas) {
  const parr = l => (l || []).map(p => `<p>${esc(p)}</p>`).join('\n      ');
  const cuerpo = bi(parr(n.cuerpo), n.en?.cuerpo?.length ? parr(n.en.cuerpo) : '', 'div');
  const art = `<!-- HERO -->
  ${CSS}
  <article class="ceta-article">
    <a class="ceta-back" href="noticias.html">← Noticias</a>
    <div class="meta">${esc(n.fuente)} · ${bi(fechaLarga(n.publicada), dateEN(n.publicada))}</div>
    <h1>${bi(esc(n.titulo), esc(en(n, 'titulo')))}</h1>
    <p class="lead">${bi(esc(n.entradilla), esc(en(n, 'entradilla')))}</p>
    ${n.imagen ? `<img src="${esc(n.imagen)}" alt="">` : ''}
      ${cuerpo}
    <div class="src">${bi('Fuente', 'Source')}: <a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.fuente)} — ${esc(n.tituloOriginal)}</a>${n.imagen ? ` · ${bi('Imagen', 'Image')}: ${esc(n.fuente)}` : ''}</div>
  </article>

  `;
  let html = plantilla.slice(0, iHero) + art + plantilla.slice(iPie);
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(n.titulo)} | CETA</title>`)
    .replace(/<html lang="[^"]*"/, '<html lang="es"');
  html = html.replace('</title>', `</title>\n  <meta name="description" content="${esc(n.entradilla)}">`);
  fs.writeFileSync(path.join(ROOT, pagina(n)), html);
  hechas.add(pagina(n));
}

// Borrar páginas de noticias que ya no están publicadas.
for (const f of fs.readdirSync(ROOT)) {
  if (/^noticia-.+\.html$/.test(f) && !hechas.has(f)) fs.unlinkSync(path.join(ROOT, f));
}
console.log(`Noticias publicadas en la web: ${publicadas.length}`);
