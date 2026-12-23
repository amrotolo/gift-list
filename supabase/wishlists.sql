-- Gift Master, phase 2: wish lists.
-- Run this once in the Supabase SQL editor, AFTER schema.sql and tracker.sql. It is safe to run again.
--
-- It adds one column (gl_lists.occasion_id) and a few gm_ functions, and replaces gm_claim
-- with a version that does the same job. No existing row is changed.
--
--   * gm_state        the wish lists as one viewer should see them: what has been bought on
--                     your own list is left out by the database, not just hidden by the page
--   * gm_list_occasion ties a list to an occasion, and can roll it over to the next one
--   * gm_claim_attach puts an earlier "I'm buying this" into your Giving list
--
-- A limit worth knowing: the site still takes your word for who you are until you enter a
-- PIN, so gm_state trusts the name it is given. Someone who says they are a guest is shown
-- everything, exactly as if they had tapped "Someone else". Closing that needs real sign-in.

-- A list is for one occasion at a time ("Christmas 2026"), and carries over to the next.
alter table public.gl_lists add column if not exists occasion_id text
  references public.gm_occasions (id) on delete set null;

-- ---------- private helper ----------

-- Puts a gift for an already-claimed wish into the tracker of everyone giving it.
create or replace function public.gm__track_claim(p_me text, p_item text, p_givers text[], p_occasion text)
returns void language plpgsql security definer set search_path = public as $$
declare it gl_items; l gl_lists; v_occasion text; v_rec text;
begin
  select * into it from gl_items where id = p_item;
  select * into l from gl_lists where id = it.list_id;

  -- The list's own occasion wins, then the one the caller is looking at, then the next one coming up.
  select id into v_occasion from gm_occasions where id = coalesce(l.occasion_id, p_occasion);
  if v_occasion is null then
    select id into v_occasion from gm_occasions
    order by (on_date >= current_date) desc nulls last, abs(on_date - current_date) nulls last, created_at limit 1;
  end if;
  if v_occasion is null then
    v_occasion := 'o-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
    insert into gm_occasions (id, name) values (v_occasion, 'Gifts');
  end if;

  select id into v_rec from gm_recipients where list_id = l.id and p_me = any (givers) order by created_at limit 1;
  if v_rec is null then
    v_rec := 'r-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
    insert into gm_recipients (id, name, givers, hidden_from, list_id)
    values (v_rec, l.name, p_givers, array(select o from unnest(l.owners) o where o in (select id from gl_people)), l.id);
  else
    update gm_recipients set givers = (select array_agg(distinct x order by x) from unnest(givers || p_givers) x)
    where id = v_rec;
  end if;

  update gm_gifts set list_item_id = null where list_item_id = p_item;   -- left over from an earlier claim
  insert into gm_gifts (id, recipient_id, occasion_id, title, url, image_url, price, note, givers, status, list_item_id)
  values ('g-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12), v_rec, v_occasion,
          it.title, it.url, it.image_url, it.price, it.note, p_givers, 'to_buy', p_item);
  insert into gm_status_log (gift_id, status) select id, 'to_buy' from gm_gifts where list_item_id = p_item;
end $$;

-- ---------- functions the app calls ----------

-- The wish lists as p_viewer should see them (a person's id, or anything else for a guest).
-- Same shape as gl_get_state, plus the occasions and each list's occasion, and with one difference that
-- matters: on a list p_viewer owns, nothing about what has been bought is sent at all.
-- A claim also says whether it is tracked, and whether the gift is only planned ("claimed")
-- or actually ordered or bought ("bought").
create or replace function public.gm_state(p_viewer text)
returns jsonb language sql security definer set search_path = public stable as $$
  select gl_get_state() || jsonb_build_object(
    'occasions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'on_date', on_date)
                   order by on_date nulls last, created_at) from gm_occasions), '[]'::jsonb),
    'lists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'owners', to_jsonb(l.owners),
                'occasion_id', l.occasion_id, 'occasion', o.name) order by l.sort, l.name)
              from gl_lists l left join gm_occasions o on o.id = l.occasion_id), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'list_id', i.list_id, 'title', i.title,
                'url', i.url, 'image_url', i.image_url, 'price', i.price, 'was_price', i.was_price,
                'sale_ends', i.sale_ends, 'note', i.note, 'group_id', i.group_id,
                'claim', case when c.item_id is null or coalesce(p_viewer = any (l.owners), false) then null
                         else jsonb_build_object('name', c.name, 'note', c.note, 'tracked', g.id is not null,
                           'status', case when g.status in ('idea', 'to_buy') then 'claimed' else 'bought' end) end)
                order by i.sort, i.created_at)
              from gl_items i join gl_lists l on l.id = i.list_id
              left join gl_claims c on c.item_id = i.id
              left join gm_gifts g on g.list_item_id = i.id), '[]'::jsonb));
$$;

