-- Gift Master, phase 3: Secret Santa.
-- Run this once in the Supabase SQL editor, AFTER schema.sql, tracker.sql and wishlists.sql.
-- It is safe to run again. It only adds things whose names start with gm_santa (plus one
-- column on gm_gifts and one trigger); nothing existing is changed.
--
-- A Secret Santa lives at its own address, such as yoursite.com/2026-doggos, with its own
-- organizer passcode. People add themselves, the organizer draws names, and nobody, not even
-- the organizer, is shown who has whom: a match is only ever sent one person at a time.
--
-- What is new compared with the stand-alone Secret Santa app:
--   * A name can be connected to a person on this site with their PIN. From then on that
--     name's page (their match) opens only with that PIN.
--   * When names are drawn, each connected person gets a gift in their Giving list for the
--     person they drew, under the Secret Santa's own occasion and with its budget.
--   * A connected person's Secret Santa wish list is their regular wish list.
--   * Marking that gift ordered or bought turns on "I've got my gift".

-- ---------- tables ----------

create table if not exists public.gm_santas (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,48}$'),   -- the name in the web address
  title text not null check (char_length(title) between 1 and 80),
  budget text check (budget is null or char_length(budget) <= 40),
  exchange_date date,
  details text check (details is null or char_length(details) <= 300),
  admin_hash text not null,
  allow_join boolean not null default true,
  drawn_at timestamptz,
  occasion_id text references public.gm_occasions (id) on delete set null,   -- made the first time a tracker gift needs it
  created_at timestamptz not null default now()
);

create table if not exists public.gm_santa_people (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  santa_id text not null references public.gm_santas (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  gives_to text,                          -- the secret: who this person buys for
  exclude text[] not null default '{}',   -- people this person must not be matched with
  wish_note text check (wish_note is null or char_length(wish_note) <= 500),
  ready boolean not null default false,   -- "I've got my gift"
  person_id text references public.gl_people (id) on delete set null,   -- the person on this site, once connected
  sort int not null default 0
);
create index if not exists gm_santa_people_santa on public.gm_santa_people (santa_id);

create table if not exists public.gm_santa_wishes (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  person_id text not null references public.gm_santa_people (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  url text check (url is null or (url ~ '^https://' and char_length(url) <= 2000)),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);

-- A tracker gift made by a draw remembers which Secret Santa it came from.
alter table public.gm_gifts add column if not exists santa_id text references public.gm_santas (id) on delete set null;

alter table public.gm_santas enable row level security;
alter table public.gm_santa_people enable row level security;
alter table public.gm_santa_wishes enable row level security;
revoke all on public.gm_santas, public.gm_santa_people, public.gm_santa_wishes from anon, authenticated;

-- ---------- private helpers (not callable from the browser) ----------

create or replace function public.gm__santa_admin(p_santa text, p_pass text)
returns text language sql security definer set search_path = public, extensions as $$
  select coalesce((select gl__check('santa:' || id, p_pass, admin_hash) from gm_santas where id = p_santa), 'bad');
$$;

-- May this caller act as this name? A name nobody has connected is on the honor system.
-- A connected name needs that person's PIN, sent as {"pin": "..."}. Returns 'ok', 'bad',
-- 'pin' (a PIN is needed), 'locked' or 'unset'.
create or replace function public.gm__santa_me(p_santa text, p_person text, p_auth jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_owner text; v text;
begin
  select person_id into v_owner from gm_santa_people where id = p_person and santa_id = p_santa;
  if not found then return 'bad'; end if;
  if v_owner is null then return 'ok'; end if;
  if p_auth is null or p_auth->>'pin' is null then return 'pin'; end if;
  v := gm__auth(jsonb_build_object('person', v_owner, 'pin', p_auth->>'pin'));
  return v;
end $$;

-- The wishes one name's Secret Santa should see. For a connected person who owns a wish
-- list, that is their regular list; for everyone else, the wishes typed in here.
create or replace function public.gm__santa_wishes(p_person text)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare v_owner text; v_list text;
begin
  select person_id into v_owner from gm_santa_people where id = p_person;
  if v_owner is not null then
    select id into v_list from gl_lists where v_owner = any (owners) order by cardinality(owners), sort, name limit 1;
  end if;
  if v_list is not null then
    return jsonb_build_object('list_id', v_list, 'wishes', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'url', i.url, 'note', i.note, 'price', i.price,
               'image_url', i.image_url) order by i.sort, i.created_at)
      from gl_items i where i.list_id = v_list), '[]'::jsonb));
  end if;
  return jsonb_build_object('list_id', null, 'wishes', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'url', url, 'note', note) order by created_at)
    from gm_santa_wishes where person_id = p_person), '[]'::jsonb));
