-- Gift Master, phase 1: the giving tracker.
-- Run this once in the Supabase SQL editor, AFTER schema.sql. It is safe to run again.
--
-- It only adds things. The new tables start with gm_ and sit next to the gl_ tables.
-- The one thing it attaches to an existing table is a trigger on gl_claims, so that
-- undoing a claim on a wish list tidies up the matching gift in the tracker.
--
-- How access works: like the gl_ tables, the gm_ tables are locked (row level security
-- on, no grants). The browser can only call the gm_* functions below. Every one of them
-- checks the caller's PIN, and a gift is only ever sent to the people giving it. The
-- person a gift is for can't read it, even with their own PIN.

-- ---------- tables ----------

create table if not exists public.gm_occasions (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 60),
  on_date date,
  created_at timestamptz not null default now()
);

-- A place is a label you choose ("NYC apartment", "Mom's house"), never a street address.
create table if not exists public.gm_places (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);

-- Someone you give to. They don't need to be a person on this site (Uncle Bob).
--   givers:      the people who buy for them, and so the only people who can see this row
--   hidden_from: the people this row is about, who must never be among the givers
--   list_id:     set when the row was made by claiming from that wish list
create table if not exists public.gm_recipients (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 60),
  givers text[] not null check (cardinality(givers) >= 1),
  hidden_from text[] not null default '{}',
  list_id text references public.gl_lists (id) on delete set null,
  created_at timestamptz not null default now(),
  check (not (givers && hidden_from))
);

create table if not exists public.gm_budgets (
  recipient_id text not null references public.gm_recipients (id) on delete cascade,
  occasion_id text not null references public.gm_occasions (id) on delete cascade,
  amount numeric(10,2) not null check (amount >= 0),
  primary key (recipient_id, occasion_id)
);