-- "I'm buying this" for someone with a PIN. Unchanged from tracker.sql in what it does,
-- except that the gift now goes under the list's own occasion when it has one.
create or replace function public.gm_claim(p_auth jsonb, p_item text, p_givers jsonb, p_note text,
                                           p_token text, p_occasion text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v text := gm__auth(p_auth); me text := p_auth->>'person';
  v_owners text[]; v_givers text[]; v_name text;
begin
  if v <> 'ok' then return v; end if;
  select l.owners into v_owners from gl_items i join gl_lists l on l.id = i.list_id where i.id = p_item;
  if not found then return 'invalid'; end if;
  if me = any (v_owners) then return 'invalid'; end if;       -- you can't claim from your own list
  v_givers := gm__givers(me, p_givers, v_owners);             -- and its owners can never be givers
  select string_agg(name, ' and ' order by (id <> me), name) into v_name from gl_people where id = any (v_givers);
  if not gl_claim(p_item, v_name, p_note, p_token) then return 'taken'; end if;
  perform gm__track_claim(me, p_item, v_givers, p_occasion);
  return 'ok';
end $$;

-- Puts a claim you made earlier (without tracking) into your Giving list. The token proves
-- the claim came from your browser, the same way undo does.
create or replace function public.gm_claim_attach(p_auth jsonb, p_item text, p_token text, p_givers jsonb, p_occasion text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text := gm__auth(p_auth); me text := p_auth->>'person'; v_owners text[]; v_givers text[];
begin
  if v <> 'ok' then return v; end if;
  if not exists (select 1 from gl_claims where item_id = p_item and token = p_token) then return 'bad'; end if;
  if exists (select 1 from gm_gifts where list_item_id = p_item) then return 'ok'; end if;
  select l.owners into v_owners from gl_items i join gl_lists l on l.id = i.list_id where i.id = p_item;
  if me = any (v_owners) then return 'invalid'; end if;
  v_givers := gm__givers(me, p_givers, v_owners);
  update gl_claims set name = (select string_agg(name, ' and ' order by (id <> me), name) from gl_people where id = any (v_givers))
  where item_id = p_item;
  perform gm__track_claim(me, p_item, v_givers, p_occasion);
  return 'ok';
end $$;

-- Says which occasion a list is for (p_occasion null for none). A list owner's PIN or the
-- admin passcode can do this. Returns {"status": ..., "removed": n, "kept": n}.
--
-- With p_fresh, the list also rolls over for the new occasion:
--   * wishes that were bought are removed (along with the other options in their either/or group)
--   * wishes that were only claimed, never bought, stay and become available again
--   * everything else carries over untouched
-- Gifts already in someone's Giving list stay there; they just stop being linked to the list.
-- It answers "early" unless the list is already for a dated occasion whose day has come.
create or replace function public.gm_list_occasion(p_auth jsonb, p_list text, p_occasion text, p_fresh boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text := gl__can_edit(p_list, p_auth); v_removed int := 0;
begin
  if v <> 'ok' then return jsonb_build_object('status', v); end if;
  if p_occasion is not null and not exists (select 1 from gm_occasions where id = p_occasion) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if coalesce(p_fresh, false) then
    -- Rolling over shows the owner what was bought, so the list must already be for an occasion
    -- with a date, and that date must have arrived.
    if not exists (select 1 from gl_lists l join gm_occasions o on o.id = l.occasion_id
                   where l.id = p_list and o.on_date <= current_date) then
      return jsonb_build_object('status', 'early');
    end if;
    with bought as (
      select i.id, i.group_id from gl_items i
      join gl_claims c on c.item_id = i.id
      left join gm_gifts g on g.list_item_id = i.id
      where i.list_id = p_list and (g.id is null or g.status not in ('idea', 'to_buy'))
    ), gone as (
      delete from gl_items i where i.list_id = p_list
        and (i.id in (select id from bought) or i.group_id in (select group_id from bought where group_id is not null))
      returning 1
    )
    select count(*) into v_removed from gone;
    delete from gl_claims where item_id in (select id from gl_items where list_id = p_list);
    update gl_items set group_id = null where group_id in
      (select group_id from gl_items where group_id is not null group by group_id having count(*) < 2);
  end if;
  update gl_lists set occasion_id = p_occasion where id = p_list;
  return jsonb_build_object('status', 'ok', 'removed', v_removed,
                            'kept', (select count(*) from gl_items where list_id = p_list));
end $$;

revoke all on function
  public.gm__track_claim(text, text, text[], text), public.gm_state(text),
  public.gm_claim(jsonb, text, jsonb, text, text, text), public.gm_claim_attach(jsonb, text, text, jsonb, text),
  public.gm_list_occasion(jsonb, text, text, boolean)
from public, anon, authenticated;

grant execute on function
  public.gm_state(text), public.gm_claim(jsonb, text, jsonb, text, text, text),
  public.gm_claim_attach(jsonb, text, text, jsonb, text), public.gm_list_occasion(jsonb, text, text, boolean)
to anon, authenticated;