end $$;

-- Puts "a gift for the person you drew" into a connected giver's Giving list.
-- Does nothing for names nobody has connected, before the draw, or if it is already there.
create or replace function public.gm__santa_track(p_giver text)
returns void language plpgsql security definer set search_path = public as $$
declare
  g gm_santa_people; t gm_santa_people; s gm_santas;
  v_occ text; v_rec text; v_list text; v_amount numeric;
begin
  select * into g from gm_santa_people where id = p_giver;
  if g.person_id is null or g.gives_to is null then return; end if;
  select * into t from gm_santa_people where id = g.gives_to;
  select * into s from gm_santas where id = g.santa_id;
  if t.id is null or t.person_id is not distinct from g.person_id then return; end if;
  if exists (select 1 from gm_gifts where santa_id = s.id and g.person_id = any (givers)) then return; end if;

  -- The Secret Santa's own occasion, made the first time it is needed.
  v_occ := s.occasion_id;
  if v_occ is null then
    v_occ := 's-' || substr(md5(s.id), 1, 12);
    insert into gm_occasions (id, name, on_date) values (v_occ, left(s.title, 60), s.exchange_date)
    on conflict (id) do update set name = excluded.name, on_date = excluded.on_date;
    update gm_santas set occasion_id = v_occ where id = s.id;
  end if;

  -- The person they drew: the same row a wish-list claim would use, when there is one.
  if t.person_id is not null then
    select id into v_list from gl_lists where t.person_id = any (owners) order by cardinality(owners), sort, name limit 1;
    select id into v_rec from gm_recipients
    where g.person_id = any (givers) and t.person_id = any (hidden_from)
      and (list_id is not distinct from v_list or list_id is null) order by (list_id is null), created_at limit 1;
  else
    select id into v_rec from gm_recipients
    where g.person_id = any (givers) and lower(name) = lower(t.name)
    order by (list_id is null) desc, created_at limit 1;
  end if;
  if v_rec is null then
    v_rec := 'r-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
    insert into gm_recipients (id, name, givers, hidden_from, list_id)
    values (v_rec, t.name, array[g.person_id],
            case when t.person_id is null then '{}'::text[] else array[t.person_id] end, v_list);
  end if;

  -- "$40" or "about 40 dollars" becomes a budget of 40. Anything without a number is skipped.
  v_amount := nullif(substring(replace(coalesce(s.budget, ''), ',', '') from '[0-9]+(?:\.[0-9]{1,2})?'), '')::numeric;
  if v_amount is not null and v_amount < 100000 then
    insert into gm_budgets (recipient_id, occasion_id, amount) values (v_rec, v_occ, v_amount)
    on conflict (recipient_id, occasion_id) do nothing;
  end if;

  insert into gm_gifts (id, recipient_id, occasion_id, title, note, givers, status, santa_id)
  values ('g-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12), v_rec, v_occ,
          'Secret Santa gift for ' || t.name, left(s.title, 300), array[g.person_id], 'idea', s.id);
  insert into gm_status_log (gift_id, status)
  select id, 'idea' from gm_gifts where santa_id = s.id and g.person_id = any (givers);
end $$;

