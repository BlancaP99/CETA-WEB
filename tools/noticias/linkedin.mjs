// Publica en la página de empresa de CETA en LinkedIn las noticias marcadas desde el panel
// (botón "Publicar en LinkedIn" → item.linkedin.estado = 'pendiente').
//
// Necesita estos secretos en GitHub (Settings → Secrets and variables → Actions):
//   LINKEDIN_TOKEN    token de acceso con permiso w_organization_social
//   LINKEDIN_ORG_ID   (opcional) número de la página de empresa; si falta, se usa la página que administra la cuenta del token
// Opcionales, para renovar el token solo: LINKEDIN_REFRESH_TOKEN, LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET
//
// Uso: node linkedin.mjs --cambios <archivo>   (los cambios se aplican luego con aplicar.mjs)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = process.env.CETA_NOTICIAS_DATA || path.join(ROOT, 'datos-noticias', 'noticias.json');
const args = process.argv.slice(2);
const CAMBIOS = args.includes('--cambios') ? args[args.indexOf('--cambios') + 1] : '/tmp/linkedin-cambios.json';
const DOMINIO = (fs.existsSync(path.join(ROOT, 'CNAME')) ? fs.readFileSync(path.join(ROOT, 'CNAME'), 'utf8').trim() : 'ceta.aero');

const datos = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const toca = li => li?.estado === 'pendiente' || (li?.estado === 'programada' && new Date(li.cuando) <= new Date());
const pendientes = datos.items.filter(n => n.estado === 'publicada' && toca(n.linkedin));
const cambios = { items: {} };
const fin = () => { fs.writeFileSync(CAMBIOS, JSON.stringify(cambios, null, 1)); };
if (!pendientes.length) { console.log('LinkedIn: nada pendiente'); fin(); process.exit(0); }

let ORG = (process.env.LINKEDIN_ORG_ID || '').replace(/\D/g, '');
let TOKEN = process.env.LINKEDIN_TOKEN || '';
// Versión de la API de LinkedIn: la de hace dos meses (LinkedIn mantiene cada versión un año).
const d = new Date(); d.setMonth(d.getMonth() - 2);
const VERSION = process.env.LINKEDIN_VERSION || `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;

const marcar = (n, v) => { cambios.items[n.id] = { linkedin: { ...v, fecha: new Date().toISOString() } }; };

async function renovarToken() {
  const { LINKEDIN_REFRESH_TOKEN: rt, LINKEDIN_CLIENT_ID: id, LINKEDIN_CLIENT_SECRET: sec } = process.env;
  if (!rt || !id || !sec) return false;
  const r = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: id, client_secret: sec })
  });
  if (!r.ok) return false;
  TOKEN = (await r.json()).access_token; return !!TOKEN;
}

async function api(method, url, body, extra = {}) {
  for (let intento = 0; intento < 2; intento++) {
    const r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'LinkedIn-Version': VERSION, 'X-Restli-Protocol-Version': '2.0.0', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
      body: body ? JSON.stringify(body) : undefined
    });
    if (r.status === 401 && intento === 0 && await renovarToken()) continue;
    if (!r.ok) {
      const t = await r.text();
      if (r.status === 401) throw new Error('El token de LinkedIn ha caducado o no es válido: hay que renovarlo (LINKEDIN_TOKEN).');
      if (r.status === 403 && url.includes('organizationAcls')) throw new Error('Falta el número de la página de CETA: añade el secreto LINKEDIN_ORG_ID en GitHub (el token no puede buscarlo solo).');
      if (r.status === 403) throw new Error(`LinkedIn no da permiso para publicar en la página de empresa (revisa que el token tenga w_organization_social y que la cuenta sea administradora de la página). Detalle: ${t.slice(0, 200)}`);
      throw new Error(`LinkedIn respondió ${r.status}: ${t.slice(0, 300)}`);
    }
    return r;
  }
}

// En el texto de LinkedIn estos caracteres tienen significado especial y hay que escaparlos.
const escLI = s => String(s || '')
  .replace(/[\\|{}@\[\]()<>#*_~]/g, c => '\\' + c)
  // los #hashtags se convierten en hashtags de verdad de LinkedIn
  .replace(/\\#([\p{L}\p{N}_]+)/gu, (m, tag) => `{hashtag|\\#|${tag.replace(/\\_/g, '_')}}`);

async function subirImagen(url) {
  try {
    const img = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CETA-noticias/1.0)' } });
    if (!img.ok) return '';
    const bytes = Buffer.from(await img.arrayBuffer());
    if (bytes.length > 8e6) return '';
    const ini = await (await api('POST', 'https://api.linkedin.com/rest/images?action=initializeUpload', { initializeUploadRequest: { owner: `urn:li:organization:${ORG}` } })).json();
    const up = await fetch(ini.value.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}` }, body: bytes });
    return up.ok ? ini.value.image : '';
  } catch (e) { console.error('  imagen:', e.message); return ''; }
}

// Si no se ha indicado el número de la página, se busca la página de empresa que administra la cuenta del token.
async function buscarPagina() {
  const r = await api('GET', 'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED');
  const ids = ((await r.json()).elements || []).map(e => String(e.organization || '').replace(/\D/g, '')).filter(Boolean);
  console.log(`  Páginas que administra la cuenta del token: ${ids.join(', ') || 'ninguna'}`);
  if (!ids.length) throw new Error('La cuenta de LinkedIn con la que se generó el token no es administradora de ninguna página de empresa.');
  if (ids.length > 1) throw new Error(`La cuenta administra varias páginas (${ids.join(', ')}): pon el número de la de CETA en el secreto LINKEDIN_ORG_ID.`);
  return ids[0];
}

for (const n of pendientes) {
  try {
    if (!TOKEN) throw new Error('LinkedIn todavía no está conectado (falta LINKEDIN_TOKEN en GitHub).');
    if (!ORG) ORG = await buscarPagina();
    const enlace = `https://${DOMINIO}/noticia-${n.slug || n.id}.html`;
    const texto = n.linkedin.texto?.trim() || `${n.titulo}\n\n${n.entradilla}`;
    const thumb = n.imagen ? await subirImagen(n.imagen) : '';
    const r = await api('POST', 'https://api.linkedin.com/rest/posts', {
      author: `urn:li:organization:${ORG}`,
      commentary: escLI(texto) + '\n\n' + enlace,
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      content: { article: { source: enlace, title: n.titulo, description: n.entradilla, ...(thumb ? { thumbnail: thumb } : {}) } },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false
    });
    const post = r.headers.get('x-restli-id') || '';
    marcar(n, { estado: 'publicada', post, error: '' });
    console.log(`  LinkedIn ✓ ${n.titulo} ${post}`);
  } catch (e) {
    marcar(n, { estado: 'error', error: e.message });
    console.error(`  LinkedIn ✗ ${n.titulo}: ${e.message}`);
  }
}
fin();
