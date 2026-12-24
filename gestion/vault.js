/* Datos de CETA Gestión — en Supabase (base de datos en la nube, región Europa).
   - Cada persona entra con su correo y su contraseña (usuarios de Supabase).
   - Solo pueden leer o guardar los correos que estén en la tabla "miembros"
     (ver supabase/esquema.sql).
   - Todos los datos van en una fila con número de versión: si al guardar otra persona
     ha guardado antes, se avisa (error con code 'CHANGED' y los datos del otro)
     para juntar los cambios en vez de pisarlos.
   - Supabase guarda además una copia por hora durante 90 días (tabla "historial"). */

const Vault = (() => {
  const cfg = window.CETA_SUPABASE || {};
  const sb = window.supabase && cfg.url ? window.supabase.createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'ceta-gestion-auth' }
  }) : null;

  let known = 0;       // versión de los datos que tenemos
  let email = '';

  /* ---------- mensajes de error en castellano ---------- */
  function nice(err) {
    const m = (err && (err.message || err.error_description)) || String(err);
    if (/Invalid login credentials/i.test(m)) return new Error('Correo o contraseña incorrectos.');
    if (/Email not confirmed/i.test(m)) return new Error('Falta confirmar el correo (mira tu bandeja de entrada).');
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new Error('Sin conexión con la base de datos. Revisa internet e inténtalo de nuevo.');
    if (/JWT|token.*expired|not authenticated/i.test(m)) return Object.assign(new Error('La sesión ha caducado. Vuelve a entrar.'), { code: 'PASS' });
    if (/no tiene acceso|42501|permission denied/i.test(m)) return Object.assign(new Error('Tu usuario no tiene acceso a los datos de CETA. Pide que te añadan.'), { code: 'PASS' });
    if (/should be at least|Password should/i.test(m)) return new Error('La contraseña es demasiado corta.');
    if (/same.*password|different from the old/i.test(m)) return new Error('La nueva contraseña tiene que ser distinta de la actual.');
    if (/rate limit|too many/i.test(m)) return new Error('Demasiados intentos. Espera unos minutos.');
    return new Error(m);
  }
  const ok = r => { if (r.error) throw nice(r.error); return r.data; };

  return {
    supported: () => !!sb,

    /* ¿Hay ya una sesión abierta en este navegador? Devuelve el correo o ''. */
    async currentUser() {
      const s = ok(await sb.auth.getSession()).session;
      email = s?.user?.email || '';
      return email;
    },

    async signIn(mail, pass) {
      const d = ok(await sb.auth.signInWithPassword({ email: mail.trim(), password: pass }));
      email = d.user?.email || mail;
      return email;
    },

    async isMember() { return !!ok(await sb.rpc('es_miembro')); },

    /* Lee los datos. Devuelve null si todavía no hay datos (primera vez). */
    async load() {
      const row = ok(await sb.from('estado').select('datos, version').eq('id', 1).maybeSingle());
      if (!row) { known = 0; return null; }
      known = row.version;
      return row.datos;
    },

    /* Primera vez: guardar los datos iniciales. Si alguien se ha adelantado, devuelve los suyos. */
    async start(initial) {
      const v = ok(await sb.rpc('guardar_estado', { p_datos: initial, p_version: 0 }));
      if (v === -1) return this.load();
      known = v;
      return initial;
    },

    async save(obj) {
      if (!email) throw Object.assign(new Error('Sesión cerrada.'), { code: 'PASS' });
      const v = ok(await sb.rpc('guardar_estado', { p_datos: obj, p_version: known }));
      if (v !== -1) { known = v; return; }
      const theirs = await this.load();
      throw Object.assign(new Error('Otra persona ha cambiado los datos.'), { code: 'CHANGED', theirs });
    },

    /* ¿Ha guardado otra persona? Devuelve sus datos, o null si no. */
    async peek() {
      if (!email || !known) return null;
      const row = ok(await sb.from('estado').select('datos, version').eq('id', 1).gt('version', known).maybeSingle());
      if (!row) return null;
      known = row.version;
      return row.datos;
    },

    /* ---------- contactos de la web (formularios) ---------- */
    async contactos() {
      const r = await sb.from('contactos').select('*').order('creado', { ascending: false }).limit(1000);
      if (r.error && /PGRST205|42P01/.test(r.error.code || '')) throw new Error('Falta un paso: crear la tabla de contactos en Supabase (archivo supabase/contactos.sql).');
      return ok(r);
    },
    async cambiarContacto(id, cambios) {
      if (!ok(await sb.from('contactos').update(cambios).eq('id', id).select('id')).length) throw new Error('Ese contacto ya no existe.');
    },
    async borrarContacto(id) { ok(await sb.from('contactos').delete().eq('id', id)); },

    /* ---------- documentos de las ferias (almacén privado) ---------- */
    async subirDoc(ruta, file) {
      const r = await sb.storage.from('documentos').upload(ruta, file, { contentType: file.type || 'application/octet-stream' });
      if (r.error && /bucket not found/i.test(r.error.message)) throw new Error('Falta un paso: crear el almacén en Supabase (archivo supabase/documentos.sql).');
      ok(r);
    },
    async urlDoc(ruta) { return ok(await sb.storage.from('documentos').createSignedUrl(ruta, 300)).signedUrl; },
    async borrarDocs(rutas) { ok(await sb.storage.from('documentos').remove(rutas)); },

    exportCopy(obj) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));
      a.download = `ceta-datos-copia-${new Date().toISOString().slice(0, 10)}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },

    async changePassword(newPass) { ok(await sb.auth.updateUser({ password: newPass })); },

    async resetPassword(mail) {
      ok(await sb.auth.resetPasswordForEmail(mail.trim(), { redirectTo: location.origin + location.pathname }));
    },

    /* Llama a fn() cuando se entra desde el enlace de "he olvidado la contraseña". */
    onRecovery(fn) { sb && sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') fn(); }); },

    userEmail: () => email,
    async needsWritePermission() { return false; },
    async askWritePermission() { return 'granted'; },
    async lock() { known = 0; email = ''; try { await sb.auth.signOut(); } catch {} }
  };
})();
