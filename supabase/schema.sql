-- Testipenkki: tietokanta ja tallennustila. Aja Supabasen SQL Editorissa.
-- Jokainen käyttäjä näkee vain omat projektinsa (RLS).

create table if not exists public.projects (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  kind        text not null check (kind in ('url', 'files')),
  url         text,
  entry       text not null default 'index.html',
  files       text[] not null default '{}',
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists projects_owner_idx on public.projects(owner);

create or replace function public.tb_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists projects_touch on public.projects;
create trigger projects_touch before update on public.projects
  for each row execute function public.tb_touch_updated_at();

alter table public.projects enable row level security;

drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects
  for all to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));

-- Yksityinen bucket: polku on <käyttäjä-id>/<projekti-id>/<tiedosto>
insert into storage.buckets (id, name, public)
values ('projects', 'projects', false)
on conflict (id) do update set public = false;

drop policy if exists "tb own files" on storage.objects;
create policy "tb own files" on storage.objects
  for all to authenticated
  using (bucket_id = 'projects' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'projects' and (storage.foldername(name))[1] = (select auth.uid())::text);