create table if not exists public.gm_gifts (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  recipient_id text not null references public.gm_recipients (id),
  occasion_id text not null references public.gm_occasions (id),
  title text not null check (char_length(title) between 1 and 200),
  url text check (url is null or (url ~ '^https://' and char_length(url) <= 2000)),
  image_url text check (
    image_url is null
    or (image_url ~ '^https://' and char_length(image_url) <= 2000)
    or (image_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' and char_length(image_url) <= 60000)),
  price numeric(10,2) check (price is null or price >= 0),
  note text check (note is null or char_length(note) <= 300),
  givers text[] not null check (cardinality(givers) >= 1),
  status text not null default 'to_buy' check (status in
    ('idea', 'to_buy', 'ordered', 'shipped', 'delivered', 'bought', 'wrapped', 'given', 'returned', 'cancelled')),
  place_id text references public.gm_places (id) on delete set null,   -- where it is, or where it's being sent
  size text check (size is null or size in ('small', 'medium', 'large', 'xl', 'bag')),
  no_wrap boolean not null default false,                              -- gift cards, experiences
  list_item_id text,                                                   -- the wish-list item this gift was claimed from
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists gm_gifts_list_item on public.gm_gifts (list_item_id) where list_item_id is not null;
create index if not exists gm_gifts_recipient on public.gm_gifts (recipient_id);

-- One row per status change, so the app can show "ordered Dec 11, delivered Dec 18".
create table if not exists public.gm_status_log (
  gift_id text not null references public.gm_gifts (id) on delete cascade,
  status text not null,
  at timestamptz not null default now()
);
create index if not exists gm_status_log_gift on public.gm_status_log (gift_id);

alter table public.gm_occasions enable row level security;
alter table public.gm_places enable row level security;
alter table public.gm_recipients enable row level security;
alter table public.gm_budgets enable row level security;
alter table public.gm_gifts enable row level security;
alter table public.gm_status_log enable row level security;
revoke all on public.gm_occasions, public.gm_places, public.gm_recipients, public.gm_budgets,
  public.gm_gifts, public.gm_status_log from anon, authenticated;

-- Start with one occasion: this season's Christmas (still "this season" through January).
insert into public.gm_occasions (id, name, on_date)
select 'christmas-' || y, 'Christmas ' || y, make_date(y, 12, 25)
from (select extract(year from current_date - 31)::int as y) t
where not exists (select 1 from public.gm_occasions);

-- ---------- private helpers (not callable from the browser) ----------

-- Checks {"person": "...", "pin": "..."}. Returns 'ok', 'bad', 'unset' or 'locked'.
-- The admin passcode deliberately does NOT open anyone's tracker.
create or replace function public.gm__auth(p_auth jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_person text := p_auth->>'person';
begin
  if v_person is null or not exists (select 1 from gl_people where id = v_person) then return 'bad'; end if;
  return gl__check('pin:' || v_person, p_auth->>'pin', (select pin_hash from gl_people where id = v_person));
end $$;

-- p_me plus the people in p_list (a JSON array of ids), keeping only real people and
-- leaving out anyone in p_hidden.
create or replace function public.gm__givers(p_me text, p_list jsonb, p_hidden text[])
returns text[] language sql security definer set search_path = public stable as $$
  select coalesce(array_agg(distinct x order by x), '{}')
  from (select p_me as x
        union all
        select jsonb_array_elements_text(case when jsonb_typeof(p_list) = 'array' then p_list else '[]'::jsonb end)) t
  where x in (select id from gl_people) and x <> all (coalesce(p_hidden, '{}'));
$$;

-- When a claim is removed from a wish list, tidy up the gift it created.
-- Still "to buy": the gift goes too. Anything later (money may be spent), or the wish
-- itself was deleted by its owner: the gift stays in the tracker, just no longer linked.
create or replace function public.gm__claim_removed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from gl_items where id = old.item_id) then
    delete from gm_gifts where list_item_id = old.item_id and status in ('idea', 'to_buy');
  end if;
  update gm_gifts set list_item_id = null where list_item_id = old.item_id;
  return old;
end $$;

drop trigger if exists gm_claim_removed on public.gl_claims;
create trigger gm_claim_removed after delete on public.gl_claims
  for each row execute function public.gm__claim_removed();

-- ---------- functions the app calls ----------

-- Everything the caller is allowed to see: occasions, places, the people they buy for
-- (with budgets) and the gifts they are giving. Returns {"status": "..."} on a bad PIN.
create or replace function public.gm_get(p_auth jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person';
begin
  if v <> 'ok' then return jsonb_build_object('status', v); end if;
  return jsonb_build_object(
    'status', 'ok',
    'occasions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'on_date', on_date)
                   order by on_date nulls last, created_at) from gm_occasions), '[]'::jsonb),
    'places', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at)
                from gm_places), '[]'::jsonb),
    'recipients', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name,
                    'givers', to_jsonb(r.givers), 'hidden_from', to_jsonb(r.hidden_from), 'list_id', r.list_id,
                    'budgets', coalesce((select jsonb_object_agg(b.occasion_id, b.amount)
                                         from gm_budgets b where b.recipient_id = r.id), '{}'::jsonb))
                    order by r.created_at)
                  from gm_recipients r
                  where me = any (r.givers) and me <> all (r.hidden_from)), '[]'::jsonb),
    'gifts', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'recipient_id', g.recipient_id,
                 'occasion_id', g.occasion_id, 'title', g.title, 'url', g.url, 'image_url', g.image_url,
                 'price', g.price, 'note', g.note, 'givers', to_jsonb(g.givers), 'status', g.status,
                 'place_id', g.place_id, 'size', g.size, 'no_wrap', g.no_wrap, 'list_item_id', g.list_item_id,
                 'santa_id', to_jsonb(g)->>'santa_id',   -- set by santa.sql, when that has been run
                 'log', coalesce((select jsonb_agg(jsonb_build_object('status', s.status, 'at', s.at) order by s.at)
                                  from gm_status_log s where s.gift_id = g.id), '[]'::jsonb))
                 order by g.created_at)
               from gm_gifts g join gm_recipients r on r.id = g.recipient_id
               where me = any (g.givers) and me <> all (r.hidden_from)), '[]'::jsonb));
end $$;

