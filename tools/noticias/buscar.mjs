// Busca noticias nuevas y prepara borradores (en español y en inglés) para ceta.aero/gestion.
// Nada se publica aquí: los borradores los aprueba o descarta CETA desde el panel.
//
// Fuentes:
//  - las fijas de fuentes.mjs (AeroVironment, TEKEVER, Red Cat), cada día;
//  - las añadidas desde el panel (datos.fuentes): "puntual" = un artículo concreto, se redacta una vez;
//    "semanal" = una revista o web, se revisa cada 7 días y se eligen sus artículos interesantes;
//    "diaria" = igual, pero se revisa cada día (revistas que publican mucho y webs de fabricantes).
// Además traduce al inglés las noticias que aún no tienen versión inglesa (o cuyo texto ha cambiado).
//
// Uso:  node buscar.mjs                         búsqueda diaria completa
//       node buscar.mjs --solo-fuentes          solo fuentes nuevas del panel y traducciones (tras cada cambio)
//       node buscar.mjs --sin-ia                sin redactar (pruebas)
//       --cambios <archivo>                     no toca noticias.json: deja los cambios en <archivo>
//                                               para aplicarlos con aplicar.mjs sobre la última versión

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { FUENTES, textoArticulo, infoArticulo, listarRevista } from './fuentes.mjs';
import { aplicar } from './aplicar.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = process.env.CETA_NOTICIAS_DATA || path.join(ROOT, 'datos-noticias', 'noticias.json');
const args = process.argv.slice(2);
const SIN_IA = args.includes('--sin-ia');
const SOLO_FUENTES = args.includes('--solo-fuentes');
const CAMBIOS = args.includes('--cambios') ? args[args.indexOf('--cambios') + 1] : '';
const MAX_POR_EJECUCION = 6;      // como mucho 6 borradores nuevos de las fuentes fijas al día
const PRIMERA_VEZ_POR_FUENTE = 2; // la primera vez, solo las 2 últimas de cada marca
const POR_REVISTA = 3;            // como mucho 3 artículos por revista y semana
const MAX_TRADUCCIONES = 12;
const SEMANA = 6.5 * 24 * 3600 * 1000;
const DIA = 20 * 3600 * 1000;     // margen para que la búsqueda diaria de las 06:00 siempre la revise
const POR_DIARIA = 2;             // como mucho 2 artículos por fuente diaria y día
const MAX_REVISTAS = 6;           // y como mucho 6 en total entre todas las revistas y webs en cada ejecución (coste de la IA)
let deRevistas = 0;

const datos = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : { vistas: [], items: [] };
const cambios = { nuevos: [], vistas: [], items: {}, fuentes: {} };

const slugify = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70).replace(/-$/, '');
import { huella } from './aplicar.mjs';
const host = u => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };

/* ---------------- Claude ---------------- */
const client = SIN_IA ? null : new Anthropic();
async function pedir(system, user, schema, effort = 'medium') {
  const resp = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: user }]
  });
  if (resp.stop_reason === 'refusal') throw new Error('El modelo no quiso hacerlo');
  if (resp.stop_reason === 'max_tokens') throw new Error('Respuesta cortada');
  return JSON.parse(resp.content.filter(b => b.type === 'text').map(b => b.text).join(''));
}

const ESQUEMA = {
  type: 'object',
  properties: {
    titulo: { type: 'string', description: 'Titular en español, claro y periodístico, máx. 110 caracteres.' },
    entradilla: { type: 'string', description: 'Una o dos frases que resumen la noticia.' },
    cuerpo: { type: 'array', items: { type: 'string' }, description: 'De 2 a 4 párrafos en español.' },
    titulo_en: { type: 'string', description: 'El mismo titular en inglés británico.' },
    entradilla_en: { type: 'string', description: 'La misma entradilla en inglés británico.' },
    cuerpo_en: { type: 'array', items: { type: 'string' }, description: 'Los mismos párrafos en inglés británico, uno por cada párrafo en español.' },
    relevancia: { type: 'integer', description: '1 (poco interesante para clientes de defensa en España) a 5 (muy interesante).' },
    motivo: { type: 'string', description: 'Una frase: por qué es o no es interesante publicarla para CETA.' }
  },
  required: ['titulo', 'entradilla', 'cuerpo', 'titulo_en', 'entradilla_en', 'cuerpo_en', 'relevancia', 'motivo'],
  additionalProperties: false
};

const SISTEMA = `Eres redactor de la web de CETA (Compañía Española de Técnica Aeronáutica, S.A.), empresa española fundada en 1961 que suministra sistemas aéreos no tripulados (RPAS/UAS) a las Fuerzas Armadas españolas y representa en España a fabricantes como AeroVironment, TEKEVER y Red Cat.

Te pasan una noticia original (de un fabricante o de una revista o web del sector; puede estar en inglés o en español). Escribe una noticia breve en español de España para publicar en la web de CETA, y su versión en inglés británico:
- Con tus propias palabras: resume y explica, no traduzcas frase a frase ni copies párrafos.
- Tono profesional e informativo, sin exageraciones ni lenguaje publicitario.
- Usa solo datos que aparezcan en el original. No inventes cifras, fechas, clientes ni declaraciones, y no atribuyas a CETA nada que el original no diga.
- Si se citan declaraciones, resúmelas en estilo indirecto.
- Mantén nombres de productos y organismos como en el original.
- La versión inglesa dice exactamente lo mismo que la española.
- Las noticias puramente financieras (resultados trimestrales, conferencias con inversores) valen relevancia 1 o 2.`;

