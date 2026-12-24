/* Gift List: a small shared wish-list app.
 *
 * - People with a list never see what has been bought for them.
 * - Gift-givers tick items off without an account.
 * - Runs in "live" mode against Supabase, or in "demo" mode where everything
 *   is saved in this browser only. The mode comes from /api/config.
 * - The "Giving" side (the gift tracker) lives in tracker.js.
 */
(function () {
  'use strict';

  // ---------- small helpers ----------

  const LS = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
    },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ } },
    del(key) { try { localStorage.removeItem(key); } catch (e) { /* storage unavailable */ } }
  };

  // Builds a DOM element. Text always goes in as text nodes, never as HTML.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const k in (props || {})) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = true;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const ICONS = {
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8c-1.500-4-6-4-6-1.500S9 8 12 8zm0 0c1.500-4 6-4 6-1.500S15 8 12 8z"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    eye: '<path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.500"/>',
    shuffle: '<path d="M4 7h3c5 0 5 10 10 10h3M4 17h3c1.700 0 2.800-1.100 3.700-2.500M20 7h-3c-1.700 0-2.800 1.100-3.700 2.500M17 4l3 3-3 3M17 14l3 3-3 3"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.500-4 4.500-5 8-5s6.500 1 8 5"/>',
    hidden: '<path d="M3 3l18 18M10.600 6.200A9.800 9.800 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-3 3.400M6.500 7.600A15 15 0 0 0 3 12s4 6 9 6a9 9 0 0 0 3-.500"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    spark: '<path d="M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800z"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.500v.010"/>',
    truck: '<path d="M3 6h11v10H3zM14 9h4l3 3v4h-7z"/><circle cx="7" cy="17.500" r="1.500"/><circle cx="17.500" cy="17.500" r="1.500"/>'
  };
  function icon(name) {
    const span = document.createElement('span');
    span.innerHTML = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>';
    return span.firstChild;
  }

  function newId(prefix) {
    return (prefix || 'x') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function newToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  function todayISO(offsetDays) {
    const d = new Date();
    d.setDate(d.getDate() + (offsetDays || 0));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function daysUntil(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const target = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  }
  function shortDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function parseMoney(text) {
    const cleaned = String(text == null ? '' : text).replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }
  function money(n) {
    if (n == null) return '';
    const v = Number(n);
    return S.data.settings.currency + (Number.isInteger(v) ? String(v) : v.toFixed(2));
  }
  function httpsOrNull(url) {
    const u = String(url || '').trim();
    return /^https:\/\/\S+$/i.test(u) ? u : null;
  }
  // A photo is either a link to the store's image or a small picture the owner uploaded.
  function imageOrNull(src) {
    const s = String(src || '').trim();
    return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : httpsOrNull(s);
  }
  // Shrinks a chosen photo to a small JPEG so it can be saved alongside the item.
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.onload = () => {
        URL.revokeObjectURL(url);
        let size = 320, quality = 0.8, out = '';
        for (let tries = 0; tries < 6; tries++) {
          const scale = Math.min(1, size / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          out = canvas.toDataURL('image/jpeg', quality);
          if (out.length <= 55000) return resolve(out);
          size = Math.round(size * 0.8); quality -= 0.08;
        }
        reject(new Error('too big'));
      };
      img.src = url;
    });
  }
  // "www.amazon.com" -> "Amazon". Used to name the store when it blocks smart fill.
  function storeName(url) {
    try {
      const parts = new URL(url).hostname.replace(/^www\./, '').split('.');
      const label = parts.length > 2 && parts[parts.length - 2].length <= 3 ? parts[parts.length - 3] : parts[parts.length - 2];
      const known = { ebay: 'eBay', rei: 'REI', ikea: 'IKEA', hm: 'H&M', bhphotovideo: 'B&H' };
      return known[label] || label.charAt(0).toUpperCase() + label.slice(1);
    } catch (e) { return 'The store'; }
  }

  // ---------- data stores ----------
  // Both stores expose the same async methods, so the screens don't care which is in use.
  // Calls that need permission return a status: 'ok', 'bad', 'locked', 'unset', 'invalid' or 'full'.

  function liveStore(cfg) {
    const base = cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/';
    const headers = { apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + cfg.supabaseAnonKey, 'Content-Type': 'application/json' };
    const rpc = (fn, body) => fetch(base + fn, { method: 'POST', headers, body: JSON.stringify(body || {}) })
      .then((r) => { if (!r.ok) { const e = new Error(fn + ' failed: ' + r.status); e.missing = r.status === 404; throw e; } return r.json(); });
    // Until supabase/wishlists.sql has been run, fall back to the older call that sends everything.
    let scoped = true;
    return Object.assign(TK.live(rpc), SA.live(rpc), HM.live(rpc), {
      wishReady: () => scoped,
      // The free version's limit, if supabase/plan.sql has been run and this site is on it. Null means unlimited.
      planGet: () => rpc('gm_plan_get').catch(() => null),
      // Has supabase/tracker.sql been run on this database? Until it has, the Giving side stays hidden.
      trackerReady: () => rpc('gm_get', { p_auth: {} }).then(() => true, () => false),
      getState: (viewer) => (scoped
        ? rpc('gm_state', { p_viewer: viewer || null }).catch((e) => { if (!e.missing) throw e; scoped = false; return rpc('gl_get_state'); })
        : rpc('gl_get_state')),
      claim: (item, name, note, token) => rpc('gl_claim', { p_item: item, p_name: name, p_note: note, p_token: token }),
      unclaim: (item, token) => rpc('gl_unclaim', { p_item: item, p_token: token }),
      adminInit: (pass) => rpc('gl_admin_init', { p_pass: pass }),
      adminLogin: (pass) => rpc('gl_admin_login', { p_pass: pass }),
      adminSave: (pass, cfg2) => rpc('gl_admin_save', { p_pass: pass, p_cfg: cfg2 }),
      adminResetPin: (pass, person) => rpc('gl_admin_reset_pin', { p_pass: pass, p_person: person }),
      pinSet: (person, pin) => rpc('gl_pin_set', { p_person: person, p_pin: pin }),
      pinLogin: (person, pin) => rpc('gl_pin_login', { p_person: person, p_pin: pin }),
      itemSave: (auth, item) => rpc('gl_item_save', { p_auth: auth, p_item: item }),
      itemDelete: (auth, id) => rpc('gl_item_delete', { p_auth: auth, p_id: id }),
      itemMove: (auth, id, dir) => rpc('gl_item_move', { p_auth: auth, p_id: id, p_dir: dir })
    });
  }

  const DEMO_KEY = 'gl-demo-v2';
  function demoSeed() {
    const item = (id, list, title, price, was, ends, note, claim, group) =>
      ({ id, list_id: list, title, url: 'https://example.com/', image_url: null, price, was_price: was, sale_ends: ends, note, claim: claim || null, group_id: group || null });
    const tracker = TK.demoSeed(); const occ = tracker.occasions[0].id;
    return {
      tracker,
      settings: { title: 'Holiday gift lists', currency: '$', smart_fill: true, admin: '1234' },
      people: [{ id: 'alex', name: 'Alex', pin: null }, { id: 'sam', name: 'Sam', pin: null }],
      lists: [
        { id: 'alex', name: 'Alex', owners: ['alex'], occasion_id: occ },
        { id: 'sam', name: 'Sam', owners: ['sam'], occasion_id: occ },
        { id: 'both', name: 'Alex & Sam', owners: ['alex', 'sam'], occasion_id: occ }
      ],
      items: [
        item('d1', 'alex', 'Portable Bluetooth speaker', 60, 80, todayISO(0), 'Black', null),
        item('d2', 'alex', 'Insulated ski gloves', 156, 195, todayISO(4), 'Grey, size 10', null),
        item('d3', 'alex', 'Meat thermometer', 52, null, null, '2-probe', null),
        item('d4', 'alex', 'Corduroy baseball cap', 39, null, null, null, { name: 'Aunt Linda', note: 'Got the black one', token: 'someone-else' }),
        item('d5', 'sam', 'Watercolor workbook', 24, null, null, 'Garden or fruit edition', null),
        item('d6', 'sam', 'Running shoes', 110, 145, todayISO(2), 'Size 8.5, wide', null, 'g-shoes'),
        item('d10', 'sam', 'Trail walking shoes', 95, null, null, 'Size 8.5, wide', null, 'g-shoes'),
        item('d7', 'sam', 'Stoneware cookie jar', 42, 60, null, null, { name: null, note: null, token: 'someone-else' }),
        item('d8', 'both', 'Cast iron Dutch oven', 85, null, null, '5.5 quart, any color', null),
        item('d9', 'both', 'Board game for two', 35, null, null, null, null)
      ]
    };
  }
  function demoStore() {
    const load = () => { const d = LS.get(DEMO_KEY, null) || demoSeed(); if (!d.tracker) d.tracker = TK.demoSeed(); return d; };
    const save = (d) => LS.set(DEMO_KEY, d);
    const canEdit = (d, listId, auth) => {
      if (auth && 'admin' in auth) return auth.admin === d.settings.admin ? 'ok' : 'bad';
      const list = d.lists.find((l) => l.id === listId);
      const person = d.people.find((p) => p.id === (auth && auth.person));
      if (!list || !person || !list.owners.includes(person.id)) return 'bad';
      if (!person.pin) return 'unset';
      return person.pin === auth.pin ? 'ok' : 'bad';
    };
    // A group needs at least two items; anything left alone goes back to being a normal item.
    const tidyGroups = (d) => {
      d.items.forEach((i) => { if (i.group_id && d.items.filter((o) => o.group_id === i.group_id).length < 2) i.group_id = null; });
    };
    const tracker = TK.demo(load, save);
    const api = Object.assign({}, tracker, SA.demo(load, save), HM.demo(load, save), {
      trackerReady() { return true; },
      wishReady() { return true; },
      planGet() { return null; },   // the demo is never limited
      // Like the database, this leaves out what has been bought on the viewer's own lists.
      getState(viewer) {
        const d = load();
        const owned = (listId) => ((d.lists.find((l) => l.id === listId) || {}).owners || []).includes(viewer);
        const claimOf = (i) => {
          if (!i.claim || owned(i.list_id)) return null;
          const gift = d.tracker.gifts.find((g) => g.list_item_id === i.id);
          return { name: i.claim.name, note: i.claim.note, tracked: !!gift, status: gift && ['idea', 'to_buy'].includes(gift.status) ? 'claimed' : 'bought' };
        };
        return {
          settings: { title: d.settings.title, currency: d.settings.currency, smart_fill: d.settings.smart_fill, has_admin: true },
          people: d.people.map((p) => ({ id: p.id, name: p.name, has_pin: !!p.pin })),
          occasions: d.tracker.occasions,
          lists: d.lists.map((l) => Object.assign({}, l, { occasion_id: l.occasion_id || null,
            occasion: (d.tracker.occasions.find((o) => o.id === l.occasion_id) || {}).name || null })),
          items: d.items.map((i) => Object.assign({}, i, { claim: claimOf(i) }))
        };
      },
      listOccasion(auth, listId, occasion, fresh) {
        const d = load();
        const status = canEdit(d, listId, auth);
        if (status !== 'ok') return { status };
        const list = d.lists.find((l) => l.id === listId);
        if (occasion && !d.tracker.occasions.some((o) => o.id === occasion)) return { status: 'invalid' };
        let removed = 0;
        if (fresh) {
          const current = d.tracker.occasions.find((o) => o.id === list.occasion_id);
          if (!current || !current.on_date || current.on_date > todayISO()) return { status: 'early' };
          const mine = d.items.filter((i) => i.list_id === listId);
          const bought = mine.filter((i) => { const g = d.tracker.gifts.find((x) => x.list_item_id === i.id); return i.claim && (!g || !['idea', 'to_buy'].includes(g.status)); });
          const gone = mine.filter((i) => bought.includes(i) || (i.group_id && bought.some((b) => b.group_id === i.group_id)));
          removed = gone.length;
          d.items = d.items.filter((i) => !gone.includes(i));
          gone.forEach((i) => tracker.claimRemoved(d, i.id, false));
          d.items.filter((i) => i.list_id === listId && i.claim).forEach((i) => { i.claim = null; tracker.claimRemoved(d, i.id, true); });
          tidyGroups(d);
        }
        list.occasion_id = occasion || null;
        save(d);
        return { status: 'ok', removed, kept: d.items.filter((i) => i.list_id === listId).length };
      },
      claim(itemId, name, note, token) {
        const d = load(); const it = d.items.find((i) => i.id === itemId);
        if (!it || it.claim) return false;
        if (it.group_id && d.items.some((o) => o.group_id === it.group_id && o.claim)) return false;
        it.claim = { name: name || null, note: note || null, token }; save(d); return true;
      },
      unclaim(itemId, token) {
        const d = load(); const it = d.items.find((i) => i.id === itemId);
        if (!it || !it.claim || it.claim.token !== token) return false;
        it.claim = null; tracker.claimRemoved(d, itemId, true); save(d); return true;
      },
      adminInit() { return 'bad'; },
      adminLogin(pass) { return pass === load().settings.admin ? 'ok' : 'bad'; },
      adminSave(pass, cfg) {
        const d = load();
        if (pass !== d.settings.admin) return 'bad';
        if (cfg.lists.length > 10) return 'full';
        d.settings.title = cfg.title || d.settings.title;
        d.settings.smart_fill = !!cfg.smart_fill;
        if (cfg.new_pass) d.settings.admin = cfg.new_pass;
        d.people = cfg.people.map((p) => ({ id: p.id, name: p.name, pin: (d.people.find((o) => o.id === p.id) || {}).pin || null }));
        d.lists = cfg.lists.map((l) => ({ id: l.id, name: l.name, owners: l.owners.filter((o) => d.people.some((p) => p.id === o)),
          occasion_id: (d.lists.find((o) => o.id === l.id) || {}).occasion_id || null }));
        d.items.filter((i) => !d.lists.some((l) => l.id === i.list_id)).forEach((i) => tracker.claimRemoved(d, i.id, false));
        d.items = d.items.filter((i) => d.lists.some((l) => l.id === i.list_id));
        save(d); return 'ok';
      },
      adminResetPin(pass, personId) {
        const d = load();
        if (pass !== d.settings.admin) return 'bad';
        const p = d.people.find((x) => x.id === personId); if (p) p.pin = null;
        save(d); return 'ok';
      },
      pinSet(personId, pin) {
        if (!/^[0-9]{4,8}$/.test(pin)) return 'invalid';
        const d = load(); const p = d.people.find((x) => x.id === personId);
        if (!p || p.pin) return 'bad';
        p.pin = pin; save(d); return 'ok';
      },
      pinLogin(personId, pin) {
        const p = load().people.find((x) => x.id === personId);
        if (!p || !p.pin) return 'unset';
        return p.pin === pin ? 'ok' : 'bad';
      },
      itemSave(auth, item) {
        const d = load();
        const status = canEdit(d, item.list_id, auth);
        if (status !== 'ok') return status;
        const record = Object.assign({}, item); delete record.group_with;
        record.group_id = null;
        const partner = d.items.find((i) => i.id === item.group_with && i.id !== item.id);
        if (item.group_with && (!partner || partner.list_id !== item.list_id)) return 'invalid';
        if (partner) { partner.group_id = partner.group_id || newId('g'); record.group_id = partner.group_id; }
        const existing = d.items.find((i) => i.id === item.id);
        if (existing) Object.assign(existing, record);
        else { d.items.push(Object.assign({ claim: null }, record)); HM.feedNote(d, 'list_added', { list_id: record.list_id }); }
        tidyGroups(d); save(d); return 'ok';
      },
      itemDelete(auth, id) {
        const d = load(); const it = d.items.find((i) => i.id === id);
        if (!it) return 'ok';
        const status = canEdit(d, it.list_id, auth);
        if (status !== 'ok') return status;
        d.items = d.items.filter((i) => i.id !== id); tracker.claimRemoved(d, id, false); tidyGroups(d); save(d); return 'ok';
      },
      itemMove(auth, id, dir) {
        const d = load(); const it = d.items.find((i) => i.id === id);
        if (!it) return 'ok';
        const status = canEdit(d, it.list_id, auth);
        if (status !== 'ok') return status;
        const same = d.items.filter((i) => i.list_id === it.list_id);
        const pos = same.indexOf(it); const other = same[pos + dir];
        if (other) { const a = d.items.indexOf(it), b = d.items.indexOf(other); d.items[a] = other; d.items[b] = it; save(d); }
        return 'ok';
      }
    });
    delete api.claimRemoved;
    // Make every method async so it matches the live store.
    const wrapped = {};
    Object.keys(api).forEach((k) => { wrapped[k] = (...args) => Promise.resolve(api[k](...args)); });
    wrapped.reset = () => { LS.del(DEMO_KEY); LS.del('gl-tokens'); LS.del('gl-fills'); S.tracker = null; };
    return wrapped;
  }

  // ---------- app state ----------

  const S = {
    demo: true,
    smartFillReady: false,   // true when the server has an Anthropic key
    store: null,
    data: null,              // settings, people, lists, items
    viewer: LS.get('gl-viewer', null),   // 'guest' or a person id
    listId: null,
    screen: 'entry',         // 'entry' | 'list' | 'tracker' | 'settings'
    trackerReady: false,     // true when the database has the giving tracker's tables
    wishReady: false,        // true when the database hides purchases itself and knows about occasions
    tracker: null,           // the viewer's giving tracker, once their PIN has opened it
    adminPass: null,         // kept in memory only
    pins: {},                // person id -> PIN, kept in memory only
    editing: false,
    pickerOpen: false,
    draft: null              // working copy of the configuration on the settings screen
  };
  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal-root');

  const person = (id) => S.data.people.find((p) => p.id === id);
  const listById = (id) => S.data.lists.find((l) => l.id === id);
  const colorOf = (personId) => 'c' + (Math.max(0, S.data.people.findIndex((p) => p.id === personId)) % 4);
  const viewerName = () => (S.viewer === 'guest' ? 'a guest' : (person(S.viewer) || {}).name);
  const ownsList = (list) => S.viewer !== 'guest' && list.owners.includes(S.viewer);
  const tokens = () => LS.get('gl-tokens', {});

  // The permission to send with an edit: the admin passcode, or this viewer's PIN.
  function authFor(list) {
    if (S.adminPass) return { admin: S.adminPass };
    if (list && ownsList(list) && S.pins[S.viewer]) return { person: S.viewer, pin: S.pins[S.viewer] };
    return null;
  }

  async function refresh() {
    S.data = await S.store.getState(S.viewer);
    S.wishReady = S.store.wishReady();
    document.title = S.data.settings.title;
    if (S.viewer && S.viewer !== 'guest' && !person(S.viewer)) { S.viewer = null; LS.del('gl-viewer'); }
    if (!S.viewer) S.screen = 'entry';
    if (!listById(S.listId)) S.listId = defaultList();
  }
  function defaultList() {
    const lists = S.data.lists;
    const notMine = lists.find((l) => !ownsList(l));
    return (notMine || lists[0] || {}).id || null;
  }

  let toastTimer = null;
  function toast(message) {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    document.body.append(h('div', { class: 'toast', role: 'status' }, message));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => document.querySelectorAll('.toast').forEach((t) => t.remove()), 4000);
  }
  const STATUS_TEXT = {
    bad: "That code isn't right. Try again.",
    locked: 'Too many wrong tries. Wait 15 minutes and try again.',
    invalid: "Something in that form isn't valid. Check it and try again.",
    full: "That's the maximum allowed.",
    unset: 'No code has been set yet.',
    early: "You can start a list fresh once the occasion it's for has passed."
  };
  function fail(status) { toast(STATUS_TEXT[status] || "That didn't work. Please try again."); }
  async function guard(promise) {
    try { return await promise; } catch (e) { toast("Couldn't reach the server. Check your connection and try again."); return null; }
  }

  // ---------- dialogs ----------

  function closeModal() { $modal.textContent = ''; }
  function openModal(label, ...content) {
    const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, content);
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) closeModal(); } }, sheet);
    $modal.textContent = '';
    $modal.append(overlay);
    const first = sheet.querySelector('input, button');
    if (first) first.focus();
  }

  function confirmIdentity(personId) {
    const p = person(personId);
    const mine = S.data.lists.filter((l) => l.owners.includes(personId)).map((l) => l.name);
    openModal('Confirm who you are',
      h('div', { class: 'row' },
        h('span', { class: 'avatar big ' + colorOf(personId) }, p.name.charAt(0).toUpperCase()),
        h('h2', null, 'Are you ' + p.name + '?')),
      h('p', null, "You'll see every list and can mark gifts as bought for other people."),
      h('p', null, 'On ', h('strong', null, mine.length ? mine.join(' and ') : 'your own list'),
        ", we'll hide what has been bought, so your gifts stay a surprise."),
      h('button', { class: 'btn primary big', type: 'button', onclick: () => { closeModal(); enterAs(personId); } }, "Yes, I'm " + p.name),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'No, go back'));
  }
  async function enterAs(viewer) {
    S.viewer = viewer; LS.set('gl-viewer', viewer);
    S.pins = {}; S.editing = false; S.tracker = null;
    // Load again as this viewer: the database leaves out what has been bought on their own list.
    try { await refresh(); } catch (e) { toast("Couldn't reach the server. Check your connection and try again."); }
    S.listId = defaultList(); S.screen = 'list';
    await goHome();
    render();
  }
  // People with a name here land on the home screen (once supabase/seasons.sql has been run).
  async function goHome() {
    if (!S.homeReady || !S.viewer || S.viewer === 'guest' || !person(S.viewer)) return false;
    try { await HM.load(); } catch (e) { return false; }
    S.screen = 'home'; S.editing = false;
    return true;
  }

  function buyDialog(item, list) {
    // Someone with a name here can also put the gift straight into their Giving list.
    const meP = S.trackerReady && S.viewer !== 'guest' && !ownsList(list) ? person(S.viewer) : null;
    const name = h('input', { id: 'buy-name', type: 'text', maxlength: '60', autocomplete: 'name', placeholder: 'e.g. Aunt Linda', value: meP ? meP.name : LS.get('gl-name', '') });
    const note = h('input', { id: 'buy-note', type: 'text', maxlength: '200', placeholder: 'e.g. Got the black one' });
    const owners = list.owners.map((o) => (person(o) || {}).name).filter(Boolean).join(' and ') || 'The list owner';
    const err = h('div', { class: 'error', role: 'alert' });
    const done = async (ok, token, message) => {
      if (ok) { const t = tokens(); t[item.id] = token; LS.set('gl-tokens', t); if (message) toast(message); }
      else toast('Someone else just bought that one, or another option from the same group.');
      closeModal(); await refresh(); if (S.tracker) await TK.load(); render();
    };
    const submit = async () => {
      const token = newToken();
      const n = name.value.trim();
      if (!meP) LS.set('gl-name', n);
      const ok = await guard(S.store.claim(item.id, n, note.value.trim(), token));
      if (ok !== null) done(ok, token);
    };

    // "Who's it from?": the viewer, plus anyone they're giving it with (never the list's owners).
    let withIds = [];
    const partners = meP ? S.data.people.filter((p) => p.id !== meP.id && !list.owners.includes(p.id)) : [];
    const fromRow = h('div', { class: 'pills' });
    const drawFrom = () => {
      fromRow.textContent = '';
      fromRow.append(h('span', { class: 'pill c0' }, icon('check'), 'You'));
      partners.forEach((p) => {
        const on = withIds.includes(p.id);
        fromRow.append(h('button', { class: 'pill ' + (on ? 'c0' : ''), type: 'button', 'aria-pressed': String(on),
          onclick: () => { withIds = on ? withIds.filter((x) => x !== p.id) : withIds.concat(p.id); drawFrom(); } }, on ? icon('check') : null, p.name));
      });
    };
    const needPin = meP && !S.pins[meP.id];
    const creating = meP && !meP.has_pin;
    const pin = h('input', { id: 'buy-pin', type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'off', placeholder: '4 to 8 digits' });
    const submitTracked = async () => {
      err.textContent = '';
      if (needPin && !S.pins[meP.id]) {
        const value = pin.value.trim();
        if (!/^[0-9]{4,8}$/.test(value)) { err.textContent = 'Enter your PIN (4 to 8 digits), or mark it as bought without tracking.'; return; }
        const status = await guard(creating ? S.store.pinSet(meP.id, value) : S.store.pinLogin(meP.id, value));
        if (status === null) return;
        if (status !== 'ok') { err.textContent = STATUS_TEXT[status] || STATUS_TEXT.bad; return; }
        S.pins[meP.id] = value;
      }
      const token = newToken();
      const r = await guard(S.store.claimTracked({ person: meP.id, pin: S.pins[meP.id] }, item.id, withIds, note.value.trim(), token, TK.currentOccasion()));
      if (r === null) return;
      if (r !== 'ok' && r !== 'taken') { err.textContent = STATUS_TEXT[r] || STATUS_TEXT.invalid; return; }
      done(r === 'ok', token, 'Marked as bought and added to your Giving list.');
    };
    if (meP) drawFrom();

    openModal('Mark as bought',
      h('div', { class: 'stack', style: 'gap:6px' }, h('h2', null, 'Mark as bought?'),
        h('div', { class: 'muted' }, item.title + (item.price != null ? ' · ' + money(item.price) : ''))),
      meP ? (partners.length ? h('div', { class: 'field' }, h('div', { class: 'label' }, "Who's it from?"), fromRow) : null)
        : h('div', { class: 'field' }, h('label', { for: 'buy-name' }, 'Your name (optional)'), name),
      h('div', { class: 'field' }, h('label', { for: 'buy-note' }, 'Note for other gift-givers (optional)'), note),
      needPin ? h('div', { class: 'field' }, h('label', { for: 'buy-pin' }, creating ? 'Create your PIN' : meP.name + "'s PIN"), pin,
        h('div', { class: 'small muted' }, 'Your PIN keeps your Giving list private.')) : null,
      h('div', { class: 'notice' }, icon('hidden'), h('span', null, owners + " won't see any of this. Other gift-givers will see who bought it" +
        (meP ? ', and it goes into the Giving list of everyone it’s from.' : '.'))),
      err,
      meP ? h('button', { class: 'btn primary big', type: 'button', onclick: submitTracked }, 'Mark as bought and track it')
        : h('button', { class: 'btn primary big', type: 'button', onclick: submit }, 'Mark as bought'),
      meP ? h('button', { class: 'btn big', type: 'button', onclick: submit }, 'Mark as bought without tracking') : null,
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  // Asks for the viewer's PIN (or lets them create one), then turns on editing,
  // or runs `then` instead (used to open the Giving list).
  function pinDialog(then) {
    const me = person(S.viewer);
    const creating = !me.has_pin;
    const input = h('input', { id: 'pin', type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'off', placeholder: '4 to 8 digits' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = async () => {
      const pin = input.value.trim();
      if (!/^[0-9]{4,8}$/.test(pin)) { err.textContent = 'Use 4 to 8 digits.'; return; }
      const status = await guard(creating ? S.store.pinSet(me.id, pin) : S.store.pinLogin(me.id, pin));
      if (status === null) return;
      if (status !== 'ok') { err.textContent = STATUS_TEXT[status] || STATUS_TEXT.bad; return; }
      S.pins[me.id] = pin;
      closeModal(); await refresh();
      if (then) await then(); else S.editing = true;
      render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    openModal('Enter your PIN',
      h('h2', null, creating ? 'Create your PIN' : 'Enter your PIN'),
      h('p', null, creating
        ? "Pick a PIN so only you can change your list and open your Giving list. You'll need it each time."
        : (then ? 'Enter your PIN to open your Giving list.' : 'Enter your PIN to change your list.')),
      h('div', { class: 'field' }, h('label', { for: 'pin' }, me.name + "'s PIN"), input),
      S.demo && creating ? h('p', { class: 'small muted' }, 'This is a demo, so the PIN is only saved in this browser.') : null,
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: submit }, creating ? 'Save PIN' : (then ? 'Open' : 'Unlock editing')),
      !creating ? h('p', { class: 'small muted' }, 'Forgot it? Whoever runs this site can reset it in Settings.') : null,
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  function adminDialog() {
    const creating = !S.data.settings.has_admin;
    const input = h('input', { id: 'pass', type: 'password', maxlength: '72', autocomplete: 'off' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = async () => {
      const pass = input.value;
      if (pass.length < 4) { err.textContent = 'Use at least 4 characters.'; return; }
      const status = await guard(creating ? S.store.adminInit(pass) : S.store.adminLogin(pass));
      if (status === null) return;
      if (status !== 'ok') { err.textContent = STATUS_TEXT[status] || STATUS_TEXT.bad; return; }
      S.adminPass = pass;
      closeModal(); await refresh(); openSettings();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    openModal('Admin passcode',
      h('h2', null, creating ? 'Create the admin passcode' : 'Admin passcode'),
      h('p', null, creating
        ? "This passcode opens Settings, where you create lists and reset PINs. Keep it to yourself."
        : 'Enter the admin passcode to open Settings.'),
      S.demo ? h('div', { class: 'notice' }, icon('alert'), h('span', null, 'Demo passcode: 1234')) : null,
      h('div', { class: 'field' }, h('label', { for: 'pass' }, 'Passcode'), input),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: submit }, creating ? 'Save passcode' : 'Open Settings'),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  // Says which occasion a list is for, and rolls the list over once that occasion has passed.
  function occasionDialog(list) {
    const occasions = S.data.occasions || [];
    const current = occasions.find((o) => o.id === list.occasion_id);
    const passed = !!current && !!current.on_date && current.on_date <= todayISO();
    const canAdd = S.trackerReady && S.viewer !== 'guest' && !!S.pins[S.viewer];   // a new occasion needs a person's PIN
    const sel = h('select', { id: 'lo-occasion' }, h('option', { value: '' }, 'No occasion'),
      occasions.map((o) => h('option', { value: o.id, selected: o.id === list.occasion_id }, o.name)),
      canAdd ? h('option', { value: '+' }, 'A new occasion…') : null);
    const name = h('input', { id: 'lo-name', type: 'text', maxlength: '60', placeholder: "e.g. Sam's birthday" });
    const date = h('input', { id: 'lo-date', type: 'date' });
    const fresh = h('div', { class: 'stack', style: 'gap:8px' },
      h('div', { class: 'field' }, h('label', { for: 'lo-name' }, 'Name'), name),
      h('div', { class: 'field' }, h('label', { for: 'lo-date' }, 'Date (optional)'), date));
    let startFresh = false;
    const freshSwitch = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': 'Start the list fresh',
      onclick: () => { startFresh = !startFresh; freshSwitch.setAttribute('aria-checked', String(startFresh)); warn.hidden = !startFresh; } }, h('span'));
    const warn = h('div', { class: 'notice warn' }, icon('alert'), h('span', null,
      'Starting fresh takes everything that was bought off the list, which shows you what you were given. Everything else stays, and gift-givers can pick from it again. This can’t be undone.'));
    warn.hidden = true;
    const freshRow = h('div', { class: 'setting-row' }, h('div', null, h('div', { class: 't' }, 'Start the list fresh'),
      h('div', { class: 'small muted' }, 'For now that ' + (current || {}).name + ' is over')), freshSwitch);
    const err = h('div', { class: 'error', role: 'alert' });
    const draw = () => { fresh.hidden = sel.value !== '+'; };
    sel.addEventListener('change', draw); draw();
    const save = async () => {
      err.textContent = '';
      let id = sel.value;
      if (id === '+') {
        const n = name.value.trim();
        if (!n) { err.textContent = 'Give the occasion a name.'; return; }
        id = newId('o');
        const made = await guard(S.store.occasionSave({ person: S.viewer, pin: S.pins[S.viewer] }, { id, name: n, on_date: date.value || null }));
        if (made === null) return;
        if (made !== 'ok') { err.textContent = STATUS_TEXT[made] || STATUS_TEXT.invalid; return; }
      }
      const r = await guard(S.store.listOccasion(authFor(list), list.id, id || null, startFresh));
      if (r === null) return;
      if (r.status !== 'ok') { err.textContent = STATUS_TEXT[r.status] || STATUS_TEXT.invalid; return; }
      closeModal(); await refresh(); if (S.tracker) await TK.load(); render();
      toast(startFresh ? r.removed + (r.removed === 1 ? ' bought item' : ' bought items') + ' taken off, ' + r.kept + ' carried over.' : 'Saved.');
    };
    openModal('Occasion',
      h('div', { class: 'row between' }, h('h2', null, 'Occasion'), h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      h('div', { class: 'field' }, h('label', { for: 'lo-occasion' }, 'What is ' + list.name + '’s list for?'), sel,
        h('div', { class: 'small muted' }, 'Gifts claimed from this list are filed under this occasion in the giver’s Giving list.')),
      fresh,
      passed ? freshRow : current && current.on_date ? h('div', { class: 'small muted' }, 'After ' + current.name + ', come back here to start the list fresh for the next occasion.') : null,
      warn, err,
      h('button', { class: 'btn primary big', type: 'button', onclick: save }, 'Save'));
  }

  // ---------- add / edit an item ----------

  function fillsLeft() {
    const f = LS.get('gl-fills', {});
    return Math.max(0, 3 - (f.day === todayISO() ? f.count : 0));
  }
  // Reads a product page. Returns { ok: true, item } or { ok: false, message }.
  async function smartFill(url) {
    if (S.demo && fillsLeft() === 0) return { ok: false, message: "You've used today's 3 demo smart fills. You can still type the details in below." };
    let result;
    try {
      const r = await fetch('/api/smart-fill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      result = await r.json();
    } catch (e) { result = { ok: false, reason: 'error' }; }
    if (S.demo && result.reason !== 'not_configured' && result.reason !== 'limit') {
      const f = LS.get('gl-fills', {});
      LS.set('gl-fills', { day: todayISO(), count: (f.day === todayISO() ? f.count : 0) + 1 });
    }
    if (result.ok) return result;
    const store = result.store || storeName(url);
    const messages = {
      blocked: store + " blocked us from reading this page. That's the store's limit, not a problem with your link. Fill in the details below.",
      limit: "Smart fill has hit today's limit. Fill in the details below, or try again tomorrow.",
      not_configured: "Smart fill isn't set up on this site yet. Fill in the details below.",
      unreadable: "We opened the page at " + store + " but couldn't find the item details. Fill them in below."
    };
    return { ok: false, message: messages[result.reason] || "Smart fill didn't work this time. Fill in the details below." };
  }
  // On the free version, a list holds a set number of things until the site is unlocked.
  const freeLimit = () => (S.plan && S.plan.limit != null ? S.plan.limit : null);
  const listIsFull = (list) => freeLimit() !== null && S.data.items.filter((i) => i.list_id === list.id).length >= freeLimit();
  function unlockDialog() {
    const err = h('div', { class: 'error', role: 'alert' });
    const pay = async (e) => {
      const b = e.currentTarget; b.disabled = true; err.textContent = '';
      try {
        const r = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const out = await r.json();
        if (r.ok && httpsOrNull(out.url)) { location.href = out.url; return; }
        err.textContent = out.error || "Couldn't start the payment. Please try again.";
      } catch (x) { err.textContent = "Couldn't reach the server. Check your connection and try again."; }
      b.disabled = false;
    };
    openModal('This list is full',
      h('div', { class: 'row between' }, h('h2', null, 'This list is full'), h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Close')),
      h('p', null, 'The free version holds ' + freeLimit() + ' things on each list. Unlocking takes the limit off every list on this site, for good.'),
      S.unlockReady
        ? [h('div', { class: 'notice' }, icon('check'), h('span', null, 'One payment of ' + S.unlockPrice + '. No subscription, and nobody needs an account. You pay on Stripe\'s secure page.')),
          err,
          h('button', { class: 'btn primary big', type: 'button', onclick: pay }, 'Unlock for ' + S.unlockPrice)]
        : h('div', { class: 'notice warn' }, icon('alert'), h('span', null, 'Whoever runs this site can unlock it. You can still edit or remove things to make room.')));
  }
  // After paying, Stripe sends the visitor back with ?unlocked=1. The unlock itself arrives
  // separately (Stripe tells the server), so wait a few seconds for it to land.
  async function finishUnlock() {
    if (!/[?&]unlocked=1/.test(location.search)) return;
    history.replaceState(null, '', location.pathname);
    for (let i = 0; i < 8; i++) {
      S.plan = await S.store.planGet().catch(() => S.plan);
      if (!S.plan || S.plan.unlocked) { toast('Thank you! Every list here is now unlimited.'); render(); return; }
      await new Promise((r) => setTimeout(r, 2000));
    }
    toast('Your payment went through. The unlock is taking a moment; refresh the page shortly.');
  }

  function itemDialog(existing, list) {
    const editable = S.data.lists.filter((l) => S.adminPass || (ownsList(l) && S.pins[S.viewer]));
    const it = existing || {};
    let imageUrl = imageOrNull(it.image_url);

    const link = h('input', { id: 'f-link', type: 'url', placeholder: 'https://…', value: it.url || '' });
    const title = h('input', { id: 'f-title', type: 'text', maxlength: '200', value: it.title || '' });
    const price = h('input', { id: 'f-price', type: 'text', inputmode: 'decimal', placeholder: S.data.settings.currency + '0', value: it.price != null ? money(it.price) : '' });
    const was = h('input', { id: 'f-was', type: 'text', inputmode: 'decimal', placeholder: 'Only if on sale', value: it.was_price != null ? money(it.was_price) : '' });
    const ends = h('input', { id: 'f-ends', type: 'date', value: it.sale_ends || '' });
    const note = h('input', { id: 'f-note', type: 'text', maxlength: '300', value: it.note || '' });
    const listSel = h('select', { id: 'f-list' }, editable.map((l) => h('option', { value: l.id, selected: l.id === (it.list_id || list.id) }, l.name)));
    const groupSel = h('select', { id: 'f-group' });
    const groupField = h('div', { class: 'field' }, h('label', { for: 'f-group' }, 'Either/or (optional)'), groupSel,
      h('div', { class: 'small muted' }, 'Link this with another item when you only want one of them.'));
    // Options: one per ungrouped item, and one per existing group, in the chosen list.
    const drawGroups = () => {
      const others = S.data.items.filter((i) => i.list_id === listSel.value && i.id !== it.id);
      const seen = new Set(); const options = [];
      others.forEach((i) => {
        if (i.group_id && seen.has(i.group_id)) return;
        if (i.group_id) seen.add(i.group_id);
        const names = i.group_id ? others.filter((o) => o.group_id === i.group_id).map((o) => o.title) : [i.title];
        options.push({ id: i.id, group: i.group_id, label: 'Only one of this or: ' + names.join(' or ') });
      });
      groupSel.textContent = '';
      groupSel.append(h('option', { value: '' }, 'No, I want this on its own'),
        ...options.map((o) => h('option', { value: o.id, selected: !!it.group_id && o.group === it.group_id && listSel.value === it.list_id }, o.label)));
      groupField.hidden = options.length === 0;
    };
    listSel.addEventListener('change', drawGroups);
    const status = h('div', { role: 'status' });
    const photoBox = h('div');
    const off = h('div', { class: 'row small', style: 'color:var(--amber-dark)' });
    const err = h('div', { class: 'error', role: 'alert' });
    const fillInfo = h('div', { class: 'small muted' });

    const picker = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Choose a photo' });
    picker.addEventListener('change', async () => {
      const file = picker.files && picker.files[0];
      picker.value = '';
      if (!file) return;
      try { imageUrl = await shrinkPhoto(file); drawPhoto(); }
      catch (e) { toast("That photo couldn't be used. Try a different one."); }
    });
    const drawPhoto = () => {
      photoBox.textContent = '';
      const choose = h('button', { class: 'btn sm', type: 'button', onclick: () => picker.click() }, imageUrl ? 'Use a different photo' : 'Add a photo');
      if (!imageUrl) { photoBox.append(h('div', { class: 'field' }, h('div', { class: 'label' }, 'Photo (optional)'), h('div', null, choose)), picker); return; }
      const uploaded = imageUrl.startsWith('data:');
      const img = h('img', { class: 'photo', src: imageUrl, alt: '', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => { imageUrl = null; drawPhoto(); });
      photoBox.append(h('div', { class: 'row' }, img,
        h('div', { class: 'stack', style: 'gap:6px' }, h('div', { class: 'small muted' }, uploaded ? 'Your photo' : 'Photo found on the page'),
          h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, choose,
            h('button', { class: 'btn sm', type: 'button', onclick: () => { imageUrl = null; drawPhoto(); } }, 'Remove photo')))), picker);
    };
    const drawOff = () => {
      off.textContent = '';
      const p = parseMoney(price.value), w = parseMoney(was.value);
      if (p != null && w != null && w > p) off.append(h('span', { class: 'badge' }, Math.round((w - p) / w * 100) + '% off'), 'Worked out from the two prices');
    };
    const drawFillInfo = () => { fillInfo.textContent = S.demo ? 'Demo: ' + fillsLeft() + ' of 3 smart fills left today on this device.' : ''; };
    price.addEventListener('input', drawOff); was.addEventListener('input', drawOff);
    const say = (kind, text) => { status.textContent = ''; status.append(h('div', { class: 'notice' + (kind === 'warn' ? ' warn' : '') }, icon(kind === 'warn' ? 'alert' : 'check'), h('span', null, text))); };

    const fillBtn = h('button', { class: 'btn dark block', type: 'button' }, icon('spark'), 'Fill in the details for me');
    fillBtn.addEventListener('click', async () => {
      const url = httpsOrNull(link.value);
      if (!url) { say('warn', 'Paste a full link that starts with https:// first.'); return; }
      fillBtn.disabled = true; status.textContent = ''; status.append(h('div', { class: 'small muted' }, 'Reading the page…'));
      const result = await smartFill(url);
      fillBtn.disabled = false; drawFillInfo();
      if (!result.ok) { say('warn', result.message); return; }
      const d = result.item;
      if (d.title) title.value = d.title;
      if (d.price != null) price.value = money(d.price);
      was.value = d.was_price != null ? money(d.was_price) : '';
      ends.value = d.sale_ends || '';
      if (d.note) note.value = d.note;
      if (httpsOrNull(d.image_url)) imageUrl = httpsOrNull(d.image_url);
      drawPhoto(); drawOff();
      say('ok', 'Filled in from the link. Check the details, then save.');
    });

    const save = async () => {
      err.textContent = '';
      const t = title.value.trim();
      if (!t) { err.textContent = 'Give the item a name.'; title.focus(); return; }
      const rawLink = link.value.trim();
      const url = httpsOrNull(rawLink);
      if (rawLink && !url) { err.textContent = 'The link needs to start with https://'; link.focus(); return; }
      const target = listById(listSel.value);
      const p = parseMoney(price.value); let w = parseMoney(was.value);
      if (w != null && (p == null || w <= p)) w = null;
      const record = {
        id: it.id || newId('i'), list_id: target.id, title: t, url, image_url: imageUrl,
        price: p, was_price: w, sale_ends: w != null && ends.value ? ends.value : null, note: note.value.trim() || null,
        group_with: groupSel.value || null
      };
      const result = await guard(S.store.itemSave(authFor(target), record));
      if (result === null) return;
      if (result !== 'ok') { err.textContent = STATUS_TEXT[result] || STATUS_TEXT.invalid; return; }
      closeModal(); await refresh(); render();
    };

    drawPhoto(); drawOff(); drawFillInfo(); drawGroups();
    const smart = S.data.settings.smart_fill;
    openModal(existing ? 'Edit item' : 'Add an item',
      h('div', { class: 'row between' }, h('h2', null, existing ? 'Edit item' : 'Add an item'),
        h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      h('div', { class: 'field' }, h('label', { for: 'f-link' }, smart ? 'Paste a link to the item' : 'Link to the item (optional)'), link),
      smart ? fillBtn : null, smart ? fillInfo : null, status,
      h('div', { class: 'field' }, h('label', { for: 'f-title' }, 'Name'), title),
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('label', { for: 'f-price' }, 'Price now'), price),
        h('div', { class: 'field' }, h('label', { for: 'f-was' }, 'Usual price'), was)),
      off,
      h('div', { class: 'field' }, h('label', { for: 'f-ends' }, 'Sale ends (leave blank if unknown)'), ends),
      h('div', { class: 'field' }, h('label', { for: 'f-note' }, 'Size, color or notes'), note),
      photoBox,
      editable.length > 1 ? h('div', { class: 'field' }, h('label', { for: 'f-list' }, 'List'), listSel) : null,
      groupField,
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: save }, 'Save item'));
  }

  // ---------- screens ----------

  function demoBar() {
    if (!S.demo) return null;
    return h('div', { class: 'demo-bar' },
      h('span', null, 'Demo: changes are saved only in this browser.'),
      h('button', { type: 'button', onclick: async () => { S.store.reset(); S.viewer = null; LS.del('gl-viewer'); S.adminPass = null; S.pins = {}; S.editing = false; await refresh(); render(); toast('Demo reset.'); } }, 'Reset'));
  }

  function entryScreen() {
    const people = S.data.people.filter((p) => S.data.lists.some((l) => l.owners.includes(p.id)));
    const rowFor = (label, avatar, onclick) => h('button', { class: 'person-btn', type: 'button', onclick },
      avatar, h('span', { class: 'grow' }, label), icon('chevron'));
    return h('div', { class: 'stack entry' },
      demoBar(),
      h('div', { class: 'entry-head' },
        h('div', { class: 'logo' }, icon('gift')),
        h('div', { class: 'site-title' }, S.data.settings.title),
        h('h1', null, 'Who are you?')),
      h('div', { class: 'stack' },
        people.map((p) => rowFor(p.name, h('span', { class: 'avatar ' + colorOf(p.id) }, p.name.charAt(0).toUpperCase()), () => confirmIdentity(p.id))),
        rowFor('Someone else', h('span', { class: 'avatar' }, icon('person')), () => enterAs('guest'))),
      h('div', { class: 'entry-foot' },
        h('div', { class: 'notice' }, icon('hidden'), h('span', null, 'People with a list never see what has been bought for them.')),
        S.santaReady ? h('a', { class: 'linkbtn', href: '/santa' }, icon('gift'), 'Secret Santa') : null,
        h('button', { class: 'linkbtn', type: 'button', onclick: () => (S.adminPass ? openSettings() : adminDialog()) }, icon('lock'), 'Settings (passcode)')));
  }

  function saleStrip(item) {
    if (item.was_price == null || item.price == null || !item.sale_ends) return null;
    const days = daysUntil(item.sale_ends);
    if (days < 0) return h('div', { class: 'strip ended' }, icon('clock'), 'Sale ended ' + shortDate(item.sale_ends) + '. The price may have changed.');
    if (days === 0) return h('div', { class: 'strip urgent' }, icon('clock'), 'Sale ends today');
    if (days === 1) return h('div', { class: 'strip sale' }, icon('clock'), 'Sale ends tomorrow');
    return h('div', { class: 'strip sale' }, icon('clock'), 'Sale ends ' + shortDate(item.sale_ends) + ' · ' + days + ' days left');
  }

  // siblingBought: another option in this item's either/or group has been bought.
  function itemCard(item, list, hideClaims, editing, siblingBought) {
    const claim = hideClaims ? null : item.claim;
    const covered = !hideClaims && !claim && siblingBought;
    const mine = !!tokens()[item.id];
    const onSale = item.price != null && item.was_price != null && Number(item.was_price) > Number(item.price);
    const saleOver = onSale && item.sale_ends && daysUntil(item.sale_ends) < 0;
    const url = httpsOrNull(item.url);
    const img = imageOrNull(item.image_url);
    let photo = null;
    if (img) {
      photo = h('img', { class: 'photo', src: img, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      photo.addEventListener('error', () => photo.remove());   // no photo beats a broken one
    }
    const auth = authFor(list);
    // A claim made from this browser without tracking can be added to the viewer's Giving list later.
    const canTrack = claim && mine && claim.tracked === false && S.trackerReady && S.viewer !== 'guest' && !ownsList(list);
    const trackIt = () => {
      const attach = async () => {
        const r = await guard(S.store.claimAttach({ person: S.viewer, pin: S.pins[S.viewer] }, item.id, tokens()[item.id], [], TK.currentOccasion()));
        if (r === null) return;
        if (r !== 'ok') { fail(r); return; }
        toast('Added to your Giving list.');
        await refresh(); if (S.tracker) await TK.load();
      };
      if (S.pins[S.viewer]) attach().then(render); else pinDialog(attach);
    };
    const act = async (promise) => { const r = await guard(promise); if (r === null) return; if (r !== 'ok') fail(r); await refresh(); render(); };

    return h('div', { class: 'card item' + (claim || covered ? ' bought' : '') },
      h('div', { class: 'item-top' },
        h('div', { class: 'item-text grow' },
          h('div', { class: 'item-title' }, item.title),
          item.note ? h('div', { class: 'item-note' }, item.note) : null,
          item.price != null ? h('div', { class: 'price-row' },
            h('span', { class: 'price' }, money(item.price)),
            onSale ? h('span', { class: 'was' }, money(item.was_price)) : null,
            onSale && !saleOver && !claim && !covered ? h('span', { class: 'badge' }, Math.round((item.was_price - item.price) / item.was_price * 100) + '% off') : null) : null),
        photo),
      claim || covered ? null : saleStrip(item),
      covered ? h('div', { class: 'strip bought' }, icon('check'), h('span', null, 'No longer needed: another option was bought')) : null,
      claim ? h('div', { class: 'strip bought' }, icon('check'),
        h('span', { class: 'grow' }, (claim.status === 'claimed' ? 'Being bought' : 'Bought') + (claim.name ? ' by ' + claim.name : ''),
          claim.note ? h('span', { class: 'rest' }, ' · ' + claim.note) : null),
        canTrack ? h('button', { class: 'linkbtn', type: 'button', onclick: trackIt }, 'Track it') : null,
        mine ? h('button', { class: 'linkbtn', type: 'button', onclick: async (e) => {
          // Once it's ordered, money may be spent: ask first, and keep the gift in the Giving list.
          const gift = TK.giftForItem(item.id); const b = e.currentTarget;
          if (gift && !['idea', 'to_buy'].includes(gift.status) && !b.dataset.sure) {
            b.dataset.sure = '1'; b.textContent = 'Tap again (it stays in your Giving list)'; return;
          }
          const ok = await guard(S.store.unclaim(item.id, tokens()[item.id]));
          if (ok === null) return;
          const t = tokens(); delete t[item.id]; LS.set('gl-tokens', t);
          await refresh(); if (S.tracker) await TK.load(); render();
        } }, 'Undo') : null) : null,
      editing ? h('div', { class: 'edit-row' },
        h('button', { class: 'btn sm', type: 'button', onclick: () => itemDialog(item, list) }, 'Edit'),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Move up', onclick: () => act(S.store.itemMove(auth, item.id, -1)) }, icon('up')),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Move down', onclick: () => act(S.store.itemMove(auth, item.id, 1)) }, icon('down')),
        h('button', { class: 'btn sm danger', type: 'button', onclick: (e) => {
          const b = e.currentTarget;
          if (b.dataset.sure) { act(S.store.itemDelete(auth, item.id)); return; }
          b.dataset.sure = '1'; b.textContent = 'Tap again to delete';
          setTimeout(() => { delete b.dataset.sure; b.textContent = 'Delete'; }, 3000);
        } }, 'Delete'))
      : (!claim && !covered && (url || !hideClaims)) ? h('div', { class: 'actions' },
        url ? h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'View item') : null,
        !hideClaims ? h('button', { class: 'btn primary', type: 'button', onclick: () => buyDialog(item, list) }, "I'm buying this") : null) : null);
  }

  // Buttons when they fit on one row, a dropdown when they don't.
  let tabsOverflow = {};
  function listSwitcher() {
    const lists = S.data.lists;
    if (lists.length < 2) return null;
    const key = lists.map((l) => l.name).join('|') + '@' + window.innerWidth;
    const pick = (id) => { S.listId = id; S.pickerOpen = false; S.editing = false; render(); };
    if (tabsOverflow[key]) {
      const current = listById(S.listId);
      return h('div', { class: 'stack', style: 'gap:8px' },
        h('button', { class: 'picker-btn', type: 'button', 'aria-expanded': String(S.pickerOpen), onclick: () => { S.pickerOpen = !S.pickerOpen; render(); } },
          h('span', null, current.name), h('span', { class: 'hint' }, 'Change list', icon(S.pickerOpen ? 'up' : 'down'))),
        S.pickerOpen ? h('div', { class: 'picker-menu', role: 'listbox', 'aria-label': 'Choose a list' },
          lists.map((l) => h('button', { class: 'picker-opt', type: 'button', role: 'option', 'aria-selected': String(l.id === S.listId), onclick: () => pick(l.id) },
            l.name, l.id === S.listId ? icon('check') : null))) : null);
    }
    const row = h('div', { class: 'tabs' }, lists.map((l) =>
      h('button', { class: 'tab', type: 'button', 'aria-pressed': String(l.id === S.listId), onclick: () => pick(l.id) }, l.name)));
    requestAnimationFrame(() => {
      if (row.isConnected && row.scrollWidth > row.clientWidth + 1) { tabsOverflow[key] = true; render(); }
    });
    return row;
  }

  // Items in an either/or group are shown together, in the place of the group's first item.
  function groupedCards(items, list, mine, editing) {
    const done = new Set(); const out = [];
    items.forEach((item) => {
      if (done.has(item.id)) return;
      const members = item.group_id ? items.filter((i) => i.group_id === item.group_id) : [item];
      members.forEach((m) => done.add(m.id));
      if (members.length < 2) { out.push(itemCard(item, list, mine, editing, false)); return; }
      const anyBought = members.some((m) => m.claim);
      const parts = [h('div', { class: 'group-head' }, 'Either/or: only one of these ' + members.length + ' is wanted')];
      members.forEach((m, n) => {
        if (n) parts.push(h('div', { class: 'or' }, h('span', null, 'OR')));
        parts.push(itemCard(m, list, mine, editing, anyBought && !m.claim));
      });
      out.push(h('div', { class: 'group' }, parts));
    });
    return out;
  }

  function topbar() {
    return h('div', { class: 'stack topbar', style: 'gap:0;padding:0 4px' },
      h('h1', null, S.data.settings.title),
      h('div', { class: 'viewing' },
        h('span', { class: 'muted' }, "You're viewing as ", h('strong', null, viewerName())),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { S.screen = 'entry'; S.editing = false; render(); } }, 'Change who I am')));
  }
  // Switches between the wish lists and the viewer's own Giving list (which needs their PIN).
  function nav() {
    if ((!S.trackerReady && !S.homeReady) || S.viewer === 'guest' || !person(S.viewer)) return null;
    const openTracker = async () => { if (await TK.load()) { S.screen = 'tracker'; S.editing = false; } };
    const go = async (screen) => {
      if (screen === S.screen) return;
      if (screen === 'list') { S.screen = 'list'; render(); return; }
      if (screen === 'home') { await goHome(); render(); return; }
      if (!S.pins[S.viewer]) { pinDialog(openTracker); return; }
      await openTracker(); render();
    };
    const tab = (screen, glyph, label) => h('button', { class: 'nav-btn', type: 'button', 'aria-pressed': String(S.screen === screen), onclick: () => go(screen) }, icon(glyph), label);
    return h('div', { class: 'nav', role: 'group', 'aria-label': 'Section' },
      S.homeReady ? tab('home', 'spark', 'Home') : null,
      tab('list', 'gift', 'Wish lists'),
      S.trackerReady ? tab('tracker', 'check', S.homeReady ? 'Giving' : "Gifts I'm giving") : null);
  }

  function listScreen() {
    const list = listById(S.listId);
    const head = [topbar(), nav()];
    if (!list) return h('div', { class: 'stack' }, demoBar(), head, h('p', { class: 'empty' }, 'No lists yet. Whoever runs this site can add one in Settings.'));

    const mine = ownsList(list);
    const canUnlock = mine || !!S.adminPass;
    const editing = S.editing && !!authFor(list);
    const items = S.data.items.filter((i) => i.list_id === list.id);
    return h('div', { class: 'stack' },
      demoBar(), head, listSwitcher(),
      list.occasion ? h('div', { class: 'small muted', style: 'padding:0 4px' }, 'For ' + list.occasion) : null,
      mine ? h('div', { class: 'notice' }, icon('hidden'), h('span', null, "This is your list, so we're hiding what has been bought.")) : null,
      editing && freeLimit() !== null ? h('div', { class: 'small muted', style: 'padding:0 4px' },
        Math.min(items.length, freeLimit()) + ' of ' + freeLimit() + ' free things used on this list.') : null,
      canUnlock ? (editing
        ? h('div', { class: 'row' },
          h('button', { class: 'btn dashed grow', type: 'button', onclick: () => (listIsFull(list) ? unlockDialog() : itemDialog(null, list)) }, icon('plus'), 'Add an item'),
          S.wishReady ? h('button', { class: 'btn', type: 'button', onclick: () => occasionDialog(list) }, 'Occasion') : null,
          h('button', { class: 'btn', type: 'button', onclick: () => { S.editing = false; render(); } }, 'Done'))
        : h('button', { class: 'btn', type: 'button', onclick: () => { if (authFor(list)) { S.editing = true; render(); } else pinDialog(); } },
          icon('lock'), mine ? 'Edit my list' : 'Edit this list')) : null,
      items.length ? groupedCards(items, list, mine, editing)
        : h('p', { class: 'empty' }, editing ? 'Nothing here yet. Add your first item.' : 'Nothing on this list yet.'),
      h('div', { style: 'text-align:center' },
        h('button', { class: 'linkbtn', type: 'button', onclick: () => (S.adminPass ? openSettings() : adminDialog()) }, icon('lock'), 'Settings (passcode)')));
  }

  // ---------- settings ----------

  function openSettings() {
    S.draft = {
      title: S.data.settings.title, smart_fill: S.data.settings.smart_fill, new_pass: null, editing: null,
      people: S.data.people.map((p) => ({ id: p.id, name: p.name })),
      lists: S.data.lists.map((l) => ({ id: l.id, name: l.name, owners: l.owners.slice() }))
    };
    S.screen = 'settings'; render();
  }
  async function saveSettings() {
    const d = S.draft;
    if (d.lists.some((l) => !l.name.trim())) { toast('Every list needs a name.'); return false; }
    const used = new Set(d.lists.flatMap((l) => l.owners));
    const cfg = {
      title: d.title.trim(), smart_fill: d.smart_fill,
      people: d.people.filter((p) => used.has(p.id)),
      lists: d.lists.map((l) => ({ id: l.id, name: l.name.trim(), owners: l.owners }))
    };
    if (d.new_pass) cfg.new_pass = d.new_pass;
    const status = await guard(S.store.adminSave(S.adminPass, cfg));
    if (status === null) return false;
    if (status !== 'ok') { fail(status); return false; }
    if (d.new_pass) S.adminPass = d.new_pass;
    await refresh();
    return true;
  }

  function settingsScreen() {
    const d = S.draft;
    const draftColor = (id) => 'c' + (Math.max(0, d.people.findIndex((p) => p.id === id)) % 4);
    const nameOf = (id) => (d.people.find((p) => p.id === id) || {}).name || '?';
    const pills = (ids) => ids.length
      ? h('div', { class: 'pills' }, ids.map((id) => h('span', { class: 'pill ' + draftColor(id) }, nameOf(id))))
      : h('div', { class: 'small muted' }, 'Nobody yet');

    const listCard = (l) => {
      if (d.editing !== l.id) {
        return h('div', { class: 'card' },
          h('div', { class: 'row between' }, h('div', { style: 'font-weight:600;font-size:17px' }, l.name || 'New list'),
            h('button', { class: 'btn sm', type: 'button', onclick: () => { d.editing = l.id; render(); } }, 'Edit')),
          h('div', { class: 'field' }, h('div', { class: 'label' }, 'Belongs to'), pills(l.owners)),
          h('div', { class: 'field' }, h('div', { class: 'label' }, 'Purchases hidden from'), pills(l.owners)));
      }
      const name = h('input', { id: 'l-name', type: 'text', maxlength: '60', value: l.name, oninput: (e) => { l.name = e.target.value; } });
      const add = h('input', { id: 'l-add', type: 'text', maxlength: '40', placeholder: 'e.g. Grandma June' });
      const addPerson = () => {
        const n = add.value.trim(); if (!n) return;
        let p = d.people.find((x) => x.name.toLowerCase() === n.toLowerCase());
        if (!p) { p = { id: newId('p'), name: n }; d.people.push(p); }
        if (!l.owners.includes(p.id)) l.owners.push(p.id);
        render();
      };
      add.addEventListener('keydown', (e) => { if (e.key === 'Enter') addPerson(); });
      const itemCount = S.data.items.filter((i) => i.list_id === l.id).length;
      return h('div', { class: 'card' },
        h('div', { class: 'field' }, h('label', { for: 'l-name' }, 'List name'), name),
        h('div', { class: 'field' }, h('div', { class: 'label' }, 'Belongs to (tap to add or remove)'),
          h('div', { class: 'pills' }, d.people.map((p) => {
            const on = l.owners.includes(p.id);
            return h('button', { class: 'pill ' + (on ? draftColor(p.id) : ''), type: 'button', 'aria-pressed': String(on),
              onclick: () => { l.owners = on ? l.owners.filter((o) => o !== p.id) : l.owners.concat(p.id); render(); } },
              on ? icon('check') : null, p.name);
          }))),
        h('div', { class: 'field' }, h('label', { for: 'l-add' }, 'Add a new person'),
          h('div', { class: 'row' }, h('div', { class: 'grow' }, add), h('button', { class: 'btn', type: 'button', onclick: addPerson }, 'Add'))),
        h('p', { class: 'small muted', style: 'margin:0' }, 'The people a list belongs to never see what has been bought on it. Each of them can edit it with their own PIN.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary grow', type: 'button', onclick: () => { d.editing = null; render(); } }, 'Done'),
          h('button', { class: 'btn danger', type: 'button', onclick: (e) => {
            const b = e.currentTarget;
            if (b.dataset.sure) { d.lists = d.lists.filter((x) => x.id !== l.id); d.editing = null; render(); return; }
            b.dataset.sure = '1';
            b.textContent = itemCount ? 'Tap again: deletes its ' + itemCount + ' item' + (itemCount === 1 ? '' : 's') : 'Tap again to delete';
          } }, 'Delete list')));
    };

    const withPins = S.data.people.filter((p) => p.has_pin);
    const newPass = h('input', { id: 's-pass', type: 'password', maxlength: '72', autocomplete: 'new-password', placeholder: 'Leave blank to keep the current one',
      oninput: (e) => { d.new_pass = e.target.value.length >= 4 ? e.target.value : null; } });

    return h('div', { class: 'stack' },
      demoBar(),
      h('div', { class: 'row between', style: 'padding:0 4px' }, h('h1', { style: 'font-size:24px' }, 'Settings'),
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { S.screen = S.viewer ? 'list' : 'entry'; await refresh(); render(); } }, 'Close without saving')),
      h('div', { class: 'card' }, h('div', { class: 'field' }, h('label', { for: 's-title' }, 'Site title'),
        h('input', { id: 's-title', type: 'text', maxlength: '80', value: d.title, oninput: (e) => { d.title = e.target.value; } }))),
      h('div', { class: 'section-head' }, h('h2', null, 'Lists'), h('span', { class: 'small muted' }, d.lists.length + ' of 10')),
      d.lists.map(listCard),
      d.lists.length < 10 ? h('button', { class: 'btn dashed', type: 'button', onclick: () => {
        const l = { id: newId('l'), name: '', owners: [] }; d.lists.push(l); d.editing = l.id; render();
      } }, icon('plus'), 'Add a list') : null,
      h('div', { class: 'card', style: 'gap:0;padding:4px 14px' },
        h('div', { class: 'setting-row' },
          h('div', null, h('div', { class: 't' }, 'Smart fill from links'), h('div', { class: 'small muted' },
            S.smartFillReady ? 'Reads the name, price and sale from a link' : "Needs an Anthropic API key on the server (see the README)")),
          h('div', { class: 'row', style: 'gap:6px' }, h('span', { class: 'switch-label' }, d.smart_fill ? 'On' : 'Off'),
            h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.smart_fill), 'aria-label': 'Smart fill from links',
              onclick: () => { d.smart_fill = !d.smart_fill; render(); } }, h('span')))),
        withPins.map((p) => h('div', { class: 'setting-row' },
          h('div', null, h('div', { class: 't' }, p.name + "'s PIN"), h('div', { class: 'small muted' }, 'Reset it if they forget it')),
          h('button', { class: 'btn sm', type: 'button', onclick: async () => {
            const r = await guard(S.store.adminResetPin(S.adminPass, p.id));
            if (r === null) return; if (r !== 'ok') { fail(r); return; }
            await refresh(); render(); toast(p.name + ' can now create a new PIN.');
          } }, 'Reset PIN')))),
      h('div', { class: 'card' }, h('div', { class: 'field' }, h('label', { for: 's-pass' }, 'New admin passcode (at least 4 characters)'), newPass)),
      h('button', { class: 'btn primary big', type: 'button', onclick: async () => {
        if (await saveSettings()) { S.screen = S.viewer ? 'list' : 'entry'; render(); toast('Settings saved.'); }
      } }, 'Save settings'));
  }

  function render() {
    const keep = document.activeElement && document.activeElement.id;
    if (S.screen === 'tracker' && !S.tracker) S.screen = 'list';
    if (S.screen === 'home' && (!S.viewer || S.viewer === 'guest' || !S.homeReady)) S.screen = S.viewer ? 'list' : 'entry';
    const screen = S.route ? SA.screen()
      : S.screen === 'home' ? HM.screen()
      : S.screen === 'settings' && S.draft ? settingsScreen()
      : S.screen === 'tracker' && S.viewer && S.viewer !== 'guest' && S.tracker ? TK.screen()
      : (S.screen === 'list' || S.screen === 'tracker') && S.viewer ? listScreen() : entryScreen();
    $app.textContent = '';
    $app.append(screen);
    if (keep) { const el = document.getElementById(keep); if (el && $app.contains(el)) el.focus(); }
  }

  // ---------- start ----------

  async function start() {
    let cfg = { mode: 'demo' };
    try {
      const r = await fetch('/api/config', { cache: 'no-store' });
      if (r.ok) cfg = await r.json();
    } catch (e) { /* no server (for example, opened as a file): stay in demo mode */ }
    S.demo = !(cfg.mode === 'live' && cfg.supabaseUrl && cfg.supabaseAnonKey);
    S.smartFillReady = !!cfg.smartFill;
    S.unlockReady = !!cfg.unlock; S.unlockPrice = cfg.unlockPrice || '$5';
    S.store = S.demo ? demoStore() : liveStore(cfg);
    // An address like /2026-doggos is a Secret Santa; / is the wish lists and gift tracker.
    S.route = SA.slugFromAddress();
    window.addEventListener('popstate', async () => {
      S.route = SA.slugFromAddress();
      if (!S.route) { location.reload(); return; }
      closeModal(); try { await SA.onPop(); render(); } catch (e) { /* stay on the current screen */ }
    });
    try {
      if (S.route) await SA.load();
      else [S.trackerReady, S.santaReady, S.homeReady, S.plan] = await Promise.all([S.store.trackerReady(), S.store.santaReady(), S.store.homeReady(), S.store.planGet(), refresh()]);
    } catch (e) {
      $app.textContent = '';
      $app.append(h('p', { class: 'empty' }, "Couldn't load the lists. Refresh the page to try again."));
      return;
    }
    S.screen = S.viewer ? 'list' : 'entry';
    if (!S.route && S.viewer) { S.listId = S.listId || defaultList(); await goHome(); }
    render();
    if (!S.route) finishUnlock();
    // Pick up other people's ticks without a manual refresh.
    setInterval(async () => {
      if (S.route) {
        if ($modal.firstChild || document.hidden || (document.activeElement && /^(INPUT|SELECT)$/.test(document.activeElement.tagName))) return;
        try { await SA.poll(); } catch (e) { /* try again next time */ }
        return;
      }
      if ((S.screen !== 'list' && S.screen !== 'tracker' && S.screen !== 'home') || $modal.firstChild || S.editing || document.hidden) return;
      if (document.activeElement && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) return;
      try { await refresh(); if (S.screen === 'tracker') await TK.load(); if (S.screen === 'home') await HM.load(); render(); } catch (e) { /* try again next time */ }
    }, 30000);
    let lastWidth = window.innerWidth;
    window.addEventListener('resize', () => {
      if (window.innerWidth === lastWidth) return;   // ignore the on-screen keyboard opening
      lastWidth = window.innerWidth;
      if (S.screen === 'list' && !$modal.firstChild) render();
    });
  }

  // What tracker.js gets to work with.
  const GL = {
    h, icon, S, LS, newId, money, parseMoney, httpsOrNull, imageOrNull, todayISO, openModal, closeModal, toast, fail, guard,
    person, refresh, render, smartFill, demoBar, topbar, nav, STATUS_TEXT
  };
  const TK = window.GLTracker(GL);
  const SA = window.GLSanta(GL);
  const HM = window.GLHome(GL, TK);
  GL.feedNote = HM.feedNote;
  GL.pinDialog = pinDialog;
  GL.openList = (id) => { S.listId = id; S.screen = 'list'; S.editing = false; render(); window.scrollTo(0, 0); };
  // Opens the viewer's Giving list, on one occasion if given. Asks for the PIN first if needed.
  GL.openTracker = (occasionId) => {
    const open = async () => { if (await TK.load()) { if (occasionId) TK.setOccasion(occasionId); S.screen = 'tracker'; S.editing = false; } };
    if (!S.pins[S.viewer]) pinDialog(open); else open().then(() => { render(); window.scrollTo(0, 0); });
  };
  start();
})();
