-- =====================================================================
-- CETA · Gestión — formularios de la web (contacto y boletín) → pestaña Clientes
-- Pegar entero en Supabase → SQL Editor → "Run" (después de esquema.sql).
-- Se puede volver a ejecutar sin perder datos.
--
-- Desde la web solo se puede ENVIAR un formulario, con enviar_formulario().
-- Leer, cambiar o borrar contactos solo lo pueden hacer los "miembros".
-- =====================================================================

create table if not exists public.contactos (
  id          bigint generated always as identity primary key,
  creado      timestamptz not null default now(),
  tipo        text not null default 'contacto' check (tipo in ('contacto', 'newsletter')),
  nombre      text not null default '',
  email       text not null,
  telefono    text not null default '',
  empresa     text not null default '',
  asunto      text not null default '',
  mensaje     text not null default '',
  idioma      text not null default '',
  pagina      text not null default '',
  -- seguimiento (lo rellena CETA en el panel)
  estado      text not null default 'nuevo',
  notas       text not null default '',
  seguimiento date
);
alter table public.contactos drop constraint if exists contactos_estado_check;
alter table public.contactos add constraint contactos_estado_check
  check (estado in ('nuevo', 'contactado', 'en_curso', 'cliente', 'descartado', 'spam'));
create index if not exists contactos_creado on public.contactos (creado desc);
alter table public.contactos enable row level security;

drop policy if exists "contactos: leer" on public.contactos;
create policy "contactos: leer" on public.contactos
  for select to authenticated using (public.es_miembro());
drop policy if exists "contactos: cambiar" on public.contactos;
create policy "contactos: cambiar" on public.contactos
  for update to authenticated using (public.es_miembro()) with check (public.es_miembro());
drop policy if exists "contactos: borrar" on public.contactos;
create policy "contactos: borrar" on public.contactos
  for delete to authenticated using (public.es_miembro());

revoke all on public.contactos from anon, authenticated;
grant select, delete on public.contactos to authenticated;
grant update (estado, notas, seguimiento) on public.contactos to authenticated;

-- ---------- filtro de spam ----------
-- Texto al azar, tipo "SGYpnXOFTbpQuxAkMzDHI".
create or replace function public.texto_raro(t text) returns boolean
language sql immutable set search_path = '' as $$
  select exists (
    select 1 from regexp_split_to_table(regexp_replace(coalesce(t, ''), 'https?://\S+', ' ', 'g'), '[^A-Za-z]+') w
    where length(w) >= 10 and (w collate "C" ~ '([A-Z]+[a-z]+){2}[A-Z]' or w collate "C" ~ '([a-z]+[A-Z]+){2}[a-z]'));
$$;
-- El mismo buzón de Gmail aunque le cambien los puntos o le añadan "+algo".
create or replace function public.correo_base(e text) returns text
language sql immutable set search_path = '' as $$
  select case when split_part(lower(e), '@', 2) in ('gmail.com', 'googlemail.com')
    then replace(split_part(split_part(lower(e), '@', 1), '+', 1), '.', '') || '@gmail.com' else lower(e) end;
$$;
-- 0 = normal · 1 = dudoso (va a la carpeta Spam) · 2 = robot seguro (ni se guarda)
create or replace function public.nivel_spam(p_nombre text, p_email text, p_empresa text, p_asunto text, p_mensaje text) returns int
language sql immutable set search_path = '' as $$
  select case
    when x.raros >= 2 then 2
    when x.raros = 1
      or (p_email ~* '@(gmail|googlemail)\.com$' and length(split_part(p_email, '@', 1)) - length(replace(split_part(p_email, '@', 1), '.', '')) >= 4)
      or (select count(*) from regexp_matches(p_mensaje, 'https?://', 'gi')) >= 3
      or p_mensaje ~* '<a\s|\[url|\[link'
      or concat_ws(' ', p_nombre, p_empresa, p_asunto, p_mensaje) ~* '\m(casino|viagra|cialis|crypto|bitcoin|backlinks?|seo services?|porn)\M'
    then 1 else 0 end
  from (select public.texto_raro(p_nombre)::int + public.texto_raro(p_empresa)::int + public.texto_raro(p_asunto)::int + public.texto_raro(p_mensaje)::int as raros) x;
$$;
revoke all on function public.texto_raro(text), public.correo_base(text), public.nivel_spam(text, text, text, text, text) from public, anon, authenticated;

-- ---------- lo que llama la web ----------
create or replace function public.enviar_formulario(p_datos jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_tipo  text := case when p_datos ->> 'tipo' = 'newsletter' then 'newsletter' else 'contacto' end;
  v_email text := lower(trim(coalesce(p_datos ->> 'email', '')));
  v_msg   text := left(trim(coalesce(p_datos ->> 'mensaje', '')), 5000);
  v_nivel int;
  v_spam  boolean;
begin
  -- casilla trampa rellena: es un robot (se le contesta como si todo hubiera ido bien)
  if coalesce(p_datos ->> 'trampa', '') <> '' then return; end if;
  if length(v_email) > 200 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Correo no válido';
  end if;
  -- freno contra robots: como mucho 40 envíos cada 10 minutos en total
  if (select count(*) from public.contactos where creado > now() - interval '10 minutes') >= 40 then
    raise exception 'Demasiados envíos, inténtelo más tarde';
  end if;
  -- sin repetidos: un correo una sola vez en el boletín, y el mismo mensaje reenviado al momento
  if v_tipo = 'newsletter' and exists (select 1 from public.contactos where tipo = 'newsletter' and email = v_email) then return; end if;
  if v_tipo = 'contacto' and exists (select 1 from public.contactos where tipo = 'contacto' and email = v_email and mensaje = v_msg and creado > now() - interval '30 minutes') then return; end if;

  v_nivel := public.nivel_spam(p_datos ->> 'nombre', v_email, p_datos ->> 'empresa', p_datos ->> 'asunto', v_msg);
  if v_nivel = 2 then return; end if;
  v_spam := v_nivel = 1
    or coalesce(p_datos ->> 'seg', '') = '' or coalesce(p_datos ->> 'gestos', '0') = '0'   -- no ha pasado por la web
    or exists (select 1 from public.contactos where estado = 'spam' and public.correo_base(email) = public.correo_base(v_email));

  insert into public.contactos (estado, tipo, nombre, email, telefono, empresa, asunto, mensaje, idioma, pagina)
  values (case when v_spam then 'spam' else 'nuevo' end, v_tipo,
    left(trim(coalesce(p_datos ->> 'nombre', '')), 200), v_email,
    left(trim(coalesce(p_datos ->> 'telefono', '')), 60),
    left(trim(coalesce(p_datos ->> 'empresa', '')), 200),
    left(trim(coalesce(p_datos ->> 'asunto', '')), 300), v_msg,
    left(coalesce(p_datos ->> 'idioma', ''), 5),
    left(coalesce(p_datos ->> 'pagina', ''), 200));
end;
$$;
revoke all on function public.enviar_formulario(jsonb) from public;
grant execute on function public.enviar_formulario(jsonb) to anon, authenticated;

-- lo que ya hubiera entrado de robots pasa a la carpeta Spam
update public.contactos set estado = 'spam'
where estado = 'nuevo' and public.nivel_spam(nombre, email, empresa, asunto, mensaje) > 0;
