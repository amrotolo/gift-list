-- Gift Master, phase 5: the free version and the one-time unlock.
-- Run this once in the Supabase SQL editor, after schema.sql. It is safe to run again.
-- It adds one table, one trigger and two functions; no existing rows change.
--
-- A site is either:
--   'unlimited'  the default. Nothing is limited. A site that never runs this file, or runs
--                it and changes nothing, stays exactly as it was.
--   'free'       each wish list holds up to 5 things until the site is unlocked, once.
--
-- To put a site on the free version, run this in the SQL editor:
--     update public.gm_plan set mode = 'free';
-- To take the limit off by hand (no payment involved):
--     update public.gm_plan set mode = 'unlimited';
--
-- The limit is enforced here, in the database, so it can't be skipped from the browser.
-- Unlocking can only be done by the server (the payment webhook, using the service-role
-- key); the page itself has no way to call it.

create table if not exists public.gm_plan (
  id int primary key default 1 check (id = 1),
  mode text not null default 'unlimited' check (mode in ('unlimited', 'free')),
  item_limit int not null default 5 check (item_limit between 1 and 100),
  unlocked_at timestamptz,
  unlock_ref text            -- the payment's reference, for your own records
);
insert into public.gm_plan (id) values (1) on conflict do nothing;

alter table public.gm_plan enable row level security;
revoke all on public.gm_plan from anon, authenticated;

-- Stops a new item going onto a full list on a free site that hasn't been unlocked.
-- Items already there are never touched, and editing them always works.
create or replace function public.gm__plan_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare p gm_plan;
begin
  -- Saving an item that already exists arrives here too (as an insert that turns into an update).
  if exists (select 1 from gl_items where id = new.id) then return new; end if;
  select * into p from gm_plan where id = 1;
  if p.mode = 'free' and p.unlocked_at is null
     and (select count(*) from gl_items where list_id = new.list_id) >= p.item_limit then
    raise exception 'This list is full on the free version.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists gm_plan_limit on public.gl_items;
create trigger gm_plan_limit before insert on public.gl_items
  for each row execute function public.gm__plan_limit();

-- What the page needs to know. limit is null when nothing is limited.
create or replace function public.gm_plan_get()
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object('mode', mode, 'unlocked', unlocked_at is not null,
           'limit', case when mode = 'free' and unlocked_at is null then item_limit end)
  from gm_plan where id = 1;
$$;

-- Unlocks the site for good. Only the server may call this.
create or replace function public.gm_plan_unlock(p_ref text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update gm_plan set unlocked_at = coalesce(unlocked_at, now()), unlock_ref = coalesce(unlock_ref, left(p_ref, 200)) where id = 1;
  return 'ok';
end $$;

revoke all on function public.gm__plan_limit(), public.gm_plan_get(), public.gm_plan_unlock(text) from public, anon, authenticated;
grant execute on function public.gm_plan_get() to anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.gm_plan_unlock(text) to service_role;
  end if;
end $$;