-- Adds or changes a gift. The caller is always one of its givers.
create or replace function public.gm_gift_save(p_auth jsonb, p_gift jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v text := gm__auth(p_auth); me text := p_auth->>'person';
  v_id text := p_gift->>'id';
  r gm_recipients; old gm_gifts;
  v_givers text[]; v_status text;
begin
  if v <> 'ok' then return v; end if;
  select * into r from gm_recipients where id = p_gift->>'recipient_id';
  if not found or me <> all (r.givers) or me = any (r.hidden_from) then return 'invalid'; end if;
  select * into old from gm_gifts where id = v_id;
  if old.id is not null then
    if me <> all (old.givers) then return 'bad'; end if;
    -- A gift claimed from a wish list stays with the person whose list it came from.
    if old.list_item_id is not null and old.recipient_id <> r.id then return 'invalid'; end if;
  elsif (select count(*) from gm_gifts) >= 1000 then return 'full';
  end if;
  v_givers := gm__givers(me, p_gift->'givers', r.hidden_from);
  v_status := coalesce(nullif(p_gift->>'status', ''), old.status, 'to_buy');

  insert into gm_gifts (id, recipient_id, occasion_id, title, url, image_url, price, note, givers, status,
                        place_id, size, no_wrap)
  values (v_id, r.id, p_gift->>'occasion_id', btrim(p_gift->>'title'), nullif(btrim(p_gift->>'url'), ''),
          nullif(btrim(p_gift->>'image_url'), ''), (p_gift->>'price')::numeric, nullif(btrim(p_gift->>'note'), ''),
          v_givers, v_status, nullif(p_gift->>'place_id', ''), nullif(p_gift->>'size', ''),
          coalesce((p_gift->>'no_wrap')::boolean, false))
  on conflict (id) do update set recipient_id = excluded.recipient_id, occasion_id = excluded.occasion_id,
    title = excluded.title, url = excluded.url, image_url = excluded.image_url, price = excluded.price,
    note = excluded.note, givers = excluded.givers, status = excluded.status, place_id = excluded.place_id,
    size = excluded.size, no_wrap = excluded.no_wrap, updated_at = now();

  if old.id is null or old.status <> v_status then
    insert into gm_status_log (gift_id, status) values (v_id, v_status);
  end if;
  -- Everyone giving a gift can see the person it's for.
  update gm_recipients set givers = (select array_agg(distinct x order by x) from unnest(givers || v_givers) x)
  where id = r.id;
  -- A gift that's off frees up the wish it was claimed from.
  if v_status in ('cancelled', 'returned') and old.list_item_id is not null then
    delete from gl_claims where item_id = old.list_item_id;
  end if;
  return 'ok';
exception when others then return 'invalid';
end $$;

-- Moves a gift to a new status, optionally noting where it is ("delivered to Mom's house").
create or replace function public.gm_gift_status(p_auth jsonb, p_id text, p_status text, p_place text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person'; old gm_gifts;
begin
  if v <> 'ok' then return v; end if;
  select * into old from gm_gifts where id = p_id;
  if not found or me <> all (old.givers) then return 'bad'; end if;
  update gm_gifts set status = p_status, place_id = coalesce(nullif(p_place, ''), place_id), updated_at = now()
  where id = p_id;
  if old.status <> p_status then insert into gm_status_log (gift_id, status) values (p_id, p_status); end if;
  if p_status in ('cancelled', 'returned') and old.list_item_id is not null then
    delete from gl_claims where item_id = old.list_item_id;
  end if;
  return 'ok';
exception when others then return 'invalid';
end $$;

-- Deletes a gift. If it was claimed from a wish list, the claim is released too.
create or replace function public.gm_gift_delete(p_auth jsonb, p_id text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person'; old gm_gifts;
begin
  if v <> 'ok' then return v; end if;
  select * into old from gm_gifts where id = p_id;
  if not found then return 'ok'; end if;
  if me <> all (old.givers) then return 'bad'; end if;
  if old.list_item_id is not null then delete from gl_claims where item_id = old.list_item_id; end if;
  delete from gm_gifts where id = p_id;
  return 'ok';
end $$;

-- Adds or changes someone you give to. p_rec: {id, name, givers, hidden_from, occasion_id, budget}.
-- "budget" (a number, or null to clear it) applies to the given occasion.
create or replace function public.gm_recipient_save(p_auth jsonb, p_rec jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v text := gm__auth(p_auth); me text := p_auth->>'person';
  v_id text := p_rec->>'id';
  old gm_recipients;
  v_hidden text[]; v_givers text[]; v_gift_givers text[];
begin
  if v <> 'ok' then return v; end if;
  select * into old from gm_recipients where id = v_id;
  if old.id is not null then
    if me <> all (old.givers) or me = any (old.hidden_from) then return 'bad'; end if;
  elsif (select count(*) from gm_recipients) >= 200 then return 'full';
  end if;

  if p_rec ? 'hidden_from' then
    select coalesce(array_agg(distinct x order by x), '{}') into v_hidden
    from jsonb_array_elements_text(p_rec->'hidden_from') x where x in (select id from gl_people);
  else
    v_hidden := coalesce(old.hidden_from, '{}');
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_gift_givers
  from gm_gifts g, unnest(g.givers) x where g.recipient_id = v_id;
  -- Nobody can be hidden from a row while they are giving one of its gifts (that includes the caller).
  if v_hidden && (v_gift_givers || me) then return 'invalid'; end if;
  v_givers := gm__givers(me, coalesce(p_rec->'givers', to_jsonb(old.givers)) || to_jsonb(v_gift_givers), v_hidden);

  insert into gm_recipients (id, name, givers, hidden_from)
  values (v_id, btrim(p_rec->>'name'), v_givers, v_hidden)
  on conflict (id) do update set name = excluded.name, givers = excluded.givers, hidden_from = excluded.hidden_from;

  if p_rec ? 'budget' and exists (select 1 from gm_occasions where id = p_rec->>'occasion_id') then
    if p_rec->>'budget' is null then
      delete from gm_budgets where recipient_id = v_id and occasion_id = p_rec->>'occasion_id';
    else
      insert into gm_budgets (recipient_id, occasion_id, amount)
      values (v_id, p_rec->>'occasion_id', (p_rec->>'budget')::numeric)
      on conflict (recipient_id, occasion_id) do update set amount = excluded.amount;
    end if;
  end if;
  return 'ok';
exception when others then return 'invalid';
end $$;

-- Removes someone you give to. Only works once they have no gifts left.
create or replace function public.gm_recipient_delete(p_auth jsonb, p_id text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person'; old gm_recipients;
begin
  if v <> 'ok' then return v; end if;
  select * into old from gm_recipients where id = p_id;
  if not found then return 'ok'; end if;
  if me <> all (old.givers) or me = any (old.hidden_from) then return 'bad'; end if;
  if exists (select 1 from gm_gifts where recipient_id = p_id) then return 'invalid'; end if;
  delete from gm_recipients where id = p_id;
  return 'ok';
end $$;

create or replace function public.gm_place_save(p_auth jsonb, p_place jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth);
begin
  if v <> 'ok' then return v; end if;
  if not exists (select 1 from gm_places where id = p_place->>'id') and (select count(*) from gm_places) >= 30 then
    return 'full';
  end if;
  insert into gm_places (id, name) values (p_place->>'id', btrim(p_place->>'name'))
  on conflict (id) do update set name = excluded.name;
  return 'ok';
exception when others then return 'invalid';
end $$;

-- Removes a place. Gifts that were there simply lose their place.
create or replace function public.gm_place_delete(p_auth jsonb, p_id text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth);
begin
  if v <> 'ok' then return v; end if;
  delete from gm_places where id = p_id;
  return 'ok';
end $$;

create or replace function public.gm_occasion_save(p_auth jsonb, p_occasion jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth);
begin
  if v <> 'ok' then return v; end if;
  if not exists (select 1 from gm_occasions where id = p_occasion->>'id') and (select count(*) from gm_occasions) >= 30 then
    return 'full';
  end if;
  insert into gm_occasions (id, name, on_date)
  values (p_occasion->>'id', btrim(p_occasion->>'name'), (p_occasion->>'on_date')::date)
  on conflict (id) do update set name = excluded.name, on_date = excluded.on_date;
  return 'ok';
exception when others then return 'invalid';
end $$;

-- "I'm buying this" for someone with a PIN: marks the wish as bought (exactly as gl_claim
-- does) and puts a matching gift, already filled in, into the tracker of everyone giving it.
-- Returns 'ok', 'taken' (someone got there first), or the usual PIN statuses.
create or replace function public.gm_claim(p_auth jsonb, p_item text, p_givers jsonb, p_note text,
                                           p_token text, p_occasion text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v text := gm__auth(p_auth); me text := p_auth->>'person';
  it gl_items; l gl_lists;
  v_givers text[]; v_name text; v_occasion text; v_rec text;
begin
  if v <> 'ok' then return v; end if;
  select * into it from gl_items where id = p_item;
  if not found then return 'invalid'; end if;
  select * into l from gl_lists where id = it.list_id;
  if me = any (l.owners) then return 'invalid'; end if;          -- you can't claim from your own list
  v_givers := gm__givers(me, p_givers, l.owners);                -- and its owners can never be givers
  select string_agg(name, ' and ' order by (id <> me), name) into v_name from gl_people where id = any (v_givers);

  if not gl_claim(p_item, v_name, p_note, p_token) then return 'taken'; end if;

  -- The list's own occasion wins once wishlists.sql has added that column, then the one the caller is looking at.
  select id into v_occasion from gm_occasions where id = coalesce(to_jsonb(l)->>'occasion_id', p_occasion);
  if v_occasion is null then   -- the next one coming up, else the most recent
    select id into v_occasion from gm_occasions
    order by (on_date >= current_date) desc nulls last, abs(on_date - current_date) nulls last, created_at limit 1;
  end if;
  if v_occasion is null then
    v_occasion := 'o-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
    insert into gm_occasions (id, name) values (v_occasion, 'Gifts');
  end if;

  select id into v_rec from gm_recipients where list_id = l.id and me = any (givers) order by created_at limit 1;
  if v_rec is null then
    v_rec := 'r-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
    insert into gm_recipients (id, name, givers, hidden_from, list_id)
    values (v_rec, l.name, v_givers, array(select o from unnest(l.owners) o where o in (select id from gl_people)), l.id);
  else
    update gm_recipients set givers = (select array_agg(distinct x order by x) from unnest(givers || v_givers) x)
    where id = v_rec;
  end if;

  update gm_gifts set list_item_id = null where list_item_id = p_item;   -- left over from an earlier claim
  insert into gm_gifts (id, recipient_id, occasion_id, title, url, image_url, price, note, givers, status, list_item_id)
  values ('g-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12), v_rec, v_occasion,
          it.title, it.url, it.image_url, it.price, it.note, v_givers, 'to_buy', p_item);
  insert into gm_status_log (gift_id, status)
    select id, 'to_buy' from gm_gifts where list_item_id = p_item;
  return 'ok';
end $$;

revoke all on function
  public.gm__auth(jsonb), public.gm__givers(text, jsonb, text[]), public.gm__claim_removed(),
  public.gm_get(jsonb), public.gm_gift_save(jsonb, jsonb), public.gm_gift_status(jsonb, text, text, text),
  public.gm_gift_delete(jsonb, text), public.gm_recipient_save(jsonb, jsonb), public.gm_recipient_delete(jsonb, text),
  public.gm_place_save(jsonb, jsonb), public.gm_place_delete(jsonb, text), public.gm_occasion_save(jsonb, jsonb),
  public.gm_claim(jsonb, text, jsonb, text, text, text)
from public, anon, authenticated;

grant execute on function
  public.gm_get(jsonb), public.gm_gift_save(jsonb, jsonb), public.gm_gift_status(jsonb, text, text, text),
  public.gm_gift_delete(jsonb, text), public.gm_recipient_save(jsonb, jsonb), public.gm_recipient_delete(jsonb, text),
  public.gm_place_save(jsonb, jsonb), public.gm_place_delete(jsonb, text), public.gm_occasion_save(jsonb, jsonb),
  public.gm_claim(jsonb, text, jsonb, text, text, text)
to anon, authenticated;
