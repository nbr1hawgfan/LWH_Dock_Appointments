/* LWH dock app: check trucks in, set doors, take photos, mark loads done. For the crew on the floor.
   Booking, moving, cancelling, reports and settings live in the full app one folder up. Both use the same loads and photos.
   Server: appt_dock_* functions (supabase/migrations/20261227_appt_dock_role.sql). Photos and camera: ../assets/js/photos.js. */
(function () {
  'use strict';
  const VERSION = '4.5.0', SB = 'https://tjivcqxnkftujceumdtx.supabase.co', KEY = 'sb_publishable_PYlWSW6-Gi-QZl91IXUq0Q_W5mO3sDT';
  const BACK = 7, AHEAD = 14, SOON = 4;      // days kept on the phone behind and ahead; how far "Coming up" reaches
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = { get: (k, d) => { try { const v = localStorage.getItem('lwhdock_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('lwhdock_' + k, JSON.stringify(v)); } catch (e) { /* full or private */ } }, del: (k) => { try { localStorage.removeItem('lwhdock_' + k); } catch (e) { /* fine */ } } };
  const track = (e) => { if (window.lwhTrack) window.lwhTrack(e); };

  /* ---------- dates (the building is on Central time, whatever the phone says) ---------- */
  const ct = (d) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d || new Date()).map((x) => [x.type, x.value])); return { date: p.year + '-' + p.month + '-' + p.day, min: +p.hour * 60 + +p.minute }; };
  const pd = (s) => new Date(s + 'T12:00:00Z'), add = (s, n) => { const d = pd(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }, gap = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
  const dayName = (s, long) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric' }).format(pd(s));
  const time = (t) => { const [h, m] = t.split(':').map(Number); return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
  const stampT = (iso) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '');
  const clock = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  /* ---------- small pieces ---------- */
  function toast(msg, err) { $('#toasts').innerHTML = ''; const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), err ? 6000 : 3000); }
  function busy(on, label) { let b = $('#busy'); if (!on) { if (b) b.remove(); return; } if (!b) { b = document.createElement('div'); b.id = 'busy'; b.className = 'busy'; document.body.appendChild(b); } b.textContent = label || 'Working…'; }
  function modal(title, body, foot) {
    const host = $('#modalHost'); host.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><h2>' + esc(title) + '</h2><div>' + body + '</div>' + (foot ? '<div class="modal-foot">' + foot + '</div>' : '') + '</div></div>';
    const close = () => { host.innerHTML = ''; }; $('.modal-bg', host).onclick = (e) => { if (e.target.classList.contains('modal-bg')) close(); };
    return { el: $('.modal', host), close };
  }

  /* ---------- server ---------- */
  let me = LS.get('s', null);   // { token, name, role }
  window.lwhUsageUser = () => (me ? me.name : null);
  async function rpc(fn, args) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000); let r;
    try { r = await fetch(SB + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify(args), signal: ac.signal }); if (!r.ok) throw 0; r = await r.json(); }
    catch (e) { throw Object.assign(new Error('No signal. Try again.'), { lost: true }); } finally { clearTimeout(t); }
    return r;
  }
  async function call(fn, args) {
    const tok = me && me.token, r = await rpc(fn, Object.assign({ p_token: tok }, args));
    if (r && r.error === 'signed_out') { if (me && me.token === tok) signedOut(); throw new Error('signed_out'); }
    return r;
  }
  function signedOut(quiet) { me = null; LS.del('s'); LS.del('c'); D = null; more = {}; if (camera) camera.close(); hideLoad(); hideAsk(); if (!quiet) toast('Please sign in again.', true); login(); }

  const carrierOf = (a) => draftOf(a, 'actual_carrier') || a.carrier_name;
  const P = window.LWHPhotos({ fn: SB + '/functions/v1/dock-photos', db: 'lwhdock_photos', token: () => (me ? me.token : null), esc, toast, modal, busy, fmtStamp: stampT, carrierOf, signedOut, login: () => login(), saved: () => refresh() });
  const { PQ, SHOTS, PHOTO_NEED, PHOTO_NAMES, kindName, photoMissing } = P;

  /* ---------- typed details ----------
     Saved as soon as the person leaves the box. What has not reached the server stays here (also after closing the app) and is sent with the next save. */
  const drafts = LS.get('d', {});
  const keep = () => LS.set('d', drafts);
  const draftOf = (a, k) => ((drafts[a.id] || {})[k] !== undefined ? drafts[a.id][k] : a[k] || '');
  let line = Promise.resolve();
  function update(a, p) {   // one at a time, so a door tap never overtakes the seal number typed just before it
    const job = line.then(async () => {
      const sent = Object.assign({}, drafts[a.id]), r = await call('appt_dock_update', { p_id: a.id, p: Object.assign({}, sent, p) });
      if (!r.ok) { if (['cancelled', 'not_found', 'not_allowed'].includes(r.error)) { delete drafts[a.id]; keep(); } throw new Error(r.message); }
      const d = drafts[a.id]; if (d) { Object.keys(sent).forEach((k) => { if (d[k] === sent[k]) delete d[k]; }); if (!Object.keys(d).length) delete drafts[a.id]; keep(); }
      put(r.load); return r.load;
    });
    line = job.catch(() => {}); return job;
  }
  function sendDrafts() { if (me) Object.keys(drafts).forEach((id) => update({ id: +id }, {}).then(() => { if (L && L.id === +id) saveNote('Saved'); }).catch(() => {})); }

  /* ---------- loads ---------- */
  let D = null, more = {}, view = { date: null, dir: '', q: '', open: {} }, hits = [], stale = false, timer = null;
  const today = () => ct().date;
  const pool = () => { const m = new Map(); Object.values(more).flat().concat(hits, D ? D.loads : []).forEach((a) => m.set(a.id, a)); return [...m.values()]; };
  const get = (id) => pool().find((a) => a.id === id);
  function put(a) { [D.loads, hits, ...Object.values(more)].forEach((l) => { const i = l.findIndex((x) => x.id === a.id); if (i >= 0) l[i] = a; }); if (!D.loads.some((x) => x.id === a.id)) D.loads.push(a); LS.set('c', D); }
  let asking = null;
  function refresh() {
    if (!me) return Promise.resolve();
    if (asking) return asking;
    const t = today(), site = LS.get('site', null), tok = me.token;
    return (asking = (async () => {
      try {
        const r = await call('appt_dock_loads', { p_site: site, p_from: add(t, -BACK), p_to: add(t, AHEAD) });
        if (!r.ok) throw new Error(r.message);
        if (!me || me.token !== tok || LS.get('site', null) !== site) return;   // person or building changed meanwhile
        D = Object.assign(r, { at: new Date().toISOString() }); LS.set('c', D); LS.set('site', r.site_id); stale = false; me.role = r.role; LS.set('s', me);
        if (Object.keys(drafts).length) sendDrafts();
        const d = view.date; if (d && (d < add(t, -BACK) || d > add(t, AHEAD))) await day(d);
      } catch (e) { if (e.message === 'signed_out') return; stale = true; if (!D) toast(e.message, true); }
      finally { asking = null; }
      if (me) { list(); if (L) sync(); }
    })());
  }
  async function day(d) { const r = await call('appt_dock_loads', { p_site: D && D.site_id, p_from: d, p_to: d }); if (r.ok) more[d] = r.loads.filter((a) => a.local_date === d); }

  /* ---------- list ---------- */
  const NAMES = { BOOKED: 'Booked', ARRIVED: 'Checked in', AT_DOOR: 'At door', DONE: 'Done', NO_SHOW: 'No-show', CANCELLED: 'Cancelled' };
  const onSite = (a) => a.status === 'ARRIVED' || a.status === 'AT_DOOR', notIn = (a) => a.status === 'BOOKED' || a.status === 'NO_SHOW';
  const isLate = (a) => a.status === 'BOOKED' && a.local_date === today() && ct().min > a.local_time.split(':')[0] * 60 + +a.local_time.split(':')[1] + 30;
  const kindsOf = (a) => Object.entries(a.kinds || {}).flatMap(([k, n]) => Array(n).fill(k)).concat(PQ.list.filter((x) => x.appt_id === a.id).map((x) => x.kind));
  const pill = (a) => '<span class="pill ' + (isLate(a) ? 'LATE' : a.status) + '">' + (a.status === 'AT_DOOR' && a.door ? 'Door ' + esc(a.door) : isLate(a) ? 'Late' : NAMES[a.status]) + '</span>';
  const units = (a, big) => (a.order ? LoadUnits.html(a.order.lines, big) : '');
  const shipTxt = (a) => (a.ship || []).map((s) => s.qty + ' ' + s.model + (s.origin ? ' from ' + s.origin : '')).join(', ');
  const whenTag = (a) => { const g = gap(today(), a.local_date); return !g ? '' : 'Booked for ' + dayName(a.local_date) + (g < 0 ? ', ' + plural(-g, 'day') + ' ago' : ', ' + plural(g, 'day') + ' early'); };
  function card(a, dated) {
    const miss = onSite(a) ? photoMissing(kindsOf(a)) : [], o = a.order;
    return '<button type="button" class="card ' + a.status + '" data-id="' + a.id + '"><span class="l1"><span>' + time(a.local_time) + '</span><span class="dir">' + (a.direction === 'IN' ? '↓ In' : '↑ Out') + '</span><span class="g"></span>' + pill(a) + '</span>' +
      '<span class="c">' + esc(carrierOf(a)) + '</span><span class="r">' + esc(a.ref_no) + (a.trailer_no ? ', trailer ' + esc(a.trailer_no) : '') + '</span>' + (o && o.city ? '<span class="r">' + esc(o.city + ', ' + o.state) + '</span>' : '') +
      (a.status === 'CANCELLED' ? '' : units(a) + (a.direction === 'OUT' && !o && a.status !== 'DONE' ? '<span class="r">No unit list, check the BOL</span>' : '') + (shipTxt(a) ? '<span class="r">' + esc(shipTxt(a)) + '</span>' : '')) +
      (miss.length ? '<span class="need">Photos needed: ' + miss.map((k) => esc(PHOTO_NAMES[k])).join(', ') + '</span>' : '') + (dated && whenTag(a) ? '<span class="tag">' + esc(whenTag(a)) + '</span>' : '') + '</button>';
  }
  const byTime = (a, b) => (a.local_date + a.local_time < b.local_date + b.local_time ? -1 : 1);
  function group(key, title, a, opt) {   // opt.fold: closed until tapped
    if (!a.length) return ''; const open = !opt.fold || view.open[key], cards = a.map((x) => card(x, opt.dated)).join('');
    return opt.fold ? '<button type="button" class="grp" data-fold="' + key + '" aria-expanded="' + !!open + '"><span><b>' + title + '</b><br>' + opt.say + '</span><i>' + a.length + (open ? ' ▴' : ' ▾') + '</i></button>' + (open ? cards : '') : '<div class="grp"><b>' + title + '</b><span>' + a.length + '</span></div>' + cards;
  }
  function body() {
    const t = today(), all = pool().filter((a) => a.site_id === D.site_id && (!view.dir || a.direction === view.dir)), q = view.q.trim().toLowerCase();
    if (q) {
      const f = all.filter((a) => [a.ref_no, a.conf_no, a.carrier_name, a.actual_carrier, a.trailer_no, a.seal_no, a.door && 'door ' + a.door].some((v) => String(v || '').toLowerCase().includes(q))).sort((a, b) => Math.abs(gap(t, a.local_date)) - Math.abs(gap(t, b.local_date)) || byTime(a, b)).slice(0, 40);
      return f.length ? group('q', 'Found', f, { dated: true }) : '<p class="none">' + (searching ? 'Looking…' : 'No load matches "' + esc(view.q) + '". Try fewer digits, or the carrier\'s name.') + '</p>';
    }
    if (view.date && view.date !== t) { const f = all.filter((a) => a.local_date === view.date).sort((a, b) => (a.status === 'CANCELLED') - (b.status === 'CANCELLED') || byTime(a, b)); return f.length ? group('d', 'Booked this day', f, {}) : '<p class="none">No loads on this day.</p>'; }
    const site = all.filter(onSite).sort(byTime), due = all.filter((a) => notIn(a) && a.local_date === t).sort(byTime), missed = all.filter((a) => notIn(a) && a.local_date < t && a.local_date >= add(t, -BACK)).sort((a, b) => byTime(b, a)),
      soon = all.filter((a) => a.status === 'BOOKED' && a.local_date > t && a.local_date <= add(t, SOON)).sort(byTime), done = all.filter((a) => a.status === 'DONE' && a.done_at && ct(new Date(a.done_at)).date === t).sort((a, b) => (a.done_at < b.done_at ? 1 : -1));
    return (site.length ? group('s', 'Here now', site, { dated: true }) : '') + (due.length ? group('t', 'Due today', due, {}) : site.length ? '' : '<p class="none">Nothing left to check in today.</p>') +
      group('m', 'Didn\'t show', missed, { fold: true, dated: true, say: 'Last ' + BACK + ' days' }) + group('n', 'Coming up', soon, { fold: true, dated: true, say: 'Next ' + SOON + ' days, if a truck is early' }) + group('x', 'Done today', done, { fold: true, dated: true, say: 'Finished' });
  }
  function shell() {
    const s = D.sites || [];
    $('#app').innerHTML = '<header class="top"><div class="bar"><img src="../assets/img/logo.png" alt="Logistics Warehouse"><span class="sp">Dock</span>' + (s.length > 1 ? '<select id="site" aria-label="Building">' + s.map((x) => '<option value="' + x.id + '"' + (x.id === D.site_id ? ' selected' : '') + '>' + esc(x.short) + '</option>').join('') + '</select>' : '') + '<button type="button" class="me" id="me">' + esc(me.name) + '</button></div>' +
      '<label class="find"><input class="input" id="q" type="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="PO, load, carrier or trailer" aria-label="Find a load">' + (window.DockAsk ? '<button type="button" class="ask-b" id="askB">Ask</button>' : '') + '</label></header><div class="net" id="net" hidden></div><div id="nav"></div><div class="list" id="list"></div>';
    $('#q').value = view.q; if ($('#site')) $('#site').onchange = (e) => { LS.set('site', +e.target.value); D.site_id = +e.target.value; more = {}; hits = []; const wait = asking || Promise.resolve(); $('#list').innerHTML = '<p class="none">Loading…</p>'; wait.then(refresh); track('dock_site'); };
    $('#me').onclick = menu; if ($('#askB')) $('#askB').onclick = (e) => { e.preventDefault(); openAsk(); }; $('#q').oninput = (e) => { view.q = e.target.value; find(); list(); };
  }
  let findT = null, searching = false;
  function find() {
    clearTimeout(findT); const q = view.q.trim(); searching = q.length >= 3;
    if (!searching) { hits = []; return; }
    findT = setTimeout(async () => { try { const r = await call('appt_dock_search', { p_site: D.site_id, p_q: q }); if (view.q.trim() !== q) return; hits = r.loads || []; } catch (e) { /* the loads on the phone are still searched */ } if (view.q.trim() === q) { searching = false; if (me) list(); } }, 350);
  }
  function list() {
    if (!D) return; if (!$('#list')) shell();
    if ($('#site')) $('#site').value = D.site_id;
    const t = today(), d = view.date || t, on = !!view.q.trim();
    $('#net').hidden = !stale; $('#net').textContent = 'No signal. Loads are from ' + (ct(new Date(D.at)).date === t ? clock(D.at) : stampT(D.at)) + '. Photos and typing are kept on this phone.';
    if (document.activeElement && document.activeElement.id === 'day') { /* date picker is open: leave it */ } else
      $('#nav').innerHTML = on ? '' : '<div class="days"><button type="button" data-d="-1" aria-label="Day before">‹</button><label class="day"><span>' + (d === t ? 'Today, ' + dayName(d) : dayName(d)) + '</span><input type="date" id="day" value="' + d + '" aria-label="Pick a day"></label>' + (d !== t ? '<button type="button" class="now" data-d="0">Today</button>' : '') + '<button type="button" data-d="1" aria-label="Next day">›</button></div>' +
        '<div class="seg" role="group" aria-label="Direction">' + [['', 'Both'], ['IN', '↓ In'], ['OUT', '↑ Out']].map(([v, l]) => '<button type="button" data-dir="' + v + '" aria-pressed="' + (view.dir === v) + '">' + l + '</button>').join('') + '</div>';
    $('#list').innerHTML = body();
  }
  async function goDay(d) {
    const t = today(); view.date = d === t ? null : d; list(); window.scrollTo(0, 0);
    if (view.date && (d < add(t, -BACK) || d > add(t, AHEAD))) { if (!more[d]) $('#list').innerHTML = '<p class="none">Loading…</p>'; try { await day(d); } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } if (me) list(); }
  }
  $('#app').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.id) openLoad(+d.id); else if (d.fold) { view.open[d.fold] = !view.open[d.fold]; list(); } else if (d.dir !== undefined) { view.dir = d.dir; list(); } else if (d.d) goDay(d.d === '0' ? today() : add(view.date || today(), +d.d));
  });
  $('#app').addEventListener('change', (e) => { if (e.target.id === 'day' && e.target.value) { const v = e.target.value; e.target.blur(); goDay(v); } });
  /* ---------- Ask (../assets/js/ask.js): typed or spoken questions, answered from the loads on this phone. Reads only. ---------- */
  const askBox = $('#ask'); let extra = { at: 0, list_at: null };
  const askOpen = () => !!askBox && !askBox.hidden;
  function openAsk() {
    if (!askBox || !D || askOpen()) return; askBox.hidden = false; document.body.classList.add('ask-on'); history.pushState({ ask: 1 }, ''); track('dock_ask');
    askBox.innerHTML = '<div class="lh"><button type="button" class="back" id="askX">‹ Back</button><div><h1>Ask</h1><small>Tap, type or speak</small></div></div><div class="lb"><div id="askHost"></div></div>';
    $('#askX').onclick = leave;
    DockAsk.mount({
      host: $('#askHost'), key: 'lwhdock_', track, pic: (u) => LoadUnits.pic(u), open: (id) => openLoad(id),
      load: async () => {
        const slow = new Promise((ok) => setTimeout(ok, 6000)); await Promise.race([refresh(), slow]); if (!me || !D) throw new Error('signed_out');
        if (!stale && Date.now() - extra.at > 600000) { const x = await Promise.race([rpc('appt_ask_extra', { p_token: me.token, p_site: D.site_id, p_from: today(), p_to: today() }).catch(() => null), slow]); if (x && x.ok) extra = { at: Date.now(), list_at: x.list_at }; }
        const n = ct(), s = (D.sites || []).find((x) => x.id === D.site_id) || {}, old = stale || Date.now() - new Date(D.at) > 60000;
        return { loads: pool().filter((a) => a.site_id === D.site_id).map((a) => { const l = live(a), kinds = {}; kindsOf(a).forEach((k) => { kinds[k] = (kinds[k] || 0) + 1; }); return Object.assign(l, { carrier: carrierOf(a), kinds }); }), today: n.date, min: n.min, from: add(n.date, -BACK), to: add(n.date, AHEAD), listAt: extra.list_at, now: new Date(),
          doors: [...new Set((s.doors_in + ',' + s.doors_out).split(',').map((x) => x.trim()).filter(Boolean))].sort((a, b) => a - b), stale: old, asOf: ct(new Date(D.at)).date === n.date ? clock(D.at) : stampT(D.at) };
      },
    });
  }
  function hideAsk() { if (!askOpen()) return; DockAsk.stop(); askBox.hidden = true; askBox.innerHTML = ''; document.body.classList.remove('ask-on'); }

  function menu() {
    const n = PQ.list.length, m = modal('Signed in as ' + me.name, '<div class="stack">' + (n ? '<p style="margin:0">' + plural(n, 'photo') + ' still uploading. Wait for ' + (n === 1 ? 'it' : 'them') + ' before switching, so the right name goes on ' + (n === 1 ? 'it' : 'them') + '.</p>' : '') + '<button type="button" class="btn btn-black" id="mOut">Switch person or sign out</button>' + (me.role === 'admin' ? '<a class="btn" href="../?view=board">Open the full app</a>' : '') + '<button type="button" class="btn" id="mX">Close</button><small>Version ' + VERSION + '</small></div>');
    $('#mX').onclick = m.close; $('#mOut').onclick = async () => { if (n && !confirm(plural(n, 'photo') + ' not uploaded yet. Sign out anyway? They stay on this phone and upload under the next person\'s name.')) return; m.close(); const t = me.token; signedOut(true); try { await rpc('appt_admin_logout', { p_token: t }); } catch (e) { /* it expires by itself */ } };
  }

  /* ---------- sign in ---------- */
  function login() {
    clearInterval(timer); const names = LS.get('names', []);
    $('#app').innerHTML = '<div class="in"><form id="f"><img src="../assets/img/logo.png" alt=""><h1>LWH Dock</h1><div>Check in, doors and photos.</div>' + (names.length ? '<div class="names" role="group" aria-label="Used on this phone">' + names.map((n) => '<button type="button" data-n="' + esc(n) + '" aria-pressed="false">' + esc(n) + '</button>').join('') + '</div>' : '') +
      '<label class="f" for="n">Name</label><input class="input" id="n" autocomplete="username" autocapitalize="words" autocorrect="off" required><label class="f" for="p">PIN</label><input class="input" id="p" type="password" inputmode="numeric" maxlength="8" autocomplete="off" required><div id="e" role="alert"></div><button class="btn btn-red wide">Sign in</button></form></div>';
    const n = $('#n'); $$('[data-n]').forEach((b) => b.onclick = () => { n.value = b.dataset.n; $$('[data-n]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('#p').focus(); });
    $('#f').onsubmit = async (e) => {
      e.preventDefault(); const b = $('#f .btn'); b.disabled = true; $('#e').innerHTML = '';
      try {
        const r = await rpc('appt_admin_login', { p_name: n.value.trim(), p_pin: $('#p').value });
        if (!r.ok) throw new Error(r.message);
        if (!['dock', 'admin'].includes(r.role)) { rpc('appt_admin_logout', { p_token: r.token }).catch(() => {}); throw new Error('This login is for the scheduling app, not the dock app.'); }
        me = { token: r.token, name: r.name, role: r.role }; LS.set('s', me); LS.set('names', [r.name].concat(names.filter((x) => x !== r.name)).slice(0, 6)); track('dock_sign_in'); view = { date: null, dir: '', q: '', open: {} }; start();
      } catch (x) { $('#e').innerHTML = '<div class="err">' + esc(x.message) + '</div>'; b.disabled = false; $('#p').value = ''; }
    };
  }

  /* ---------- one load ---------- */
  let L = null, camera = null;   // L: { id, photos, loaded, pickDoor, seen }
  const box = $('#load');
  function openLoad(id) {
    if (!get(id)) return; if (window.DockAsk) DockAsk.stop(); L = { id, photos: [], loaded: false, pickDoor: false }; document.body.classList.add('lock'); box.hidden = false; box.innerHTML = ''; draw(); history.pushState({ load: id }, ''); track('dock_load');
    P.PQ.view = (x, photo) => { if (!L) return; if (photo && x.appt_id === L.id && !L.photos.some((p) => p.id === photo.id)) L.photos.push(photo); drawPhotos(); };
    loadPhotos();
  }
  async function loadPhotos() { const l = L; try { const r = await P.photoApi({ action: 'list', appt_id: l.id }); if (r.ok && L === l) { l.photos = r.photos.concat(l.photos.filter((p) => !r.photos.some((x) => x.id === p.id))); l.loaded = true; drawPhotos(); } } catch (e) { if (L === l) drawPhotos(); } }
  function hideLoad() { if (!L) return; L = null; P.PQ.view = null; box.hidden = true; box.innerHTML = ''; document.body.classList.remove('lock'); }
  window.addEventListener('popstate', () => { if (camera) { camera.close(); history.pushState({ load: L && L.id }, ''); return; } if (!L && askOpen()) { hideAsk(); if (me) list(); return; } const a = document.activeElement; if (a && a.blur) a.blur(); hideLoad(); if (me) list(); });
  const leave = () => history.back();
  const typing = () => { const a = document.activeElement; return a && box.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); };
  function sync() { const a = get(L.id); if (a && JSON.stringify(a) !== L.seen && !camera && !typing()) draw(); }

  const FIELDS = { actual_carrier: ['Trucking company', 'words'], trailer_no: ['Trailer #', 'characters'], seal_no: ['Seal #', 'characters'], driver_name: ['Driver name', 'words'], driver_phone: ['Driver phone', 'off'], team_notes: ['Note for the team', 'sentences'] };
  const field = (a, k) => '<div><label class="f" for="f_' + k + '">' + FIELDS[k][0] + '</label><input class="input" id="f_' + k + '" data-f="' + k + '" value="' + esc(draftOf(a, k)) + '" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="' + FIELDS[k][1] + '"' + (k === 'driver_phone' ? ' type="tel"' : '') + (a.status === 'CANCELLED' ? ' disabled' : '') + '></div>';
  function doorsHtml(a) {
    const s = (D.sites || []).find((x) => x.id === a.site_id) || {}, ds = String(a.direction === 'IN' ? s.doors_in : s.doors_out || '').split(',').map((x) => x.trim()).filter(Boolean), used = new Map(pool().filter((x) => x.status === 'AT_DOOR' && x.site_id === a.site_id && x.id !== a.id).map((x) => [x.door, x]));
    if (a.status === 'AT_DOOR' && !L.pickDoor) return '<div class="hd"><h2>At door ' + esc(a.door || '?') + '</h2><button type="button" class="btn btn-sm" data-a="doors">Change door</button></div>';
    return '<h2>' + (a.status === 'AT_DOOR' ? 'Move to which door?' : notIn(a) ? 'Tap a door to check in' : 'Tap a door') + '</h2><div class="doors">' + ds.map((x) => { const u = used.get(x); return '<button type="button" data-door="' + esc(x) + '" class="' + (a.status === 'AT_DOOR' && a.door === x ? 'on' : u ? 'use' : '') + '">' + esc(x) + (u ? '<small>' + esc(carrierOf(u)) + '</small>' : '') + '</button>'; }).join('') + '</div>' + (ds.length ? '' : '<p>No doors are set up for this building yet.</p>');
  }
  function draw() {
    const a = get(L.id); if (!a) return; const top = $('.lb', box) ? $('.lb', box).scrollTop : 0, o = a.order, s = a.status, open = s !== 'CANCELLED', tag = s === 'DONE' || s === 'CANCELLED' ? '' : whenTag(a), more_ = $('details', box) && $('details', box).open;
    L.seen = JSON.stringify(a);
    const info = '<div class="box"><span class="c">' + esc(carrierOf(a)) + '</span><p>' + dayName(a.local_date) + ' at ' + time(a.local_time) + '. ' + esc(a.trailer_type || '') + '</p>' + (carrierOf(a) !== a.carrier_name ? '<p>Booked by ' + esc(a.carrier_name) + '</p>' : '') + (o ? '<p>Going to ' + esc([o.dealer, [o.city, o.state].filter(Boolean).join(', ')].filter(Boolean).join(', ')) + '</p>' : '') +
      (o ? units(a, true) : a.direction === 'OUT' ? '<p><strong>No unit list for this load yet. Check the BOL.</strong></p>' : shipTxt(a) ? '<p><strong>' + esc(shipTxt(a)) + '</strong></p>' : '') + (o && o.ca ? '<p class="tag">California-only units on this load</p>' : '') + (a.notes ? '<p>Carrier note: ' + esc(a.notes) + '</p>' : '') + '</div>';
    const doors = open && s !== 'DONE' ? '<div class="box" id="dBox">' + doorsHtml(a) + '</div>' : '', photos = open ? '<div class="box" id="pBox"></div>' : '';
    const truck = open ? '<div class="box"><h2>Truck</h2>' + field(a, 'actual_carrier') + (draftOf(a, 'actual_carrier') || !a.carrier_name ? '' : '<button type="button" class="btn same" data-a="same">Same as booking: <b>' + esc(a.carrier_name) + '</b></button>') + '<div class="two">' + field(a, 'trailer_no') + field(a, 'seal_no') + '</div><details' + (more_ ? ' open' : '') + '><summary>Driver and note</summary>' + field(a, 'driver_name') + field(a, 'driver_phone') + field(a, 'team_notes') + '</details><span class="sv" role="status"></span></div>' : '';
    box.innerHTML = '<div class="lh"><button type="button" class="back" data-a="back">‹ Back</button><div><h1>' + esc(a.ref_no) + '</h1><small>' + (a.direction === 'IN' ? 'Inbound' : 'Outbound') + '</small></div>' + pill(a) + '</div><div class="lb">' +
      (s === 'CANCELLED' ? '<div class="note bad">This load was cancelled, so it can\'t be checked in here. Ask a supervisor.</div>' : tag || s === 'NO_SHOW' ? '<div class="note">' + (tag ? esc(tag) + '. ' : '') + (s === 'NO_SHOW' ? 'It was marked no-show. ' : '') + (notIn(a) ? 'You can still check it in.' : '') + '</div>' : '') +
      (onSite(a) ? (s === 'AT_DOOR' ? doors + info + photos : info + doors + photos) + truck : s === 'DONE' ? info + photos + truck : info + doors + truck + photos) +
      (onSite(a) ? '<div class="fix">' + (s === 'AT_DOOR' ? '<button type="button" class="lk" data-a="undoor">Take off the door</button>' : '') + '<button type="button" class="lk" data-a="unin">Undo the check-in</button></div>' : '') + '</div>' +
      (open ? '<div class="lf">' + (notIn(a) ? '<button type="button" class="btn btn-black wide" data-a="in">Check in, no door yet</button>' : onSite(a) ? '<button type="button" class="btn btn-red wide" data-a="done">Load is done</button>' : '<p>Done ' + esc(stampT(a.done_at)) + '</p>') + '</div>' : '');
    $('.lb', box).scrollTop = top; if (drafts[a.id]) saveNote('Not saved yet. It will send when there is a signal.', true); drawPhotos();
  }
  const saveNote = (t, bad) => { const n = $('.sv', box); if (n) { n.textContent = t; n.classList.toggle('bad', !!bad); } };
  const kindsNow = () => (L.loaded ? L.photos.map((p) => p.kind) : kindsOf(Object.assign({}, get(L.id), { id: -1 })).concat()).concat(PQ.list.filter((x) => x.appt_id === L.id).map((x) => x.kind));
  function drawPhotos() {
    if (camera) camera.paint(); const el = $('#pBox', box); if (!el || !L) return;
    const a = get(L.id), have = kindsNow(), miss = photoMissing(have), wait = PQ.list.filter((x) => x.appt_id === L.id), cam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia), was = $('#pKind', el) ? $('#pKind', el).value : miss[0] || 'load';
    if (document.activeElement && document.activeElement.id === 'pKind') return;
    el.innerHTML = '<div class="hd"><h2>Photos</h2><span>' + (have.length ? have.length + ' taken' : 'None yet') + '</span></div><div class="shots">' + PHOTO_NEED.concat(SHOTS.filter((k) => !PHOTO_NEED.includes(k) && have.includes(k))).map((k) => { const n = have.filter((x) => x === k).length; return '<span class="' + (n ? 'have' : miss.includes(k) ? 'miss' : 'have') + '">' + (n ? '✓ ' : '') + esc(PHOTO_NAMES[k]) + (n > 1 ? ' ' + n : n || !miss.includes(k) ? '' : ' needed') + '</span>'; }).join('') + '</div>' +
      (cam ? '<button type="button" class="btn btn-black wide cam-go" data-a="cam">Open camera</button>' : '') + (wait.some((x) => x.tries) ? '<p>' + plural(wait.length, 'photo') + ' kept on this phone. ' + (wait.length === 1 ? 'It uploads' : 'They upload') + ' when there is a signal.</p>' : '') +
      '<details' + (el.querySelector('details[open]') || !cam ? ' open' : '') + '><summary>Use the phone\'s camera app or library</summary><div class="pick"><select class="input" id="pKind" aria-label="What the photo shows">' + SHOTS.concat('paperwork', 'other').map((k) => '<option value="' + k + '"' + (k === was ? ' selected' : '') + '>' + esc(PHOTO_NAMES[k]) + '</option>').join('') + '</select><label class="btn">Add photo<input type="file" accept="image/*" multiple id="pFile" hidden></label></div></details>' +
      (L.photos.length || wait.length ? '<div class="pics">' + L.photos.map((p) => '<figure><a href="' + esc(p.url || '#') + '" target="_blank" rel="noopener">' + (p.thumb || p.url ? '<img src="' + esc(p.thumb || p.url) + '" alt="' + esc(kindName(p.kind, a.direction, p.taken_at)) + '" loading="lazy">' : '<span class="ph">Archived</span>') + '</a><figcaption>' + esc(kindName(p.kind, a.direction, p.taken_at)) + '<br>' + esc(clock(p.taken_at)) + ', ' + esc(p.taken_by || '') + '</figcaption>' + (me && (me.role === 'admin' || (p.taken_by === me.name && Date.now() - new Date(p.taken_at) < 864e5)) ? '<button type="button" class="x" data-del="' + p.id + '" aria-label="Delete photo"><span>×</span></button>' : '') + '</figure>').join('') +
        wait.map((x) => '<figure class="wt"><img src="' + x.preview + '" alt=""><figcaption>' + esc(kindName(x.kind, a.direction)) + '<br>' + (x.tries ? 'Waiting' : 'Saving…') + '</figcaption><button type="button" class="x" data-drop="' + x.id + '" aria-label="Delete photo"><span>×</span></button></figure>').join('') + '</div>' : '');
  }
  const live = (a) => Object.assign({}, a, { trailer_no: draftOf(a, 'trailer_no'), seal_no: draftOf(a, 'seal_no'), actual_carrier: draftOf(a, 'actual_carrier') });
  async function delPhoto(id) { const r = await P.photoApi({ action: 'delete', id }); if (!r.ok) throw new Error(r.message); if (L) { L.photos = L.photos.filter((p) => p.id !== id); drawPhotos(); } }
  function shoot() {
    if (camera) return; const a = get(L.id); track('dock_camera');
    camera = P.openCamera({ title: carrierOf(a) + ' · ' + a.ref_no, kinds: () => (L ? kindsNow() : []), add: (f, k) => P.pqAdd(live(get(L.id)), f, k, ''), undo: async (x) => { if (!x.photo) { await P.pqDrop(x); P.pqPaint(); } else await delPhoto(x.photo.id); }, closed: () => { camera = null; if (L) draw(); } });
  }
  async function act(a, p, done) {
    busy(true, 'Saving…');
    try { const r = await update(a, p); if (L && L.id === a.id) { L.pickDoor = false; draw(); } toast(done(r)); track('dock_' + (p.status || 'save').toLowerCase()); }
    catch (e) { if (e.message !== 'signed_out') { toast(e.message, true); if (!e.lost) refresh(); } } finally { busy(false); }
  }
  box.addEventListener('input', (e) => { const k = e.target.dataset.f; if (!k || !L) return; if (/^(trailer|seal)_no$/.test(k)) { const c = e.target.selectionStart; e.target.value = e.target.value.toUpperCase(); try { e.target.setSelectionRange(c, c); } catch (x) { /* fine */ } } (drafts[L.id] = drafts[L.id] || {})[k] = e.target.value; keep(); if (k === 'actual_carrier' && $('.same', box)) $('.same', box).hidden = !!e.target.value; });
  box.addEventListener('change', (e) => {
    if (e.target.id === 'pFile') { const a = live(get(L.id)), k = $('#pKind', box).value; [...e.target.files].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name)).forEach((f) => P.pqAdd(a, f, k, '')); e.target.value = ''; return; }
    if (e.target.dataset.f && L) save(get(L.id));
  });
  function save(a) { const id = a.id, mine = () => L && L.id === id; if (mine()) saveNote('Saving…'); return update(a, {}).then(() => { if (mine()) { saveNote('Saved'); L.seen = JSON.stringify(get(id)); } }).catch((e) => { if (mine() && e.message !== 'signed_out') saveNote(e.lost ? 'Not saved yet. It will send when there is a signal.' : e.message, true); }); }
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b || !L) return; const d = b.dataset, a = get(L.id);
    if (d.door) {
      const u = pool().find((x) => x.status === 'AT_DOOR' && x.door === d.door && x.site_id === a.site_id && x.id !== a.id);
      if (a.status === 'AT_DOOR' && a.door === d.door) { L.pickDoor = false; return draw(); }
      if (u && !confirm('Door ' + d.door + ' still shows ' + carrierOf(u) + ', ' + u.ref_no + '. Use it anyway?')) return;
      return act(a, { status: 'AT_DOOR', door: d.door }, (r) => carrierOf(r) + ' at door ' + r.door);
    }
    if (d.del) { if (!confirm('Delete this photo?')) return; busy(true, 'Deleting…'); try { await delPhoto(+d.del); refresh(); } catch (x) { if (x.message !== 'signed_out') toast(x.message, true); } busy(false); return; }
    if (d.drop) { const x = PQ.list.find((y) => y.id === d.drop); if (x && confirm('Delete this photo?')) { await P.pqDrop(x); P.pqPaint(); } return; }
    if (d.a === 'back') leave(); else if (d.a === 'doors') { L.pickDoor = true; draw(); } else if (d.a === 'cam') shoot();
    else if (d.a === 'same') { (drafts[a.id] = drafts[a.id] || {}).actual_carrier = a.carrier_name; keep(); $('#f_actual_carrier', box).value = a.carrier_name; b.hidden = true; save(a); }
    else if (d.a === 'in') act(a, { status: 'ARRIVED' }, (r) => carrierOf(r) + ' checked in');
    else if (d.a === 'done') {
      if (!draftOf(a, 'actual_carrier').trim()) { toast('Enter the trucking company first.', true); const f = $('#f_actual_carrier', box); f.scrollIntoView({ block: 'center' }); f.focus({ preventScroll: true }); return; }
      const miss = photoMissing(kindsNow()); if (miss.length && !confirm('No photo yet of:\n\n' + miss.map((k) => '•  ' + PHOTO_NAMES[k]).join('\n') + '\n\nCancel to go back and take ' + (miss.length === 1 ? 'it' : 'them') + ', or OK to finish without.')) return;
      if (!miss.length && !confirm('Mark ' + a.ref_no + ' done?')) return;
      await act(a, { status: 'DONE' }, (r) => r.ref_no + ' is done'); if (L && get(a.id).status === 'DONE') leave();
    } else if (d.a === 'undoor' || d.a === 'unin') {
      const all = d.a === 'unin'; if (!confirm(all ? 'Undo the check-in? The door, trucking company, trailer, seal and driver are cleared. Photos stay on this load.' : 'Take this load off door ' + a.door + '? It stays checked in.')) return;
      busy(true, 'Saving…'); try { const r = await call('appt_dock_undo', { p_id: a.id, p_mode: all ? 'booked' : 'door' }); if (!r.ok) throw new Error(r.message); if (all) { delete drafts[a.id]; keep(); } put(r.load); draw(); toast(all ? 'Check-in undone' : 'Off the door'); } catch (x) { if (x.message !== 'signed_out') { toast(x.message, true); refresh(); } } busy(false);
    }
  });

  /* ---------- start ---------- */
  function start() {
    $('#app').innerHTML = ''; clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    const c = LS.get('c', null); if (c && c.loads && c.name === me.name) { D = c; list(); } else $('#app').innerHTML = '<div class="in"><form><h1>Loading…</h1></form></div>';
    const first = !D; refresh().then(() => { if (me && !D) { $('#app').innerHTML = '<div class="in"><form><h1>No signal</h1><p>The loads could not be reached. Check the signal on this phone.</p><button type="button" class="btn wide" id="again">Try again</button></form></div>'; $('#again').onclick = start; } else if (first && me) list(); }); P.pqNow();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh(); }); window.addEventListener('online', () => { if (me) refresh(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (history.state && (history.state.load || history.state.ask)) history.replaceState(null, '');
  P.pqStart(); if (me) start(); else login();
})();
