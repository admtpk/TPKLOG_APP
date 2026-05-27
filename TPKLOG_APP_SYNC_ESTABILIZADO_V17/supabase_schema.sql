-- TPKLOG - estrutura mínima para colocar o sistema online no Supabase.
-- Cole este arquivo no SQL Editor do Supabase e clique em Run.
-- Esta primeira versão sincroniza o estado completo do app em uma linha JSON.
-- Depois evoluímos para tabelas separadas de NFs, rotas, picking, usuários e comprovantes.

create table if not exists public.tpklog_app_state (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.tpklog_app_state enable row level security;

drop policy if exists "TPKLOG leitura publica temporaria" on public.tpklog_app_state;
drop policy if exists "TPKLOG insercao publica temporaria" on public.tpklog_app_state;
drop policy if exists "TPKLOG atualizacao publica temporaria" on public.tpklog_app_state;

create policy "TPKLOG leitura publica temporaria"
on public.tpklog_app_state
for select
to anon
using (true);

create policy "TPKLOG insercao publica temporaria"
on public.tpklog_app_state
for insert
to anon
with check (true);

create policy "TPKLOG atualizacao publica temporaria"
on public.tpklog_app_state
for update
to anon
using (true)
with check (true);

insert into public.tpklog_app_state (id, data)
values ('principal', '{}'::jsonb)
on conflict (id) do nothing;

create table if not exists public.tpklog_fiscal_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'nfse',
  status text not null default 'draft_received',
  payload jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.tpklog_fiscal_requests enable row level security;

-- Bucket para fotos, PDFs, canhotos, comprovantes e documentos.
-- Sem isso o navegador tenta guardar arquivo grande localmente e pode travar no celular.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tpklog-arquivos', 'tpklog-arquivos', true, 52428800, null)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "TPKLOG arquivos leitura publica temporaria" on storage.objects;
drop policy if exists "TPKLOG arquivos insercao publica temporaria" on storage.objects;
drop policy if exists "TPKLOG arquivos atualizacao publica temporaria" on storage.objects;
drop policy if exists "TPKLOG arquivos exclusao publica temporaria" on storage.objects;

create policy "TPKLOG arquivos leitura publica temporaria"
on storage.objects
for select
to anon
using (bucket_id = 'tpklog-arquivos');

create policy "TPKLOG arquivos insercao publica temporaria"
on storage.objects
for insert
to anon
with check (bucket_id = 'tpklog-arquivos');

create policy "TPKLOG arquivos atualizacao publica temporaria"
on storage.objects
for update
to anon
using (bucket_id = 'tpklog-arquivos')
with check (bucket_id = 'tpklog-arquivos');

create policy "TPKLOG arquivos exclusao publica temporaria"
on storage.objects
for delete
to anon
using (bucket_id = 'tpklog-arquivos');
