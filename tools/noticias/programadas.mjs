// Publica las noticias programadas desde el panel cuya hora ya ha llegado
// (y, si se pidió, las deja listas para LinkedIn). Lo lanza GitHub cada 15 minutos.
// Uso: node programadas.mjs --cambios <archivo>
//   Aplica los cambios a noticias.json (para que linkedin.mjs y publicar.mjs los vean)
//   y además los guarda en <archivo> para volver a aplicarlos si hay que reintentar la subida.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicar } from './aplicar.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = process.env.CETA_NOTICIAS_DATA || path.join(ROOT, 'datos-noticias', 'noticias.json');
const args = process.argv.slice(2);
const CAMBIOS = args.includes('--cambios') ? args[args.indexOf('--cambios') + 1] : '/tmp/programadas.json';

const datos = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const ahora = new Date();
const cambios = { items: {} };
for (const n of datos.items) {
  if (n.estado === 'programada' && n.programada && new Date(n.programada) <= ahora) {
    cambios.items[n.id] = { programadaHecha: n.programada };
    console.log(`  Publicar ahora (programada para ${n.programada}): ${n.titulo}`);
  }
}
fs.writeFileSync(CAMBIOS, JSON.stringify(cambios, null, 1));
if (Object.keys(cambios.items).length) {
  aplicar(datos, cambios);
  fs.writeFileSync(DATA, JSON.stringify(datos, null, 2) + '\n');
}
console.log(`Programadas que tocaba publicar: ${Object.keys(cambios.items).length}`);