async function redactar(n, texto) {
  const r = await pedir(SISTEMA, `Fuente: ${n.fuente}\nFecha: ${n.fecha || 'desconocida'}\nTitular original: ${n.titulo}\nURL: ${n.url}\n\nTexto original:\n${texto}`, ESQUEMA);
  const b = { titulo: r.titulo, entradilla: r.entradilla, cuerpo: r.cuerpo, relevancia: r.relevancia, motivo: r.motivo };
  b.en = { titulo: r.titulo_en, entradilla: r.entradilla_en, cuerpo: r.cuerpo_en, de: huella(b) };
  return b;
}

const ESQ_TRAD = {
  type: 'object',
  properties: { titulo: { type: 'string' }, entradilla: { type: 'string' }, cuerpo: { type: 'array', items: { type: 'string' } } },
  required: ['titulo', 'entradilla', 'cuerpo'], additionalProperties: false
};
async function traducir(n) {
  const r = await pedir('Traduce al inglés británico esta noticia de la web de CETA (empresa española de sistemas aéreos no tripulados para defensa). Tono profesional. Mantén nombres propios, productos y organismos. Devuelve un párrafo en inglés por cada párrafo en español.',
    JSON.stringify({ titulo: n.titulo, entradilla: n.entradilla, cuerpo: n.cuerpo }), ESQ_TRAD, 'low');
  return { ...r, de: huella(n) };
}

const ESQ_ELEGIR = { type: 'object', properties: { elegidas: { type: 'array', items: { type: 'integer' } } }, required: ['elegidas'], additionalProperties: false };
async function elegirInteresantes(lista, max) {
  if (!client) return lista.slice(0, max);
  const r = await pedir(`Eres el editor de noticias de CETA, empresa española que suministra sistemas aéreos no tripulados (RPAS/UAS), contra-drones y equipos aeronáuticos a las Fuerzas Armadas y Fuerzas de Seguridad españolas, y representa a AeroVironment, TEKEVER y Red Cat. De esta lista de titulares de una revista, elige como mucho ${max} que de verdad interesen a sus clientes (drones militares, contra-UAS, defensa aérea, programas de las Fuerzas Armadas, fabricantes del sector). Si ninguno interesa, devuelve la lista vacía. Devuelve los números de los elegidos.`,
    lista.map((n, i) => `${i}. ${n.titulo}`).join('\n'), ESQ_ELEGIR, 'low');
  return r.elegidas.filter(i => lista[i]).slice(0, max).map(i => lista[i]);
}

/* ---------------- crear un borrador ---------------- */
const vistas = new Set(datos.vistas);
const ver = url => { if (!vistas.has(url)) { vistas.add(url); cambios.vistas.push(url); } };
async function crearBorrador(n, texto, imagen) {
  if (!texto) { try { const a = await textoArticulo(n.url); texto = a.texto; imagen = imagen || a.imagen; } catch (e) { console.error('  sin texto:', e.message); } }
  let b = { titulo: n.titulo, entradilla: '', cuerpo: [], relevancia: 0, motivo: 'Sin redactar' };
  if (client && texto) b = await redactar(n, texto.slice(0, 40000));
  const id = `${n.fecha || new Date().toISOString().slice(0, 10)}-${slugify(n.titulo || host(n.url))}`;
  const item = { id, estado: 'borrador', fuente: n.fuente, url: n.url, fechaOriginal: n.fecha, tituloOriginal: n.titulo, imagen: imagen || n.imagen || '', ...b, creada: new Date().toISOString() };
  cambios.nuevos.push(item); ver(n.url);
  console.log(`  + ${n.fuente}: ${b.titulo}`);
  return item;
}

/* ---------------- 1. fuentes fijas (solo en la búsqueda diaria) ---------------- */
if (!SOLO_FUENTES) {
  const primeraVez = vistas.size === 0;
  let candidatos = [];
  for (const [nombre, leerFuente] of Object.entries(FUENTES)) {
    try {
      const lista = (await leerFuente()).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
      const nuevas = lista.filter(n => !vistas.has(n.url));
      console.log(`${nombre}: ${lista.length} en la web, ${nuevas.length} nuevas`);
      if (primeraVez) { lista.slice(PRIMERA_VEZ_POR_FUENTE).forEach(n => ver(n.url)); candidatos.push(...lista.slice(0, PRIMERA_VEZ_POR_FUENTE)); }
      else candidatos.push(...nuevas);
    } catch (e) { console.error(`${nombre}: no se pudo leer (${e.message})`); }
  }
  candidatos.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  for (const n of candidatos.slice(0, MAX_POR_EJECUCION)) {
    try { await crearBorrador(n); } catch (e) { console.error(`  ✗ ${n.url}: ${e.message}`); }
  }
}

