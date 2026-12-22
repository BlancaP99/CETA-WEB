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
  estado      text not null default 'nuevo' check (estado in ('nuevo', 'contactado', 'en_curso', 'cliente', 'descartado')),
  notas       text not null default '',
  seguimiento date
);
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
begin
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

  insert into public.contactos (tipo, nombre, email, telefono, empresa, asunto, mensaje, idioma, pagina)
  values (v_tipo,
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
