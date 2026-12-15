-- =====================================================================
-- CETA · Gestión — base de datos en Supabase
-- Pegar entero en Supabase → SQL Editor → "Run". Se puede volver a
-- ejecutar sin perder datos.
--
--  · estado     → todos los datos del panel (una sola fila, con nº de versión
--                 para que dos personas no se pisen al guardar).
--  · historial  → una copia como mucho cada hora, durante 90 días.
--  · miembros   → correos de las personas que pueden entrar al panel.
--
-- Nadie sin usuario puede leer nada (Row Level Security), y aunque alguien
-- se cree un usuario, si su correo no está en "miembros" tampoco ve nada.
-- =====================================================================

-- ---------- miembros ----------
create table if not exists public.miembros (
  email  text primary key,
  nombre text,
  creado timestamptz not null default now()
);
alter table public.miembros enable row level security;

create or replace function public.es_miembro()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.miembros
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.es_miembro() from public, anon;
grant execute on function public.es_miembro() to authenticated;

drop policy if exists "miembros: leer" on public.miembros;
create policy "miembros: leer" on public.miembros
  for select to authenticated using (public.es_miembro());
revoke all on public.miembros from anon, authenticated;
grant select on public.miembros to authenticated;

-- ---------- estado ----------
create table if not exists public.estado (
  id              int primary key default 1 check (id = 1),
  datos           jsonb not null,
  version         bigint not null default 1,
  actualizado     timestamptz not null default now(),
  actualizado_por text
);
alter table public.estado enable row level security;

drop policy if exists "estado: leer" on public.estado;
create policy "estado: leer" on public.estado
  for select to authenticated using (public.es_miembro());
-- Solo lectura directa; para escribir se usa guardar_estado().
revoke all on public.estado from anon, authenticated;
grant select on public.estado to authenticated;

-- ---------- historial ----------
create table if not exists public.historial (
  id       bigint generated always as identity primary key,
  version  bigint not null,
  datos    jsonb not null,
  guardado timestamptz not null default now(),
  por      text
);
alter table public.historial enable row level security;

drop policy if exists "historial: leer" on public.historial;
create policy "historial: leer" on public.historial
  for select to authenticated using (public.es_miembro());
revoke all on public.historial from anon, authenticated;
grant select on public.historial to authenticated;

-- ---------- guardar ----------
-- p_version = la versión que el panel leyó. Si otra persona ha guardado
-- después, no se escribe nada y devuelve -1: el panel junta los cambios
-- y vuelve a intentarlo. p_version = 0 → crear los datos por primera vez.
create or replace function public.guardar_estado(p_datos jsonb, p_version bigint)
returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v    bigint;
  quien text := auth.jwt() ->> 'email';
begin
  if not public.es_miembro() then
    raise exception 'Tu usuario no tiene acceso a los datos de CETA' using errcode = '42501';
  end if;

  if p_version = 0 then
    insert into public.estado (id, datos, version, actualizado_por)
    values (1, p_datos, 1, quien)
    on conflict (id) do nothing
    returning version into v;
  else
    update public.estado
       set datos = p_datos, version = version + 1,
           actualizado = now(), actualizado_por = quien
     where id = 1 and version = p_version
    returning version into v;
  end if;

  if v is null then return -1; end if;

  if not exists (select 1 from public.historial where guardado > now() - interval '1 hour') then
    insert into public.historial (version, datos, por) values (v, p_datos, quien);
    delete from public.historial where guardado < now() - interval '90 days';
  end if;

  return v;
end;
$$;
revoke all on function public.guardar_estado(jsonb, bigint) from public, anon;
grant execute on function public.guardar_estado(jsonb, bigint) to authenticated;
