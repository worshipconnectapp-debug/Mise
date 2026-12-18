-- Mise sync setup. Paste all of this into the Supabase SQL editor and press Run.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.kitchens (
  id text primary key,
  data jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.kitchens enable row level security;

create or replace function public.kitchen_key(code text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(upper(regexp_replace(code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
$$;

create or replace function public.kitchen_check(code text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if code is null or length(regexp_replace(code, '[^A-Za-z0-9]', '', 'g')) < 16 or length(code) > 64 then
    raise exception 'invalid sync code';
  end if;
end $$;

create or replace function public.kitchen_get(code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.kitchens;
begin
  perform public.kitchen_check(code);
  select * into r from public.kitchens where id = public.kitchen_key(code);
  if not found then return null; end if;
  return jsonb_build_object('version', r.version, 'data', r.data);
end $$;

create or replace function public.kitchen_put(code text, payload jsonb, base_version integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text; r public.kitchens;
begin
  perform public.kitchen_check(code);
  if payload is null or jsonb_typeof(payload) <> 'object' then raise exception 'invalid kitchen'; end if;
  if octet_length(payload::text) > 2000000 then raise exception 'kitchen too large'; end if;
  k := public.kitchen_key(code);
  select * into r from public.kitchens where id = k for update;
  if not found then
    insert into public.kitchens (id, data, version) values (k, payload, 1);
    return jsonb_build_object('ok', true, 'version', 1);
  end if;
  if r.version <> coalesce(base_version, -1) then
    return jsonb_build_object('ok', false, 'version', r.version, 'data', r.data);
  end if;
  update public.kitchens set data = payload, version = r.version + 1, updated_at = now() where id = k;
  return jsonb_build_object('ok', true, 'version', r.version + 1);
end $$;

create or replace function public.kitchen_delete(code text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.kitchen_check(code);
  delete from public.kitchens where id = public.kitchen_key(code);
  return found;
end $$;

grant execute on function public.kitchen_get(text), public.kitchen_put(text, jsonb, integer), public.kitchen_delete(text) to anon, authenticated;
