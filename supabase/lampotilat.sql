-- Lämpötilat-sovellus: laitteet, lukemat ja funktiot. Aja schema.sql:n jälkeen.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.devices (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  key_hash    text not null unique,
  last_seen   timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists devices_owner_idx on public.devices(owner);

create table if not exists public.readings (
  id         bigint generated always as identity primary key,
  device_id  uuid not null references public.devices(id) on delete cascade,
  ts         timestamptz not null default now(),
  data       jsonb not null
);
create index if not exists readings_device_ts_idx on public.readings(device_id, ts desc);

alter table public.devices enable row level security;
alter table public.readings enable row level security;

drop policy if exists "own devices read" on public.devices;
create policy "own devices read" on public.devices for select to authenticated
  using (owner = (select auth.uid()));
drop policy if exists "own devices update" on public.devices;
create policy "own devices update" on public.devices for update to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
drop policy if exists "own devices delete" on public.devices;
create policy "own devices delete" on public.devices for delete to authenticated
  using (owner = (select auth.uid()));

drop policy if exists "own readings read" on public.readings;
create policy "own readings read" on public.readings for select to authenticated
  using (exists (select 1 from public.devices d where d.id = device_id and d.owner = (select auth.uid())));

-- Luo laite ja palauta avain (näytetään vain kerran, tallennetaan vain tiiviste)
create or replace function public.tb_create_device(p_name text)
returns table (device_id uuid, device_key text)
language plpgsql security definer set search_path = '' as $$
declare k text; d uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  k := 'tbk_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.devices(owner, name, key_hash)
  values (auth.uid(), p_name, encode(extensions.digest(k, 'sha256'), 'hex'))
  returning id into d;
  return query select d, k;
end $$;

-- Agentti lähettää lukemat laiteavaimella (ei käyttäjän salasanaa). Max 1 lukema / 2 s, säilytys 3 vrk.
create or replace function public.tb_ingest(p_key text, p_data jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare d public.devices%rowtype;
begin
  if p_key is null or length(p_key) > 100 or pg_column_size(p_data) > 32000 then return false; end if;
  select * into d from public.devices where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex');
  if not found then return false; end if;
  if d.last_seen is not null and d.last_seen > now() - interval '2 seconds' then return false; end if;
  insert into public.readings(device_id, data) values (d.id, p_data);
  update public.devices set last_seen = now() where id = d.id;
  if random() < 0.02 then
    delete from public.readings where device_id = d.id and ts < now() - interval '3 days';
  end if;
  return true;
end $$;

-- Yhden anturin historia tiivistettynä aikalokeroihin (RLS pätee: security invoker)
create or replace function public.tb_history(p_device uuid, p_sensor text, p_minutes int, p_buckets int default 240)
returns table (t timestamptz, v real, vmax real)
language sql stable security invoker set search_path = '' as $$
  with src as (
    select r.ts, (s->>'value')::real as val
    from public.readings r, jsonb_array_elements(r.data->'sensors') s
    where r.device_id = p_device
      and r.ts > now() - make_interval(mins => least(greatest(p_minutes, 1), 4320))
      and s->>'id' = p_sensor
  )
  select date_bin(make_interval(secs => greatest(5, least(greatest(p_minutes, 1), 4320) * 60 / greatest(least(p_buckets, 600), 10))),
                  ts, timestamptz '2000-01-01') as t,
         avg(val)::real, max(val)::real
  from src group by 1 order by 1;
$$;

revoke all on function public.tb_create_device(text) from public, anon;
grant execute on function public.tb_create_device(text) to authenticated;
revoke all on function public.tb_ingest(text, jsonb) from public;
grant execute on function public.tb_ingest(text, jsonb) to anon, authenticated;
grant execute on function public.tb_history(uuid, text, int, int) to authenticated;