-- Takes a draw's gifts back out of people's Giving lists. One that is still an idea or
-- "to buy" goes; anything later stays, because money may be spent, and is just unlinked.
create or replace function public.gm__santa_untrack(p_santa text, p_person text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from gm_gifts where santa_id = p_santa and status in ('idea', 'to_buy')
    and (p_person is null or p_person = any (givers));
  update gm_gifts set santa_id = null where santa_id = p_santa and (p_person is null or p_person = any (givers));
end $$;

-- Ordering or buying the tracked gift turns on "I've got my gift".
create or replace function public.gm__santa_gift_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.santa_id is not null and new.status in ('ordered', 'shipped', 'delivered', 'bought', 'wrapped', 'given') then
    update gm_santa_people set ready = true
    where santa_id = new.santa_id and person_id = any (new.givers) and not ready;
  end if;
  return null;
end $$;
drop trigger if exists gm_santa_gift_status on public.gm_gifts;
create trigger gm_santa_gift_status after update of status on public.gm_gifts
  for each row execute function public.gm__santa_gift_status();

-- ---------- functions the app calls ----------

-- Starts a new Secret Santa. Returns 'ok', 'taken' (that address is in use), 'invalid' or 'full'.
create or replace function public.gm_santa_create(p_santa text, p_title text, p_pass text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_santa is null or p_santa !~ '^[a-z0-9][a-z0-9-]{1,48}$' or p_santa in ('api', 'docs', 'new', 'admin', 'santa')
     or btrim(coalesce(p_title, '')) = '' or char_length(btrim(p_title)) > 80
     or p_pass is null or char_length(p_pass) < 4 or char_length(p_pass) > 72 then
    return 'invalid';
  end if;
  if (select count(*) from gm_santas) >= 500 then return 'full'; end if;
  insert into gm_santas (id, title, admin_hash) values (p_santa, btrim(p_title), crypt(p_pass, gen_salt('bf')))
  on conflict (id) do nothing;
  if found then return 'ok'; end if;
  return 'taken';
end $$;

-- What everyone may see: the details and who is taking part. No matches, no wishes.
-- "linked" says a name is connected to a PIN; it does not say whose. Null when there is
-- no Secret Santa at that address.
create or replace function public.gm_santa_state(p_santa text)
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'settings', jsonb_build_object('title', s.title, 'budget', s.budget, 'exchange_date', s.exchange_date,
                  'details', s.details, 'drawn', s.drawn_at is not null, 'allow_join', s.allow_join),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'ready', ready,
                  'linked', person_id is not null) order by sort, name)
                from gm_santa_people where santa_id = s.id), '[]'::jsonb),
    'site_people', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'has_pin', pin_hash is not null)
                     order by sort, name) from gl_people), '[]'::jsonb))
  from gm_santas s where s.id = p_santa;
$$;

