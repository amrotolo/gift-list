/* Gift Master: the home screen, which changes with the season.
 *
 * - Holiday season (November 1 to January 6): a countdown to Christmas, what's spent against
 *   budget, what's still to buy, what's on the way, what's left to wrap, Secret Santa, and a
 *   reminder to share your list.
 * - The rest of the year: the birthdays and occasions coming up, with a countdown, the
 *   person's list, and whether you've got a gift yet.
 * - January: a recap of the season just gone.
 * - Always: gentle reminders (a birthday two weeks out, the December shipping deadline) and a
 *   short feed of what's new on the lists. Purchases never appear in the feed.
 *
 * Birthdays, the feed and upcoming dates need no PIN. Anything about gifts you're giving
 * comes from the giving tracker, so it shows only after your PIN is entered.
 *
 * This file holds the home screen and its half of both data stores (live and demo).
 */
window.GLHome = function (GL, TK) {
  'use strict';
  const { h, icon, S, LS, money, openModal, closeModal, toast, guard, person } = GL;

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const SPENT = ['ordered', 'shipped', 'delivered', 'bought', 'wrapped', 'given'];
  const OFF = ['returned', 'cancelled'];

  // Today, at midnight. Setting "gm-today" (YYYY-MM-DD) in the browser's storage previews another day.
  function today() {
    const o = LS.get('gm-today', null);
    const d = o && /^\d{4}-\d{2}-\d{2}$/.test(o) ? new Date(o + 'T00:00:00') : new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const fromISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const daysTo = (date) => Math.round((date - today()) / 86400000);
  const niceDate = (date) => date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  function inDays(n) { return n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days'; }
  function season() {
    const t = today(); const m = t.getMonth() + 1; const d = t.getDate();
    return { holiday: m >= 11 || (m === 1 && d <= 6), january: m === 1, december: m === 12, day: d };
  }
  // The next time a month/day comes round (February 29 is kept on February 28 in other years).
  function nextBirthday(month, day) {
    const t = today();
    for (let y = t.getFullYear(); y <= t.getFullYear() + 1; y++) {
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      const d = new Date(y, month - 1, month === 2 && day === 29 && !leap ? 28 : day);
      if (d >= t) return d;
    }
    return t;
  }

  // ---------- data stores ----------

  function live(rpc) {
    return {
      // Has supabase/seasons.sql been run on this database?
      homeReady: () => rpc('gm_home').then(() => true, () => false),
      home: () => rpc('gm_home'),
      birthdaySet: (auth, month, day) => rpc('gm_birthday_set', { p_auth: auth, p_month: month, p_day: day })
    };
  }

  // Adds a line to the demo feed, the way the database triggers do. d is the demo data blob.
  function feedNote(d, kind, o) {
    if (!d.feed) d.feed = [];
    const day = iso(new Date());
    if (kind === 'list_added') {
      const same = d.feed.find((f) => f.kind === kind && f.list_id === o.list_id && f.day === day);
      if (same) { same.n += 1; same.at = new Date().toISOString(); return; }
    }
    d.feed.push(Object.assign({ kind, n: 1, day, at: new Date().toISOString(), list_id: null, title: null, santa_id: null }, o));
  }

  // load() returns the whole demo data blob and save(d) stores it; both come from app.js.
  function demo(load, save) {
    const seeded = (d) => {
      if (d.homeSeeded) return d;
      d.homeSeeded = true;
      const soon = new Date(Date.now() + 12 * 86400000);
      const sam = d.people.find((p) => p.id === 'sam');
      if (sam) { sam.birthday_month = soon.getMonth() + 1; sam.birthday_day = soon.getDate(); }
      if (!d.feed) d.feed = [];
      const ago = (n) => new Date(Date.now() - n * 86400000);
      if (d.lists.some((l) => l.id === 'sam')) d.feed.push({ kind: 'list_added', n: 3, day: iso(ago(1)), at: ago(1).toISOString(), list_id: 'sam', title: null, santa_id: null });
      d.feed.push({ kind: 'santa_drawn', n: 1, day: iso(ago(2)), at: ago(2).toISOString(), list_id: null, title: 'Family Secret Santa', santa_id: 'family-secret-santa' });
      save(d);
      return d;
    };
    return {
      homeReady() { return true; },
      home() {
        const d = seeded(load());
        const listFor = (id) => (d.lists.filter((l) => l.owners.includes(id)).sort((a, b) => a.owners.length - b.owners.length)[0] || {}).id || null;
        return {
          birthdays: d.people.filter((p) => p.birthday_month && p.birthday_day)
            .map((p) => ({ id: p.id, name: p.name, month: p.birthday_month, day: p.birthday_day, list_id: listFor(p.id) })),
          feed: d.feed.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15)
            .map((f) => Object.assign({}, f, { list: (d.lists.find((l) => l.id === f.list_id) || {}).name || null }))
        };
      },
      birthdaySet(auth, month, day) {
        const d = seeded(load()); const who = d.people.find((p) => p.id === (auth || {}).person);
        if (!who) return 'bad';
        if (!who.pin) return 'unset';
        if (who.pin !== auth.pin) return 'bad';
        if ((month == null) !== (day == null)) return 'invalid';
        if (month != null && (month < 1 || month > 12 || day < 1 || day > DAYS_IN[month - 1])) return 'invalid';
        who.birthday_month = month; who.birthday_day = day; save(d); return 'ok';
      }
    };
  }

  // ---------- state ----------

  const H = { data: null, santas: [] };
  const auth = () => ({ person: S.viewer, pin: S.pins[S.viewer] });
  const unlocked = () => !!S.tracker && !!S.pins[S.viewer];

  // Loads what the home screen shows. The tracker and Secret Santa parts need the PIN, so
  // they are only fetched once it has been entered.
  async function load() {
    H.data = await S.store.home();
    H.santas = [];
    if (S.pins[S.viewer]) {
      if (S.trackerReady) await TK.load();
      if (S.santaReady && S.pins[S.viewer]) {
        const r = await S.store.santaMine(auth());
        if (r && r.status === 'ok') H.santas = r.santas;
      }
    }
  }
  async function reload() { await guard(load()); GL.render(); }
  const unlock = () => GL.pinDialog(async () => { await guard(load()); });

  // ---------- what's coming up ----------

  // Gifts the viewer is giving to one person on the site, leaving out anything finished.
  function giftsFor(personId) {
    const t = S.tracker;
    const recs = t.recipients.filter((r) => r.hidden_from.includes(personId)).map((r) => r.id);
    return t.gifts.filter((g) => recs.includes(g.recipient_id) && !OFF.includes(g.status) && g.status !== 'given');
  }
  function giftState(personId) {
    if (!unlocked()) return null;
    const gifts = giftsFor(personId);
    if (gifts.some((g) => SPENT.includes(g.status))) return { text: "You've got a gift", glyph: 'check', got: true };
    if (gifts.length) return { text: 'Planned, not bought yet', glyph: 'clock', got: false };
    return { text: 'No gift yet', glyph: 'alert', got: false };
  }
  function occasionState(occasionId) {
    if (!unlocked()) return null;
    const gifts = S.tracker.gifts.filter((g) => g.occasion_id === occasionId && !OFF.includes(g.status));
    if (!gifts.length) return { text: 'Nothing planned yet', glyph: 'alert' };
    const toBuy = gifts.filter((g) => !SPENT.includes(g.status)).length;
    return toBuy ? { text: toBuy + ' still to buy', glyph: 'clock' } : { text: 'All bought', glyph: 'check' };
  }
  // Birthdays and dated occasions in the next six months, soonest first.
  function upcoming() {
    const out = [];
    (H.data.birthdays || []).forEach((b) => {
      const date = nextBirthday(b.month, b.day);
      out.push({ kind: 'birthday', id: b.id, name: b.name, date, days: daysTo(date), listId: b.list_id, mine: b.id === S.viewer });
    });
    const occasions = (S.tracker && S.tracker.occasions) || S.data.occasions || [];
    occasions.forEach((o) => {
      if (!o.on_date) return;
      const date = fromISO(o.on_date); const days = daysTo(date);
      if (days >= 0) out.push({ kind: 'occasion', id: o.id, name: o.name, date, days });
    });
    return out.filter((x) => x.days <= 183).sort((a, b) => a.days - b.days);
  }

  // ---------- cards ----------

  const pill = (state) => h('span', { class: 'status' + (state.got ? ' have' : ''), style: 'display:inline-flex;align-items:center;gap:4px' }, icon(state.glyph), state.text);
  const openList = (id) => () => GL.openList(id);

  function pinCard(text) {
    if (!S.trackerReady || unlocked()) return null;
    return h('div', { class: 'card' },
      h('div', { class: 'notice' }, icon('lock'), h('span', null, text)),
      h('button', { class: 'btn primary', type: 'button', onclick: unlock }, 'Enter my PIN'));
  }

  // Holiday season: the countdown and where this season's gifts stand.
  function holidayCard() {
    const t = today();
    const year = t.getMonth() === 0 ? t.getFullYear() - 1 : t.getFullYear();
    const christmas = new Date(year, 11, 25);
    const days = daysTo(christmas);
    const head = days > 1 ? [h('div', { class: 'big-n' }, String(days)), h('div', { class: 'muted' }, 'days until Christmas')]
      : days === 1 ? [h('div', { class: 'big-n' }, 'Tomorrow'), h('div', { class: 'muted' }, 'is Christmas')]
      : days === 0 ? [h('div', { class: 'big-n' }, 'Merry Christmas')]
      : [h('div', { class: 'big-n' }, 'Happy holidays'), h('div', { class: 'muted' }, 'Christmas was ' + (-days) + (days === -1 ? ' day ago' : ' days ago'))];
    if (!unlocked()) return h('div', { class: 'card countdown' }, head);
    const occ = S.tracker.occasions.find((o) => o.on_date === iso(christmas)) || S.tracker.occasions.find((o) => o.id === TK.currentOccasion());
    if (!occ) return h('div', { class: 'card countdown' }, head);
    const gifts = S.tracker.gifts.filter((g) => g.occasion_id === occ.id && !OFF.includes(g.status));
    const sum = (list) => list.reduce((n, g) => n + (Number(g.price) || 0), 0);
    const spent = sum(gifts.filter((g) => SPENT.includes(g.status)));
    const budgets = S.tracker.recipients.map((r) => r.budgets[occ.id]).filter((b) => b != null);
    const budget = budgets.reduce((n, b) => n + Number(b), 0);
    const toBuy = gifts.filter((g) => !SPENT.includes(g.status)).length;
    const onWay = gifts.filter((g) => ['ordered', 'shipped'].includes(g.status)).length;
    const toWrap = gifts.filter((g) => ['delivered', 'bought'].includes(g.status) && !g.no_wrap).length;
    const stat = (n, label) => h('div', { class: 'stat' }, h('div', { class: 'n' }, String(n)), h('div', { class: 'small muted' }, label));
    return h('div', { class: 'card countdown' }, head,
      h('div', { style: 'font-weight:600' }, money(spent) + ' spent' + (budgets.length ? ' of ' + money(budget) + ' budgeted' : '') + ' · ' + occ.name),
      h('div', { class: 'stats' }, stat(toBuy, 'still to buy'), stat(onWay, 'on the way'), stat(toWrap, 'to wrap')),
      h('button', { class: 'btn', type: 'button', onclick: () => GL.openTracker() }, 'Open my Giving list'));
  }

  // Reminders. Each one says what it is in words, with an icon; none relies on color.
  function nudges() {
    const out = [];
    const s = season();
    upcoming().filter((x) => x.kind === 'birthday' && !x.mine && x.days <= 14).forEach((b) => {
      const state = giftState(b.id);
      if (state && state.got) return;
      out.push(h('div', { class: 'notice warn' }, icon('clock'),
        h('span', null, b.name + "'s birthday is " + inDays(b.days) + (state ? (state.text === 'No gift yet' ? ", and you don't have a gift yet." : ", and your gift isn't bought yet.") : '.'),
          b.listId ? [' ', h('button', { class: 'linkbtn', style: 'min-height:0', type: 'button', onclick: openList(b.listId) }, 'See ' + b.name + "'s list")] : null)));
    });
    if (s.december && s.day <= 20) {
      const toBuy = unlocked() ? S.tracker.gifts.filter((g) => {
        const o = S.tracker.occasions.find((x) => x.id === g.occasion_id);
        return o && o.on_date && o.on_date.slice(5) === '12-25' && daysTo(fromISO(o.on_date)) >= 0 && ['idea', 'to_buy'].includes(g.status);
      }).length : null;
      if (toBuy === null || toBuy > 0) {
        out.push(h('div', { class: 'notice warn' }, icon('truck'), h('span', null,
          (toBuy ? toBuy + (toBuy === 1 ? ' gift is' : ' gifts are') + ' still to buy. ' : '') +
          'Ordering online? Most stores need orders by about December 18 to arrive before Christmas. Check each store for its own cutoff.')));
      }
    }
    return out;
  }

  // January: how the season just gone went.
  function recapCard() {
    if (!season().january || !unlocked()) return null;
    const past = S.tracker.occasions.filter((o) => o.on_date && daysTo(fromISO(o.on_date)) < 0 && daysTo(fromISO(o.on_date)) >= -45)
      .sort((a, b) => b.on_date.localeCompare(a.on_date));
    const occ = past.find((o) => o.on_date.slice(5) === '12-25') || past[0];
    if (!occ) return null;
    const gifts = S.tracker.gifts.filter((g) => g.occasion_id === occ.id && SPENT.includes(g.status));
    if (!gifts.length) return null;
    const spent = gifts.reduce((n, g) => n + (Number(g.price) || 0), 0);
    const budgets = S.tracker.recipients.map((r) => r.budgets[occ.id]).filter((b) => b != null);
    const budget = budgets.reduce((n, b) => n + Number(b), 0);
    const people = new Set(gifts.map((g) => g.recipient_id)).size;
    const delivered = gifts.map((g) => (g.log || []).find((l) => l.status === 'delivered')).filter(Boolean);
    const onTime = delivered.filter((l) => l.at.slice(0, 10) <= occ.on_date).length;
    const row = (label, value) => h('div', { class: 'setting-row', style: 'min-height:0' }, h('span', { class: 'muted' }, label), h('strong', null, value));
    return h('div', { class: 'card' },
      h('h2', { style: 'font-size:20px' }, occ.name + ' recap'),
      row('Gifts given', gifts.length + ' to ' + people + (people === 1 ? ' person' : ' people')),
      row('Total spent', money(spent) + (budgets.length ? ' of ' + money(budget) + ' budgeted' : '')),
      budgets.length ? row(spent <= budget ? 'Under budget by' : 'Over budget by', money(Math.abs(budget - spent))) : null,
      delivered.length ? row('Deliveries that arrived in time', onTime + ' of ' + delivered.length) : null);
  }

  function santaCard() {
    if (!S.santaReady) return null;
    const rows = H.santas.map((x) => {
      const days = x.exchange_date ? daysTo(fromISO(x.exchange_date)) : null;
      if (days !== null && days < -14) return null;
      const state = !x.drawn ? { text: 'Names not drawn yet', glyph: 'clock' }
        : x.ready ? { text: "You've got your gift", glyph: 'check', got: true } : { text: 'Gift still to get', glyph: 'alert' };
      return h('a', { class: 'person-btn', href: '/' + x.id },
        h('span', { class: 'grow' }, h('div', null, x.title),
          h('div', { class: 'small muted', style: 'font-weight:400' }, [days !== null && days >= 0 ? 'Exchange ' + inDays(days) : null, x.budget ? 'Budget ' + x.budget : null].filter(Boolean).join(' · '))),
        pill(state), icon('chevron'));
    }).filter(Boolean);
    if (!rows.length && !season().holiday) return null;
    return h('div', { class: 'stack', style: 'gap:8px' },
      h('div', { class: 'section-head' }, h('h2', null, 'Secret Santa')),
      rows,
      h('a', { class: 'btn dashed', href: '/santa' }, icon('plus'), 'Start a Secret Santa'));
  }

  function shareCard() {
    const mine = S.data.lists.find((l) => l.owners.includes(S.viewer));
    if (!mine) return null;
    const count = S.data.items.filter((i) => i.list_id === mine.id).length;
    return h('div', { class: 'card' },
      h('div', { style: 'font-weight:600' }, 'Your list has ' + count + (count === 1 ? ' thing' : ' things') + ' on it'),
      h('div', { class: 'small muted' }, 'Share the link so people know what you would like.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn grow', type: 'button', onclick: openList(mine.id) }, 'Open my list'),
        h('button', { class: 'btn grow', type: 'button', onclick: async () => {
          try { await navigator.clipboard.writeText(location.origin + '/'); toast('Link copied.'); }
          catch (e) { toast('Copy it from the address bar: ' + location.host); }
        } }, 'Copy the link')));
  }

  function upcomingSection(limit) {
    const rows = upcoming().slice(0, limit).map((x) => {
      const state = x.kind === 'birthday' ? (x.mine ? null : giftState(x.id)) : occasionState(x.id);
      const title = x.kind === 'birthday' ? (x.mine ? 'Your birthday' : x.name + "'s birthday") : x.name;
      const open = x.kind === 'birthday' ? (x.listId ? openList(x.listId) : null) : (unlocked() ? () => GL.openTracker(x.id) : null);
      const inner = [
        h('span', { class: 'days' }, h('strong', null, x.days === 0 ? 'Today' : String(x.days)), x.days === 0 ? null : h('span', { class: 'small muted' }, x.days === 1 ? 'day' : 'days')),
        h('span', { class: 'grow' }, h('div', null, title), h('div', { class: 'small muted', style: 'font-weight:400' }, niceDate(x.date))),
        state ? pill(state) : null, open ? icon('chevron') : null];
      return open ? h('button', { class: 'person-btn', type: 'button', onclick: open }, inner) : h('div', { class: 'person-btn', style: 'cursor:default' }, inner);
    });
    return h('div', { class: 'stack', style: 'gap:8px' },
      h('div', { class: 'section-head' }, h('h2', null, 'Coming up')),
      rows.length ? rows : h('p', { class: 'empty', style: 'padding:12px' }, 'Nothing in the next six months. Add your birthday below, or an occasion in your Giving list.'));
  }

  function feedSection() {
    const feed = H.data.feed || [];
    if (!feed.length) return null;
    const when = (at) => { const n = -daysTo(fromISO(iso(new Date(at)))); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n + ' days ago'; };
    return h('div', { class: 'stack', style: 'gap:8px' },
      h('div', { class: 'section-head' }, h('h2', null, 'Lately')),
      h('div', { class: 'card', style: 'gap:0' }, feed.map((f) => {
        const text = f.kind === 'santa_drawn' ? 'Names drawn for ' + f.title
          : f.n + (f.n === 1 ? ' thing' : ' things') + ' added to ' + (f.list ? f.list + "'s list" : 'a list');
        const link = f.kind === 'santa_drawn'
          ? (f.santa_id && S.santaReady ? h('a', { class: 'linkbtn', href: '/' + f.santa_id }, 'Open') : null)
          : (f.list_id && S.data.lists.some((l) => l.id === f.list_id) ? h('button', { class: 'linkbtn', type: 'button', onclick: openList(f.list_id) }, 'See the list') : null);
        return h('div', { class: 'setting-row' }, h('div', null, h('div', { class: 't' }, text), h('div', { class: 'small muted' }, when(f.at))), link);
      })));
  }

  // The viewer's own birthday: month and day only, never the year.
  function birthdayDialog() {
    const mine = (H.data.birthdays || []).find((b) => b.id === S.viewer) || {};
    const month = h('select', { id: 'b-month' }, h('option', { value: '' }, 'Month'), MONTHS.map((m, i) => h('option', { value: String(i + 1), selected: mine.month === i + 1 }, m)));
    const day = h('select', { id: 'b-day' }, h('option', { value: '' }, 'Day'), Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1), selected: mine.day === i + 1 }, String(i + 1))));
    const err = h('div', { class: 'error', role: 'alert' });
    const send = async (m, d) => {
      const r = await guard(S.store.birthdaySet(auth(), m, d));
      if (r === null) return;
      if (r !== 'ok') { err.textContent = r === 'invalid' ? 'Pick a month and a day that exists.' : (GL.STATUS_TEXT[r] || GL.STATUS_TEXT.bad); return; }
      closeModal(); await reload(); toast(m ? 'Birthday saved.' : 'Birthday removed.');
    };
    openModal('Your birthday',
      h('div', { class: 'row between' }, h('h2', null, 'Your birthday'), h('button', { class: 'linkbtn', type: 'button', onclick: closeModal }, 'Cancel')),
      h('p', null, 'Month and day only, never the year. Everyone here sees a countdown to it. You can leave it out.'),
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('label', { for: 'b-month' }, 'Month'), month),
        h('div', { class: 'field' }, h('label', { for: 'b-day' }, 'Day'), day)),
      err,
      h('button', { class: 'btn primary big', type: 'button', onclick: () => {
        if (!month.value || !day.value) { err.textContent = 'Pick a month and a day.'; return; }
        send(Number(month.value), Number(day.value));
      } }, 'Save'),
      mine.month ? h('button', { class: 'btn big danger', type: 'button', onclick: () => send(null, null) }, 'Remove my birthday') : null);
  }
  function birthdayLink() {
    const mine = (H.data.birthdays || []).find((b) => b.id === S.viewer);
    const open = () => (S.pins[S.viewer] ? birthdayDialog() : GL.pinDialog(async () => { await guard(load()); setTimeout(birthdayDialog, 0); }));
    return h('div', { style: 'text-align:center' },
      h('button', { class: 'linkbtn', type: 'button', onclick: open },
        icon('gift'), mine ? 'Your birthday: ' + MONTHS[mine.month - 1] + ' ' + mine.day + ' (change)' : 'Add your birthday (month and day)'));
  }

  function screen() {
    const head = [GL.demoBar(), GL.topbar(), GL.nav()];
    if (!H.data) return h('div', { class: 'stack' }, head, h('p', { class: 'empty' }, 'Loading…'));
    const s = season();
    const me = person(S.viewer);
    return h('div', { class: 'stack' }, head,
      s.holiday ? holidayCard() : h('div', { style: 'padding:0 4px' }, h('h2', { style: 'font-size:22px' }, 'Hi ' + (me ? me.name : '') + '. Here is what is coming up.')),
      nudges(),
      recapCard(),
      pinCard(s.january ? 'Enter your PIN to see your gifts and how the season went.' : 'Enter your PIN to see your gifts, budgets and deliveries here.'),
      s.holiday ? [santaCard(), shareCard(), upcomingSection(4)] : [upcomingSection(8), santaCard()],
      feedSection(),
      birthdayLink());
  }

  return { live, demo, feedNote, load, screen };
};
