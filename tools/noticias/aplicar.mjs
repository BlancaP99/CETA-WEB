// Aplica los cambios que preparan buscar.mjs y linkedin.mjs sobre la ÚLTIMA versión de noticias.json.
// Así, si mientras tanto alguien ha publicado o editado noticias desde el panel, no se pierde nada.
// Uso: node aplicar.mjs <cambios.json>

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const huella = n => crypto.createHash('sha1').update(JSON.stringify([n.titulo, n.entradilla, n.cuerpo])).digest('hex').slice(0, 12);

export function aplicar(datos, c) {
  datos.items ||= []; datos.vistas ||= [];
  const ids = new Set(datos.items.map(n => n.id)), urls = new Set(datos.items.map(n => n.url));
  for (const n of c.nuevos || []) {
    if (urls.has(n.url)) continue;
    let id = n.id, k = 2; while (ids.has(id)) id = `${n.id}-${k++}`;
    datos.items.push({ ...n, id }); ids.add(id); urls.add(n.url);
  }
  const vistas = new Set(datos.vistas); for (const u of c.vistas || []) vistas.add(u); datos.vistas = [...vistas];
  for (const [id, ch] of Object.entries(c.items || {})) {
    const n = datos.items.find(x => x.id === id); if (!n) continue;
    if (ch.en && ch.en.de !== huella(n)) delete ch.en;   // el texto ha cambiado mientras: se traducirá en la próxima vuelta
    if (ch.linkedin) n.linkedin = { ...(n.linkedin || {}), ...ch.linkedin };
    if (ch.en) n.en = ch.en;
    // Noticia programada cuya hora ha llegado (solo si nadie la ha cambiado mientras tanto)
    if (ch.programadaHecha && n.estado === 'programada' && n.programada === ch.programadaHecha) {
      n.estado = 'publicada'; n.publicada = ch.programadaHecha;
      if (n.programaLinkedin) n.linkedin = { estado: 'pendiente', texto: n.programaLinkedin.texto || '', pedida: ch.programadaHecha };
      delete n.programada; delete n.programaLinkedin;
    }
    if (ch.imagen && !n.imagen) n.imagen = ch.imagen;
    if (ch.sinImagen && !n.imagen) n.sinImagen = true;
  }
  for (const [id, ch] of Object.entries(c.fuentes || {})) {
    const f = (datos.fuentes || []).find(x => x.id === id); if (f) Object.assign(f, ch);
  }
  return datos;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const DATA = process.env.CETA_NOTICIAS_DATA || path.join(ROOT, 'datos-noticias', 'noticias.json');
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) { console.log('Sin cambios que aplicar'); process.exit(0); }
  const datos = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  aplicar(datos, JSON.parse(fs.readFileSync(file, 'utf8')));
  fs.writeFileSync(DATA, JSON.stringify(datos, null, 2) + '\n');
  console.log('Cambios aplicados');
}