-- A person adds themselves, as long as names haven't been drawn and the organizer allows it.
-- Returns 'ok', 'closed', 'drawn', 'taken', 'full' or 'invalid'.
create or replace function public.gm_santa_join(p_santa text, p_id text, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v gm_santas; v_name text := left(btrim(coalesce(p_name, '')), 40);
begin
  select * into v from gm_santas where id = p_santa;
  if v.id is null or v_name = '' then return 'invalid'; end if;
  if v.drawn_at is not null then return 'drawn'; end if;
  if not v.allow_join then return 'closed'; end if;
  if (select count(*) from gm_santa_people where santa_id = p_santa) >= 30 then return 'full'; end if;
  if exists (select 1 from gm_santa_people where santa_id = p_santa and lower(name) = lower(v_name)) then return 'taken'; end if;
  insert into gm_santa_people (id, santa_id, name, sort)
  values (p_id, p_santa, v_name, coalesce((select max(sort) + 1 from gm_santa_people where santa_id = p_santa), 0));
  return 'ok';
exception when others then return 'invalid';
end $$;

-- Opens one name's page: their own wishes and, once names are drawn, the person they are
-- buying for with that person's wishes. A connected name needs its PIN ({"status": "pin"}).
create or replace function public.gm_santa_open(p_santa text, p_person text, p_auth jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__santa_me(p_santa, p_person, p_auth); v_me gm_santa_people; v_to gm_santa_people; v_mine jsonb;
begin
  if v <> 'ok' then return jsonb_build_object('status', v); end if;
  select * into v_me from gm_santa_people where id = p_person;
  select * into v_to from gm_santa_people where id = v_me.gives_to and santa_id = p_santa;
  v_mine := gm__santa_wishes(p_person);
  return jsonb_build_object('status', 'ok',
    'me', jsonb_build_object('wish_note', v_me.wish_note, 'ready', v_me.ready, 'linked', v_me.person_id,
            'list_id', v_mine->'list_id', 'wishes', v_mine->'wishes',
            'tracked', exists (select 1 from gm_gifts where santa_id = p_santa and v_me.person_id = any (givers))),
    'match', case when v_to.id is null then null else
      jsonb_build_object('id', v_to.id, 'name', v_to.name, 'wish_note', v_to.wish_note,
        'list_id', gm__santa_wishes(v_to.id)->'list_id', 'wishes', gm__santa_wishes(v_to.id)->'wishes') end);
end $$;

create or replace function public.gm_santa_me_save(p_santa text, p_person text, p_auth jsonb, p_note text, p_ready boolean)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__santa_me(p_santa, p_person, p_auth);
begin
  if v <> 'ok' then return v; end if;
  update gm_santa_people set wish_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), ready = coalesce(p_ready, ready)
  where id = p_person and santa_id = p_santa;
  return 'ok';
end $$;

create or replace function public.gm_santa_wish_save(p_santa text, p_person text, p_auth jsonb, p_wish jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__santa_me(p_santa, p_person, p_auth); v_id text := p_wish->>'id'; v_owner text;
begin
  if v <> 'ok' then return v; end if;
  select person_id into v_owner from gm_santa_wishes where id = v_id;
  if v_owner is not null and v_owner <> p_person then return 'bad'; end if;
  if v_owner is null and (select count(*) from gm_santa_wishes where person_id = p_person) >= 20 then return 'full'; end if;
  insert into gm_santa_wishes (id, person_id, title, url, note)
  values (v_id, p_person, btrim(p_wish->>'title'), nullif(btrim(p_wish->>'url'), ''), nullif(btrim(p_wish->>'note'), ''))
  on conflict (id) do update set title = excluded.title, url = excluded.url, note = excluded.note;
  return 'ok';
exception when others then return 'invalid';
end $$;

create or replace function public.gm_santa_wish_delete(p_santa text, p_person text, p_auth jsonb, p_id text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__santa_me(p_santa, p_person, p_auth);
begin
  if v <> 'ok' then return v; end if;
  delete from gm_santa_wishes where id = p_id and person_id = p_person;
  return 'ok';
end $$;

-- Connects a name to the person in p_auth (their PIN is checked), or disconnects it when
-- p_link is false. A person can hold one name per Secret Santa. Returns 'ok', 'taken'
-- (that name, or that person, is already connected), or a PIN status.
create or replace function public.gm_santa_link(p_santa text, p_person text, p_auth jsonb, p_link boolean)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person'; v_owner text;
begin
  if v <> 'ok' then return v; end if;
  select person_id into v_owner from gm_santa_people where id = p_person and santa_id = p_santa;
  if not found then return 'bad'; end if;
  if not coalesce(p_link, true) then
    if v_owner is distinct from me then return 'bad'; end if;
    perform gm__santa_untrack(p_santa, me);
    update gm_santa_people set person_id = null where id = p_person;
    return 'ok';
  end if;
  if v_owner = me then return 'ok'; end if;
  if v_owner is not null
     or exists (select 1 from gm_santa_people where santa_id = p_santa and person_id = me) then return 'taken'; end if;
  update gm_santa_people set person_id = me where id = p_person;
  perform gm__santa_track(p_person);
  -- Whoever drew this name now has someone to hide the gift from.
  update gm_recipients r set hidden_from = array[me]
  from gm_gifts g where g.recipient_id = r.id and g.santa_id = p_santa and r.hidden_from = '{}' and r.list_id is null
    and me <> all (r.givers)
    and exists (select 1 from gm_santa_people x where x.santa_id = p_santa and x.gives_to = p_person and x.person_id = any (g.givers));
  return 'ok';
end $$;

-- Checks the passcode and returns what only the organizer needs: the "can't be matched" rules.
create or replace function public.gm_santa_admin_get(p_santa text, p_pass text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__santa_admin(p_santa, p_pass);
begin
  if v <> 'ok' then return jsonb_build_object('status', v); end if;
  return jsonb_build_object('status', 'ok', 'people',
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'exclude', to_jsonb(exclude)) order by sort, name)
              from gm_santa_people where santa_id = p_santa), '[]'::jsonb));
