-- Plate Count: body-fat scale readings (Renpho -> Apple Health -> iPhone Shortcut -> here).
-- Run once in Supabase -> SQL Editor. Safe to re-run.
-- IMPORTANT: confirm the dashboard project ID is aeoqczhdhzlggivkgaob (the Tenfold project) before running.
--
-- The Shortcut can't sign in, so it sends a long random scale key instead. The key can only ADD a weight and
-- body-fat reading for its own account. It can't read anything. Only a hash of it is stored here.

create table if not exists public.plate_scale (
  user_id    uuid not null references auth.users(id) on delete cascade,
  day        date not null,
  weight_lb  numeric(5,1),
  bf         numeric(4,1),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
create table if not exists public.plate_scale_keys (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  key_hash   text not null unique,
  created_at timestamptz not null default now()
);

alter table public.plate_scale      enable row level security;
alter table public.plate_scale_keys enable row level security;   -- no policies: only the functions below touch it
revoke all on public.plate_scale, public.plate_scale_keys from anon, authenticated;
grant select on public.plate_scale to authenticated;

drop policy if exists "own scale" on public.plate_scale;
create policy "own scale" on public.plate_scale for select to authenticated using (auth.uid() = user_id);

-- Makes a new key for the signed-in person and returns it once. Any older key stops working.
create or replace function public.plate_scale_new_key() returns text
language plpgsql security definer set search_path = '' as $$
declare k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into public.plate_scale_keys (user_id, key_hash)
  values (auth.uid(), encode(sha256(convert_to(k, 'UTF8')), 'hex'))
  on conflict (user_id) do update set key_hash = excluded.key_hash, created_at = now();
  return k;
end $$;

-- Turns the key off. Readings already saved stay.
create or replace function public.plate_scale_off() returns void
language sql security definer set search_path = '' as $$
  delete from public.plate_scale_keys where user_id = auth.uid();
$$;

-- Called by the iPhone Shortcut. Takes text so "142.6 lb", "142,6" and "22.4%" all work.
-- Returns a plain sentence for the Shortcut to show.
create or replace function public.plate_scale_log(k text, weight text default null, body_fat text default null, day text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  u uuid; w numeric; b numeric; d date;
begin
  select s.user_id into u from public.plate_scale_keys s
   where s.key_hash = encode(sha256(convert_to(coalesce(trim(k), ''), 'UTF8')), 'hex');
  if u is null then return 'Tenfold did not recognize the scale key. Make a new one on the Progress tab.'; end if;

  w := substring(replace(coalesce(weight, ''), ',', '.') from '[0-9]+\.?[0-9]*')::numeric;
  b := substring(replace(coalesce(body_fat, ''), ',', '.') from '[0-9]+\.?[0-9]*')::numeric;
  if weight ~* 'kg' then w := w * 2.2046226; end if;
  if b > 0 and b < 1 then b := b * 100; end if;             -- Apple Health can give 0.224 for 22.4%
  if w is null and b is null then return 'No scale reading from today yet.'; end if;
  if w is not null and (w < 60 or w > 600) then return 'That weight looks wrong, so nothing was saved.'; end if;
  if b is not null and (b < 3 or b > 70) then return 'That body fat looks wrong, so nothing was saved.'; end if;

  if coalesce(trim(day), '') !~ '^\d{4}-\d{2}-\d{2}$' then return 'The date should look like 2027-01-31. Nothing was saved.'; end if;
  begin d := trim(day)::date; exception when others then return 'That date is not valid. Nothing was saved.'; end;
  if d > current_date + 1 or d < current_date - 60 then return 'That date is out of range. Nothing was saved.'; end if;

  -- updated_at only moves when the numbers change, so running the Shortcut twice changes nothing in the app.
  insert into public.plate_scale as t (user_id, day, weight_lb, bf) values (u, d, round(w, 1), round(b, 1))
  on conflict on constraint plate_scale_pkey do update
    set weight_lb = coalesce(excluded.weight_lb, t.weight_lb), bf = coalesce(excluded.bf, t.bf), updated_at = now()
    where (coalesce(excluded.weight_lb, t.weight_lb), coalesce(excluded.bf, t.bf)) is distinct from (t.weight_lb, t.bf);

  return 'Sent to Tenfold: ' || concat_ws(', ', round(w, 1) || ' lb', round(b, 1) || '% body fat') || '.';
end $$;

revoke all on function public.plate_scale_new_key() from public, anon;
revoke all on function public.plate_scale_off() from public, anon;
revoke all on function public.plate_scale_log(text, text, text, text) from public;
grant execute on function public.plate_scale_new_key() to authenticated;
grant execute on function public.plate_scale_off() to authenticated;
grant execute on function public.plate_scale_log(text, text, text, text) to anon, authenticated;
