-- Gift List: database setup for Supabase (Postgres).
-- Paste this whole file into the Supabase SQL editor and run it once.
--
-- How access works: the tables are locked (row level security on, no grants).
-- The browser can only call the gl_* functions below, which check the admin
-- passcode or a list owner's PIN before changing anything.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.gl_settings (
  id int primary key default 1 check (id = 1),
  title text not null default 'Gift lists',
  currency text not null default '$',
  smart_fill boolean not null default true,
  admin_hash text
);
insert into public.gl_settings (id) values (1) on conflict do nothing;

create table if not exists public.gl_people (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 40),
  pin_hash text,
  sort int not null default 0
);

create table if not exists public.gl_lists (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 60),
  owners text[] not null default '{}',
  sort int not null default 0
);

create table if not exists public.gl_items (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  list_id text not null references public.gl_lists (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  url text check (url is null or (url ~ '^https://' and char_length(url) <= 2000)),
  image_url text,   -- a store's image link, or a small uploaded photo (see the constraint below)
  price numeric(10,2) check (price is null or price >= 0),
  was_price numeric(10,2) check (was_price is null or was_price >= 0),
  sale_ends date,
  note text check (note is null or char_length(note) <= 300),
  sort int not null default 0,
  created_at timestamptz not null default now()
);

-- Items that share a group_id are "either/or": the owner only wants one of them.
alter table public.gl_items add column if not exists group_id text;

-- A photo is either an https link or a small uploaded picture stored as a data URL.
alter table public.gl_items drop constraint if exists gl_items_image_url_check;
alter table public.gl_items add constraint gl_items_image_url_check check (
  image_url is null
  or (image_url ~ '^https://' and char_length(image_url) <= 2000)
  or (image_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' and char_length(image_url) <= 60000));

create table if not exists public.gl_claims (
  item_id text primary key references public.gl_items (id) on delete cascade,
  name text check (name is null or char_length(name) <= 60),
  note text check (note is null or char_length(note) <= 200),
  token text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.gl_attempts (key text not null, at timestamptz not null default now());
create table if not exists public.gl_rate (key text not null, day date not null, n int not null default 0, primary key (key, day));

alter table public.gl_settings enable row level security;
alter table public.gl_people enable row level security;
alter table public.gl_lists enable row level security;
alter table public.gl_items enable row level security;
alter table public.gl_claims enable row level security;
alter table public.gl_attempts enable row level security;
alter table public.gl_rate enable row level security;
revoke all on public.gl_settings, public.gl_people, public.gl_lists, public.gl_items,
  public.gl_claims, public.gl_attempts, public.gl_rate from anon, authenticated;

-- ---------- private helpers (not callable from the browser) ----------

-- Checks a passcode or PIN. Returns 'ok', 'bad', 'unset', or 'locked'
-- (5 wrong tries locks that passcode or PIN for 15 minutes).
create or replace function public.gl__check(p_key text, p_secret text, p_hash text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_hash is null then return 'unset'; end if;
  delete from gl_attempts where at < now() - interval '1 day';
  if (select count(*) from gl_attempts where key = p_key and at > now() - interval '15 minutes') >= 5 then
    return 'locked';
  end if;
  if p_secret is not null and crypt(p_secret, p_hash) = p_hash then
    delete from gl_attempts where key = p_key;
    return 'ok';
  end if;
  insert into gl_attempts (key) values (p_key);
  return 'bad';
end $$;

create or replace function public.gl__admin(p_pass text)
returns text language sql security definer set search_path = public, extensions as $$
  select gl__check('admin', p_pass, (select admin_hash from gl_settings where id = 1));
$$;

-- May this caller edit this list? p_auth is {"admin": "..."} or {"person": "...", "pin": "..."}.
create or replace function public.gl__can_edit(p_list text, p_auth jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_person text := p_auth->>'person';
begin
  if p_auth ? 'admin' then return gl__admin(p_auth->>'admin'); end if;
  if v_person is null or not exists (select 1 from gl_lists where id = p_list and v_person = any (owners)) then
    return 'bad';
  end if;
  return gl__check('pin:' || v_person, p_auth->>'pin', (select pin_hash from gl_people where id = v_person));
end $$;

-- ---------- functions the app calls ----------

create or replace function public.gl_get_state()
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'settings', (select jsonb_build_object('title', title, 'currency', currency, 'smart_fill', smart_fill,
                   'has_admin', admin_hash is not null) from gl_settings where id = 1),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'has_pin', pin_hash is not null)
                 order by sort, name) from gl_people), '[]'::jsonb),
    'lists', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'owners', to_jsonb(owners))
                order by sort, name) from gl_lists), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'list_id', i.list_id, 'title', i.title,
                'url', i.url, 'image_url', i.image_url, 'price', i.price, 'was_price', i.was_price,
                'sale_ends', i.sale_ends, 'note', i.note, 'group_id', i.group_id,
                'claim', case when c.item_id is null then null
                         else jsonb_build_object('name', c.name, 'note', c.note) end)
                order by i.sort, i.created_at)
              from gl_items i left join gl_claims c on c.item_id = i.id), '[]'::jsonb));
