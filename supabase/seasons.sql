-- Gift Master, phase 4: seasons.
-- Run this once in the Supabase SQL editor, AFTER schema.sql, tracker.sql and wishlists.sql
-- (and after santa.sql, if you use Secret Santa). It is safe to run again. It adds two
-- optional columns to gl_people, one table and two functions; no existing rows change.
--
-- What it is for:
--   * Birthdays, as a month and a day only, never a year. Optional, and set by the person
--     themselves with their PIN. They drive the countdowns on the home screen.
--   * A small feed of what has happened lately: "3 things added to Cassie's list",
--     "Names drawn for 2026 Doggos". Purchases are never written to the feed, so there is
--     nothing in it that could spoil a surprise.

alter table public.gl_people add column if not exists birthday_month int check (birthday_month between 1 and 12);
alter table public.gl_people add column if not exists birthday_day int check (birthday_day between 1 and 31);

create table if not exists public.gm_feed (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('list_added', 'santa_drawn')),
  list_id text references public.gl_lists (id) on delete cascade,
  title text,                                  -- the Secret Santa's name, for 'santa_drawn'
  santa_id text,
  n int not null default 1,                    -- how many things were added that day
  day date not null default current_date,
  at timestamptz not null default now()
);
-- One "things added" line per list per day; more additions that day just raise the count.
create unique index if not exists gm_feed_list_day on public.gm_feed (list_id, day) where kind = 'list_added';

alter table public.gm_feed enable row level security;
revoke all on public.gm_feed from anon, authenticated;

-- ---------- triggers that write the feed ----------

create or replace function public.gm__feed_item()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from gm_feed where at < now() - interval '90 days';
  insert into gm_feed (kind, list_id) values ('list_added', new.list_id)
  on conflict (list_id, day) where kind = 'list_added' do update set n = gm_feed.n + 1, at = now();
  return null;
end $$;
drop trigger if exists gm_feed_item on public.gl_items;
create trigger gm_feed_item after insert on public.gl_items
  for each row execute function public.gm__feed_item();

create or replace function public.gm__feed_santa()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.drawn_at is null and new.drawn_at is not null then
    insert into gm_feed (kind, title, santa_id) values ('santa_drawn', new.title, new.id);
  end if;
  return null;
end $$;
-- Only when Secret Santa (santa.sql) is installed. Run this file again after adding it.
do $$ begin
  if to_regclass('public.gm_santas') is not null then
    drop trigger if exists gm_feed_santa on public.gm_santas;
    create trigger gm_feed_santa after update of drawn_at on public.gm_santas
      for each row execute function public.gm__feed_santa();
  end if;
end $$;

-- ---------- functions the app calls ----------

-- What the home screen needs that isn't secret: birthdays and the feed. Gifts, budgets and
-- deliveries come from gm_get, which needs a PIN.
create or replace function public.gm_home()
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'birthdays', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
                     'month', p.birthday_month, 'day', p.birthday_day,
                     'list_id', (select l.id from gl_lists l where p.id = any (l.owners)
                                 order by cardinality(l.owners), l.sort, l.name limit 1)) order by p.sort, p.name)
                   from gl_people p where p.birthday_month is not null and p.birthday_day is not null), '[]'::jsonb),
    'feed', coalesce((select jsonb_agg(x.row order by x.at desc) from (
                select f.at, jsonb_build_object('kind', f.kind, 'at', f.at, 'n', f.n, 'list_id', f.list_id,
                         'list', l.name, 'title', f.title, 'santa_id', f.santa_id) as row
                from gm_feed f left join gl_lists l on l.id = f.list_id
                where f.at > now() - interval '30 days' order by f.at desc limit 15) x), '[]'::jsonb));
$$;

-- Sets or clears the caller's own birthday. Month and day only. Pass nulls to clear it.
create or replace function public.gm_birthday_set(p_auth jsonb, p_month int, p_day int)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth);
begin
  if v <> 'ok' then return v; end if;
  if (p_month is null) <> (p_day is null) then return 'invalid'; end if;
  if p_month is not null and (p_month not between 1 and 12 or p_day < 1
     or p_day > (array[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[p_month]) then return 'invalid'; end if;
  update gl_people set birthday_month = p_month, birthday_day = p_day where id = p_auth->>'person';
  return 'ok';
end $$;

revoke all on function public.gm__feed_item(), public.gm__feed_santa(), public.gm_home(),
  public.gm_birthday_set(jsonb, int, int) from public, anon, authenticated;
grant execute on function public.gm_home(), public.gm_birthday_set(jsonb, int, int) to anon, authenticated;
