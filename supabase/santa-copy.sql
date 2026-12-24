-- Gift Master: one-time copy of the stand-alone Secret Santa app's data.
-- Run this once in the Supabase SQL editor, AFTER santa.sql, and only if this database
-- also holds the old Secret Santa tables (their names start with ss_).
--
-- It copies every Secret Santa, with its people, draw, rules and wishes, into the gm_santa
-- tables, at the same link names and with the same organizer passcodes. The old ss_ tables
-- are only read, never changed, so the old site keeps working and you can go back to it.
--
-- It is safe to run again: anything already copied is left exactly as it is, so changes made
-- in Gift Master since the first copy are never overwritten. A group or a name that already
-- exists in Gift Master under the same id is skipped.

do $$
declare n_events int := 0; n_people int := 0; n_wishes int := 0;
begin
  if to_regclass('public.ss_events') is null then
    raise notice 'No ss_ tables here, so there is nothing to copy.';
    return;
  end if;

  with done as (
    insert into public.gm_santas (id, title, budget, exchange_date, details, admin_hash, allow_join, drawn_at, created_at)
    select id, title, budget, exchange_date, details, admin_hash, allow_join, drawn_at, created_at
    from public.ss_events where id <> 'santa'
    on conflict (id) do nothing returning 1)
  select count(*) into n_events from done;

  with done as (
    insert into public.gm_santa_people (id, santa_id, name, gives_to, exclude, wish_note, ready, sort)
    select p.id, p.event_id, p.name, p.gives_to, p.exclude, p.wish_note, p.ready, p.sort
    from public.ss_people p where p.event_id in (select id from public.gm_santas)
    on conflict (id) do nothing returning 1)
  select count(*) into n_people from done;

  with done as (
    insert into public.gm_santa_wishes (id, person_id, title, url, note, created_at)
    select w.id, w.person_id, w.title, w.url, w.note, w.created_at
    from public.ss_wishes w
    where exists (select 1 from public.gm_santa_people g join public.ss_people s on s.id = g.id
                  where g.id = w.person_id and g.santa_id = s.event_id)
    on conflict (id) do nothing returning 1)
  select count(*) into n_wishes from done;

  raise notice 'Copied % Secret Santas, % people and % wishes.', n_events, n_people, n_wishes;
end $$;
