// Busca noticias nuevas de AeroVironment, TEKEVER y Red Cat y prepara borradores en español
// (como publicaciones de CETA) en datos-noticias/noticias.json. Nada se publica aquí:
// los borradores los aprueba o descarta CETA desde ceta.aero/gestion.
//
// Uso:  node buscar.mjs            (necesita ANTHROPIC_API_KEY o `ant auth login`)
//       node buscar.mjs --sin-ia   (solo detecta noticias; borradores sin redactar, para pruebas)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { FUENTES, textoArticulo } from './fuentes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = process.env.CETA_NOTICIAS_DATA || path.join(ROOT, 'datos-noticias', 'noticias.json');
const SIN_IA = process.argv.includes('--sin-ia');
const MAX_POR_EJECUCION = 6;   // como mucho 6 borradores nuevos al día
const PRIMERA_VEZ_POR_FUENTE = 2; // la primera vez, solo las 2 últimas de cada marca

const leer = () => fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : { vistas: [], items: [] };
const guardar = d => { fs.mkdirSync(path.dirname(DATA), { recursive: true }); fs.writeFileSync(DATA, JSON.stringify(d, null, 2) + '\n'); };

const slugify = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70).replace(/-$/, '');

/* ---------------- redacción con Claude ---------------- */
const ESQUEMA = {
  type: 'object',
  properties: {
    titulo: { type: 'string', description: 'Titular en español, claro y periodístico, máx. 110 caracteres.' },
    entradilla: { type: 'string', description: 'Una o dos frases que resumen la noticia.' },
    cuerpo: { type: 'array', items: { type: 'string' }, description: 'De 2 a 4 párrafos en español.' },
    relevancia: { type: 'integer', description: '1 (poco interesante para clientes de defensa en España) a 5 (muy interesante).' },
    motivo: { type: 'string', description: 'Una frase: por qué es o no es interesante publicarla para CETA.' }
  },
  required: ['titulo', 'entradilla', 'cuerpo', 'relevancia', 'motivo'],
  additionalProperties: false
};

const SISTEMA = `Eres redactor de la web de CETA (Compañía Española de Técnica Aeronáutica, S.A.), empresa española fundada en 1961 que suministra sistemas aéreos no tripulados (RPAS/UAS) a las Fuerzas Armadas españolas y representa en España a fabricantes como AeroVironment, TEKEVER y Red Cat.

Te pasan una noticia original en inglés de uno de esos fabricantes. Escribe una noticia breve en español de España para publicar en la web de CETA:
- Con tus propias palabras: resume y explica, no traduzcas frase a frase ni copies párrafos.
- Tono profesional e informativo, sin exageraciones ni lenguaje publicitario.
- Usa solo datos que aparezcan en el original. No inventes cifras, fechas, clientes ni declaraciones, y no atribuyas a CETA nada que el original no diga.
- Si se citan declaraciones, resúmelas en estilo indirecto.
- Mantén nombres de productos y organismos como en el original.
- Las noticias puramente financieras (resultados trimestrales, conferencias con inversores) valen relevancia 1 o 2.`;

async function redactar(client, item, texto) {
  const resp = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESQUEMA } },
    system: SISTEMA,
    messages: [{
      role: 'user',
      content: `Fuente: ${item.fuente}\nFecha: ${item.fecha}\nTitular original: ${item.titulo}\nURL: ${item.url}\n\nTexto original:\n${texto}`
    }]
  });
  if (resp.stop_reason === 'refusal') throw new Error('El modelo no quiso redactar esta noticia');
  if (resp.stop_reason === 'max_tokens') throw new Error('Respuesta cortada');
  const txt = resp.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(txt);
}

/* ---------------- principal ---------------- */
const datos = leer();
const vistas = new Set(datos.vistas);
const primeraVez = vistas.size === 0;
const client = SIN_IA ? null : new Anthropic();

let candidatos = [];
for (const [nombre, leerFuente] of Object.entries(FUENTES)) {
  try {
    const lista = (await leerFuente()).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    const nuevas = lista.filter(n => !vistas.has(n.url));
    console.log(`${nombre}: ${lista.length} en la web, ${nuevas.length} nuevas`);
    if (primeraVez) {
      // La primera vez no redactamos todo el archivo histórico: solo las más recientes.
      lista.slice(PRIMERA_VEZ_POR_FUENTE).forEach(n => vistas.add(n.url));
      candidatos.push(...lista.slice(0, PRIMERA_VEZ_POR_FUENTE));
    } else candidatos.push(...nuevas);
  } catch (e) { console.error(`${nombre}: no se pudo leer (${e.message})`); }
}

candidatos.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
const hoy = candidatos.slice(0, MAX_POR_EJECUCION); // el resto se queda para mañana
let creados = 0;
for (const n of hoy) {
  try {
    let texto = '', imagen = n.imagen;
    try { const a = await textoArticulo(n.url); texto = a.texto; imagen = imagen || a.imagen; } catch (e) { console.error('  sin texto:', e.message); }
    let borrador = { titulo: n.titulo, entradilla: '', cuerpo: [], relevancia: 0, motivo: 'Sin redactar' };
    if (client && texto) borrador = await redactar(client, n, texto);
    const id = `${n.fecha || new Date().toISOString().slice(0, 10)}-${slugify(n.titulo)}`;
    datos.items.push({
      id, estado: 'borrador', fuente: n.fuente, url: n.url, fechaOriginal: n.fecha, tituloOriginal: n.titulo, imagen,
      ...borrador, creada: new Date().toISOString()
    });
    vistas.add(n.url); creados++;
    console.log(`  + ${n.fuente}: ${borrador.titulo}`);
  } catch (e) { console.error(`  ✗ ${n.url}: ${e.message}`); }
}

datos.vistas = [...vistas];
guardar(datos);
console.log(`Borradores nuevos: ${creados}`);