$$;

-- Mark an item as bought. Name and note are optional. The token lets the same browser undo it.
create or replace function public.gl_claim(p_item text, p_name text, p_note text, p_token text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_token is null or char_length(p_token) < 16 then return false; end if;
  -- In an either/or group, only one option can be bought.
  if exists (select 1 from gl_items i
             join gl_items s on s.group_id = i.group_id and s.id <> i.id
             join gl_claims c on c.item_id = s.id
             where i.id = p_item and i.group_id is not null) then return false; end if;
  insert into gl_claims (item_id, name, note, token)
  values (p_item, nullif(left(btrim(coalesce(p_name, '')), 60), ''),
          nullif(left(btrim(coalesce(p_note, '')), 200), ''), p_token)
  on conflict (item_id) do nothing;
  return found;
exception when foreign_key_violation then return false;
end $$;

create or replace function public.gl_unclaim(p_item text, p_token text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from gl_claims where item_id = p_item and token = p_token;
  return found;
end $$;

-- First-time setup: sets the admin passcode if there isn't one yet.
create or replace function public.gl_admin_init(p_pass text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_pass is null or char_length(p_pass) < 4 or char_length(p_pass) > 72 then return 'invalid'; end if;
  update gl_settings set admin_hash = crypt(p_pass, gen_salt('bf')) where id = 1 and admin_hash is null;
  if found then return 'ok'; end if;
  return 'bad';
end $$;

create or replace function public.gl_admin_login(p_pass text)
returns text language sql security definer set search_path = public as $$
  select gl__admin(p_pass);
$$;

-- Saves the whole configuration: title, currency, smart fill, people and lists.
-- People and lists missing from p_cfg are deleted (a deleted list takes its items with it).
create or replace function public.gl_admin_save(p_pass text, p_cfg jsonb)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gl__admin(p_pass); v_new text := p_cfg->>'new_pass';
begin
  if v <> 'ok' then return v; end if;
  if jsonb_array_length(coalesce(p_cfg->'lists', '[]')) > 10
     or jsonb_array_length(coalesce(p_cfg->'people', '[]')) > 20 then return 'full'; end if;
  if v_new is not null and (char_length(v_new) < 4 or char_length(v_new) > 72) then return 'invalid'; end if;

  update gl_settings set
    title = left(coalesce(nullif(btrim(p_cfg->>'title'), ''), title), 80),
    currency = left(coalesce(nullif(btrim(p_cfg->>'currency'), ''), currency), 4),
    smart_fill = coalesce((p_cfg->>'smart_fill')::boolean, smart_fill),
    admin_hash = case when v_new is null then admin_hash else crypt(v_new, gen_salt('bf')) end
  where id = 1;

  delete from gl_people where id not in (select x->>'id' from jsonb_array_elements(coalesce(p_cfg->'people', '[]')) x);
  insert into gl_people (id, name, sort)
    select x->>'id', left(btrim(x->>'name'), 40), (ord - 1)::int
    from jsonb_array_elements(coalesce(p_cfg->'people', '[]')) with ordinality as t(x, ord)
  on conflict (id) do update set name = excluded.name, sort = excluded.sort;

  delete from gl_lists where id not in (select x->>'id' from jsonb_array_elements(coalesce(p_cfg->'lists', '[]')) x);
  insert into gl_lists (id, name, owners, sort)
    select x->>'id', left(btrim(x->>'name'), 60),
           coalesce((select array_agg(o) from jsonb_array_elements_text(x->'owners') o
                     where o in (select id from gl_people)), '{}'),
           (ord - 1)::int
    from jsonb_array_elements(coalesce(p_cfg->'lists', '[]')) with ordinality as t(x, ord)
  on conflict (id) do update set name = excluded.name, owners = excluded.owners, sort = excluded.sort;
  return 'ok';
exception when check_violation or not_null_violation then return 'invalid';
end $$;

create or replace function public.gl_admin_reset_pin(p_pass text, p_person text)
returns text language plpgsql security definer set search_path = public as $$
declare v text := gl__admin(p_pass);
begin
  if v <> 'ok' then return v; end if;
  update gl_people set pin_hash = null where id = p_person;
  delete from gl_attempts where key = 'pin:' || p_person;
  return 'ok';
end $$;

-- A list owner creates their PIN (4 to 8 digits). Only works while they have none.
create or replace function public.gl_pin_set(p_person text, p_pin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then return 'invalid'; end if;
  update gl_people set pin_hash = crypt(p_pin, gen_salt('bf')) where id = p_person and pin_hash is null;
  if found then return 'ok'; end if;
  return 'bad';
end $$;

create or replace function public.gl_pin_login(p_person text, p_pin text)
returns text language sql security definer set search_path = public as $$
  select gl__check('pin:' || p_person, p_pin, (select pin_hash from gl_people where id = p_person));
$$;

create or replace function public.gl_item_save(p_auth jsonb, p_item jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_id text := p_item->>'id';
  v_list text := p_item->>'list_id';
  v_old text;
  v text;
  v_with text := nullif(p_item->>'group_with', '');   -- id of an item to link with as either/or
  v_with_list text;
  v_group text;
begin
  v := gl__can_edit(v_list, p_auth);
  if v <> 'ok' then return v; end if;
  select list_id into v_old from gl_items where id = v_id;
  if v_old is not null and v_old <> v_list then
    v := gl__can_edit(v_old, p_auth);
    if v <> 'ok' then return v; end if;
  end if;
  if v_old is null and (select count(*) from gl_items where list_id = v_list) >= 100 then return 'full'; end if;

  if v_with is not null and v_with <> v_id then
    select group_id, list_id into v_group, v_with_list from gl_items where id = v_with;
    if v_with_list is distinct from v_list then return 'invalid'; end if;
    if v_group is null then
      v_group := 'g-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
      update gl_items set group_id = v_group where id = v_with;
    end if;
  end if;

  insert into gl_items (id, list_id, title, url, image_url, price, was_price, sale_ends, note, group_id, sort)
  values (v_id, v_list, btrim(p_item->>'title'), nullif(btrim(p_item->>'url'), ''),
          nullif(btrim(p_item->>'image_url'), ''), (p_item->>'price')::numeric, (p_item->>'was_price')::numeric,
          (p_item->>'sale_ends')::date, nullif(btrim(p_item->>'note'), ''), v_group,
          coalesce((select max(sort) + 1 from gl_items where list_id = v_list), 0))
  on conflict (id) do update set list_id = excluded.list_id, title = excluded.title, url = excluded.url,
    image_url = excluded.image_url, price = excluded.price, was_price = excluded.was_price,
    sale_ends = excluded.sale_ends, note = excluded.note, group_id = excluded.group_id;
  -- A group needs at least two items.
  update gl_items set group_id = null where group_id in
    (select group_id from gl_items where group_id is not null group by group_id having count(*) < 2);
  return 'ok';
exception when others then return 'invalid';
end $$;

create or replace function public.gl_item_delete(p_auth jsonb, p_id text)
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  v := gl__can_edit((select list_id from gl_items where id = p_id), p_auth);
  if v <> 'ok' then return v; end if;
  delete from gl_items where id = p_id;
  update gl_items set group_id = null where group_id in
    (select group_id from gl_items where group_id is not null group by group_id having count(*) < 2);
  return 'ok';
end $$;

-- Moves an item up (p_dir = -1) or down (p_dir = 1) within its list.
create or replace function public.gl_item_move(p_auth jsonb, p_id text, p_dir int)
returns text language plpgsql security definer set search_path = public as $$
declare v text; v_list text; v_ids text[]; v_pos int; v_swap int;
begin
  select list_id into v_list from gl_items where id = p_id;
  v := gl__can_edit(v_list, p_auth);
  if v <> 'ok' then return v; end if;
  select array_agg(id order by sort, created_at) into v_ids from gl_items where list_id = v_list;
  v_pos := array_position(v_ids, p_id);
  v_swap := v_pos + sign(p_dir)::int;
  if v_swap < 1 or v_swap > array_length(v_ids, 1) then return 'ok'; end if;
  v_ids[v_pos] := v_ids[v_swap];
  v_ids[v_swap] := p_id;
  update gl_items i set sort = t.ord from unnest(v_ids) with ordinality as t(id, ord) where i.id = t.id;
  return 'ok';
end $$;

-- Daily counter used by the smart fill server function to cap usage.
create or replace function public.gl_rate_hit(p_key text, p_limit int)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  delete from gl_rate where day < current_date - 2;
  insert into gl_rate (key, day, n) values (left(p_key, 80), current_date, 1)
  on conflict (key, day) do update set n = gl_rate.n + 1
  returning n into v_n;
  return v_n <= p_limit;
end $$;

revoke all on function
  public.gl__check(text, text, text), public.gl__admin(text), public.gl__can_edit(text, jsonb),
  public.gl_get_state(), public.gl_claim(text, text, text, text), public.gl_unclaim(text, text),
  public.gl_admin_init(text), public.gl_admin_login(text), public.gl_admin_save(text, jsonb),
  public.gl_admin_reset_pin(text, text), public.gl_pin_set(text, text), public.gl_pin_login(text, text),
  public.gl_item_save(jsonb, jsonb), public.gl_item_delete(jsonb, text), public.gl_item_move(jsonb, text, int),
  public.gl_rate_hit(text, int)
from public, anon, authenticated;

grant execute on function
  public.gl_get_state(), public.gl_claim(text, text, text, text), public.gl_unclaim(text, text),
  public.gl_admin_init(text), public.gl_admin_login(text), public.gl_admin_save(text, jsonb),
  public.gl_admin_reset_pin(text, text), public.gl_pin_set(text, text), public.gl_pin_login(text, text),
  public.gl_item_save(jsonb, jsonb), public.gl_item_delete(jsonb, text), public.gl_item_move(jsonb, text, int),
  public.gl_rate_hit(text, int)
to anon, authenticated;
