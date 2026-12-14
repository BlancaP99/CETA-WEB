/* Caja fuerte de datos de CETA Gestión.
   - Los datos viven en UN archivo del PC del usuario (p. ej. Documentos\CETA\ceta-datos.ceta),
     nunca en el servidor ni en GitHub.
   - El archivo va cifrado (AES-GCM 256) con una clave derivada de la contraseña (PBKDF2-SHA256).
     Sin la contraseña no se puede leer.
   - El navegador recuerda qué archivo es (IndexedDB) para no tener que elegirlo cada vez.
   - Además se guarda en el navegador una copia cifrada por día (las 30 últimas).
   - Varias personas pueden usar el mismo archivo (p. ej. en una carpeta compartida de OneDrive):
     antes de escribir se comprueba si otro ordenador lo ha cambiado, y entonces se avisa
     (error con code 'CHANGED' y los datos del otro) para juntar los cambios en vez de pisarlos. */

const Vault = (() => {
  const ITER = 600000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const FILE_TYPES = [{ description: 'Datos de CETA Gestión', accept: { 'application/octet-stream': ['.ceta'] } }];

  let handle = null, key = null, salt = null;
  let known = 0;   // fecha de modificación del archivo la última vez que lo leímos o escribimos

  /* ---------- utilidades ---------- */
  function b64(buf) {
    const bytes = new Uint8Array(buf); let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function deriveKey(pass, saltBytes, iter = ITER) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: saltBytes, iterations: iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
    return JSON.stringify({ app: 'ceta-gestion', v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(ct), saved: new Date().toISOString() });
  }

  async function unseal(text, pass) {
    let f;
    try { f = JSON.parse(text); } catch { throw new Error('Ese archivo no es un archivo de datos de CETA.'); }
    if (!f || f.app !== 'ceta-gestion') throw new Error('Ese archivo no es un archivo de datos de CETA.');
    const s = unb64(f.salt);
    const k = await deriveKey(pass, s, f.iter || ITER);
    let pt;
    try { pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, k, unb64(f.data)); }
    catch { throw new Error('Contraseña incorrecta.'); }
    return { obj: JSON.parse(dec.decode(pt)), k, s };
  }

  /* ---------- IndexedDB (recordar archivo + copias diarias) ---------- */
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('ceta-gestion', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('copias'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idbDo(store, mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode); const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error);
    });
  }
  const kvGet = k => idbDo('kv', 'readonly', s => s.get(k));
  const kvSet = (k, v) => idbDo('kv', 'readwrite', s => s.put(v, k));
  const kvDel = k => idbDo('kv', 'readwrite', s => s.delete(k));

  async function dailyCopy(text) {
    const day = new Date().toISOString().slice(0, 10);
    await idbDo('copias', 'readwrite', s => s.put(text, day));
    const keys = await idbDo('copias', 'readonly', s => s.getAllKeys());
    const old = keys.sort().slice(0, Math.max(0, keys.length - 30));
    for (const k of old) await idbDo('copias', 'readwrite', s => s.delete(k));
  }

  /* ---------- archivo ---------- */
  async function ensurePermission(h) {
    const opts = { mode: 'readwrite' };
    if ((await h.queryPermission(opts)) === 'granted') return;
    if ((await h.requestPermission(opts)) !== 'granted') throw new Error('Hace falta permitir que la página use el archivo de datos.');
  }
  async function readFile(h) { const f = await h.getFile(); known = f.lastModified; return f.text(); }
  async function stamp() { try { known = (await handle.getFile()).lastModified; } catch {} }
  /* Lee la versión que ha dejado otro ordenador, con la clave de esta sesión. */
  async function unsealTheirs(text) {
    const passErr = () => Object.assign(new Error('La contraseña se ha cambiado en otro ordenador. Vuelve a entrar con la nueva.'), { code: 'PASS' });
    let f; try { f = JSON.parse(text); } catch { throw new Error('El archivo de datos está a medio sincronizar. Se reintentará.'); }
    if (!f || f.app !== 'ceta-gestion') throw new Error('El archivo de datos ya no es válido.');
    if (f.salt !== b64(salt)) throw passErr();
    try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, key, unb64(f.data)))); }
    catch { throw passErr(); }
  }
  async function writeFile(h, text) { const w = await h.createWritable(); await w.write(text); await w.close(); }

  return {
    supported: () => 'showOpenFilePicker' in window && 'showSaveFilePicker' in window && !!(window.crypto && crypto.subtle),
    async rememberedFile() { try { const h = await kvGet('handle'); return h || null; } catch { return null; } },

    /* Primera vez: crear un archivo nuevo con los datos iniciales. */
    async create(pass, initial) {
      const h = await window.showSaveFilePicker({ suggestedName: 'ceta-datos.ceta', types: FILE_TYPES, startIn: 'documents' });
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(pass, salt);
      handle = h;
      const text = await seal(initial);
      await writeFile(h, text); await stamp();
      await kvSet('handle', h);
      await dailyCopy(text);
      return initial;
    },

    /* Abrir un archivo que ya existe (otro PC, copia de seguridad…). */
    async openExisting(pass) {
      const [h] = await window.showOpenFilePicker({ types: FILE_TYPES, startIn: 'documents', multiple: false });
      // El permiso de escritura puede pedirse luego con askWritePermission() si el navegador no lo da ahora.
      try { await ensurePermission(h); } catch {}
      const { obj, k, s } = await unseal(await readFile(h), pass);
      handle = h; key = k; salt = s;
      await kvSet('handle', h);
      return obj;
    },

    /* Entrada normal: el archivo recordado + contraseña. */
    async unlock(pass, h) {
      h = h || await kvGet('handle');
      if (!h) throw new Error('No hay archivo de datos elegido en este navegador.');
      await ensurePermission(h);
      const { obj, k, s } = await unseal(await readFile(h), pass);
      handle = h; key = k; salt = s;
      return obj;
    },

    async save(obj) {
      if (!handle || !key) throw new Error('Sesión cerrada.');
      const f = await handle.getFile();
      if (known && f.lastModified !== known) {
        const theirs = await unsealTheirs(await f.text());
        known = f.lastModified;
        throw Object.assign(new Error('Otra persona ha cambiado los datos.'), { code: 'CHANGED', theirs });
      }
      const text = await seal(obj);
      await writeFile(handle, text); await stamp();
      dailyCopy(text).catch(() => {});
    },

    async exportCopy(obj) {
      const text = await seal(obj);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
      a.download = `ceta-datos-copia-${new Date().toISOString().slice(0, 10)}.ceta`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },

    async changePassword(obj, newPass) {
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(newPass, salt);
      await this.save(obj);
    },

    /* ¿Ha cambiado el archivo desde otro ordenador? Devuelve sus datos, o null si no. */
    async peek() {
      if (!handle || !key) return null;
      const f = await handle.getFile();
      if (!known || f.lastModified === known) return null;
      const theirs = await unsealTheirs(await f.text());
      known = f.lastModified;
      return theirs;
    },

    fileName: () => handle ? handle.name : '',
    async needsWritePermission() { return !!handle && (await handle.queryPermission({ mode: 'readwrite' })) !== 'granted'; },
    async askWritePermission() { return handle ? handle.requestPermission({ mode: 'readwrite' }) : 'denied'; },
    async forgetFile() { await kvDel('handle'); handle = null; },
    lock() { key = null; salt = null; handle = null; known = 0; },

    /* Solo para pruebas automáticas: usar un archivo ya abierto sin diálogo. */
    async _createWithHandle(h, pass, initial) { salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey(pass, salt); handle = h; await writeFile(h, await seal(initial)); await stamp(); await kvSet('handle', h); return initial; },
    _unseal: unseal
  };
})();