/* ---------------- 2. fuentes añadidas desde el panel ---------------- */
for (const f of datos.fuentes || []) {
  const nombre = f.nombre || host(f.url);
  try {
    if (f.tipo === 'puntual') {
      if (f.estado !== 'pendiente') continue;
      console.log(`Artículo: ${f.url}`);
      // Si la web no deja leerla, se usa el texto que se haya pegado a mano en el panel.
      let a;
      try { a = await infoArticulo(f.url); } catch (e) { if (!f.texto) throw e; a = { titulo: '', fecha: '', imagen: '', texto: '' }; }
      const texto = f.texto && f.texto.length > (a.texto || '').length ? f.texto : a.texto;
      if (!texto || texto.length < 200) throw new Error('no se ha podido leer el texto del artículo (puede que la web lo bloquee o que sea de pago). Pega el texto de la noticia a mano');
      const titulo = a.titulo || ((f.texto || "").split('\n').find(l => l.trim().length > 20) || host(f.url)).trim().slice(0, 150);
      const item = await crearBorrador({ fuente: nombre, url: f.url, titulo, fecha: a.fecha, imagen: a.imagen }, texto, a.imagen);
      // El texto pegado ya no hace falta: se borra para no guardar copias de artículos ajenos.
      cambios.fuentes[f.id] = { estado: 'hecha', itemId: item.id, revisada: new Date().toISOString(), error: '', texto: '' };
    } else {
      const diaria = f.tipo === 'diaria';
      const toca = !f.revisada || Date.now() - new Date(f.revisada) > (diaria ? DIA : SEMANA);
      if (!toca || (SOLO_FUENTES && f.revisada)) continue;
      console.log(`Revista: ${nombre}`);
      const lista = await listarRevista(f.url, nombre);
      if (!lista.length) throw new Error('no se han encontrado artículos en esa página. Prueba con la página de noticias de la revista o con su RSS');
      const nuevas = lista.filter(n => !vistas.has(n.url));
      const cupo = Math.min(!f.revisada ? (diaria ? 1 : 2) : diaria ? POR_DIARIA : POR_REVISTA, MAX_REVISTAS - deRevistas);
      if (cupo <= 0) { console.log('  (hoy ya se ha llegado al máximo de borradores de revistas: se revisa mañana)'); continue; }
      const elegidas = await elegirInteresantes(nuevas, cupo);
      deRevistas += elegidas.length;
      nuevas.forEach(n => ver(n.url));
      let hechas = 0;
      for (const n of elegidas) { try { await crearBorrador(n); hechas++; } catch (e) { console.error(`  ✗ ${n.url}: ${e.message}`); } }
      cambios.fuentes[f.id] = { estado: 'ok', revisada: new Date().toISOString(), error: '', ultimas: `${nuevas.length} artículos nuevos, ${hechas} interesantes` };
    }
  } catch (e) {
    console.error(`  ✗ ${nombre}: ${e.message}`);
    cambios.fuentes[f.id] = { estado: 'error', error: e.message, revisada: new Date().toISOString() };
  }
}

/* ---------------- 2b. buscar la foto de las noticias que se quedaron sin ella ---------------- */
for (const n of datos.items.filter(n => !n.imagen && n.url && !n.sinImagen).slice(0, 10)) {
  try {
    const { imagen } = await textoArticulo(n.url);
    cambios.items[n.id] = { ...(cambios.items[n.id] || {}), ...(imagen ? { imagen } : { sinImagen: true }) };
    console.log(`  foto ${imagen ? '✓' : '—'} ${n.titulo}`);
  } catch (e) { console.error(`  foto ✗ ${n.id}: ${e.message}`); }
}

/* ---------------- 3. versión inglesa de las noticias que no la tienen ---------------- */
if (client) {
  const falta = datos.items.filter(n => n.estado !== 'descartada' && n.titulo && n.cuerpo?.length && (!n.en || n.en.de !== huella(n)))
    .sort((a, b) => (a.estado === 'publicada' ? 0 : 1) - (b.estado === 'publicada' ? 0 : 1));
  for (const n of falta.slice(0, MAX_TRADUCCIONES)) {
    try { cambios.items[n.id] = { ...(cambios.items[n.id] || {}), en: await traducir(n) }; console.log(`  EN: ${n.titulo}`); }
    catch (e) { console.error(`  ✗ traducción ${n.id}: ${e.message}`); }
  }
}

/* ---------------- guardar ---------------- */
if (CAMBIOS) fs.writeFileSync(CAMBIOS, JSON.stringify(cambios, null, 1));
else { aplicar(datos, cambios); fs.mkdirSync(path.dirname(DATA), { recursive: true }); fs.writeFileSync(DATA, JSON.stringify(datos, null, 2) + '\n'); }
console.log(`Borradores nuevos: ${cambios.nuevos.length} · traducciones: ${Object.keys(cambios.items).length} · fuentes revisadas: ${Object.keys(cambios.fuentes).length}`);
