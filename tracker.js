/* Gift Master, phase 1: the giving tracker.
 *
 * Every gift you're giving, per person: link, price, budget, where it is in the
 * journey from idea to given, which place it was delivered to, and what still
 * needs wrapping. A gift is shared with whoever you're giving it with, and is
 * never sent to the person it's for.
 *
 * app.js calls GLTracker(GL) once, passing its shared helpers. This file returns
 * the tracker's screens and its halves of the live and demo data stores.
 */
window.GLTracker = function (GL) {
  'use strict';
  const { h, icon, S, LS, newId, money, parseMoney, httpsOrNull, imageOrNull, todayISO, openModal, closeModal, toast, fail, guard, person } = GL;

  const STATUS = {
    idea: 'Idea', to_buy: 'To buy', ordered: 'Ordered', shipped: 'Shipped', delivered: 'Delivered',
    bought: 'Bought in person', wrapped: 'Wrapped', given: 'Given', returned: 'Returned', cancelled: 'Cancelled'
  };
  const SPENT = ['ordered', 'shipped', 'delivered', 'bought', 'wrapped', 'given'];   // money has left your account
  const ON_THE_WAY = ['ordered', 'shipped'];
  const IN_HAND = ['delivered', 'bought'];                                           // here, and not wrapped yet
  const DONE = ['given', 'returned', 'cancelled'];
  // Rough starting points for the wrapping estimate.
  const SIZES = {
    small: { label: 'Small', eg: 'ornament box, vinyl record', sqft: 2, min: 5 },
    medium: { label: 'Medium', eg: 'shoebox, bottle box', sqft: 5, min: 8 },
    large: { label: 'Large', eg: 'boot box, small appliance', sqft: 10, min: 12 },
    xl: { label: 'Extra large', eg: 'grinder box, blanket', sqft: 18, min: 20 },
    bag: { label: 'Gift bag', eg: 'odd shapes', sqft: 0, min: 3 }
  };

  // ---------- data stores ----------
  // Every call takes the viewer's {person, pin} and returns a status, like the wish-list calls.

  function live(rpc) {
    return {
      trackerGet: (auth) => rpc('gm_get', { p_auth: auth }),
      giftSave: (auth, gift) => rpc('gm_gift_save', { p_auth: auth, p_gift: gift }),
      giftStatus: (auth, id, status, place) => rpc('gm_gift_status', { p_auth: auth, p_id: id, p_status: status, p_place: place || null }),
      giftDelete: (auth, id) => rpc('gm_gift_delete', { p_auth: auth, p_id: id }),
      recipientSave: (auth, rec) => rpc('gm_recipient_save', { p_auth: auth, p_rec: rec }),
      recipientDelete: (auth, id) => rpc('gm_recipient_delete', { p_auth: auth, p_id: id }),
      placeSave: (auth, place) => rpc('gm_place_save', { p_auth: auth, p_place: place }),
      placeDelete: (auth, id) => rpc('gm_place_delete', { p_auth: auth, p_id: id }),
      occasionSave: (auth, occasion) => rpc('gm_occasion_save', { p_auth: auth, p_occasion: occasion }),
      claimTracked: (auth, item, givers, note, token, occasion) =>
        rpc('gm_claim', { p_auth: auth, p_item: item, p_givers: givers, p_note: note, p_token: token, p_occasion: occasion || null }),
      claimAttach: (auth, item, token, givers, occasion) =>
        rpc('gm_claim_attach', { p_auth: auth, p_item: item, p_token: token, p_givers: givers, p_occasion: occasion || null }),
      listOccasion: (auth, list, occasion, fresh) =>
        rpc('gm_list_occasion', { p_auth: auth, p_list: list, p_occasion: occasion || null, p_fresh: !!fresh })
    };
  }

  function demoSeed() {
    const now = new Date();
    const year = (now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear());
    const occ = 'christmas-' + year;
    const gift = (id, rec, title, price, givers, status, place, size, extra) => Object.assign({
      id, recipient_id: rec, occasion_id: occ, title, url: 'https://example.com/', image_url: null, price, note: null,
      givers, status, place_id: place, size, no_wrap: false, list_item_id: null, log: [{ status, at: now.toISOString() }]
    }, extra || {});
    return {
      occasions: [{ id: occ, name: 'Christmas ' + year, on_date: year + '-12-25' }],
      places: [{ id: 'home', name: 'Our apartment' }, { id: 'moms', name: "Mom's house" }],
      recipients: [
        { id: 'r-mom', name: 'Mom', givers: ['alex', 'sam'], hidden_from: [], list_id: null, budgets: { [occ]: 150 } },
        { id: 'r-bob', name: 'Uncle Bob', givers: ['alex', 'sam'], hidden_from: [], list_id: null, budgets: { [occ]: 50 } },
        { id: 'r-sam', name: 'Sam', givers: ['alex'], hidden_from: ['sam'], list_id: 'sam', budgets: { [occ]: 200 } },
        { id: 'r-alex', name: 'Alex', givers: ['sam'], hidden_from: ['alex'], list_id: 'alex', budgets: { [occ]: 200 } }
      ],
      gifts: [
        gift('t1', 'r-mom', 'Wool throw blanket', 78, ['alex', 'sam'], 'delivered', 'home', 'xl'),
        gift('t2', 'r-mom', 'Garden tool set', 45, ['alex', 'sam'], 'shipped', 'moms', 'large'),
        gift('t3', 'r-mom', 'Spa day voucher', 60, ['alex', 'sam'], 'to_buy', null, null, { no_wrap: true }),
        gift('t4', 'r-bob', 'Fly fishing book', 28, ['alex', 'sam'], 'bought', 'home', 'small'),
        gift('t5', 'r-sam', 'Leather watch strap', 55, ['alex'], 'ordered', 'home', 'small'),
        gift('t6', 'r-sam', 'Pottery class for two', 120, ['alex'], 'idea', null, null, { no_wrap: true }),
        gift('t7', 'r-alex', 'Espresso tamper', 35, ['sam'], 'delivered', 'home', 'small'),
        gift('t8', 'r-alex', 'Record: Kind of Blue', 32, ['sam'], 'wrapped', 'home', 'small')
      ]
    };
  }

  // load() returns the whole demo data blob and save(d) stores it; both come from app.js.
  function demo(load, save) {
    const open = () => { const d = load(); if (!d.tracker) d.tracker = demoSeed(); return d; };
    const check = (d, auth) => {
      const p = d.people.find((x) => x.id === (auth && auth.person));
      if (!p) return 'bad';
      if (!p.pin) return 'unset';
      return p.pin === auth.pin ? 'ok' : 'bad';
    };
    const giversOf = (d, me, list, hidden) => Array.from(new Set([me].concat(list || [])))
      .filter((x) => d.people.some((p) => p.id === x) && !(hidden || []).includes(x)).sort();
    const union = (a, b) => Array.from(new Set(a.concat(b))).sort();
    const stamp = (g, status) => g.log.push({ status, at: new Date().toISOString() });
    const release = (d, g) => {   // frees the wish a gift was claimed from
      const it = d.items.find((i) => i.id === g.list_item_id);
      if (it) it.claim = null;
      g.list_item_id = null;
    };
    const namesOf = (d, me, who) => [me].concat(who.filter((x) => x !== me)).map((x) => d.people.find((p) => p.id === x).name).join(' and ');
    // Puts a gift for an already-claimed wish into the tracker of everyone giving it.
    const track = (d, t, me, it, list, who, occasion) => {
      const occ = t.occasions.find((o) => o.id === (list.occasion_id || occasion)) || t.occasions[0];
      let r = t.recipients.find((x) => x.list_id === list.id && x.givers.includes(me));
      if (r) r.givers = union(r.givers, who);
      else { r = { id: newId('r'), name: list.name, givers: who, hidden_from: list.owners.slice(), list_id: list.id, budgets: {} }; t.recipients.push(r); }
      const g = { id: newId('g'), recipient_id: r.id, occasion_id: occ.id, title: it.title, url: it.url, image_url: it.image_url,
        price: it.price, note: it.note, givers: who, status: 'to_buy', place_id: null, size: null, no_wrap: false, list_item_id: it.id, log: [] };
      stamp(g, 'to_buy'); t.gifts.push(g);
    };
    const withAuth = (fn) => (auth, ...args) => {
      const d = open(); const status = check(d, auth);
      if (status !== 'ok') return status;
      const result = fn(d, d.tracker, auth.person, ...args);
      if (result === 'ok') save(d);
      return result;
    };
    return {
      trackerGet(auth) {
        const d = open(); const status = check(d, auth);
        if (status !== 'ok') return { status };
        const t = d.tracker; const me = auth.person;
        const recipients = t.recipients.filter((r) => r.givers.includes(me) && !r.hidden_from.includes(me));
        return {
          status: 'ok', occasions: t.occasions, places: t.places, recipients,
          gifts: t.gifts.filter((g) => g.givers.includes(me) && recipients.some((r) => r.id === g.recipient_id))
        };
      },
      giftSave: withAuth((d, t, me, gift) => {
        const r = t.recipients.find((x) => x.id === gift.recipient_id);
        if (!r || !r.givers.includes(me) || r.hidden_from.includes(me)) return 'invalid';
        const old = t.gifts.find((g) => g.id === gift.id);
        if (old && !old.givers.includes(me)) return 'bad';
        if (old && old.list_item_id && old.recipient_id !== r.id) return 'invalid';
        if (!String(gift.title || '').trim() || !STATUS[gift.status || 'to_buy']) return 'invalid';
        const record = Object.assign({ log: [], list_item_id: null }, old, gift, {
          givers: giversOf(d, me, gift.givers, r.hidden_from), status: gift.status || (old && old.status) || 'to_buy'
        });
        if (!old || old.status !== record.status) stamp(record, record.status);
        if (old) Object.assign(old, record); else t.gifts.push(record);
        r.givers = union(r.givers, record.givers);
        if (['cancelled', 'returned'].includes(record.status) && record.list_item_id) release(d, old || record);
        return 'ok';
      }),
      giftStatus: withAuth((d, t, me, id, status, place) => {
        const g = t.gifts.find((x) => x.id === id);
        if (!g || !g.givers.includes(me)) return 'bad';
        if (!STATUS[status]) return 'invalid';
        if (g.status !== status) stamp(g, status);
        g.status = status; if (place) g.place_id = place;
        if (['cancelled', 'returned'].includes(status) && g.list_item_id) release(d, g);
        return 'ok';
      }),
      giftDelete: withAuth((d, t, me, id) => {
        const g = t.gifts.find((x) => x.id === id);
        if (!g) return 'ok';
        if (!g.givers.includes(me)) return 'bad';
        if (g.list_item_id) release(d, g);
        t.gifts = t.gifts.filter((x) => x.id !== id);
        return 'ok';
      }),
      recipientSave: withAuth((d, t, me, rec) => {
        const old = t.recipients.find((r) => r.id === rec.id);
        if (old && (!old.givers.includes(me) || old.hidden_from.includes(me))) return 'bad';
        if (!String(rec.name || '').trim()) return 'invalid';
        const hidden = (rec.hidden_from || (old && old.hidden_from) || []).filter((x) => d.people.some((p) => p.id === x));
        const giftGivers = t.gifts.filter((g) => g.recipient_id === rec.id).flatMap((g) => g.givers);
        if (hidden.some((x) => x === me || giftGivers.includes(x))) return 'invalid';
        const record = old || { id: rec.id, list_id: null, budgets: {} };
        record.name = rec.name.trim(); record.hidden_from = hidden;
        record.givers = giversOf(d, me, (rec.givers || (old && old.givers) || []).concat(giftGivers), hidden);
        if ('budget' in rec && t.occasions.some((o) => o.id === rec.occasion_id)) {
          if (rec.budget == null) delete record.budgets[rec.occasion_id]; else record.budgets[rec.occasion_id] = rec.budget;
        }
        if (!old) t.recipients.push(record);
        return 'ok';
      }),
      recipientDelete: withAuth((d, t, me, id) => {
        const old = t.recipients.find((r) => r.id === id);
        if (!old) return 'ok';
        if (!old.givers.includes(me) || old.hidden_from.includes(me)) return 'bad';
        if (t.gifts.some((g) => g.recipient_id === id)) return 'invalid';
        t.recipients = t.recipients.filter((r) => r.id !== id);
        return 'ok';
      }),
      placeSave: withAuth((d, t, me, place) => {
        const name = String(place.name || '').trim();
        if (!name) return 'invalid';
        const old = t.places.find((p) => p.id === place.id);
        if (old) old.name = name; else if (t.places.length >= 30) return 'full'; else t.places.push({ id: place.id, name });
        return 'ok';
      }),
      placeDelete: withAuth((d, t, me, id) => {
        t.places = t.places.filter((p) => p.id !== id);
        t.gifts.forEach((g) => { if (g.place_id === id) g.place_id = null; });
        return 'ok';
      }),
      occasionSave: withAuth((d, t, me, occasion) => {
        const name = String(occasion.name || '').trim();
        if (!name) return 'invalid';
        const old = t.occasions.find((o) => o.id === occasion.id);
        if (old) Object.assign(old, { name, on_date: occasion.on_date || null });
        else t.occasions.push({ id: occasion.id, name, on_date: occasion.on_date || null });
        return 'ok';
      }),
      claimTracked: withAuth((d, t, me, itemId, givers, note, token, occasion) => {
        const it = d.items.find((i) => i.id === itemId);
        const list = it && d.lists.find((l) => l.id === it.list_id);
        if (!it || !list || list.owners.includes(me)) return 'invalid';
        if (it.claim || (it.group_id && d.items.some((o) => o.group_id === it.group_id && o.claim))) return 'taken';
        const who = giversOf(d, me, givers, list.owners);
        it.claim = { name: namesOf(d, me, who), note: note || null, token };
        track(d, t, me, it, list, who, occasion);
        return 'ok';
      }),
      claimAttach: withAuth((d, t, me, itemId, token, givers, occasion) => {
        const it = d.items.find((i) => i.id === itemId);
        if (!it || !it.claim || it.claim.token !== token) return 'bad';
        if (t.gifts.some((g) => g.list_item_id === itemId)) return 'ok';
        const list = d.lists.find((l) => l.id === it.list_id);
        if (list.owners.includes(me)) return 'invalid';
        const who = giversOf(d, me, givers, list.owners);
        it.claim.name = namesOf(d, me, who);
        track(d, t, me, it, list, who, occasion);
        return 'ok';
      }),
      // Called by the wish-list half of the demo store when a claim goes away, to mirror the database trigger.
      claimRemoved(d, itemId, itemStillExists) {
        if (!d.tracker) return;
        if (itemStillExists) d.tracker.gifts = d.tracker.gifts.filter((g) => !(g.list_item_id === itemId && ['idea', 'to_buy'].includes(g.status)));
        d.tracker.gifts.forEach((g) => { if (g.list_item_id === itemId) g.list_item_id = null; });
      }
    };
  }

  // ---------- state ----------

  const T = { occasion: null, view: 'people', place: 'all', showDone: false };
  const me = () => ({ person: S.viewer, pin: S.pins[S.viewer] });
  const data = () => S.tracker;
  const recipientOf = (g) => data().recipients.find((r) => r.id === g.recipient_id);
  const placeName = (id) => (data().places.find((p) => p.id === id) || {}).name || null;
  const firstNames = (ids) => ids.map((id) => (person(id) || {}).name).filter(Boolean);
  const listOf = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  const sum = (gifts) => gifts.reduce((n, g) => n + (Number(g.price) || 0), 0);
  const needsWrap = (g) => IN_HAND.includes(g.status) && !g.no_wrap;

  // Loads the tracker for the current viewer. Returns true when it's ready to show.
  async function load() {
    if (!S.pins[S.viewer]) { S.tracker = null; return false; }
    const result = await guard(S.store.trackerGet(me()));
    if (!result || result.status !== 'ok') {
      if (result) { delete S.pins[S.viewer]; fail(result.status); }
      S.tracker = null; return false;
    }
    S.tracker = result;
    if (!result.occasions.some((o) => o.id === T.occasion)) T.occasion = defaultOccasion(result.occasions);
    return true;
  }
  // The next occasion coming up, or the most recent one.
  function defaultOccasion(occasions) {
    const today = todayISO(-14);   // an occasion stays "current" for two weeks after its date
    const upcoming = occasions.filter((o) => o.on_date && o.on_date >= today).sort((a, b) => a.on_date.localeCompare(b.on_date))[0];
    return (upcoming || occasions[occasions.length - 1] || {}).id || null;
  }
  async function reload() { await GL.refresh(); await load(); GL.render(); }
  // Runs a change, reports a failure, then redraws with fresh data.
  async function act(promise, done) {
    const r = await guard(promise);
    if (r === null) return false;
    if (r !== 'ok') { fail(r); await reload(); return false; }
    if (done) done();
    await reload();
    return true;
  }

  // ---------- small pieces ----------

  function statusPill(status) {
    const kind = SPENT.includes(status) ? (ON_THE_WAY.includes(status) ? 'way' : 'have') : (status === 'returned' || status === 'cancelled' ? 'off' : 'plan');
    const glyph = { way: 'truck', have: 'check', off: 'alert', plan: 'clock' }[kind];
    return h('span', { class: 'status ' + kind }, icon(glyph), STATUS[status]);
  }
  function whereText(g) {
    const name = placeName(g.place_id);
    if (!name || DONE.includes(g.status)) return null;
    if (g.status === 'delivered') return 'Delivered to ' + name;
    if (g.status === 'bought' || g.status === 'wrapped') return 'At ' + name;
    return 'Sending to ' + name;
  }
  function withText(givers) {
    const others = firstNames(givers.filter((id) => id !== S.viewer));
    return others.length ? 'With ' + listOf(others) : null;
  }
  function logText(g) {
    return (g.log || []).map((entry) => STATUS[entry.status] + ' ' + new Date(entry.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })).join(' · ');
  }
  // The buttons that move a gift one step along.
  function nextSteps(g) {
    switch (g.status) {
      case 'idea': return [['to_buy', "I'll buy this"]];
      case 'to_buy': return [['ordered', 'Ordered'], ['bought', 'Bought in person']];
      case 'ordered': return [['shipped', 'Shipped'], ['delivered', 'Delivered']];
      case 'shipped': return [['delivered', 'Delivered']];
      case 'delivered': case 'bought': return g.no_wrap ? [['given', 'Given']] : [['wrapped', 'Wrapped']];
      case 'wrapped': return [['given', 'Given']];
      default: return [];
    }
  }
  function step(g, status) {
    const asks = { ordered: 'Where is it being sent?', delivered: 'Which place was it delivered to?', bought: 'Where is it now?' };
    if (asks[status]) placeDialog(g, status, asks[status]);
    else act(S.store.giftStatus(me(), g.id, status, null));
  }

  // A row of choices where one is picked, plus a box for adding a new place.
  function placePicker(selected) {
    let current = selected || '';
    const fresh = h('input', { id: 'p-new', type: 'text', maxlength: '40', placeholder: "e.g. Mom's house" });
    const row = h('div', { class: 'pills' });
    const draw = () => {
      row.textContent = '';
      data().places.forEach((p) => row.append(h('button', { class: 'pill c0', type: 'button', 'aria-pressed': String(current === p.id),
        onclick: () => { current = current === p.id ? '' : p.id; fresh.value = ''; draw(); } }, current === p.id ? icon('check') : null, p.name)));
    };
    fresh.addEventListener('input', () => { if (fresh.value.trim() && current) { current = ''; draw(); } });
    draw();
    return {
      el: h('div', { class: 'stack', style: 'gap:8px' }, data().places.length ? row : null,
        h('div', { class: 'field' }, h('label', { for: 'p-new' }, data().places.length ? 'Or add a new place' : 'Name a place'), fresh),
        h('div', { class: 'small muted' }, 'A place is just a label, like “NYC apartment”. No street addresses.')),
      // Saves a newly typed place if there is one, and returns the chosen place id ('' for none, null on failure).
      async resolve() {
        const name = fresh.value.trim();
        if (!name) return current;
        const existing = data().places.find((p) => p.name.toLowerCase() === name.toLowerCase());
        if (existing) return existing.id;
        const id = newId('pl');
        const r = await guard(S.store.placeSave(me(), { id, name }));
        if (r !== 'ok') { if (r) fail(r); return null; }
        return id;
      }
    };
  }
  function placeDialog(g, status, question) {
    const picker = placePicker(g.place_id);
    const go = async (usePlace) => {
      const place = usePlace ? await picker.resolve() : '';
      if (place === null) return;
      closeModal();
      act(S.store.giftStatus(me(), g.id, status, place || null));
    };
    openModal(STATUS[status],
      h('div', { class: 'stack', style: 'gap:6px' }, h('h2', null, STATUS[status]), h('div', { class: 'muted' }, g.title)),
      h('div', { class: 'label' }, question), picker.el,
      h('button', { class: 'btn primary big', type: 'button', onclick: () => go(true) }, 'Save'),
      h('button', { class: 'btn big', type: 'button', onclick: () => go(false) }, 'Skip the place'));
  }

  // Toggle buttons for "who's giving this", never offering the people it's hidden from.
  function giverPicker(chosen, hidden) {
    let picked = chosen.filter((id) => id !== S.viewer);
    let blocked = hidden || [];
    const row = h('div', { class: 'pills' });
    const draw = () => {
      picked = picked.filter((id) => !blocked.includes(id));
      const others = S.data.people.filter((p) => p.id !== S.viewer && !blocked.includes(p.id));
      row.textContent = '';
      row.append(h('span', { class: 'pill c0' }, icon('check'), 'You'));
      others.forEach((p) => {
        const on = picked.includes(p.id);
        row.append(h('button', { class: 'pill ' + (on ? 'c0' : ''), type: 'button', 'aria-pressed': String(on),
          onclick: () => { picked = on ? picked.filter((x) => x !== p.id) : picked.concat(p.id); draw(); } }, on ? icon('check') : null, p.name));
      });
    };
    draw();
    return { el: row, value: () => picked.slice(), setHidden(ids) { blocked = ids || []; draw(); } };
  }

  // ---------- dialogs ----------

  function giftDialog(existing, recipientId) {
    const g = existing || {};
    const d = data();
    let imageUrl = imageOrNull(g.image_url);
    const claimed = !!g.list_item_id;
    const link = h('input', { id: 'g-link', type: 'url', placeholder: 'https://…', value: g.url || '' });
    const title = h('input', { id: 'g-title', type: 'text', maxlength: '200', value: g.title || '' });
    const price = h('input', { id: 'g-price', type: 'text', inputmode: 'decimal', placeholder: S.data.settings.currency + '0', value: g.price != null ? money(g.price) : '' });
    const note = h('input', { id: 'g-note', type: 'text', maxlength: '300', value: g.note || '' });
    const forSel = h('select', { id: 'g-for', disabled: claimed }, d.recipients.map((r) => h('option', { value: r.id, selected: r.id === (g.recipient_id || recipientId) }, r.name)));
    const statusSel = h('select', { id: 'g-status' }, Object.keys(STATUS).map((s) => h('option', { value: s, selected: s === (g.status || 'to_buy') }, STATUS[s])));
    const sizeSel = h('select', { id: 'g-size' }, h('option', { value: '' }, 'Not sure yet'),
      Object.keys(SIZES).map((s) => h('option', { value: s, selected: s === g.size }, SIZES[s].label + ' (' + SIZES[s].eg + ')')));
    let noWrap = !!g.no_wrap;
    const wrapSwitch = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(noWrap), 'aria-label': 'No wrapping needed',
      onclick: () => { noWrap = !noWrap; wrapSwitch.setAttribute('aria-checked', String(noWrap)); sizeField.hidden = noWrap; } }, h('span'));
    const sizeField = h('div', { class: 'field' }, h('label', { for: 'g-size' }, 'Size, for the wrapping estimate'), sizeSel);
    sizeField.hidden = noWrap;
    const recipientNow = () => d.recipients.find((r) => r.id === forSel.value);
    const givers = giverPicker(g.givers || (recipientNow() || {}).givers || [], (recipientNow() || {}).hidden_from);
    forSel.addEventListener('change', () => givers.setHidden(recipientNow().hidden_from));
    const places = placePicker(g.place_id);
    const photoBox = h('div');
    const drawPhoto = () => {
      photoBox.textContent = '';
      if (!imageUrl) return;
      const img = h('img', { class: 'photo', src: imageUrl, alt: '', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => { imageUrl = null; drawPhoto(); });
      photoBox.append(h('div', { class: 'row' }, img, h('button', { class: 'btn sm', type: 'button', onclick: () => { imageUrl = null; drawPhoto(); } }, 'Remove photo')));
    };
    const status = h('div', { role: 'status' });
    const err = h('div', { class: 'error', role: 'alert' });
    const say = (kind, text) => { status.textContent = ''; status.append(h('div', { class: 'notice' + (kind === 'warn' ? ' warn' : '') }, icon(kind === 'warn' ? 'alert' : 'check'), h('span', null, text))); };
    const fillBtn = h('button', { class: 'btn dark block', type: 'button' }, icon('spark'), 'Fill in the details for me');
    fillBtn.addEventListener('click', async () => {
      const url = httpsOrNull(link.value);
      if (!url) { say('warn', 'Paste a full link that starts with https:// first.'); return; }
      fillBtn.disabled = true; status.textContent = ''; status.append(h('div', { class: 'small muted' }, 'Reading the page…'));
      const result = await GL.smartFill(url);
      fillBtn.disabled = false;
      if (!result.ok) { say('warn', result.message); return; }
      if (result.item.title) title.value = result.item.title;
      if (result.item.price != null) price.value = money(result.item.price);
      if (result.item.note && !note.value) note.value = result.item.note;
      if (httpsOrNull(result.item.image_url)) imageUrl = httpsOrNull(result.item.image_url);
      drawPhoto();
      say('ok', 'Filled in from the link. Check the details, then save.');
    });

    const save = async () => {
      err.textContent = '';
      const t = title.value.trim();
      if (!t) { err.textContent = 'Give the gift a name.'; title.focus(); return; }
      const rawLink = link.value.trim(); const url = httpsOrNull(rawLink);
      if (rawLink && !url) { err.textContent = 'The link needs to start with https://'; link.focus(); return; }
      const place = await places.resolve();
      if (place === null) return;
      const record = {
        id: g.id || newId('g'), recipient_id: forSel.value, occasion_id: g.occasion_id || T.occasion, title: t, url, image_url: imageUrl,
        price: parseMoney(price.value), note: note.value.trim() || null, givers: [S.viewer].concat(givers.value()),
        status: statusSel.value, place_id: place || null, size: noWrap ? null : (sizeSel.value || null), no_wrap: noWrap
      };
      const r = await guard(S.store.giftSave(me(), record));
      if (r === null) return;
      if (r !== 'ok') { err.textContent = GL.STATUS_TEXT[r] || GL.STATUS_TEXT.invalid; return; }
      closeModal(); await reload();
    };

    drawPhoto();
    const smart = S.data.settings.smart_fill;
    openModal(existing ? 'Edit gift' : 'Add a gift',
      h('div', { class: 'row between' }, h('h2', null, existing ? 'Edit gift' : 'Add a gift'),
        h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      claimed ? h('div', { class: 'notice' }, icon('gift'), h('span', null, 'Claimed from ' + (recipientOf(g) || {}).name + "'s wish list.")) : null,
      h('div', { class: 'field' }, h('label', { for: 'g-link' }, smart ? 'Paste a link to the gift' : 'Link to the gift (optional)'), link),
      smart ? fillBtn : null, status,
      h('div', { class: 'field' }, h('label', { for: 'g-title' }, 'Name'), title),
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('label', { for: 'g-price' }, 'Price'), price),
        h('div', { class: 'field' }, h('label', { for: 'g-for' }, 'For'), forSel)),
      photoBox,
      h('div', { class: 'field' }, h('div', { class: 'label' }, "Who's giving it"), givers.el,
        h('div', { class: 'small muted' }, 'Everyone giving it sees it in their own Giving list. The person it’s for never does.')),
      h('div', { class: 'field' }, h('label', { for: 'g-status' }, 'Status'), statusSel),
      h('div', { class: 'field' }, h('div', { class: 'label' }, 'Where it is, or where it’s being sent'), places.el),
      h('div', { class: 'setting-row' }, h('div', null, h('div', { class: 't' }, 'No wrapping needed'), h('div', { class: 'small muted' }, 'Gift cards, experiences')), wrapSwitch),
      sizeField,
      h('div', { class: 'field' }, h('label', { for: 'g-note' }, 'Size, color or notes'), note),
      existing && g.log && g.log.length ? h('div', { class: 'small muted' }, logText(g)) : null,
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: save }, 'Save gift'),
      existing ? h('button', { class: 'btn big danger', type: 'button', onclick: (e) => {
        const b = e.currentTarget;
        if (b.dataset.sure) { closeModal(); act(S.store.giftDelete(me(), g.id)); return; }
        b.dataset.sure = '1';
        b.textContent = claimed ? 'Tap again: also frees it on the wish list' : 'Tap again to delete';
      } }, 'Delete gift') : null);
  }

  function recipientDialog(existing) {
    const r = existing || {};
    const occasion = data().occasions.find((o) => o.id === T.occasion);
    const name = h('input', { id: 'r-name', type: 'text', maxlength: '60', placeholder: 'e.g. Mom, Uncle Bob', value: r.name || '' });
    const budget = h('input', { id: 'r-budget', type: 'text', inputmode: 'decimal', placeholder: 'No budget',
      value: r.budgets && r.budgets[T.occasion] != null ? money(r.budgets[T.occasion]) : '' });
    const others = S.data.people.filter((p) => p.id !== S.viewer);
    const givers = giverPicker(r.givers || [], r.hidden_from);
    // "This is Sam" makes the server refuse to ever show these gifts to Sam.
    const isSel = h('select', { id: 'r-is' }, h('option', { value: '' }, 'No, someone else'),
      others.map((p) => h('option', { value: p.id, selected: (r.hidden_from || []).includes(p.id) }, 'Yes, this is ' + p.name)));
    isSel.addEventListener('change', () => givers.setHidden(isSel.value ? [isSel.value] : []));
    const err = h('div', { class: 'error', role: 'alert' });
    const hasGifts = existing && data().gifts.some((g) => g.recipient_id === r.id);
    const save = async () => {
      err.textContent = '';
      const n = name.value.trim();
      if (!n) { err.textContent = 'Give them a name.'; name.focus(); return; }
      const record = { id: r.id || newId('r'), name: n, givers: [S.viewer].concat(givers.value()), occasion_id: T.occasion, budget: parseMoney(budget.value) };
      if (!r.list_id) record.hidden_from = isSel.value ? [isSel.value] : [];
      const result = await guard(S.store.recipientSave(me(), record));
      if (result === null) return;
      if (result !== 'ok') { err.textContent = result === 'invalid' ? "That didn't save. Someone giving one of these gifts can't also be the person they're for." : (GL.STATUS_TEXT[result] || GL.STATUS_TEXT.invalid); return; }
      closeModal(); await reload();
    };
    openModal(existing ? 'Edit person' : 'Add a person',
      h('div', { class: 'row between' }, h('h2', null, existing ? 'Edit person' : 'Add a person'),
        h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      h('div', { class: 'field' }, h('label', { for: 'r-name' }, 'Who are you buying for?'), name,
        h('div', { class: 'small muted' }, "They don't need to use this site.")),
      others.length && !r.list_id ? h('div', { class: 'field' }, h('label', { for: 'r-is' }, 'Is this one of the people with a list here?'), isSel) : null,
      others.length ? h('div', { class: 'field' }, h('div', { class: 'label' }, "Who's buying for them"), givers.el,
        h('div', { class: 'small muted' }, 'They share the budget, and can add gifts for this person.')) : null,
      h('div', { class: 'field' }, h('label', { for: 'r-budget' }, 'Budget' + (occasion ? ' for ' + occasion.name : '')), budget),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: save }, 'Save'),
      existing ? (hasGifts
        ? h('p', { class: 'small muted' }, 'To remove ' + r.name + ', delete their gifts first.')
        : h('button', { class: 'btn big danger', type: 'button', onclick: () => { closeModal(); act(S.store.recipientDelete(me(), r.id)); } }, 'Remove ' + r.name)) : null);
  }

  function occasionDialog() {
    const name = h('input', { id: 'o-name', type: 'text', maxlength: '60', placeholder: "e.g. Mom's birthday" });
    const date = h('input', { id: 'o-date', type: 'date' });
    const err = h('div', { class: 'error', role: 'alert' });
    const save = async () => {
      const n = name.value.trim();
      if (!n) { err.textContent = 'Give the occasion a name.'; return; }
      const id = newId('o');
      const r = await guard(S.store.occasionSave(me(), { id, name: n, on_date: date.value || null }));
      if (r === null) return;
      if (r !== 'ok') { err.textContent = GL.STATUS_TEXT[r] || GL.STATUS_TEXT.invalid; return; }
      T.occasion = id; closeModal(); await reload();
    };
    openModal('Add an occasion', h('h2', null, 'Add an occasion'),
      h('div', { class: 'field' }, h('label', { for: 'o-name' }, 'Name'), name),
      h('div', { class: 'field' }, h('label', { for: 'o-date' }, 'Date (optional)'), date),
      h('div', { class: 'notice' }, icon('alert'), h('span', null, 'Everyone with a PIN on this site sees occasion names, so keep surprises out of the name.')),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: save }, 'Save'),
      h('button', { class: 'btn big', type: 'button', onclick: closeModal }, 'Cancel'));
  }

  // ---------- screen ----------

  function giftRow(g, showFor) {
    const done = DONE.includes(g.status);
    const meta = [g.price != null ? money(g.price) : null, showFor ? 'For ' + (recipientOf(g) || {}).name : null, whereText(g), withText(g.givers)].filter(Boolean);
    const url = httpsOrNull(g.url);
    return h('div', { class: 'gift' + (done ? ' done' : '') },
      h('div', { class: 'gift-top' },
        h('button', { class: 'gift-main grow', type: 'button', 'aria-label': 'Edit ' + g.title, onclick: () => giftDialog(g) },
          h('span', { class: 'gift-title' }, g.title),
          meta.length ? h('span', { class: 'gift-meta' }, meta.join(' · ')) : null),
        statusPill(g.status)),
      done ? null : h('div', { class: 'gift-actions' },
        nextSteps(g).map(([status, label]) => h('button', { class: 'btn sm', type: 'button', onclick: () => step(g, status) }, label)),
        url && ['idea', 'to_buy'].includes(g.status) ? h('a', { class: 'btn sm', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'View item') : null,
        g.santa_id ? h('a', { class: 'btn sm', href: '/' + g.santa_id }, 'Secret Santa page') : null));
  }

  function budgetLine(budget, gifts) {
    const spent = sum(gifts.filter((g) => SPENT.includes(g.status)));
    const toBuy = sum(gifts.filter((g) => g.status === 'to_buy'));
    const total = spent + toBuy;
    const parts = [money(spent) + ' spent'];
    if (toBuy) parts.push(money(toBuy) + ' still to buy');
    if (budget == null) return h('div', { class: 'small muted' }, parts.join(' · '));
    const left = Math.round((budget - total) * 100) / 100;
    return h('div', { class: 'stack', style: 'gap:6px' },
      h('div', { class: 'bar' + (left < 0 ? ' over' : ''), role: 'img', 'aria-label': money(total) + ' of ' + money(budget) },
        h('span', { style: 'width:' + Math.min(100, budget ? spent / budget * 100 : 100) + '%' }),
        h('span', { class: 'planned', style: 'width:' + Math.min(100 - Math.min(100, budget ? spent / budget * 100 : 100), budget ? toBuy / budget * 100 : 0) + '%' })),
      h('div', { class: 'small row between', style: 'gap:8px;flex-wrap:wrap' },
        h('span', { class: 'muted' }, parts.join(' · ')),
        left < 0 ? h('strong', { class: 'over-text' }, icon('alert'), money(-left) + ' over ' + money(budget))
          : h('strong', null, money(left) + ' left of ' + money(budget))));
  }

  function personCard(r, gifts) {
    const live = gifts.filter((g) => !DONE.includes(g.status));
    const done = gifts.filter((g) => DONE.includes(g.status));
    const counted = gifts.filter((g) => g.status !== 'returned' && g.status !== 'cancelled');
    return h('div', { class: 'card' },
      h('div', { class: 'row between' },
        h('div', null, h('div', { class: 'person-name' }, r.name),
          h('div', { class: 'small muted' }, withText(r.givers) || 'Just you')),
        h('button', { class: 'btn sm', type: 'button', onclick: () => recipientDialog(r) }, 'Edit')),
      budgetLine(r.budgets[T.occasion] != null ? Number(r.budgets[T.occasion]) : null, counted),
      live.map((g) => giftRow(g, false)),
      T.showDone ? done.map((g) => giftRow(g, false)) : null,
      h('button', { class: 'btn dashed', type: 'button', onclick: () => giftDialog(null, r.id) }, icon('plus'), 'Add a gift for ' + r.name));
  }

  function wrapEstimate(gifts) {
    const roll = Math.max(1, Number(LS.get('gm-roll', 30)) || 30);
    const unsized = gifts.filter((g) => !g.size).length;
    const sizes = gifts.map((g) => SIZES[g.size] || SIZES.medium);
    const paper = sizes.reduce((n, s) => n + s.sqft, 0) * 1.15;   // 15% extra for waste
    const minutes = sizes.reduce((n, s) => n + s.min, 0);
    const bags = gifts.filter((g) => g.size === 'bag').length;
    const rolls = Math.ceil(paper / roll);
    const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
    const time = minutes >= 60 ? plural(Math.floor(minutes / 60), 'hour') + (minutes % 60 ? ' ' + (minutes % 60) + ' minutes' : '') : minutes + ' minutes';
    const parts = [rolls ? 'about ' + plural(rolls, 'roll') + ' of paper' : null, bags ? plural(bags, 'gift bag') : null, plural(gifts.length, 'tag'), time].filter(Boolean);
    const input = h('input', { id: 'w-roll', type: 'text', inputmode: 'decimal', value: String(roll), style: 'width:84px',
      onchange: (e) => { const n = parseMoney(e.target.value); if (n && n > 0) { LS.set('gm-roll', n); GL.render(); } } });
    return h('div', { class: 'card' },
      h('div', { class: 'label' }, 'To wrap ' + plural(gifts.length, 'gift') + ", you'll need"),
      h('div', { class: 'estimate' }, parts.join(', ').replace(/^a/, 'A')),
      unsized ? h('div', { class: 'small muted' }, plural(unsized, 'gift') + ' with no size yet ' + (unsized === 1 ? 'is' : 'are') + ' counted as medium.') : null,
      h('div', { class: 'row small muted' }, h('label', { for: 'w-roll', style: 'font-weight:400' }, 'Square feet of paper on one roll'), input),
      h('div', { class: 'small muted' }, 'A rough guide: it adds 15% for waste.'));
  }

  function wrapView(gifts) {
    const waiting = gifts.filter(needsWrap);
    const here = waiting.filter((g) => T.place === 'all' || (T.place === 'none' ? !g.place_id : g.place_id === T.place));
    const options = [['all', 'Everywhere']].concat(data().places.filter((p) => waiting.some((g) => g.place_id === p.id)).map((p) => [p.id, p.name]),
      waiting.some((g) => !g.place_id) ? [['none', 'No place yet']] : []);
    if (!options.some(([id]) => id === T.place)) T.place = 'all';
    return [
      options.length > 2 ? h('div', { class: 'pills', role: 'group', 'aria-label': 'Where the gifts are' }, options.map(([id, name]) =>
        h('button', { class: 'pill c0', type: 'button', 'aria-pressed': String(T.place === id), onclick: () => { T.place = id; GL.render(); } },
          name + ' (' + waiting.filter((g) => id === 'all' || (id === 'none' ? !g.place_id : g.place_id === id)).length + ')'))) : null,
      here.length ? wrapEstimate(here) : null,
      here.length ? h('div', { class: 'card' }, here.map((g) => giftRow(g, true)))
        : h('p', { class: 'empty' }, waiting.length ? 'Nothing to wrap at this place.' : 'Nothing to wrap right now. Gifts show up here once they’re delivered or bought.')
    ];
  }

  function screen() {
    const d = data();
    if (!d) return h('div', { class: 'stack' }, GL.demoBar(), GL.topbar(), GL.nav(), h('p', { class: 'empty' }, 'Enter your PIN to open your Giving list.'));
    const gifts = d.gifts.filter((g) => g.occasion_id === T.occasion);
    const counted = gifts.filter((g) => g.status !== 'returned' && g.status !== 'cancelled');
    const budgets = d.recipients.map((r) => r.budgets[T.occasion]).filter((b) => b != null);
    const spent = sum(counted.filter((g) => SPENT.includes(g.status)));
    const toBuy = counted.filter((g) => g.status === 'to_buy');
    const toWrap = gifts.filter(needsWrap);
    const doneCount = gifts.filter((g) => DONE.includes(g.status)).length;
    const occasionSel = h('select', { id: 't-occasion', 'aria-label': 'Occasion', onchange: (e) => {
      if (e.target.value === '+') { e.target.value = T.occasion; occasionDialog(); return; }
      T.occasion = e.target.value; GL.render();
    } }, d.occasions.map((o) => h('option', { value: o.id, selected: o.id === T.occasion }, o.name)), h('option', { value: '+' }, 'Add an occasion…'));
    const stat = (n, label) => h('div', { class: 'stat' }, h('div', { class: 'n' }, String(n)), h('div', { class: 'small muted' }, label));
    // People with something going on for this occasion first; the rest are still listed so gifts can be added.
    const people = d.recipients.slice().sort((a, b) =>
      Number(gifts.some((g) => g.recipient_id === b.id)) - Number(gifts.some((g) => g.recipient_id === a.id)));

    return h('div', { class: 'stack' },
      GL.demoBar(), GL.topbar(), GL.nav(),
      occasionSel,
      h('div', { class: 'card' },
        h('div', { class: 'price-row' }, h('span', { class: 'price' }, money(spent)),
          h('span', { class: 'muted' }, 'spent' + (budgets.length ? ' of ' + money(budgets.reduce((n, b) => n + Number(b), 0)) + ' budgeted' : '') +
            (toBuy.length ? ' · ' + money(sum(toBuy)) + ' still to buy' : ''))),
        h('div', { class: 'stats' }, stat(toBuy.length, 'to buy'), stat(gifts.filter((g) => ON_THE_WAY.includes(g.status)).length, 'on the way'), stat(toWrap.length, 'to wrap'))),
      h('div', { class: 'tabs' },
        h('button', { class: 'tab', type: 'button', 'aria-pressed': String(T.view === 'people'), onclick: () => { T.view = 'people'; GL.render(); } }, 'By person'),
        h('button', { class: 'tab', type: 'button', 'aria-pressed': String(T.view === 'wrap'), onclick: () => { T.view = 'wrap'; GL.render(); } }, 'To wrap (' + toWrap.length + ')')),
      T.view === 'wrap' ? wrapView(gifts) : [
        people.map((r) => personCard(r, gifts.filter((g) => g.recipient_id === r.id))),
        h('button', { class: 'btn dashed', type: 'button', onclick: () => recipientDialog(null) }, icon('plus'), 'Add a person to buy for'),
        doneCount ? h('div', { style: 'text-align:center' }, h('button', { class: 'linkbtn', type: 'button', onclick: () => { T.showDone = !T.showDone; GL.render(); } },
          T.showDone ? 'Hide given, returned and cancelled' : 'Show ' + doneCount + ' given, returned or cancelled')) : null
      ],
      h('div', { class: 'notice' }, icon('hidden'), h('span', null, 'Only the people giving a gift can see it here. The person it’s for never can, even with their own PIN.')));
  }

  // The gift in the viewer's loaded tracker that came from this wish-list item, if any.
  const giftForItem = (itemId) => (S.tracker ? S.tracker.gifts.find((g) => g.list_item_id === itemId) : null);

  return { live, demo, demoSeed, load, screen, giftForItem, currentOccasion: () => T.occasion, setOccasion: (id) => { T.occasion = id; } };
};
