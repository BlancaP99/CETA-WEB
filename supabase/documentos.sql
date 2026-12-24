-- =====================================================================
-- CETA · Gestión — almacén privado para los documentos de las ferias
-- Pegar entero en Supabase → SQL Editor → "Run" (después de esquema.sql).
-- Se puede volver a ejecutar sin perder nada. Solo los "miembros" pueden
-- subir, ver o borrar archivos; nadie de fuera puede verlos.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit)
values ('documentos', 'documentos', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "documentos: leer" on storage.objects;
create policy "documentos: leer" on storage.objects
  for select to authenticated using (bucket_id = 'documentos' and public.es_miembro());
drop policy if exists "documentos: subir" on storage.objects;
create policy "documentos: subir" on storage.objects
  for insert to authenticated with check (bucket_id = 'documentos' and public.es_miembro());
drop policy if exists "documentos: borrar" on storage.objects;
create policy "documentos: borrar" on storage.objects
  for delete to authenticated using (bucket_id = 'documentos' and public.es_miembro());