end $$;

-- Saves the details and the people. Once names are drawn, people can be renamed but not
-- added, removed or given new rules: reset the draw first.
create or replace function public.gm_santa_admin_save(p_santa text, p_pass text, p_cfg jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v text := gm__santa_admin(p_santa, p_pass);
  v_new text := p_cfg->>'new_pass';
  v_people jsonb := coalesce(p_cfg->'people', '[]');
  v_drawn boolean;
begin
  if v <> 'ok' then return v; end if;
  if jsonb_array_length(v_people) > 30 then return 'full'; end if;
  if v_new is not null and (char_length(v_new) < 4 or char_length(v_new) > 72) then return 'invalid'; end if;
  select drawn_at is not null into v_drawn from gm_santas where id = p_santa;

  if v_drawn and (
       exists (select 1 from gm_santa_people where santa_id = p_santa and id not in (select x->>'id' from jsonb_array_elements(v_people) x))
    or exists (select 1 from jsonb_array_elements(v_people) x where x->>'id' not in (select id from gm_santa_people where santa_id = p_santa))) then
    return 'drawn';
  end if;

  update gm_santas set
    title = left(coalesce(nullif(btrim(p_cfg->>'title'), ''), title), 80),
    budget = nullif(left(btrim(coalesce(p_cfg->>'budget', '')), 40), ''),
    exchange_date = nullif(p_cfg->>'exchange_date', '')::date,
    details = nullif(left(btrim(coalesce(p_cfg->>'details', '')), 300), ''),
    allow_join = coalesce((p_cfg->>'allow_join')::boolean, allow_join),
    admin_hash = case when v_new is null then admin_hash else crypt(v_new, gen_salt('bf')) end
  where id = p_santa;
  update gm_occasions o set name = left(s.title, 60), on_date = s.exchange_date
  from gm_santas s where s.id = p_santa and o.id = s.occasion_id;

  if v_drawn then
    update gm_santa_people p set name = left(btrim(x->>'name'), 40)
    from jsonb_array_elements(v_people) x where p.id = x->>'id' and p.santa_id = p_santa;
    return 'ok';
  end if;

  delete from gm_santa_people where santa_id = p_santa and id not in (select x->>'id' from jsonb_array_elements(v_people) x);
  insert into gm_santa_people (id, santa_id, name, sort, exclude)
    select x->>'id', p_santa, left(btrim(x->>'name'), 40), (ord - 1)::int,
           coalesce((select array_agg(e) from jsonb_array_elements_text(coalesce(x->'exclude', '[]')) e
                     where e <> x->>'id' and e in (select y->>'id' from jsonb_array_elements(v_people) y)), '{}')
    from jsonb_array_elements(v_people) with ordinality as t(x, ord)
  on conflict (id) do update set name = excluded.name, sort = excluded.sort, exclude = excluded.exclude
    where gm_santa_people.santa_id = p_santa;
  return 'ok';
exception when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then return 'invalid';
end $$;

-- Draws names: everyone gives to exactly one other person, never themselves and never
-- someone on their "can't be matched" list. Returns 'impossible' if the rules allow no draw.
create or replace function public.gm_santa_admin_draw(p_santa text, p_pass text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v text := gm__santa_admin(p_santa, p_pass);
  v_from text[]; v_to text[]; v_n int; v_ok boolean;
begin
  if v <> 'ok' then return v; end if;
  if (select drawn_at is not null from gm_santas where id = p_santa) then return 'drawn'; end if;
  select array_agg(id order by id), count(*) into v_from, v_n from gm_santa_people where santa_id = p_santa;
  if v_n < 3 then return 'invalid'; end if;
  for attempt in 1..2000 loop
    select array_agg(id order by random()) into v_to from gm_santa_people where santa_id = p_santa;
    v_ok := true;
    for i in 1..v_n loop
      if v_from[i] = v_to[i]
         or v_to[i] = any ((select exclude from gm_santa_people where id = v_from[i])::text[]) then
        v_ok := false; exit;
      end if;
    end loop;
    if v_ok then
      update gm_santa_people p set gives_to = t.b, ready = false
      from unnest(v_from, v_to) as t(a, b) where p.id = t.a;
      update gm_santas set drawn_at = now() where id = p_santa;
      perform gm__santa_track(id) from gm_santa_people where santa_id = p_santa and person_id is not null;
      return 'ok';
    end if;
  end loop;
  return 'impossible';
end $$;

create or replace function public.gm_santa_admin_reset(p_santa text, p_pass text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__santa_admin(p_santa, p_pass);
begin
  if v <> 'ok' then return v; end if;
  perform gm__santa_untrack(p_santa, null);
  update gm_santa_people set gives_to = null, ready = false where santa_id = p_santa;
  update gm_santas set drawn_at = null where id = p_santa;
  return 'ok';
end $$;

-- The Secret Santas the caller is connected to, for their home screen.
create or replace function public.gm_santa_mine(p_auth jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person';
begin
  if v <> 'ok' then return jsonb_build_object('status', v); end if;
  return jsonb_build_object('status', 'ok', 'santas', coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'exchange_date', s.exchange_date,
             'budget', s.budget, 'drawn', s.drawn_at is not null, 'ready', p.ready) order by s.exchange_date nulls last, s.created_at)
    from gm_santa_people p join gm_santas s on s.id = p.santa_id where p.person_id = me), '[]'::jsonb));
