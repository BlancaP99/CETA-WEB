/* Conexión con Supabase. La clave "publishable" es pública a propósito (va dentro de la web):
   lo que protege los datos es el inicio de sesión y las reglas de supabase/esquema.sql.
   NUNCA poner aquí la clave "secret" / service_role. */
window.CETA_SUPABASE = {
  url: 'https://wwklkllsccuysicdvwoi.supabase.co',
  key: 'sb_publishable_B6NPKuL3eF-DBInStAMqEw_48NrrYhj'
};
