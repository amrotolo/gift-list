/* Gift Master: Secret Santa.
 *
 * - One site can hold many Secret Santas. Each has its own web address, such as
 *   /2026-doggos, and its own organizer passcode. /santa is where a new one is started.
 * - People add themselves (or the organizer adds them), then the organizer draws names.
 *   Nobody, including the organizer, is shown who has whom.
 * - Each person opens the link, picks their name, confirms it's really them and sees who
 *   they're buying for and that person's wish list.
 * - Someone who also has a wish list on this site can connect their name to their PIN.
 *   Their page then opens only with that PIN, the gift for the person they drew appears in
 *   their Giving list, and their Secret Santa sees their regular wish list.
 *
 * This file holds the Secret Santa screens and its half of both data stores (live and demo).
 * app.js supplies the shared helpers and decides, from the address, when to show it.
 */
window.GLSanta = function (GL) {
  'use strict';
  const { h, icon, S, LS, newId, money, httpsOrNull, todayISO, openModal, closeModal, toast, guard } = GL;

  // "2026 Doggos!" -> "2026-doggos": the short name used in a Secret Santa's web address.
  function slugify(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 49).replace(/-+$/, '');
  }
  const RESERVED = ['api', 'docs', 'new', 'admin', 'santa'];
  const validSlug = (slug) => /^[a-z0-9][a-z0-9-]{1,48}$/.test(slug) && !RESERVED.includes(slug);
  // What the address points at: null for the wish lists, 'santa' for the start page, or a Secret Santa's link name.
  function slugFromAddress() {
    let first = location.pathname.split('/').filter(Boolean)[0] || '';
    try { first = decodeURIComponent(first); } catch (e) { /* keep as typed */ }
    return slugify(first) || null;
  }
  function daysUntil(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const now = new Date();
    return Math.round((new Date(y, m - 1, d) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  }
  function longDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }

  // Picks who gives to whom: nobody gets themselves or anyone on their "can't be matched" list.
  // Returns { giverId: receiverId } or null when the rules allow no draw. (Demo mode only;
  // the live version does the same thing inside the database.)
  function drawNames(people) {
    const ids = people.map((p) => p.id);
    for (let attempt = 0; attempt < 2000; attempt++) {
      const to = ids.slice();
      for (let i = to.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [to[i], to[j]] = [to[j], to[i]]; }
      if (people.every((p, i) => to[i] !== p.id && !(p.exclude || []).includes(to[i]))) {
        const out = {}; ids.forEach((id, i) => { out[id] = to[i]; }); return out;
      }
    }
    return null;
  }

  // ---------- data stores ----------
  // Calls that need permission return a status: 'ok', 'bad', 'pin', 'locked', 'unset', 'invalid',
  // 'full', 'drawn', 'taken' or 'impossible' (open, adminGet and mine return { status, ... }).

  function live(rpc) {
    return {
      // Has supabase/santa.sql been run on this database?
      santaReady: () => rpc('gm_santa_state', { p_santa: 'santa' }).then(() => true, () => false),
      santaCreate: (ev, title, pass) => rpc('gm_santa_create', { p_santa: ev, p_title: title, p_pass: pass }),
      santaState: (ev) => rpc('gm_santa_state', { p_santa: ev }),
      santaJoin: (ev, id, name) => rpc('gm_santa_join', { p_santa: ev, p_id: id, p_name: name }),
      santaOpen: (ev, person, auth) => rpc('gm_santa_open', { p_santa: ev, p_person: person, p_auth: auth || null }),
      santaMeSave: (ev, person, auth, note, ready) => rpc('gm_santa_me_save', { p_santa: ev, p_person: person, p_auth: auth || null, p_note: note, p_ready: ready }),
      santaWishSave: (ev, person, auth, wish) => rpc('gm_santa_wish_save', { p_santa: ev, p_person: person, p_auth: auth || null, p_wish: wish }),
      santaWishDelete: (ev, person, auth, id) => rpc('gm_santa_wish_delete', { p_santa: ev, p_person: person, p_auth: auth || null, p_id: id }),
      santaLink: (ev, person, auth, link) => rpc('gm_santa_link', { p_santa: ev, p_person: person, p_auth: auth, p_link: link }),
      santaAdminGet: (ev, pass) => rpc('gm_santa_admin_get', { p_santa: ev, p_pass: pass }),
      santaAdminSave: (ev, pass, cfg) => rpc('gm_santa_admin_save', { p_santa: ev, p_pass: pass, p_cfg: cfg }),
      santaAdminDraw: (ev, pass) => rpc('gm_santa_admin_draw', { p_santa: ev, p_pass: pass }),
      santaAdminReset: (ev, pass) => rpc('gm_santa_admin_reset', { p_santa: ev, p_pass: pass }),
      santaMine: (auth) => rpc('gm_santa_mine', { p_auth: auth })
    };
  }

  const DEMO_SAMPLE = 'family-secret-santa';
  function demoSeed() {
    const person = (id, name, exclude, note) => ({ id, name, gives_to: null, exclude, wish_note: note, ready: false, person_id: null });
    const people = [
      person('s-alex', 'Alex', ['s-sam'], 'I like cooking and anything for the kitchen. No candles, please.'),
      person('s-sam', 'Sam', ['s-alex'], 'Cozy things, tea, and puzzles.'),
      person('s-jordan', 'Jordan', [], 'Surprise me! I run a lot and I love coffee.'),
      person('s-priya', 'Priya', [], null),
      person('s-mateo', 'Mateo', [], 'Board games or anything for camping.')
    ];
    const match = drawNames(people);
    people.forEach((p) => { p.gives_to = match[p.id]; });
    people[2].ready = true;
    const wish = (id, who, title, note) => ({ id, person_id: who, title, url: 'https://example.com/', note });
    const out = {};
    out[DEMO_SAMPLE] = {
      settings: { title: 'Family Secret Santa', budget: '$40', exchange_date: todayISO(18), details: "Bring your wrapped gift to dinner at Grandma June's.", admin: '1234', drawn: true, allow_join: true, occasion_id: null },
      people,
      wishes: [
        wish('w1', 's-alex', 'Olive wood salad servers', null), wish('w2', 's-alex', 'Hot sauce sampler', 'The spicier the better'),
        wish('w3', 's-sam', '1000-piece puzzle', 'Landscapes or maps'), wish('w4', 's-sam', 'Loose leaf tea sampler', null),
        wish('w5', 's-jordan', 'Running socks', 'Size medium'), wish('w6', 's-mateo', 'Headlamp', null), wish('w7', 's-mateo', 'Travel-size card game', null)
      ]
    };
    return out;
  }

  // load() returns the whole demo data blob and save(d) stores it; both come from app.js.
  // d.santas holds the Secret Santas, d.tracker the giving tracker, d.people the site's people.
  function demo(load, save) {
    const BOUGHT = ['ordered', 'shipped', 'delivered', 'bought', 'wrapped', 'given'];
    const all = (d) => { if (!d.santas) d.santas = demoSeed(); return d.santas; };
    const listOf = (d, personId) => personId && d.lists.filter((l) => l.owners.includes(personId)).sort((a, b) => a.owners.length - b.owners.length)[0];
    const wishesOf = (d, e, p) => {
      const list = listOf(d, p.person_id);
      if (list) {
        return { list_id: list.id, wishes: d.items.filter((i) => i.list_id === list.id).map((i) => ({ id: i.id, title: i.title, url: i.url, note: i.note, price: i.price, image_url: i.image_url })) };
      }
      return { list_id: null, wishes: e.wishes.filter((w) => w.person_id === p.id).map((w) => ({ id: w.id, title: w.title, url: w.url, note: w.note })) };
    };
    // May this caller act as this name? A connected name needs that person's PIN.
    const me = (d, e, id, auth) => {
      const p = e && e.people.find((x) => x.id === id);
      if (!p) return { status: 'bad' };
      if (!p.person_id) return { status: 'ok', p };
      if (!auth || !auth.pin) return { status: 'pin' };
      const owner = d.people.find((x) => x.id === p.person_id);
      return { status: owner && owner.pin === auth.pin ? 'ok' : 'bad', p };
    };
    // Puts "a gift for the person you drew" into a connected giver's Giving list.
    const track = (d, ev, e, g) => {
      const t = e.people.find((x) => x.id === g.gives_to);
      if (!g.person_id || !t || t.person_id === g.person_id) return;
      const T = d.tracker;
      if (T.gifts.some((x) => x.santa_id === ev && x.givers.includes(g.person_id))) return;
      if (!e.settings.occasion_id) {
        e.settings.occasion_id = 's-' + ev.slice(0, 30);
        T.occasions.push({ id: e.settings.occasion_id, name: e.settings.title.slice(0, 60), on_date: e.settings.exchange_date });
      }
      const list = listOf(d, t.person_id);
      let r = t.person_id
        ? T.recipients.find((x) => x.givers.includes(g.person_id) && x.hidden_from.includes(t.person_id))
        : T.recipients.find((x) => x.givers.includes(g.person_id) && x.name.toLowerCase() === t.name.toLowerCase());
      if (!r) {
        r = { id: newId('r'), name: t.name, givers: [g.person_id], hidden_from: t.person_id ? [t.person_id] : [], list_id: list ? list.id : null, budgets: {} };
        T.recipients.push(r);
      }
      const amount = parseFloat((String(e.settings.budget || '').replace(/,/g, '').match(/[0-9]+(\.[0-9]{1,2})?/) || [])[0]);
      if (!isNaN(amount) && r.budgets[e.settings.occasion_id] == null) r.budgets[e.settings.occasion_id] = amount;
      T.gifts.push({ id: newId('g'), recipient_id: r.id, occasion_id: e.settings.occasion_id, title: 'Secret Santa gift for ' + t.name, url: null, image_url: null,
        price: null, note: e.settings.title, givers: [g.person_id], status: 'idea', place_id: null, size: null, no_wrap: false, list_item_id: null, santa_id: ev,
        log: [{ status: 'idea', at: new Date().toISOString() }] });
    };
    const untrack = (d, ev, personId) => {
      const T = d.tracker; const mine = (g) => g.santa_id === ev && (!personId || g.givers.includes(personId));
      T.gifts = T.gifts.filter((g) => !(mine(g) && ['idea', 'to_buy'].includes(g.status)));
      T.gifts.forEach((g) => { if (mine(g)) g.santa_id = null; });
    };
    // "I've got my gift" follows the tracked gift once it is ordered or bought.
    const syncReady = (d) => {
      Object.keys(all(d)).forEach((ev) => all(d)[ev].people.forEach((p) => {
        if (p.person_id && d.tracker.gifts.some((g) => g.santa_id === ev && g.givers.includes(p.person_id) && BOUGHT.includes(g.status))) p.ready = true;
      }));
    };
    const api = {
      santaReady() { return true; },
      santaCreate(ev, title, pass) {
        const d = load(); const s = all(d);
        if (!validSlug(ev) || !String(title || '').trim() || String(pass || '').length < 4) return 'invalid';
        if (s[ev]) return 'taken';
        s[ev] = { settings: { title: title.trim(), budget: null, exchange_date: null, details: null, admin: pass, drawn: false, allow_join: true, occasion_id: null }, people: [], wishes: [] };
        save(d); return 'ok';
      },
      santaState(ev) {
        const d = load(); const e = all(d)[ev]; syncReady(d); save(d);   // save so the seeded draw stays the same between visits
        if (!e) return null;
        const s = e.settings;
        return {
          settings: { title: s.title, budget: s.budget, exchange_date: s.exchange_date, details: s.details, drawn: s.drawn, allow_join: s.allow_join },
          people: e.people.map((p) => ({ id: p.id, name: p.name, ready: p.ready, linked: !!p.person_id })),
          site_people: d.people.map((p) => ({ id: p.id, name: p.name, has_pin: !!p.pin }))
        };
      },
      santaJoin(ev, id, name) {
        const d = load(); const e = all(d)[ev]; const n = String(name || '').trim().slice(0, 40);
        if (!e || !n) return 'invalid';
        if (e.settings.drawn) return 'drawn';
        if (!e.settings.allow_join) return 'closed';
        if (e.people.length >= 30) return 'full';
        if (e.people.some((p) => p.name.toLowerCase() === n.toLowerCase())) return 'taken';
        e.people.push({ id, name: n, gives_to: null, exclude: [], wish_note: null, ready: false, person_id: null });
        save(d); return 'ok';
      },
      santaOpen(ev, id, auth) {
        const d = load(); const e = all(d)[ev]; const m = me(d, e, id, auth);
        if (m.status !== 'ok') return { status: m.status };
        const to = e.people.find((x) => x.id === m.p.gives_to);
        const mine = wishesOf(d, e, m.p);
        return {
          status: 'ok',
          me: { wish_note: m.p.wish_note, ready: m.p.ready, linked: m.p.person_id, list_id: mine.list_id, wishes: mine.wishes,
            tracked: !!m.p.person_id && d.tracker.gifts.some((g) => g.santa_id === ev && g.givers.includes(m.p.person_id)) },
          match: to ? Object.assign({ id: to.id, name: to.name, wish_note: to.wish_note }, wishesOf(d, e, to)) : null
        };
      },
      santaMeSave(ev, id, auth, note, ready) {
        const d = load(); const m = me(d, all(d)[ev], id, auth);
        if (m.status !== 'ok') return m.status;
        m.p.wish_note = (note || '').trim() || null; if (ready != null) m.p.ready = !!ready; save(d); return 'ok';
      },
      santaWishSave(ev, id, auth, wish) {
        const d = load(); const e = all(d)[ev]; const m = me(d, e, id, auth);
        if (m.status !== 'ok') return m.status;
        const existing = e.wishes.find((w) => w.id === wish.id);
        if (existing && existing.person_id !== id) return 'bad';
        if (!existing && e.wishes.filter((w) => w.person_id === id).length >= 20) return 'full';
        if (existing) Object.assign(existing, wish); else e.wishes.push(Object.assign({ person_id: id }, wish));
        save(d); return 'ok';
      },
      santaWishDelete(ev, id, auth, wishId) {
        const d = load(); const e = all(d)[ev]; const m = me(d, e, id, auth);
        if (m.status !== 'ok') return m.status;
        e.wishes = e.wishes.filter((w) => !(w.id === wishId && w.person_id === id)); save(d); return 'ok';
      },
      santaLink(ev, id, auth, link) {
        const d = load(); const e = all(d)[ev];
        const who = d.people.find((p) => p.id === (auth || {}).person);
        if (!who) return 'bad';
        if (!who.pin) return 'unset';
        if (who.pin !== auth.pin) return 'bad';
        const p = e && e.people.find((x) => x.id === id);
        if (!p) return 'bad';
        if (link === false) {
          if (p.person_id !== who.id) return 'bad';
          untrack(d, ev, who.id); p.person_id = null; save(d); return 'ok';
        }
        if (p.person_id === who.id) return 'ok';
        if (p.person_id || e.people.some((x) => x.person_id === who.id)) return 'taken';
        p.person_id = who.id;
        track(d, ev, e, p);
        // Whoever drew this name now has someone to hide the gift from.
        e.people.filter((x) => x.gives_to === id && x.person_id).forEach((x) => {
          d.tracker.gifts.filter((g) => g.santa_id === ev && g.givers.includes(x.person_id)).forEach((g) => {
            const r = d.tracker.recipients.find((y) => y.id === g.recipient_id);
            if (r && !r.hidden_from.length && !r.givers.includes(who.id)) r.hidden_from = [who.id];
          });
        });
        save(d); return 'ok';
      },
      santaAdminGet(ev, pass) {
        const e = all(load())[ev];
        if (!e || pass !== e.settings.admin) return { status: 'bad' };
        return { status: 'ok', people: e.people.map((p) => ({ id: p.id, name: p.name, exclude: p.exclude.slice() })) };
      },
      santaAdminSave(ev, pass, cfg) {
        const d = load(); const e = all(d)[ev];
        if (!e || pass !== e.settings.admin) return 'bad';
        if (cfg.people.length > 30) return 'full';
        const sameSet = cfg.people.length === e.people.length && cfg.people.every((p) => e.people.some((o) => o.id === p.id));
        if (e.settings.drawn && !sameSet) return 'drawn';
        Object.assign(e.settings, { title: cfg.title || e.settings.title, budget: cfg.budget || null, exchange_date: cfg.exchange_date || null, details: cfg.details || null, allow_join: cfg.allow_join !== false });
        if (cfg.new_pass) e.settings.admin = cfg.new_pass;
        const occ = d.tracker.occasions.find((o) => o.id === e.settings.occasion_id);
        if (occ) { occ.name = e.settings.title.slice(0, 60); occ.on_date = e.settings.exchange_date; }
        const ids = cfg.people.map((p) => p.id);
        e.people = cfg.people.map((p) => {
          const old = e.people.find((o) => o.id === p.id) || { gives_to: null, wish_note: null, ready: false, exclude: [], person_id: null };
          const exclude = e.settings.drawn ? old.exclude : (p.exclude || []).filter((x) => x !== p.id && ids.includes(x));
          return Object.assign({}, old, { id: p.id, name: p.name, exclude });
        });
        e.wishes = e.wishes.filter((w) => ids.includes(w.person_id));
        save(d); return 'ok';
      },
      santaAdminDraw(ev, pass) {
        const d = load(); const e = all(d)[ev];
        if (!e || pass !== e.settings.admin) return 'bad';
        if (e.settings.drawn) return 'drawn';
        if (e.people.length < 3) return 'invalid';
        const match = drawNames(e.people);
        if (!match) return 'impossible';
        e.people.forEach((p) => { p.gives_to = match[p.id]; p.ready = false; });
        e.settings.drawn = true;
        e.people.forEach((p) => track(d, ev, e, p));
        if (GL.feedNote) GL.feedNote(d, 'santa_drawn', { title: e.settings.title, santa_id: ev });
        save(d); return 'ok';
      },
      santaAdminReset(ev, pass) {
        const d = load(); const e = all(d)[ev];
        if (!e || pass !== e.settings.admin) return 'bad';
        untrack(d, ev, null);
        e.people.forEach((p) => { p.gives_to = null; p.ready = false; });
        e.settings.drawn = false; save(d); return 'ok';
      },
      santaMine(auth) {
        const d = load(); const who = d.people.find((p) => p.id === (auth || {}).person);
        if (!who || !who.pin || who.pin !== auth.pin) return { status: 'bad' };
        syncReady(d);
        const out = [];
        Object.keys(all(d)).forEach((ev) => {
          const e = all(d)[ev]; const p = e.people.find((x) => x.person_id === who.id);
          if (p) out.push({ id: ev, title: e.settings.title, exchange_date: e.settings.exchange_date, budget: e.settings.budget, drawn: e.settings.drawn, ready: p.ready });
        });
        return { status: 'ok', santas: out };
      }
    };
    return api;
  }

  // ---------- state ----------

  const Z = {
    ready: true,       // false when supabase/santa.sql hasn't been run on this database
    event: null,       // which Secret Santa the address points at ('santa' is the start page)
    data: null,        // what everyone may see: the details and the people taking part (null if not found)
    viewer: null,      // the name chosen on this device for this Secret Santa
    auth: null,        // { pin } once a connected name's PIN has been entered; kept in memory only
    mine: null,        // this person's page: { me, match }
    revealed: false,   // the match stays covered until the viewer taps to reveal
    screen: 'entry',   // 'landing' | 'missing' | 'entry' | 'home' | 'settings'
    adminPass: null,   // kept in memory only
    draft: null        // working copy on the settings screen
  };
  const render = () => GL.render();
  const person = (id) => Z.data.people.find((p) => p.id === id);
  const colorOf = (id, list) => 'c' + (Math.max(0, (list || Z.data.people).findIndex((p) => p.id === id)) % 4);
  const viewerKey = () => 'gm-santa-viewer:' + Z.event;

  const STATUS_TEXT = Object.assign({}, GL.STATUS_TEXT, {
    drawn: 'Names have already been drawn. Reset the draw before adding or removing people.',
    closed: 'The organizer has turned off joining. Ask them to add you.',
    taken: 'That name is already on the list. If it is you, go back and tap your name.',
    impossible: 'Those rules leave no way to match everyone. Remove a "can\'t be matched with" rule and try again.',
    pin: 'This name is protected by a PIN.'
  });
  function fail(status) { toast(STATUS_TEXT[status] || "That didn't work. Please try again."); }

  async function refresh() {
    if (Z.event === 'santa') { Z.data = null; document.title = 'Secret Santa'; return; }
    Z.data = await S.store.santaState(Z.event);
    document.title = Z.data ? Z.data.settings.title : 'Secret Santa';
    if (Z.data && Z.viewer && !person(Z.viewer)) signOut();
  }
  // Re-reads this person's own details and match. A connected name whose PIN isn't in
  // memory (for example after a page reload) goes back to the "Who are you?" screen.
  async function reloadMine() {
    if (!Z.viewer) { Z.mine = null; return false; }
    const r = await S.store.santaOpen(Z.event, Z.viewer, Z.auth);
    if (r.status !== 'ok') { Z.mine = null; return false; }
    Z.mine = r; return true;
  }
  // Loads whichever Secret Santa the address points at and picks the first screen.
  async function load() {
    Z.event = slugFromAddress();
    Z.ready = await S.store.santaReady();
    Z.viewer = Z.event !== 'santa' ? LS.get(viewerKey(), null) : null;
    Z.mine = null; Z.revealed = false; Z.draft = null; Z.auth = null;
    if (!Z.ready) { Z.screen = 'missing'; document.title = 'Secret Santa'; return; }
    await refresh();
    if (Z.event === 'santa') Z.screen = 'landing';
    else if (!Z.data) Z.screen = 'missing';
    else Z.screen = (await reloadMine()) ? 'home' : 'entry';
  }
  async function goTo(path) {
    history.pushState(null, '', path);
    Z.adminPass = null;
    await load(); render(); window.scrollTo(0, 0);
  }
  function signOut() {
    Z.viewer = null; Z.mine = null; Z.revealed = false; Z.auth = null;
    if (Z.event) LS.del(viewerKey());
  }
  // Runs a change to the viewer's own page, then redraws the screen.
  async function act(promise) {
    const r = await guard(promise);
    if (r === null) return false;
    if (r !== 'ok') { fail(r); return false; }
    await refresh(); await reloadMine(); render();
    return true;
  }
  // Picks up changes (a new draw, updated wishes) without a manual refresh. Called by app.js.
  async function poll() {
    if (Z.screen !== 'home') return;
    await refresh();
    if (!(await reloadMine())) Z.screen = 'entry';
    render();
  }

  // ---------- dialogs ----------

  function enter(id, r) {
    Z.viewer = id; Z.mine = r; Z.revealed = false;
    LS.set(viewerKey(), id);
  }
  // A connected name opens only with its owner's PIN.
  function pinGate(id) {
    const p = person(id);
    const input = h('input', { id: 'santa-pin', type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'off', placeholder: '4 to 8 digits' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = async () => {
      const pin = input.value.trim();
      if (!/^[0-9]{4,8}$/.test(pin)) { err.textContent = 'Use 4 to 8 digits.'; return; }
      const r = await guard(S.store.santaOpen(Z.event, id, { pin }));
      if (r === null) return;
      if (r.status !== 'ok') { err.textContent = STATUS_TEXT[r.status] || STATUS_TEXT.bad; return; }
      Z.auth = { pin }; enter(id, r);
      closeModal(); await refresh(); Z.screen = 'home'; render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    openModal('Enter your PIN',
      h('h2', null, 'Enter ' + p.name + "'s PIN"),
      h('p', null, p.name + ' protected this name with their wish-list PIN, so only they can see who they are buying for.'),
      h('div', { class: 'field' }, h('label', { for: 'santa-pin' }, 'PIN'), input),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: submit }, 'Open'),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  // For names without a PIN, the only gate: a clear reminder to open your own name and nobody else's.
  function confirmIdentity(id) {
    const p = person(id);
    if (p.linked) { pinGate(id); return; }
    const open = async () => {
      const r = await guard(S.store.santaOpen(Z.event, id, null));
      if (r === null) return;
      if (r.status === 'pin') { pinGate(id); return; }
      if (r.status !== 'ok') { fail(r.status); return; }
      Z.auth = null; enter(id, r);
      closeModal(); await refresh(); Z.screen = 'home'; render();
    };
    openModal('Confirm who you are',
      h('div', { class: 'row' },
        h('span', { class: 'avatar big ' + colorOf(id) }, p.name.charAt(0).toUpperCase()),
        h('h2', null, 'Are you ' + p.name + '?')),
      h('p', null, "You'll see who " + p.name + ' is buying a gift for.'),
      h('div', { class: 'notice warn' }, icon('alert'),
        h('span', null, "If you're not " + p.name + ', please go back. Opening this would spoil the surprise for someone else.')),
      h('button', { class: 'btn primary big', type: 'button', onclick: open }, "Yes, I'm " + p.name),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'No, go back'));
  }

  // Lets someone add themselves before names are drawn.
  function joinDialog() {
    const input = h('input', { id: 'join-name', type: 'text', maxlength: '40', autocomplete: 'given-name', placeholder: 'e.g. Jordan' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { err.textContent = 'Type your name.'; return; }
      const id = newId('p');
      const r = await guard(S.store.santaJoin(Z.event, id, name));
      if (r === null) return;
      if (r !== 'ok') { err.textContent = STATUS_TEXT[r] || STATUS_TEXT.invalid; return; }
      Z.viewer = id; Z.auth = null; LS.set(viewerKey(), id); Z.revealed = false;
      closeModal(); await refresh(); await reloadMine(); Z.screen = 'home'; render();
      toast("You're in! Add a few wishes for your Secret Santa.");
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    openModal('Join this Secret Santa',
      h('h2', null, 'Join ' + Z.data.settings.title),
      h('p', null, "Add your name to the list. You can add your wishes right away, and you'll see who you're buying for once names are drawn."),
      h('div', { class: 'field' }, h('label', { for: 'join-name' }, 'Your name'), input),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: submit }, 'Join'),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  function adminDialog() {
    const input = h('input', { id: 'pass', type: 'password', maxlength: '72', autocomplete: 'off' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = async () => {
      const pass = input.value;
      if (pass.length < 4) { err.textContent = 'Use at least 4 characters.'; return; }
      const r = await guard(S.store.santaAdminGet(Z.event, pass));
      if (r === null) return;
      if (r.status !== 'ok') { err.textContent = STATUS_TEXT[r.status] || STATUS_TEXT.bad; return; }
      Z.adminPass = pass;
      closeModal(); await openSettings();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    openModal('Organizer passcode',
      h('h2', null, 'Organizer passcode'),
      h('p', null, 'Enter the passcode that was chosen when this Secret Santa was created.'),
      S.demo && Z.event === DEMO_SAMPLE ? h('div', { class: 'notice' }, icon('alert'), h('span', null, 'Demo passcode: 1234')) : null,
      h('div', { class: 'field' }, h('label', { for: 'pass' }, 'Passcode'), input),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: submit }, 'Open Settings'),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  function wishDialog(existing) {
    const w = existing || {};
    const title = h('input', { id: 'w-title', type: 'text', maxlength: '200', placeholder: 'e.g. Wool socks', value: w.title || '' });
    const link = h('input', { id: 'w-link', type: 'url', placeholder: 'https://…', value: w.url || '' });
    const note = h('input', { id: 'w-note', type: 'text', maxlength: '300', value: w.note || '' });
    const err = h('div', { class: 'error', role: 'alert' });
    const save = async () => {
      err.textContent = '';
      const t = title.value.trim();
      if (!t) { err.textContent = 'Give the wish a name.'; title.focus(); return; }
      const raw = link.value.trim(); const url = httpsOrNull(raw);
      if (raw && !url) { err.textContent = 'The link needs to start with https://'; link.focus(); return; }
      const r = await guard(S.store.santaWishSave(Z.event, Z.viewer, Z.auth, { id: w.id || newId('w'), title: t, url, note: note.value.trim() || null }));
      if (r === null) return;
      if (r !== 'ok') { err.textContent = STATUS_TEXT[r] || STATUS_TEXT.invalid; return; }
      closeModal(); await reloadMine(); render();
    };
    openModal(existing ? 'Edit wish' : 'Add a wish',
      h('div', { class: 'row between' }, h('h2', null, existing ? 'Edit wish' : 'Add a wish'),
        h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      h('div', { class: 'field' }, h('label', { for: 'w-title' }, 'What would you like?'), title),
      h('div', { class: 'field' }, h('label', { for: 'w-link' }, 'Link (optional)'), link),
      h('div', { class: 'field' }, h('label', { for: 'w-note' }, 'Size, color or notes (optional)'), note),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: save }, 'Save wish'));
  }

  // Connects this name to a person on the site, with that person's PIN.
  function connectDialog() {
    const people = Z.data.site_people;
    const me = person(Z.viewer);
    const guess = people.find((p) => p.name.toLowerCase() === me.name.toLowerCase());
    const who = h('select', { id: 'c-who' }, people.map((p) => h('option', { value: p.id, selected: guess && guess.id === p.id }, p.name)));
    const input = h('input', { id: 'c-pin', type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'off', placeholder: '4 to 8 digits' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = async () => {
      const pin = input.value.trim();
      if (!/^[0-9]{4,8}$/.test(pin)) { err.textContent = 'Use 4 to 8 digits.'; return; }
      const r = await guard(S.store.santaLink(Z.event, Z.viewer, { person: who.value, pin }, true));
      if (r === null) return;
      if (r === 'taken') { err.textContent = 'That person is already connected to a name in this Secret Santa.'; return; }
      if (r === 'unset') { err.textContent = "You don't have a PIN yet. Open the wish lists, tap Edit my list to choose one, then come back."; return; }
      if (r !== 'ok') { err.textContent = STATUS_TEXT[r] || STATUS_TEXT.bad; return; }
      Z.auth = { pin };
      closeModal(); await refresh(); await reloadMine(); render();
      toast(Z.data.settings.drawn ? 'Connected. Your gift is in your Giving list.' : 'Connected. Your gift will appear in your Giving list once names are drawn.');
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    openModal('Connect your PIN',
      h('div', { class: 'row between' }, h('h2', null, 'Connect your PIN'), h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      h('p', null, 'From then on, this name opens only with your PIN, the gift for the person you drew is added to your Giving list, and your Secret Santa sees your regular wish list.'),
      h('div', { class: 'field' }, h('label', { for: 'c-who' }, 'Who are you on the wish lists?'), who),
      h('div', { class: 'field' }, h('label', { for: 'c-pin' }, 'Your PIN'), input),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: submit }, 'Connect'));
  }

  // ---------- screens ----------

  function demoBar() {
    if (!S.demo) return null;
    return h('div', { class: 'demo-bar' },
      h('span', null, 'Demo: changes are saved only in this browser.'),
      h('button', { type: 'button', onclick: async () => { signOut(); S.store.reset(); Z.adminPass = null; await load(); render(); toast('Demo reset.'); } }, 'Reset'));
  }
  const settingsLink = () => h('div', { style: 'text-align:center' },
    h('button', { class: 'linkbtn', type: 'button', onclick: () => (Z.adminPass ? openSettings() : adminDialog()) }, icon('lock'), 'Organizer settings (passcode)'));
  const listsLink = (label) => h('div', { style: 'text-align:center' }, h('a', { class: 'linkbtn', href: '/' }, icon('gift'), label || 'Wish lists and gift tracker'));

  // /santa: start a new Secret Santa.
  function landingScreen() {
    let edited = false;
    const title = h('input', { id: 'n-title', type: 'text', maxlength: '80', placeholder: 'e.g. 2026 Doggos' });
    const slug = h('input', { id: 'n-slug', type: 'text', maxlength: '49', placeholder: '2026-doggos', autocapitalize: 'none', spellcheck: 'false' });
    const pass = h('input', { id: 'n-pass', type: 'password', maxlength: '72', autocomplete: 'new-password', placeholder: 'At least 4 characters' });
    const preview = h('div', { class: 'small muted', style: 'overflow-wrap:anywhere' });
    const err = h('div', { class: 'error', role: 'alert' });
    const draw = () => { preview.textContent = 'Your link will be ' + location.host + '/' + (slugify(slug.value) || '…'); };
    title.addEventListener('input', () => { if (!edited) slug.value = slugify(title.value); draw(); });
    slug.addEventListener('input', () => { edited = true; draw(); });
    slug.addEventListener('blur', () => { slug.value = slugify(slug.value); draw(); });
    const create = async () => {
      err.textContent = '';
      const t = title.value.trim(); const ev = slugify(slug.value);
      if (!t) { err.textContent = 'Give your Secret Santa a name.'; title.focus(); return; }
      if (!validSlug(ev)) { err.textContent = 'The link name needs at least 2 letters or numbers.'; slug.focus(); return; }
      if (pass.value.length < 4) { err.textContent = 'Choose a passcode with at least 4 characters.'; pass.focus(); return; }
      const r = await guard(S.store.santaCreate(ev, t, pass.value));
      if (r === null) return;
      if (r === 'taken') { err.textContent = 'That link name is already in use. Try a different one.'; slug.focus(); return; }
      if (r !== 'ok') { err.textContent = STATUS_TEXT[r] || STATUS_TEXT.invalid; return; }
      const chosen = pass.value;
      await goTo('/' + ev);
      Z.adminPass = chosen;
      await openSettings();
      toast('Created! Add the details, then share your link.');
    };
    draw();
    return h('div', { class: 'stack entry' },
      demoBar(),
      h('div', { class: 'entry-head' },
        h('div', { class: 'logo' }, icon('gift')),
        h('h1', null, 'Secret Santa'),
        h('p', { class: 'muted', style: 'margin:0;max-width:320px' }, 'Draw names, keep them secret, and share wish lists. No accounts needed.')),
      h('div', { class: 'card' },
        h('h2', { style: 'font-size:20px' }, 'Start a Secret Santa'),
        h('div', { class: 'field' }, h('label', { for: 'n-title' }, 'Name of your group'), title),
        h('div', { class: 'field' }, h('label', { for: 'n-slug' }, 'Link name'), slug, preview),
        h('div', { class: 'field' }, h('label', { for: 'n-pass' }, 'Organizer passcode'), pass,
          h('div', { class: 'small muted' }, "You'll need this to change settings and draw names.")),
        err,
        h('button', { class: 'btn primary big', type: 'button', onclick: create }, 'Create')),
      h('div', { class: 'notice' }, icon('check'), h('span', null, 'After you create it, share the link. Everyone adds their own name and wishes, then you draw names.')),
      S.demo ? h('button', { class: 'btn big', type: 'button', onclick: () => goTo('/' + DEMO_SAMPLE) }, 'Open the sample group') : null,
      h('p', { class: 'small muted', style: 'text-align:center;margin:0' }, 'Joining one? Open the link your organizer sent you.'),
      listsLink());
  }

  function missingScreen() {
    return h('div', { class: 'stack entry' },
      demoBar(),
      h('div', { class: 'entry-head' },
        h('div', { class: 'logo' }, icon('gift')),
        h('h1', { style: 'font-size:30px' }, Z.ready ? "We couldn't find that Secret Santa" : "Secret Santa isn't set up on this site yet"),
        h('p', { class: 'muted', style: 'margin:0' }, Z.ready
          ? 'Check the link with your organizer. It should look like ' + location.host + '/group-name.'
          : 'Whoever runs this site needs to run supabase/santa.sql in the database first.')),
      Z.ready ? h('button', { class: 'btn primary big', type: 'button', onclick: () => goTo('/santa') }, 'Start a new Secret Santa') : null,
      listsLink());
  }

  function entryScreen() {
    const people = Z.data.people;
    const s = Z.data.settings;
    const canJoin = !s.drawn && s.allow_join && people.length < 30;
    return h('div', { class: 'stack entry' },
      demoBar(),
      h('div', { class: 'entry-head' },
        h('div', { class: 'logo' }, icon('gift')),
        h('div', { class: 'site-title' }, s.title),
        h('h1', null, 'Who are you?')),
      people.length
        ? h('div', { class: 'stack' }, people.map((p) => h('button', { class: 'person-btn', type: 'button', onclick: () => confirmIdentity(p.id) },
          h('span', { class: 'avatar ' + colorOf(p.id) }, p.name.charAt(0).toUpperCase()), h('span', { class: 'grow' }, p.name),
          p.linked ? h('span', { class: 'small muted', style: 'display:inline-flex;align-items:center;gap:4px' }, icon('lock'), 'PIN') : null, icon('chevron'))))
        : h('p', { class: 'empty', style: 'padding:8px 12px' }, canJoin ? 'Nobody has joined yet. Be the first!' : 'Nobody has been added yet.'),
      canJoin ? h('button', { class: 'btn dashed big', type: 'button', onclick: joinDialog }, icon('plus'), people.length ? "I'm not on the list yet: join" : 'Join this Secret Santa') : null,
      !canJoin && s.drawn ? h('p', { class: 'small muted', style: 'text-align:center;margin:0' }, 'Names have been drawn, so joining is closed. Not on the list? Ask the organizer.') : null,
      !canJoin && !s.drawn && !s.allow_join ? h('p', { class: 'small muted', style: 'text-align:center;margin:0' }, 'Not on the list? Ask the organizer to add you.') : null,
      h('div', { class: 'entry-foot' },
        h('div', { class: 'notice' }, icon('hidden'), h('span', null, 'Please open only your own name. Nobody is shown the full list of matches, not even the organizer.')),
        settingsLink()));
  }

  function eventCard() {
    const s = Z.data.settings;
    const rows = [];
    if (s.exchange_date) {
      const days = daysUntil(s.exchange_date);
      const when = days > 1 ? days + ' days left' : days === 1 ? 'tomorrow' : days === 0 ? 'today' : 'this has passed';
      rows.push(['Gift exchange', longDate(s.exchange_date) + ' · ' + when]);
    }
    if (s.budget) rows.push(['Budget', s.budget]);
    if (s.details) rows.push(['Details', s.details]);
    if (!rows.length) return null;
    return h('div', { class: 'card' }, rows.map(([label, value]) =>
      h('div', { class: 'field', style: 'gap:2px' }, h('div', { class: 'label' }, label), h('div', { style: 'font-weight:600' }, value))));
  }

  function wishCard(w, editable) {
    const url = httpsOrNull(w.url);
    return h('div', { class: 'card item' },
      h('div', { class: 'item-text' }, h('div', { class: 'item-title' }, w.title),
        w.price != null ? h('div', { style: 'font-weight:600' }, money(w.price)) : null,
        w.note ? h('div', { class: 'item-note' }, w.note) : null),
      editable
        ? h('div', { class: 'edit-row' },
          h('button', { class: 'btn sm', type: 'button', onclick: () => wishDialog(w) }, 'Edit'),
          h('button', { class: 'btn sm danger', type: 'button', onclick: (e) => {
            const b = e.currentTarget;
            if (b.dataset.sure) { act(S.store.santaWishDelete(Z.event, Z.viewer, Z.auth, w.id)); return; }
            b.dataset.sure = '1'; b.textContent = 'Tap again to delete';
            setTimeout(() => { delete b.dataset.sure; b.textContent = 'Delete'; }, 3000);
          } }, 'Delete'),
          url ? h('a', { class: 'btn sm', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'View item') : null)
        : url ? h('div', { class: 'actions' }, h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'View item')) : null);
  }

  function matchSection() {
    const me = person(Z.viewer);
    const match = Z.mine.match;
    if (!Z.data.settings.drawn || !match) {
      return h('div', { class: 'notice' }, icon('clock'),
        h('span', null, "Names haven't been drawn yet. Add your wishes below so your Secret Santa knows what you'd like."));
    }
    if (!Z.revealed) {
      return h('div', { class: 'card reveal' },
        h('div', { class: 'label' }, me.name + ', you are buying a gift for'),
        h('div', { class: 'reveal-cover' }, icon('hidden'), h('span', null, 'Hidden')),
        h('button', { class: 'btn primary big', type: 'button', onclick: () => { Z.revealed = true; render(); } }, icon('eye'), 'Tap to reveal'),
        h('div', { class: 'small muted', style: 'text-align:center' }, 'Make sure nobody is looking over your shoulder.'));
    }
    const ready = Z.mine.me.ready;
    return h('div', { class: 'stack' },
      h('div', { class: 'card reveal' },
        h('div', { class: 'label' }, me.name + ', you are buying a gift for'),
        h('div', { class: 'row' }, h('span', { class: 'avatar big ' + colorOf(match.id) }, match.name.charAt(0).toUpperCase()),
          h('div', { class: 'reveal-name' }, match.name)),
        h('button', { class: 'btn', type: 'button', onclick: () => { Z.revealed = false; render(); } }, icon('hidden'), 'Hide again'),
        h('div', { class: 'setting-row', style: 'border-top:1px solid var(--line)' },
          h('div', null, h('div', { class: 't' }, "I've got my gift"), h('div', { class: 'small muted' },
            Z.mine.me.tracked ? 'Also turns on when you mark the gift ordered in your Giving list' : 'Lets everyone see how many are ready')),
          h('div', { class: 'row', style: 'gap:6px' }, h('span', { class: 'switch-label' }, ready ? 'Yes' : 'No'),
            h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(ready), 'aria-label': "I've got my gift",
              onclick: () => act(S.store.santaMeSave(Z.event, Z.viewer, Z.auth, Z.mine.me.wish_note, !ready)) }, h('span'))))),
      h('div', { class: 'section-head' }, h('h2', null, match.name + "'s wish list")),
      match.wish_note ? h('div', { class: 'card' }, h('div', { class: 'label' }, 'A note from ' + match.name), h('div', null, match.wish_note)) : null,
      match.wishes.map((w) => wishCard(w, false)),
      !match.wish_note && !match.wishes.length
        ? h('p', { class: 'empty', style: 'padding:16px 12px' }, match.name + " hasn't added any wishes yet. Check back later.") : null);
  }

  // The link between this name and the rest of Gift Master.
  function connectCard() {
    const me = Z.mine.me;
    if (me.linked) {
      return h('div', { class: 'card' },
        h('div', { class: 'notice' }, icon('lock'), h('span', null, me.tracked
          ? 'Connected to your PIN. The gift for the person you drew is in your Giving list.'
          : 'Connected to your PIN. Your gift will appear in your Giving list once names are drawn.')),
        h('div', { class: 'row' },
          h('a', { class: 'btn grow', href: '/' }, icon('gift'), 'Open my Giving list'),
          h('button', { class: 'btn', type: 'button', onclick: async () => {
            const r = await guard(S.store.santaLink(Z.event, Z.viewer, { person: me.linked, pin: (Z.auth || {}).pin }, false));
            if (r === null) return; if (r !== 'ok') { fail(r); return; }
            Z.auth = null; await refresh(); await reloadMine(); render(); toast('Disconnected. This name no longer needs a PIN.');
          } }, 'Disconnect')));
    }
    if (!Z.data.site_people.length) return null;
    return h('div', { style: 'text-align:center' },
      h('button', { class: 'linkbtn', type: 'button', onclick: connectDialog }, icon('lock'), 'Have a wish list here? Connect your PIN'));
  }

  function homeScreen() {
    const me = person(Z.viewer);
    const people = Z.data.people;
    const mine = Z.mine.me;
    const readyCount = people.filter((p) => p.ready).length;
    const note = h('input', { id: 'my-note', type: 'text', maxlength: '500', placeholder: 'e.g. I love coffee and cozy socks', value: mine.wish_note || '' });
    return h('div', { class: 'stack' },
      demoBar(),
      h('div', { class: 'stack topbar', style: 'gap:0;padding:0 4px' },
        h('h1', null, Z.data.settings.title),
        h('div', { class: 'viewing' },
          h('span', { class: 'muted' }, "You're viewing as ", h('strong', null, me.name)),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => { signOut(); Z.screen = 'entry'; render(); } }, 'Change who I am'))),
      eventCard(),
      matchSection(),
      h('div', { class: 'section-head' }, h('h2', null, 'Your wish list'), h('span', { class: 'small muted' }, 'Only your Secret Santa sees this')),
      h('div', { class: 'card' },
        h('div', { class: 'field' }, h('label', { for: 'my-note' }, 'A note for your Secret Santa'), note),
        h('button', { class: 'btn', type: 'button', onclick: async () => { if (await act(S.store.santaMeSave(Z.event, Z.viewer, Z.auth, note.value, null))) toast('Note saved.'); } }, 'Save note')),
      mine.list_id
        ? h('div', { class: 'card' },
          h('div', null, 'Your Secret Santa sees your regular wish list (' + mine.wishes.length + (mine.wishes.length === 1 ? ' item' : ' items') + ').'),
          h('a', { class: 'btn', href: '/' }, 'Edit my wish list'))
        : [mine.wishes.map((w) => wishCard(w, true)),
          mine.wishes.length < 20 ? h('button', { class: 'btn dashed', type: 'button', onclick: () => wishDialog(null) }, icon('plus'), 'Add a wish') : null],
      h('div', { class: 'section-head' }, h('h2', null, "Who's in"),
        Z.data.settings.drawn ? h('span', { class: 'small muted' }, readyCount + ' of ' + people.length + ' have their gift') : null),
      h('div', { class: 'card' }, h('div', { class: 'pills' }, people.map((p) =>
        h('span', { class: 'pill ' + colorOf(p.id), style: 'display:inline-flex;align-items:center;gap:4px' }, p.ready ? icon('check') : null, p.name))),
        Z.data.settings.drawn ? h('div', { class: 'small muted' }, 'A check mark means that person has their gift ready.') : null),
      connectCard(),
      settingsLink());
  }

  // ---------- settings ----------

  async function openSettings() {
    const r = await guard(S.store.santaAdminGet(Z.event, Z.adminPass));
    if (!r || r.status !== 'ok') { if (r) fail(r.status); return false; }
    await refresh();
    const s = Z.data.settings;
    Z.draft = { title: s.title, budget: s.budget || '', exchange_date: s.exchange_date || '', details: s.details || '', allow_join: s.allow_join, new_pass: null, editing: null, people: r.people };
    Z.screen = 'settings'; render();
    return true;
  }
  async function saveSettings() {
    const d = Z.draft;
    if (d.people.some((p) => !p.name.trim())) { toast('Every person needs a name.'); return false; }
    const cfg = {
      title: d.title.trim(), budget: d.budget.trim(), exchange_date: d.exchange_date, details: d.details.trim(), allow_join: d.allow_join,
      people: d.people.map((p) => ({ id: p.id, name: p.name.trim(), exclude: p.exclude }))
    };
    if (d.new_pass) cfg.new_pass = d.new_pass;
    const status = await guard(S.store.santaAdminSave(Z.event, Z.adminPass, cfg));
    if (status === null) return false;
    if (status !== 'ok') { fail(status); return false; }
    if (d.new_pass) { Z.adminPass = d.new_pass; d.new_pass = null; }
    await refresh();
    return true;
  }
  // "Tap again" confirmation for buttons that can't be undone.
  function confirmTap(label, sureLabel, run) {
    return (e) => {
      const b = e.currentTarget;
      if (b.dataset.sure) { delete b.dataset.sure; run(); return; }
      b.dataset.sure = '1'; b.textContent = sureLabel;
      setTimeout(() => { if (b.isConnected && b.dataset.sure) { delete b.dataset.sure; b.textContent = label; } }, 4000);
    };
  }

  function settingsScreen() {
    const d = Z.draft;
    const drawn = Z.data.settings.drawn;
    const nameOf = (id) => (d.people.find((p) => p.id === id) || {}).name || '?';
    const pills = (ids) => ids.length
      ? h('div', { class: 'pills' }, ids.map((id) => h('span', { class: 'pill ' + colorOf(id, d.people) }, nameOf(id))))
      : h('div', { class: 'small muted' }, 'No rules: can be matched with anyone');

    const personCard = (p) => {
      if (d.editing !== p.id || drawn) {
        return h('div', { class: 'card' },
          h('div', { class: 'row between' },
            h('div', { class: 'row' }, h('span', { class: 'avatar ' + colorOf(p.id, d.people) }, (p.name || '?').charAt(0).toUpperCase()),
              h('div', { style: 'font-weight:600;font-size:17px' }, p.name || 'New person')),
            drawn ? null : h('button', { class: 'btn sm', type: 'button', onclick: () => { d.editing = p.id; render(); } }, 'Edit')),
          h('div', { class: 'field' }, h('div', { class: 'label' }, "Can't be matched with"), pills(p.exclude)));
      }
      const name = h('input', { id: 'p-name', type: 'text', maxlength: '40', value: p.name, oninput: (e) => { p.name = e.target.value; } });
      const others = d.people.filter((o) => o.id !== p.id);
      // Rules always apply both ways: if Alex can't get Sam, Sam can't get Alex.
      const toggle = (o) => {
        const on = p.exclude.includes(o.id);
        p.exclude = on ? p.exclude.filter((x) => x !== o.id) : p.exclude.concat(o.id);
        o.exclude = on ? o.exclude.filter((x) => x !== p.id) : o.exclude.filter((x) => x !== p.id).concat(p.id);
        render();
      };
      return h('div', { class: 'card' },
        h('div', { class: 'field' }, h('label', { for: 'p-name' }, 'Name'), name),
        others.length ? h('div', { class: 'field' }, h('div', { class: 'label' }, "Can't be matched with (tap to add or remove)"),
          h('div', { class: 'pills' }, others.map((o) => {
            const on = p.exclude.includes(o.id);
            return h('button', { class: 'pill ' + (on ? colorOf(o.id, d.people) : ''), type: 'button', 'aria-pressed': String(on), onclick: () => toggle(o) },
              on ? icon('check') : null, o.name || 'New person');
          })),
          h('div', { class: 'small muted' }, 'Useful for couples or people who already exchange gifts. The rule applies both ways.')) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn primary grow', type: 'button', onclick: () => { d.editing = null; render(); } }, 'Done'),
          h('button', { class: 'btn danger', type: 'button', onclick: confirmTap('Remove', 'Tap again to remove', () => {
            d.people = d.people.filter((x) => x.id !== p.id);
            d.people.forEach((x) => { x.exclude = x.exclude.filter((e) => e !== p.id); });
            d.editing = null; render();
          }) }, 'Remove')));
    };

    const add = h('input', { id: 'add-person', type: 'text', maxlength: '40', placeholder: 'e.g. Grandma June' });
    const addPerson = () => {
      const n = add.value.trim(); if (!n) return;
      if (d.people.some((p) => p.name.trim().toLowerCase() === n.toLowerCase())) { toast(n + ' is already on the list.'); return; }
      d.people.push({ id: newId('p'), name: n, exclude: [] }); render();
      const again = document.getElementById('add-person'); if (again) again.focus();
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') addPerson(); });

    const newPass = h('input', { id: 's-pass', type: 'password', maxlength: '72', autocomplete: 'new-password', placeholder: 'Leave blank to keep the current one',
      oninput: (e) => { d.new_pass = e.target.value.length >= 4 ? e.target.value : null; } });
    const text = (id, label, key, placeholder, max) => h('div', { class: 'field' }, h('label', { for: id }, label),
      h('input', { id, type: 'text', maxlength: String(max), placeholder, value: d[key], oninput: (e) => { d[key] = e.target.value; } }));

    const drawCard = drawn
      ? h('div', { class: 'card' },
        h('div', { class: 'notice' }, icon('check'), h('span', null, 'Names have been drawn. Everyone can now open the link and see who they are buying for.')),
        h('div', { class: 'small muted' }, 'To add or remove people or change the rules, reset the draw first. Everyone will get a new match.'),
        h('button', { class: 'btn danger', type: 'button', onclick: confirmTap('Reset the draw', 'Tap again: everyone gets a new match', async () => {
          const r = await guard(S.store.santaAdminReset(Z.event, Z.adminPass));
          if (r === null) return; if (r !== 'ok') { fail(r); return; }
          await openSettings(); toast('Draw reset. Nobody has a match now.');
        }) }, 'Reset the draw'))
      : h('div', { class: 'card' },
        h('div', { class: 'small muted' }, d.people.length < 3
          ? 'Add at least 3 people to draw names.'
          : "Drawing saves your changes, then secretly gives everyone one person to buy for. You won't be shown the matches."),
        h('button', { class: 'btn dark big', type: 'button', disabled: d.people.length < 3, onclick: confirmTap('Draw names', 'Tap again to draw names', async () => {
          if (!(await saveSettings())) return;
          const r = await guard(S.store.santaAdminDraw(Z.event, Z.adminPass));
          if (r === null) return; if (r !== 'ok') { fail(r); return; }
          await openSettings(); toast('Names drawn! Share the link with everyone.');
        }) }, icon('shuffle'), 'Draw names'));

    return h('div', { class: 'stack' },
      demoBar(),
      h('div', { class: 'row between', style: 'padding:0 4px' }, h('h1', { style: 'font-size:24px' }, 'Settings'),
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { await refresh(); Z.screen = Z.mine ? 'home' : 'entry'; render(); } }, 'Close without saving')),
      h('div', { class: 'card' },
        text('s-title', 'Name of your group', 'title', 'e.g. 2026 Doggos', 80),
        h('div', { class: 'grid2' },
          h('div', { class: 'field' }, h('label', { for: 's-date' }, 'Gift exchange date'),
            h('input', { id: 's-date', type: 'date', value: d.exchange_date, oninput: (e) => { d.exchange_date = e.target.value; } })),
          text('s-budget', 'Budget', 'budget', 'e.g. $40', 40)),
        text('s-details', 'Details (optional)', 'details', 'e.g. Bring it to dinner on the 20th', 300)),
      h('div', { class: 'card' },
        h('div', { class: 'field' }, h('div', { class: 'label' }, 'Link to share'),
          h('div', { class: 'row' }, h('div', { class: 'grow', style: 'font-weight:600;overflow-wrap:anywhere' }, location.host + '/' + Z.event),
            h('button', { class: 'btn sm', type: 'button', onclick: async () => {
              try { await navigator.clipboard.writeText(location.origin + '/' + Z.event); toast('Link copied.'); }
              catch (e) { toast('Copy it from the address bar: ' + location.host + '/' + Z.event); }
            } }, 'Copy'))),
        h('div', { class: 'setting-row', style: 'border-top:1px solid var(--line)' },
          h('div', null, h('div', { class: 't' }, 'Let people add themselves'), h('div', { class: 'small muted' }, 'Anyone with the link can join until names are drawn')),
          h('div', { class: 'row', style: 'gap:6px' }, h('span', { class: 'switch-label' }, d.allow_join ? 'On' : 'Off'),
            h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.allow_join), 'aria-label': 'Let people add themselves',
              onclick: () => { d.allow_join = !d.allow_join; render(); } }, h('span'))))),
      h('div', { class: 'section-head' }, h('h2', null, 'People'), h('span', { class: 'small muted' }, d.people.length + ' of 30')),
      d.people.map(personCard),
      !drawn && d.people.length < 30 ? h('div', { class: 'card' }, h('div', { class: 'field' }, h('label', { for: 'add-person' }, 'Add a person'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, add), h('button', { class: 'btn', type: 'button', onclick: addPerson }, 'Add')))) : null,
      h('div', { class: 'section-head' }, h('h2', null, 'Draw names')),
      drawCard,
      h('div', { class: 'card' }, h('div', { class: 'field' }, h('label', { for: 's-pass' }, 'New organizer passcode (at least 4 characters)'), newPass)),
      h('button', { class: 'btn primary big', type: 'button', onclick: async () => {
        if (await saveSettings()) { await reloadMine(); Z.screen = Z.mine ? 'home' : 'entry'; render(); toast('Settings saved.'); }
      } }, 'Save settings'));
  }

  function screen() {
    return Z.screen === 'landing' ? landingScreen()
      : Z.screen === 'missing' || !Z.data ? missingScreen()
      : Z.screen === 'settings' && Z.draft ? settingsScreen()
      : Z.screen === 'home' && Z.mine ? homeScreen() : entryScreen();
  }

  return { live, demo, demoSeed, slugFromAddress, load, screen, poll, state: Z, onPop: async () => { Z.adminPass = null; await load(); } };
};