end $$;

revoke all on function
  public.gm__santa_admin(text, text), public.gm__santa_me(text, text, jsonb), public.gm__santa_wishes(text),
  public.gm__santa_track(text), public.gm__santa_untrack(text, text), public.gm__santa_gift_status(),
  public.gm_santa_create(text, text, text), public.gm_santa_state(text), public.gm_santa_join(text, text, text),
  public.gm_santa_open(text, text, jsonb), public.gm_santa_me_save(text, text, jsonb, text, boolean),
  public.gm_santa_wish_save(text, text, jsonb, jsonb), public.gm_santa_wish_delete(text, text, jsonb, text),
  public.gm_santa_link(text, text, jsonb, boolean), public.gm_santa_admin_get(text, text),
  public.gm_santa_admin_save(text, text, jsonb), public.gm_santa_admin_draw(text, text),
  public.gm_santa_admin_reset(text, text), public.gm_santa_mine(jsonb)
from public, anon, authenticated;

grant execute on function
  public.gm_santa_create(text, text, text), public.gm_santa_state(text), public.gm_santa_join(text, text, text),
  public.gm_santa_open(text, text, jsonb), public.gm_santa_me_save(text, text, jsonb, text, boolean),
  public.gm_santa_wish_save(text, text, jsonb, jsonb), public.gm_santa_wish_delete(text, text, jsonb, text),
  public.gm_santa_link(text, text, jsonb, boolean), public.gm_santa_admin_get(text, text),
  public.gm_santa_admin_save(text, text, jsonb), public.gm_santa_admin_draw(text, text),
  public.gm_santa_admin_reset(text, text), public.gm_santa_mine(jsonb)
to anon, authenticated;
