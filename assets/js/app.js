/* LWH Dock Appointments — carrier booking + LWH team board.
   Data: Supabase (LWH Companion project, appt_* RPCs). Email: GAS mailer reads appt_outbox. */
(() => {
  'use strict';
  const VERSION = '4.3.0';
  const SB = 'https://tjivcqxnkftujceumdtx.supabase.co';
  const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRqaXZjcXhua2Z0dWpjZXVtZHR4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ4OTE5NDMsImV4cCI6MjEwMDQ2Nzk0M30.GzDc-_u92jvAHq7eG1X-1cet5Av9qF3ZDEVJMRKEP0E';
  const WX = { lat: 35.333, lon: -94.300, name: 'Fort Smith' };
  const TRAILERS = ["53' Dry Van", "48' Dry Van", 'Reefer', 'Flatbed', 'Box Truck', 'Other'];
  const STATUS = { BOOKED: 'Booked', ARRIVED: 'Checked in', AT_DOOR: 'At door', DONE: 'Done', NO_SHOW: 'No-show', CANCELLED: 'Cancelled' };
  const DIRNAME = { IN: 'Inbound', OUT: 'Outbound' };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------- small helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('lwhappt_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('lwhappt_' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
    del(k) { try { localStorage.removeItem('lwhappt_' + k); } catch (e) { /* ignore */ } },
  };
  const pd = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const ds = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
  const fmtT = (t) => { if (!t) return ''; let [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + String(m).padStart(2, '0') + ' ' + ap; };
  const fmtD = (s, long) => { const d = pd(s); return long ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()] + ', ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()] + ' ' + d.getDate() : DOW[d.getDay()] + ', ' + MON[d.getMonth()] + ' ' + d.getDate(); };
  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const fromMin = (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const fmtStamp = (iso) => { if (!iso) return ''; const d = new Date(iso); return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d); };
  const ctNow = () => { const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); const g = (t) => p.find((x) => x.type === t).value; return { date: g('year') + '-' + g('month') + '-' + g('day'), min: Number(g('hour')) * 60 + Number(g('minute')) }; };
  const fmtPhone = (v) => { const d = String(v).replace(/\D/g, '').replace(/^1(?=\d{10})/, '').slice(0, 10); if (d.length < 4) return d; if (d.length < 7) return '(' + d.slice(0, 3) + ') ' + d.slice(3); return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6); };
  // v3.0.0 — reformat a box while someone types (capitals, phone numbers, digits only) and leave the cursor where they are working
  function retype(el, fn) {
    const was = el.value, at = el.selectionStart, v = fn(was);
    if (v === was) return;
    const n = at == null || at >= was.length ? -1 : was.slice(0, at).replace(/[^0-9a-z]/gi, '').length;
    el.value = v;
    let i = v.length;
    if (n >= 0) { i = 0; for (let k = 0; i < v.length && k < n; i++) if (/[0-9a-z]/i.test(v[i])) k++; }
    try { el.setSelectionRange(i, i); } catch (e) { /* not a text box */ }
  }
  const upper = (v) => v.toUpperCase();
  const isPhone = () => window.matchMedia('(max-width: 720px)').matches;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // Pinned to the building's coordinates (Google doesn't list 8501 State Hwy 45 under our name)
  const mapQ = () => (S.cfg && S.cfg.map_q) || (S.cfg && S.cfg.site_address) || '';
  const mapsUrl = () => 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(mapQ());
  const mapView = () => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(mapQ());
  // phone numbers in text become tap-to-call links
  const linkPhones = (t) => esc(t).replace(/\(?\b\d{3}\)?[-.\s]?\d{3}[-.\s]\d{4}\b/g, (m) => '<a href="tel:+1' + m.replace(/\D/g, '') + '">' + m + '</a>');
  // photo and caption of the Hwy 45 building only
  const entryCaption = () => 'Doors 34–41 are used for loading and unloading. Call ' + helpPhone() + ' for your door assignment. Paperwork may say 8501 State Hwy 45; we are the building just south of Americold.';
  const entryPhoto = () => (S.cfg && S.cfg.site_id && S.cfg.site_id !== 1) ? '' : '<figure class="entry-photo"><a href="assets/img/entrance.jpg?v=3" target="_blank" rel="noopener"><img src="assets/img/entrance.jpg?v=3" alt="Logistics Warehouse – ArcBest dock doors" loading="lazy"><span class="photo-tag">Logistics Warehouse · ArcBest</span></a><figcaption>' + linkPhones(entryCaption()) + '</figcaption></figure>';
  const mapEmbed = (h) => '<div class="map-box"><iframe title="Map to ' + esc(S.cfg.site_address) + '" loading="lazy" referrerpolicy="no-referrer-when-downgrade" style="height:' + (h || 220) + 'px" src="https://maps.google.com/maps?q=' + encodeURIComponent(mapQ()) + '&z=15&output=embed"></iframe>' +
    '<div class="map-links"><a href="' + mapsUrl() + '" target="_blank" rel="noopener">Get directions</a><a href="' + mapView() + '" target="_blank" rel="noopener">Open in Google Maps</a></div></div>';

  function toast(msg, err) {
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), err ? 6000 : 3500);
  }
  function busy(on, label) {
    let b = $('#busy');
    if (!on) { b && b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'busy'; b.className = 'busy'; document.body.appendChild(b); }
    b.innerHTML = '<div class="box"><div class="spin"></div><div>' + esc(label || 'Working…') + '</div></div>';
  }
  function modal(title, body, foot, wide) {
    const host = $('#modalHost');
    host.innerHTML = '<div class="modal-bg"><div class="modal' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h3>' + esc(title) + '</h3><button class="modal-x" type="button" aria-label="Close">×</button></div>' +
      '<div class="modal-body">' + body + '</div>' + (foot ? '<div class="modal-foot">' + foot + '</div>' : '') + '</div></div>';
    const close = () => { host.innerHTML = ''; };
    $('.modal-x', host).onclick = close;
    // v3.0.0 — tapping outside closes the window only if nothing was typed or picked in it
    let touched = false;
    ['input', 'change'].forEach((ev) => $('.modal', host).addEventListener(ev, () => { touched = true; }));
    $('.modal-bg', host).addEventListener('mousedown', (e) => { if (e.target.classList.contains('modal-bg') && !touched) close(); });
    return { el: $('.modal', host), close };
  }
  const closeModal = () => { $('#modalHost').innerHTML = ''; };

  async function rpc(fn, args) {
    let r;
    try {
      r = await fetch(SB + '/rest/v1/rpc/' + fn, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + KEY },
        body: JSON.stringify(args || {}),
      });
    } catch (e) { throw new Error('No connection. Check your signal and try again.'); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && (j.message || j.hint)) || 'Server error ' + r.status);
    usageEvent(fn, args || {}, j);
    return j;
  }

  // ---------- usage tracking (v1.3.1) — what people do, for the LWH app usage dashboard ----------
  function usageEvent(fn, a, j) {
    if (typeof window.lwhTrack !== 'function' || (j && (j.ok === false || j.error))) return;
    const p = a.p || {};
    const name = {
      appt_book: 'carrier_booked_' + String(p.direction || '').toLowerCase(),
      appt_reschedule: 'carrier_rescheduled', appt_cancel: 'carrier_cancelled', appt_push_sub: 'notifications_on',
      appt_admin_book: 'team_booked', appt_admin_block_add: 'time_blocked',
      appt_admin_send_wms: 'wms_list_emailed', appt_admin_import_shipments: 'shipments_imported', appt_admin_save_settings: 'settings_saved',
      appt_admin_update: p.status ? 'board_' + String(p.status).toLowerCase() : (p.start ? 'team_rescheduled' : 'board_saved'),
    }[fn];
    if (name) window.lwhTrack(name.replace(/_$/, ''));
  }
  const usageSeen = {};
  function usageScreen(v) {   // each screen at most once per device per 30 minutes
    if (typeof window.lwhTrack !== 'function' || !v || v === 'home') return;
    const now = Date.now(); if (usageSeen[v] && now - usageSeen[v] < 1800000) return;
    usageSeen[v] = now; window.lwhTrack('screen:' + v);
  }
  window.lwhUsageUser = () => {
    if (S.team && S.team.token && S.team.name) return S.team.name;
    const pr = LS.get('profile', null);
    return pr && pr.carrier_name ? 'Carrier · ' + String(pr.carrier_name).trim() : null;
  };

  // ---------- state ----------
  const S = {
    cfg: null,
    view: 'home',
    book: null,          // { dir, days:[], date, slot, resched:{c,k} }
    manage: null,        // { appointment, token, can_change }
    lastBooked: null,
    team: { token: LS.get('team_token', null), name: LS.get('team_name', ''), role: LS.get('team_role', ''), date: null, data: null, week: null, showCancelled: false, timer: null },
  };
  const teamMode = () => !!S.team.token;

  // ---------- locations (v2.2.0) ----------
  // Every location has its own hours, doors, slot rules and emails. Hwy 45 is location 1.
  // Carriers only see a location picker once a second location is switched on in Settings.
  const siteList = () => (S.cfg && S.cfg.sites) || [];
  const multiSite = () => siteList().length > 1;
  const siteName = (id, list) => { const x = (list || siteList()).find((z) => z.id === id); return x ? (x.short || x.name) : ''; };
  // v2.13.0 — address, doors and dock phone of one location (Settings), for the Dock TV and printed sheets
  const DOCK_PHONE = '479-651-0823';
  function siteInfo(id, extra) {
    const sid = Number(id) || teamSite(), r = {};
    [sid === 1 ? { address: '8501 State Hwy 45, Fort Smith, AR 72916', doors: 'Doors 34–41' } : {}, siteList().find((z) => z.id === sid), teamSites().find((z) => z.id === sid), extra]
      .forEach((o) => { if (o) ['address', 'doors', 'phone'].forEach((k) => { if (o[k]) r[k] = o[k]; }); });
    const address = String(r.address || '').replace(/\s+\d{5}(-\d{4})?$/, '');
    return { address, street: address.split(',')[0], doors: r.doors || '', phone: r.phone || DOCK_PHONE };
  }
  const joinDot = (...x) => x.filter(Boolean).join(' · ');
  const helpPhone = () => (S.cfg && S.cfg.phone) || DOCK_PHONE;
  async function useSite(id) {
    id = Number(id) || 1;
    if (S.cfg && S.cfg.site_id === id) return;
    S.cfg = await rpc('appt_public_config', { p_site: id });
    $('#footAddr').textContent = S.cfg.site_address;
    renderChrome();
  }
  // team: which location the board, calendar, blocks and settings are showing
  const teamSite = () => S.team.site || LS.get('team_site', 1) || 1;
  const teamSites = () => S.team.sites || LS.get('team_sites', []);
  function setTeamSites(list, cur) {
    if (!Array.isArray(list)) return;
    const same = JSON.stringify(list) === JSON.stringify(teamSites());
    S.team.sites = list; LS.set('team_sites', list);
    if (cur && cur !== S.team.site) { S.team.site = cur; LS.set('team_site', cur); }
    if (!same) renderChrome();
  }
  function setTeamSite(id) {
    S.team.site = Number(id) || 1; LS.set('team_site', S.team.site);
    S.team.data = null; S.team.cal = null;
    if (window.lwhTrack) window.lwhTrack('team_site_' + S.team.site);
    go(S.view === 'tbook' ? 'board' : S.view);
  }

  // ---------- clock + weather ----------
  function tickClock() {
    $('#clock').textContent = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date());
  }
  const WXC = { 0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Cloudy'], 45: ['🌫️', 'Fog'], 48: ['🌫️', 'Fog'], 51: ['🌦️', 'Drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌦️', 'Drizzle'], 61: ['🌧️', 'Rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'], 66: ['🌧️', 'Freezing rain'], 67: ['🌧️', 'Freezing rain'], 71: ['🌨️', 'Snow'], 73: ['🌨️', 'Snow'], 75: ['❄️', 'Heavy snow'], 77: ['🌨️', 'Snow'], 80: ['🌦️', 'Showers'], 81: ['🌧️', 'Showers'], 82: ['⛈️', 'Heavy showers'], 85: ['🌨️', 'Snow showers'], 86: ['🌨️', 'Snow showers'], 95: ['⛈️', 'Storms'], 96: ['⛈️', 'Storms'], 99: ['⛈️', 'Storms'] };
  async function loadWeather() {
    try {
      let d = LS.get('wx', null);
      if (!d || Date.now() - d.t > 15 * 60000) {
        const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + WX.lat + '&longitude=' + WX.lon +
          '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit&timezone=America%2FChicago&forecast_days=1');
        if (!r.ok) return;
        d = { t: Date.now(), d: await r.json() }; LS.set('wx', d);
      }
      const c = d.d.current, dy = d.d.daily, w = WXC[c.weather_code] || ['🌡️', ''];
      $('#wx').innerHTML = '<span>' + w[0] + '</span><b>' + Math.round(c.temperature_2m) + '°F</b> ' + esc(w[1]) +
        ' <span style="color:var(--muted)">· H ' + Math.round(dy.temperature_2m_max[0]) + '° / L ' + Math.round(dy.temperature_2m_min[0]) + '° · ' + (dy.precipitation_probability_max[0] || 0) + '% rain · ' + WX.name + '</span>';
    } catch (e) { /* weather is a nice-to-have */ }
  }

  function setTeamLinks(l) {
    if (!Array.isArray(l)) return;
    const same = JSON.stringify(l) === JSON.stringify(S.team.links || LS.get('team_links', []));
    S.team.links = l; LS.set('team_links', l);
    if (!same) renderChrome();
  }

  // ---------- chrome (nav + header) ----------
  const LWH_ONLY = ['people', 'blocks', 'settings'];
  function renderChrome() {
    const nav = $('#nav');
    document.body.classList.toggle('sched', isSched());   // hides Override, door and WMS email controls (the server refuses them too)
    const items = teamMode()
      ? [['board', 'Dock Board'], ['calendar', 'Calendar'], ['shipments', 'Shipments'], ['tbook', 'Book'], ['tbatch', 'Book Several'], ['search', 'Search'], ['stats', 'Performance'],
          ['people', 'Who\'s Booking'], ['blocks', 'Block Time'], ['settings', 'Settings'], ['tvopen', 'Dock TV ↗']]
          .filter(([v]) => (v === 'people' ? LS.get('team_shared', null) === false : true) && !(isSched() && LWH_ONLY.includes(v)))
      : [['home', 'Home'], ['book', 'Book'], ['mine', 'My Appointments'], ['find', 'Find']];
    const links = teamMode() ? (S.team.links || LS.get('team_links', [])) : [];
    nav.innerHTML = items.map(([v, l]) => '<button type="button" data-v="' + v + '" class="' + (S.view === v || (v === 'book' && (S.view === 'details' || S.view === 'batch')) ? 'active' : '') + '">' + l + (v === 'mine' ? mineCount() : '') + '</button>').join('') +
      links.filter((x) => x && /^https:\/\//.test(x.url || '')).map((x) => '<a class="nav-link" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.label || 'App') + ' ↗</a>').join('') +
      (teamMode() ? '<span class="spacer"></span><button type="button" class="logout" data-v="logout">Sign out</button>' : '');
    $$('button', nav).forEach((b) => b.onclick = () => go(b.dataset.v));
    renderTabbar(items, links);
    $('#brandRight').innerHTML = teamMode()
      ? '<div class="who"><div class="n">' + esc(S.team.name) + '</div><div class="s">LWH Team</div></div>'
      : '<button type="button" class="team-btn" id="hdrTeam" aria-label="LWH team sign in"><span class="tb-txt"><span class="tb-lwh">LWH </span>Team</span></button>';
    const ht = $('#hdrTeam'); if (ht) ht.onclick = () => go('login');
    $('#teamLink').textContent = teamMode() ? 'Sign out of team view' : 'LWH team sign in';
    // location: carriers see the name; the team gets a switcher (only with 2+ locations)
    const bs = $('#brandSite');
    if (bs) {
      const ts = teamSites();
      if (teamMode() && ts.length > 1) {
        bs.innerHTML = '<select class="site-sel" id="siteSel" aria-label="Location">' + ts.map((x) => '<option value="' + x.id + '"' + (x.id === teamSite() ? ' selected' : '') + '>' + esc(x.short || x.name) + (x.active || innerWidth <= 720 ? '' : ' (off)') + '</option>').join('') + '</select>';
        $('#siteSel').onchange = (e) => setTeamSite(e.target.value);
      } else bs.innerHTML = !teamMode() && multiSite() && S.cfg ? ' · ' + esc(siteName(S.cfg.site_id)) : '';
    }
  }
  // v3.0.0 — phones: Board / Book / Search / More along the bottom for the team (the top menu is hidden there)
  const TAB_ICO = { board: '<path d="M4 6h16M4 12h16M4 18h16"/>', tbook: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>', more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"/>' };
  function renderTabbar(items, links) {
    let t = $('#tabbar');
    document.body.classList.toggle('team', teamMode());
    if (!teamMode()) { if (t) t.remove(); return; }
    if (!t) { t = document.createElement('nav'); t.id = 'tabbar'; t.className = 'tabbar'; t.setAttribute('aria-label', 'Menu'); document.body.appendChild(t); }
    const main = [['board', 'Board']].concat(S.team.role === 'viewer' ? [] : [['tbook', 'Book']], [['search', 'Search'], ['more', 'More']]);
    const on = main.some(([v]) => v === S.view) ? S.view : 'more';
    t.innerHTML = main.map(([v, l]) => '<button type="button" data-v="' + v + '" class="' + (v === on ? 'on' : '') + '"' + (v === on ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + TAB_ICO[v] + '</svg>' + l + '</button>').join('');
    t.style.gridTemplateColumns = 'repeat(' + main.length + ', minmax(0, 1fr))';
    $$('button', t).forEach((b) => b.onclick = () => (b.dataset.v === 'more' ? moreMenu(items, links) : go(b.dataset.v)));
  }
  function moreMenu(items, links) {
    const m = modal('More', '<div class="more-list">' + items.filter(([v]) => !['board', 'tbook', 'search'].includes(v)).map(([v, l]) => '<button type="button" data-v="' + v + '"' + (S.view === v ? ' class="on"' : '') + '>' + l + '</button>').join('') +
      links.filter((x) => x && /^https:\/\//.test(x.url || '')).map((x) => '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.label || 'App') + ' ↗</a>').join('') +
      '<button type="button" data-v="logout">Sign out</button></div>');
    $$('[data-v]', m.el).forEach((b) => b.onclick = () => { m.close(); go(b.dataset.v); });
    $$('a', m.el).forEach((x) => x.addEventListener('click', () => m.close()));
  }
  function mineCount() {
    const n = LS.get('mine', []).filter((x) => !x.date || x.date >= ctNow().date).length;
    return n ? ' <span class="count">' + n + '</span>' : '';
  }

  function go(v, opts) {
    if (v === 'logout') return teamLogout();
    if (isSched() && LWH_ONLY.includes(v)) v = 'board';
    if (v === 'tvopen') { window.open(location.pathname + '?view=tv', '_blank'); return; }
    if (v === 'book' && !(opts && opts.keep)) S.book = null;
    S.view = v;
    dirTheme('');
    // v2.3.0 — wide-screen layout for the LWH team screens (CSS only applies on screens 1280px and wider; phones unchanged)
    document.body.classList.toggle('team-wide', teamMode() && ['board', 'tbook', 'tbatch', 'calendar', 'shipments', 'search', 'people', 'blocks', 'settings', 'stats'].includes(v));
    document.body.classList.toggle('view-home', v === 'home');
    document.body.classList.toggle('view-board', teamMode() && (v === 'board' || v === 'tbook'));
    usageScreen(v);
    clearInterval(S.team.timer); S.team.timer = null;
    tvStop();
    const u = new URL(location.href);
    ['c', 'k', 'view'].forEach((p) => u.searchParams.delete(p));
    if (teamMode() && v !== 'board') u.searchParams.set('view', v);
    history.replaceState(null, '', u.pathname + u.search);
    renderChrome();
    window.scrollTo(0, 0);
    const R = { home: vHome, book: vBook, details: vDetails, done: vDone, mine: vMine, find: vFind, manage: vManage, login: vLogin, batch: vBatch, tbatch: vBatch, board: vBoard, calendar: vCalendar, shipments: vShipments, tbook: () => teamBookModal({}), search: vSearch, people: vPeople, blocks: vBlocks, settings: vSettings, stats: vStats, tv: vTV }[v];
    if (v === 'tbook') { S.view = 'board'; renderChrome(); vBoard(); teamBookModal({}); return; }
    (R || vHome)();
  }
  const app = () => $('#app');

  // =====================================================================
  //  CARRIER
  // =====================================================================
  function vHome() {
    if (multiSite() && !LS.get('site', null)) return vPickSite();
    const c = S.cfg;
    const mine = LS.get('mine', []).filter((x) => x.date >= ctNow().date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const hrs = c.hours.filter((h) => h.is_open);
    const brTxt = (c.breaks || []).map((b) => 'closed ' + fmtT(b.start) + ' – ' + fmtT(b.end) + (b.label ? ' for ' + b.label.toLowerCase() : '')).join(', ');
    const cutTxt = c.next_day_cutoff ? 'Next-day appointments must be booked by ' + fmtT(c.next_day_cutoff) + ' the business day before.' : '';
    const hrsTxt = hrs.length ? (DOW[hrs[0].dow] + '–' + DOW[hrs[hrs.length - 1].dow] + ' · ' + fmtT(hrs[0].open) + ' – ' + fmtT(hrs[0].close) + (brTxt ? ' · ' + brTxt : '')) : '';
    app().innerHTML =
      '<section class="ch"><div class="ch-say"><h1>Book your dock time.</h1>' +
      '<p>Pickup or delivery, in about a minute. Your confirmation comes by email.</p>' +
      '<div class="dir-pick">' +
      '<button class="dir-btn" type="button" data-d="IN"><span class="tag">Delivering to us</span><b>Inbound</b><span class="nx" id="nxIN">Drop off at our dock</span></button>' +
      '<button class="dir-btn out" type="button" data-d="OUT"><span class="tag">Picking up from us</span><b>Outbound</b><span class="nx" id="nxOUT">Pick up at our dock</span></button></div>' +
      '<div class="ch-links"><button type="button" id="goBatch">Book several loads</button><button type="button" id="qFind">Find an appointment</button><button type="button" id="qMine">My appointments</button></div></div>' +
      '<div class="ch-where"><b>' + esc(c.site_address) + '</b>' + (multiSite() ? '<button type="button" class="link-btn" id="chgSite">Change location</button>' : '') +
      (hrsTxt ? '<span>' + esc(hrsTxt) + '</span>' : '') + (cutTxt ? '<span>' + esc(cutTxt) + '</span>' : '') + '</div></section>' +
      (mine.length ? '<div class="card"><div class="card-head"><h2>Your upcoming appointments</h2></div><div class="card-body" id="homeMine"><div class="skel" style="height:60px"></div></div></div>' : '') +
      '<div class="ch-find"><h2>Finding us</h2><div class="ch-two">' + entryPhoto() + mapEmbed(300) + '</div></div>';
    // the next open time under each button, so a carrier knows before tapping
    ['IN', 'OUT'].forEach((dir) => nextOpen(dir).then((x) => { const e = $('#nx' + dir); if (e && x) e.textContent = 'Next open: ' + fmtD(x.date) + ', ' + fmtT(x.t); }).catch(() => {}));
    $$('.dir-btn').forEach((b) => b.onclick = () => startBook(b.dataset.d));
    $('#qFind').onclick = () => go('find');
    $('#qMine').onclick = () => go('mine');
    $('#goBatch').onclick = () => { S.batch = null; go('batch'); };
    const cs = $('#chgSite'); if (cs) cs.onclick = () => vPickSite();
    if (mine.length) loadMine($('#homeMine'), 3);
  }
  function vPickSite() {
    app().innerHTML = '<div class="hero"><h1>Which location?</h1><p>Pick the Logistics Warehouse building you are delivering to or picking up from.</p></div>' +
      '<div class="site-pick">' + siteList().map((x) => '<button type="button" class="site-btn" data-s="' + x.id + '"><b>' + esc(x.short || x.name) + '</b><span>' + esc(x.address || '') + '</span></button>').join('') + '</div>';
    $$('.site-btn').forEach((b) => b.onclick = async () => {
      busy(true, 'Loading…');
      try { LS.set('site', Number(b.dataset.s)); await useSite(b.dataset.s); if (window.lwhTrack) window.lwhTrack('site_' + b.dataset.s); go('home'); }
      catch (e) { toast(e.message, true); } finally { busy(false); }
    });
  }

  // =====================================================================
  //  v2.5.0 — BOOK SEVERAL LOADS AT ONCE (carrier page: ArcBest schedulers, brokerage, dedicated carriers)
  //  One day, one direction, 53' dry vans. Contact info once; per load: order # / PO, an open time, trailer # if known.
  //  The server books each load through every normal check and reports the ones it couldn't.
  // =====================================================================
  const BATCH_TRAILER = "53' Dry Van";
  const batchMax = () => { const c = S.cfg || {}; return Math.min(40, Number(c.daily_max_out || c.daily_max_in || 20) || 20); };
  const batchCap = (dir) => { if (teamMode()) return 40; const c = S.cfg || {}; return Math.min(40, Number(dir === 'IN' ? c.daily_max_in : c.daily_max_out) || 20); };
  async function vBatch() {
    const T = teamMode();
    if (T && !canBook()) { app().innerHTML = '<div class="note bad">View-only users cannot book.</div>'; return; }
    const p = T ? LS.get('team_batch_info', {}) : LS.get('profile', {});
    if (S.batch && S.batch.team !== T) S.batch = null;
    if (!S.batch) S.batch = { team: T, force: false, dir: p.last_dir || 'OUT', date: null, days: [], rows: [], results: null, f: { carrier_name: p.carrier_name || '', scac: p.scac || '', contact_name: p.contact_name || '', phone: p.phone || '', email: p.email || '' } };
    const B = S.batch;
    if (!B.rows.length) B.rows = [newRow(), newRow(), newRow()];
    app().innerHTML = '<div class="page-head"><div><h1>Book several loads</h1><p>One day at a time · all <b>53\' dry vans</b> · each load gets its own confirmation number' + (T ? ' (emailed if you enter an email)' : ' and email') + '.</p></div>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="bOne">Book one load instead</button></div>' +
      '<div class="card"><div class="card-body">' +
      '<div class="seg" id="bDir" style="margin-bottom:14px"><button type="button" data-d="IN">Inbound · delivering to us</button><button type="button" data-d="OUT">Outbound · picking up</button></div>' +
      '<div class="days" id="bDays"><div class="skel" style="height:80px;width:100%"></div></div><div id="bDayNote"></div></div></div>' +
      '<div class="card"><div class="card-head"><h2>' + (T ? 'Booked as (once for every load)' : 'Your info (once for every load)') + '</h2></div><div class="card-body"><form id="bInfo" class="form-grid" novalidate>' +
      fld('carrier_name', T ? 'Carrier / broker' : 'Company / carrier name', B.f.carrier_name, true, 'class="input" autocomplete="organization"') +
      fld('scac', 'SCAC or MC #', B.f.scac, false, 'class="input" autocapitalize="characters" autocomplete="off"') +
      fld('contact_name', T ? 'Contact' : 'Your name', B.f.contact_name, !T, 'class="input" autocomplete="name"') +
      fld('phone', 'Phone', B.f.phone, !T, 'class="input" type="tel" inputmode="tel" autocomplete="tel"') +
      fld('email', T ? 'Carrier email (gets the confirmations; optional)' : 'Email (confirmations go here)', B.f.email, !T, 'class="input" type="email" inputmode="email" autocomplete="email" autocapitalize="off"', 'full') +
      '</form></div></div>' +
      '<div class="card"><div class="card-head"><h2>Loads</h2><span class="hint" id="bCount"></span></div><div class="card-body">' +
      '<div class="b-tools"><button class="btn btn-ghost btn-sm" type="button" id="bAdd">+ Add load</button><button class="btn btn-ghost btn-sm" type="button" id="bPaste">Paste a list</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="bFill">Fill open times for me</button><span style="flex:1"></span>' +
      (T && canEdit() ? '<label class="switch" style="margin-right:8px"><input type="checkbox" id="bForce"' + (B.force ? ' checked' : '') + '> Override (full, blocked, short-notice times; repeat order #)</label>' : '') +
      '<button class="btn btn-ghost btn-sm" type="button" id="bClear">Clear loads</button></div>' +
      '<div id="bRows"></div><div id="bErr"></div>' +
      '<button class="btn btn-red btn-block" type="button" id="bGo" style="padding:15px;font-size:17px;margin-top:12px">Book all</button></div></div>' +
      '<div id="bRes"></div>';
    $('#bOne').onclick = () => (T ? teamBookModal({ dir: B.dir, date: B.date }) : startBook(B.dir));
    const fz = $('#bForce'); if (fz) fz.onchange = () => { readRows(); B.force = fz.checked; renderRows(); };
    const ph = $('#bInfo [name=phone]'); ph.addEventListener('input', () => retype(ph, fmtPhone));
    $('#bInfo [name=scac]').addEventListener('input', (e) => retype(e.target, upper));
    $$('#bInfo [name]').forEach((i) => i.addEventListener('input', () => { B.f[i.name] = i.value.trim(); }));
    $$('#bDir button').forEach((b) => b.onclick = async () => { if (B.dir === b.dataset.d) return; B.dir = b.dataset.d; B.days = []; B.rows.forEach((r) => { r.start = ''; r.chk = null; }); await batchLoad(); });
    $('#bAdd').onclick = () => { readRows(); if (B.rows.length >= batchCap(B.dir)) return toast('Up to ' + batchCap(B.dir) + ' loads at a time.', true); B.rows.push(newRow()); renderRows(); const l = $$('#bRows .b-ref'); if (l.length) l[l.length - 1].focus(); };
    $('#bClear').onclick = () => { if (!confirm('Clear all the loads?')) return; B.rows = [newRow(), newRow(), newRow()]; B.results = null; $('#bRes').innerHTML = ''; renderRows(); };
    $('#bPaste').onclick = pasteModal;
    $('#bFill').onclick = () => { readRows(); fillTimes(); renderRows(); };
    $('#bGo').onclick = submitBatch;
    await batchLoad();
  }
  // Book Several, already filled in from a booking or the team Book form
  function batchFrom(dir, date, i, team) {
    return { team, force: false, dir, date: date || null, days: [], rows: [], results: null, f: { carrier_name: i.carrier_name || '', scac: i.scac || '', contact_name: i.contact_name || '', phone: i.phone || '', email: i.email || '' } };
  }
  function newRow() { return { ref: '', start: '', trailer: '', carrier: '', chk: null }; }
  async function batchLoad() {
    const B = S.batch;
    dirTheme(B.dir);
    $$('#bDir button').forEach((x) => x.classList.toggle('on', x.dataset.d === B.dir));
    try {
      const r = await rpc('appt_availability', Object.assign({ p_dir: B.dir, p_from: S.batch.team ? ctNow().date : S.cfg.today, p_days: Math.min(15, (S.cfg.max_days_ahead || 14) + 1), p_exclude_conf: null, p_site: S.batch.team ? teamSite() : (S.cfg.site_id || 1) },
        S.batch.team ? { p_admin_token: S.team.token } : {}));
      if (!r.ok) throw new Error(r.message);
      B.days = r.days;
      if (!B.date || !B.days.some((d) => d.date === B.date && bookable(d) > 0)) { const f = B.days.find((d) => bookable(d) > 0); B.date = f ? f.date : (B.days[0] || {}).date; }
      renderBatchDays(); renderRows();
    } catch (e) { $('#bDays').innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; }
  }
  function renderBatchDays() {
    const B = S.batch;
    $('#bDays').innerHTML = B.days.map((d) => {
      const dd = pd(d.date), n = bookable(d);
      return '<button type="button" class="day-btn ' + (!d.open ? 'closed' : n ? '' : 'none') + (d.date === B.date ? ' on' : '') + '" data-d="' + d.date + '"' + (!d.open ? ' disabled' : '') + '>' +
        '<div class="dw">' + (d.date === S.cfg.today ? 'Today' : DOW[dd.getDay()]) + '</div><div class="dn">' + dd.getDate() + '</div><div class="dm">' + MON[dd.getMonth()] + '</div>' +
        '<div class="dc">' + (!d.open ? 'Closed' : n ? n + ' open' : dayCutoff(d) ? 'Cutoff' : 'Full') + '</div></button>';
    }).join('');
    $$('#bDays .day-btn[data-d]').forEach((x) => x.onclick = () => { readRows(); B.date = x.dataset.d; B.rows.forEach((r) => { r.start = ''; }); renderBatchDays(); renderRows(); });
    const on = $('#bDays .day-btn.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
    const d = batchDay();
    $('#bDayNote').innerHTML = d && d.open ? '<div class="hint" style="margin-top:8px">' + esc(fmtD(d.date, true)) + ': <b>' + bookable(d) + '</b> ' + DIRNAME[B.dir].toLowerCase() + ' time' + (bookable(d) === 1 ? '' : 's') + ' open' +
      (d.day_left != null ? ' (' + d.day_left + ' left of the ' + (d.day_max || batchCap(B.dir)) + '-load daily limit)' : '') + '.</div>' : '';
  }
  const batchDay = () => S.batch.days.find((d) => d.date === S.batch.date);
  const openSlots = () => { const d = batchDay(), B = S.batch; return d && d.open ? d.slots.filter((x) => x.ok || (B.team && B.force && x.why !== 'past')) : []; };
  function readRows() {
    $$('#bRows .b-row').forEach((el) => { const r = S.batch.rows[Number(el.dataset.i)]; if (!r) return; r.ref = $('.b-ref', el).value.trim(); r.start = $('.b-time', el).value; r.trailer = $('.b-trl', el).value.trim(); r.carrier = $('.b-car', el).value.trim(); });
  }
  function fillTimes() {
    const B = S.batch, used = new Set(B.rows.map((r) => r.start).filter(Boolean));
    const free = openSlots().filter((x) => !used.has(x.start));
    const d = batchDay(); let room = d ? (B.team && B.force ? 999 : bookable(d) - used.size) : 0;   // never past the day's load limit (unless the team overrides)
    let n = 0;
    B.rows.forEach((r) => { if (r.ref && !r.start && free.length && room > 0) { r.start = free.shift().start; n++; room--; } });
    const left = B.rows.filter((r) => r.ref && !r.start).length;
    toast(n ? 'Filled ' + n + ' time' + (n === 1 ? '' : 's') + '.' + (left ? ' ' + left + ' load' + (left === 1 ? '' : 's') + ' still need a time: not enough open times this day.' : '') : left ? 'No open times left this day for those loads.' : 'Enter the order / PO numbers first.', !n && left > 0);
  }
  function renderRows() {
    const B = S.batch, slots = openSlots(), isOut = B.dir === 'OUT';
    const chosen = (i) => new Set(B.rows.filter((_, j) => j !== i).map((r) => r.start).filter(Boolean));
    $('#bRows').innerHTML = '<div class="b-head"><span>#</span><span>' + (isOut ? 'ArcBest order #' : 'PO / SO / BOL') + '</span><span>Time</span><span>Trucking company (if known)</span><span>Trailer # (if known)</span><span></span></div>' +
      B.rows.map((r, i) => {
        const taken = chosen(i);
        const tag = { full: 'FULL', blocked: 'BLOCKED', too_soon: 'SHORT NOTICE', day_full: 'DAY FULL', cutoff: 'PAST CUTOFF', break: 'BREAK', too_far: 'FAR OUT' };
        const opts = '<option value="">Pick a time</option>' + slots.filter((x) => !taken.has(x.start) || x.start === r.start).map((x) => '<option value="' + esc(x.start) + '"' + (x.start === r.start ? ' selected' : '') + '>' + fmtT(x.t) + (x.ok ? '' : ' — ' + (tag[x.why] || x.why)) + '</option>').join('');
        return '<div class="b-row" data-i="' + i + '"><span class="b-n">' + (i + 1) + '</span>' +
          '<input class="input b-ref" value="' + esc(r.ref) + '" ' + (isOut ? 'inputmode="numeric" maxlength="9" placeholder="801329932"' : 'autocapitalize="characters" placeholder="PO / SO / BOL"') + ' autocomplete="off" aria-label="Load ' + (i + 1) + ' number">' +
          '<select class="input b-time" aria-label="Load ' + (i + 1) + ' time">' + opts + '</select>' +
          '<input class="input b-car" value="' + esc(r.carrier || '') + '" autocomplete="off" placeholder="Trucking company" aria-label="Load ' + (i + 1) + ' trucking company">' +
          '<input class="input b-trl" value="' + esc(r.trailer) + '" autocapitalize="characters" autocomplete="off" placeholder="Trailer #" aria-label="Load ' + (i + 1) + ' trailer">' +
          '<button type="button" class="b-x" data-x="' + i + '" aria-label="Remove load ' + (i + 1) + '">✕</button>' +
          '<div class="b-chk">' + rowChk(r) + '</div></div>';
      }).join('');
    $$('#bRows .b-x').forEach((x) => x.onclick = () => { readRows(); B.rows.splice(Number(x.dataset.x), 1); if (!B.rows.length) B.rows.push(newRow()); renderRows(); });
    $$('#bRows .b-time').forEach((x) => x.onchange = () => { readRows(); renderRows(); });
    $$('#bRows .b-ref').forEach((x) => x.addEventListener('input', () => {
      retype(x, isOut ? (v) => v.replace(/\D/g, '').slice(0, 9) : upper);
      const i = Number(x.closest('.b-row').dataset.i); B.rows[i].ref = x.value.trim(); if (isOut) rowCheck(i);
    }));
    $$('#bRows .b-trl').forEach((x) => x.addEventListener('input', () => retype(x, upper)));
    const filled = B.rows.filter((r) => r.ref).length, d = batchDay(), timed = B.rows.filter((r) => r.start).length;
    $('#bCount').textContent = filled + ' of up to ' + batchCap(B.dir) + ' loads';
    if (d && !(B.team && B.force) && timed > bookable(d)) $('#bRows').insertAdjacentHTML('beforeend', '<div class="note warn" style="margin-top:8px">Only ' + bookable(d) + ' more ' + DIRNAME[B.dir].toLowerCase() + ' load' + (bookable(d) === 1 ? '' : 's') + ' can be booked this day (daily limit). Move the rest to another day.</div>');
    if (isOut) B.rows.forEach((r, i) => { if (r.ref.length === 9 && !r.chk) rowCheck(i); });
  }
  function rowChk(r) {
    const c = r.chk;
    if (!c) return '';
    if (c.dup) return '<span class="bad">' + esc(c.dup_message) + '</span>';
    if (c.found) return '<span class="good">✓ ' + esc(c.units) + ' unit' + (Number(c.units) === 1 ? '' : 's') + ' to ' + (c.dealer ? esc(c.dealer) + ', ' : '') + esc([c.city, c.state].filter(Boolean).join(', ')) + (c.ca ? ' · CA units' : '') + '</span>';
    return '<span class="warn">Not on ArcBest\'s open order list yet. Double-check the number (you can still book it).</span>';
  }
  const rowTimers = {};
  function rowCheck(i) {
    const B = S.batch, r = B.rows[i];
    clearTimeout(rowTimers[i]);
    const show = () => { const el = $('#bRows .b-row[data-i="' + i + '"] .b-chk'); if (el) el.innerHTML = rowChk(r); };
    if (!r || r.ref.length !== 9) { if (r) r.chk = null; show(); return; }
    const ref = r.ref;
    rowTimers[i] = setTimeout(async () => {
      try {
        let c;
        if (B.team) { const x = await trpc('appt_admin_order', { p_ref: ref }); c = x && x.ok && x.valid ? Object.assign({ ok: true, valid: true, dup: x.dup, dup_message: x.dup_message }, x.order || {}) : null; }
        else c = await rpc('appt_order_check', { p_ref: ref });
        if (r.ref === ref) { r.chk = c && c.ok && c.valid ? c : null; show(); }
      } catch (e) { /* the server checks again when booking */ }
    }, 300);
  }
  function pasteModal() {
    const B = S.batch;
    const m = modal('Paste a list of loads', '<p>Paste ' + (B.dir === 'OUT' ? 'ArcBest order numbers' : 'PO / SO / BOL numbers') + ', one per line (straight from a spreadsheet column is fine). ' +
      'A line can also carry the trucking company and trailer # after the load number (separate columns), and they are picked up too.</p><textarea class="input" id="pTxt" rows="9" style="margin-top:10px;font-family:monospace"></textarea>' +
      '<label class="switch" style="margin-top:10px"><input type="checkbox" id="pFill" checked> Fill open times for me</label>',
      '<button class="btn btn-ghost" type="button" id="pX">Cancel</button><button class="btn btn-red" type="button" id="pGo">Add loads</button>');
    $('#pX', m.el).onclick = m.close;
    $('#pGo', m.el).onclick = () => {
      readRows();
      const lines = $('#pTxt').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const add = [];
      lines.forEach((l) => {
        const parts = l.split(/[\t,;]+|\s{2,}/).map((x) => x.trim()).filter(Boolean);
        let ref = parts[0] || '';
        if (B.dir === 'OUT') { const mm = l.match(/8\d{8}/); ref = mm ? mm[0] : ''; } else ref = ref.toUpperCase();
        // after the load number: "trucking company, trailer #" — a lone extra column is a trailer # if it has no spaces and a digit, otherwise a trucking company
        const rest = parts.filter((x) => x !== ref && !(B.dir === 'OUT' && /8\d{8}/.test(x)));
        let car = '', trl = '';
        if (rest.length >= 2) { car = rest[0]; trl = rest[1]; } else if (rest.length === 1) { if (/\d/.test(rest[0]) && !/\s/.test(rest[0])) trl = rest[0]; else car = rest[0]; }
        if (ref && !add.some((x) => x.ref === ref) && !B.rows.some((x) => x.ref === ref)) add.push({ ref, start: '', trailer: trl.toUpperCase().slice(0, 30), carrier: car.slice(0, 80), chk: null });
      });
      if (!add.length) { toast('No load numbers found in that text.', true); return; }
      B.rows = B.rows.filter((r) => r.ref || r.start || r.trailer).concat(add);
      const cap = batchCap(B.dir);
      if (B.rows.length > cap) { toast('Only the first ' + cap + ' loads were kept (the limit for one day).', true); B.rows = B.rows.slice(0, cap); }
      const autoFill = $('#pFill', m.el).checked;
      m.close();
      if (autoFill) fillTimes();
      renderRows();
    };
    setTimeout(() => $('#pTxt').focus(), 50);
  }
  async function submitBatch() {
    const B = S.batch, err = $('#bErr');
    readRows();
    const f = B.f, miss = [], T = B.team;
    if (!f.carrier_name) miss.push(T ? 'carrier / broker' : 'company / carrier name');
    if (!T && !f.contact_name) miss.push('your name');
    if (!T && (f.phone || '').replace(/\D/g, '').length < 10) miss.push('phone');
    if ((!T || f.email) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email || '')) miss.push('email');
    const rows = B.rows.filter((r) => r.ref || r.start);
    if (!rows.length) miss.push('at least one load');
    const noTime = rows.filter((r) => r.ref && !r.start).length, noRef = rows.filter((r) => !r.ref).length;
    if (noTime) miss.push(noTime + ' load' + (noTime === 1 ? '' : 's') + ' without a time (try "Fill open times for me")');
    if (noRef) miss.push(noRef + ' time' + (noRef === 1 ? '' : 's') + ' without a load number');
    const badOut = B.dir === 'OUT' ? rows.filter((r) => r.ref && !/^8\d{8}$/.test(r.ref)).length : 0;
    if (badOut) miss.push(badOut + ' order number' + (badOut === 1 ? '' : 's') + ' that are not 9 digits starting with 8');
    const refs = rows.map((r) => r.ref.toUpperCase()); const dupe = refs.find((x, i) => x && refs.indexOf(x) !== i);
    if (dupe) miss.push('load ' + dupe + ' is listed twice');
    if (miss.length) { err.innerHTML = '<div class="note bad" style="margin-top:12px">Please fix: ' + esc(miss.join('; ')) + '.</div>'; err.scrollIntoView({ block: 'center' }); return; }
    err.innerHTML = '';
    busy(true, 'Booking ' + rows.length + ' load' + (rows.length === 1 ? '' : 's') + '…');
    try {
      const body = { direction: B.dir, site_id: T ? teamSite() : (S.cfg.site_id || 1), carrier_name: f.carrier_name, scac: f.scac, contact_name: f.contact_name, phone: f.phone, email: f.email,
        trailer_type: BATCH_TRAILER, rows: rows.map((x) => ({ ref_no: x.ref, start: x.start, trailer_no: x.trailer, actual_carrier: x.carrier || '' })) };
      const r = T ? await trpc('appt_admin_book_batch', { p: body, p_force: !!B.force }) : await rpc('appt_book_batch', { p: body });
      if (!r.ok) { err.innerHTML = '<div class="note bad" style="margin-top:12px">' + esc(r.message) + '</div>'; return; }
      if (T) LS.set('team_batch_info', { carrier_name: f.carrier_name, scac: f.scac, contact_name: f.contact_name, phone: f.phone, email: f.email, last_dir: B.dir });
      else LS.set('profile', Object.assign(LS.get('profile', {}), { carrier_name: f.carrier_name, scac: f.scac, contact_name: f.contact_name, phone: f.phone, email: f.email, trailer_type: BATCH_TRAILER, last_dir: B.dir }));
      const res = r.results || [];
      if (!T) res.filter((x) => x.ok).forEach((x) => rememberMine(x.appointment, x.token));
      if (window.lwhTrack) window.lwhTrack('batch_book');
      // keep only the loads that didn't book, so they can be fixed and tried again
      const failed = new Set(res.filter((x) => !x.ok).map((x) => x.row - 1));
      B.rows = rows.filter((_, i) => failed.has(i)).map((x) => Object.assign({}, x, { start: '' }));
      if (!B.rows.length) B.rows = [newRow()];
      B.results = res;
      await batchLoad();
      renderChrome();
      $('#bRes').innerHTML = '<div class="card" id="bResCard"><div class="card-head"><h2>' + r.booked + ' booked' + (r.failed ? ' · ' + r.failed + ' not booked' : '') + '</h2></div><div class="card-body flush">' +
        res.map((x) => '<div class="list-row"><div class="grow"><div class="t">' + (x.ok ? '✓ ' : '✕ ') + esc(x.ref_no) + (x.ok ? ' · ' + esc(fmtD(x.appointment.local_date)) + ' ' + fmtT(x.appointment.local_time) : '') + '</div>' +
          '<div class="s">' + (x.ok ? 'Confirmation <b>' + esc(x.appointment.conf_no) + '</b>' + (f.email ? ' · emailed to ' + esc(f.email) : '') + (x.override ? ' · override: ' + esc(x.override) : '') : esc(x.message || 'Not booked')) + '</div></div>' +
          (x.ok ? '<span class="st st-BOOKED">Booked</span>' : DUP_ERR.includes(x.error) ? '<button type="button" class="btn btn-sm btn-ghost" data-ox="' + esc(confIn(x.message)) + '" data-ref="' + esc(x.ref_no) + '">Open existing</button>' : '<span class="st st-NO_SHOW">Not booked</span>') + '</div>').join('') + '</div>' +
        (r.failed ? '<div class="card-body"><div class="note warn">The loads that didn\'t book are still in the list above. Pick new times and press Book all again.' + (T && canEdit() ? ' Tick Override to book a full or short-notice time anyway.' : '') +
          (res.some((x) => !x.ok && TIME_ERR.includes(x.error)) ? '<div style="margin-top:10px"><button type="button" class="btn btn-sm btn-black" id="bRefill">Fill open times for me</button></div>' : '') + '</div></div>' : '') +
        (T && r.booked ? '<div class="card-body"><button class="btn btn-black" type="button" id="bToBoard">Open the Dock Board</button></div>' : '') + '</div>';
      $$('#bRes [data-ox]').forEach((x) => x.onclick = () => (T ? openTeamLoad(x.dataset.ox, x.dataset.ref) : openExisting(x.dataset.ox, x.dataset.ref, f.email)));
      const rf = $('#bRefill'); if (rf) rf.onclick = () => { readRows(); fillTimes(); renderRows(); $('#bRows').scrollIntoView({ block: 'center', behavior: 'smooth' }); };
      const tb = $('#bToBoard'); if (tb) tb.onclick = () => { const ok1 = res.find((x) => x.ok); if (ok1) S.team.date = ok1.appointment.local_date; go('board'); };
      $('#bResCard').scrollIntoView({ block: 'start', behavior: 'smooth' });
      toast(r.booked + ' load' + (r.booked === 1 ? '' : 's') + ' booked.' + (r.failed ? ' ' + r.failed + (r.failed === 1 ? ' needs' : ' need') + ' attention.' : ''), !!r.failed && !r.booked);
    } catch (e) { err.innerHTML = '<div class="note bad" style="margin-top:12px">' + esc(e.message) + '</div>'; } finally { busy(false); }
  }

  function startBook(dir, resched) {
    S.book = { dir, days: [], date: null, slot: null, resched: resched || null, loadedTo: null };
    go('book', { keep: true });
  }

  async function loadDays(from, n) {
    const b = S.book;
    const r = await rpc('appt_availability', { p_dir: b.dir, p_from: from, p_days: n, p_exclude_conf: b.resched ? b.resched.c : null, p_site: S.cfg.site_id || 1 });
    if (!r.ok) throw new Error(r.message);
    b.interval = r.interval_min;
    r.days.forEach((d) => { const i = b.days.findIndex((x) => x.date === d.date); if (i >= 0) b.days[i] = d; else b.days.push(d); });
    b.loadedTo = addDays(from, n - 1);
  }

  // v2.8.0 — inbound and outbound booking screens look different (green vs orange, with a banner) so nobody books the wrong way
  function dirTheme(d) { if (d === 'IN' || d === 'OUT') document.body.dataset.dir = d; else delete document.body.dataset.dir; }
  async function vBook() {
    const b = S.book;
    dirTheme(b && b.dir);
    if (!b) { // came from nav: choose direction first
      app().innerHTML = '<div class="page-head"><div><h1>Book an appointment</h1><p>Are you delivering to us or picking up?</p></div></div>' +
        '<div class="dir-pick"><button class="dir-btn" type="button" data-d="IN"><span class="tag">Delivering to us</span><b>Inbound</b><span>Drop off / unload</span></button>' +
        '<button class="dir-btn out" type="button" data-d="OUT"><span class="tag">Picking up from us</span><b>Outbound</b><span>Pick up / load</span></button></div>' +
        '<button type="button" class="batch-cta" id="goBatch2"><b>Booking several loads?</b><span>Book up to ' + batchMax() + ' loads for one day at once</span><i>›</i></button>' + lastLikeHtml();
      $$('.dir-btn').forEach((x) => x.onclick = () => startBook(x.dataset.d));
      const gb = $('#goBatch2'); if (gb) gb.onclick = () => { S.batch = null; go('batch'); };
      const ll = $('#likeLast'); if (ll) ll.onclick = () => { const p = LS.get('profile', {}); startBook(p.last_dir || 'IN'); };
      return;
    }
    app().innerHTML = stepsHtml(1) +
      '<div class="page-head"><div><h1>' + (b.resched ? 'Pick a new time' : 'Pick a time') + '</h1><p><span class="dirtag ' + b.dir + '">' + DIRNAME[b.dir] + '</span> ' +
      (b.resched ? 'Rescheduling ' + esc(b.resched.c) : '<button class="btn btn-sm btn-ghost" type="button" id="swapDir">Switch to ' + (b.dir === 'IN' ? 'outbound' : 'inbound') + '</button>') + '</p></div>' +
      '<button class="btn btn-black" type="button" id="firstAvail">First available</button></div>' +
      '<div class="card"><div class="card-body"><div class="days" id="days"><div class="skel" style="height:80px;width:100%"></div></div>' +
      '<div id="slots"></div><div id="pickSum"></div></div></div>';
    const sw = $('#swapDir'); if (sw) sw.onclick = () => startBook(b.dir === 'IN' ? 'OUT' : 'IN');
    $('#firstAvail').onclick = firstAvailable;
    try {
      if (!b.days.length) await loadDays(S.cfg.today, 14);
      if (!b.date) { const f = b.days.find((d) => bookable(d) > 0); b.date = f ? f.date : b.days[0].date; }
      renderDays(); renderSlots();
    } catch (e) { $('#days').innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; }
  }
  function stepsHtml(n) {
    const lbl = S.book && S.book.resched ? ['New time', 'Confirm', 'Done'] : ['Time', 'Details', 'Done'];
    return '<div class="steps">' + lbl.map((l, i) => '<div class="' + (i + 1 === n ? 'on' : i + 1 < n ? 'done' : '') + '">' + (i + 1) + '. ' + l + '</div>').join('') + '</div>';
  }
  function lastLikeHtml() {
    const p = LS.get('profile', null);
    if (!p || !p.carrier_name) return '';
    return '<div class="note" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div style="flex:1">Welcome back, <b>' + esc(p.contact_name || p.carrier_name) + '</b>. Your carrier info will be filled in for you.</div>' +
      '<button class="btn btn-sm btn-red" type="button" id="likeLast">Book like last time (' + esc(DIRNAME[p.last_dir || 'IN']) + ', ' + esc(p.trailer_type || '') + ')</button></div>';
  }
  function renderDays() {
    const b = S.book, max = addDays(S.cfg.today, S.cfg.max_days_ahead);
    $('#days').innerHTML = b.days.map((d) => {
      const dd = pd(d.date), cls = !d.open ? 'closed' : d.open_count ? '' : 'none';
      return '<button type="button" class="day-btn ' + cls + (d.date === b.date ? ' on' : '') + '" data-d="' + d.date + '"' + (!d.open ? ' disabled' : '') + '>' +
        '<div class="dw">' + (d.date === S.cfg.today ? 'Today' : DOW[dd.getDay()]) + '</div><div class="dn">' + dd.getDate() + '</div><div class="dm">' + MON[dd.getMonth()] + '</div>' +
        '<div class="dc">' + (!d.open ? 'Closed' : bookable(d) ? bookable(d) + ' open' : (d.slots.length && d.slots.every((x) => x.why === 'past')) ? '—' : dayCutoff(d) ? 'Cutoff' : 'Full') + '</div></button>';
    }).join('') + (b.loadedTo < max ? '<button type="button" class="day-btn" id="moreDays"><div class="dw">More</div><div class="dn">›</div><div class="dm">dates</div></button>' : '');
    $$('.day-btn[data-d]').forEach((x) => x.onclick = () => { b.date = x.dataset.d; b.slot = null; renderDays(); renderSlots(); });
    const m = $('#moreDays');
    if (m) m.onclick = async () => { m.disabled = true; try { await loadDays(addDays(b.loadedTo, 1), 14); renderDays(); $('#days').scrollLeft = 1e6; } catch (e) { toast(e.message, true); } };
    const on = $('.day-btn.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  // what a carrier can really still book: open times, but never more than the daily cap has left
  const bookable = (d) => (d.day_left == null ? d.open_count : Math.min(d.open_count, d.day_left));
  const dayCapped = (d) => d.day_left === 0 || (d.open_count === 0 && d.slots.some((x) => x.why === 'day_full'));
  const dayCutoff = (d) => d.open_count === 0 && d.slots.some((x) => x.why === 'cutoff');
  function renderSlots() {
    const b = S.book, d = b.days.find((x) => x.date === b.date);
    if (d && d.open && dayCutoff(d)) {
      // past the next-day booking cutoff
      const nxt = b.days.find((x) => x.date > d.date && x.open && bookable(x) > 0);
      $('#slots').innerHTML = '<div class="day-full"><b>Online booking for ' + esc(fmtD(d.date, true)) + ' has closed.</b>' +
        '<div>' + (S.cfg.next_day_cutoff ? 'Next-day appointments must be booked by ' + esc(fmtT(S.cfg.next_day_cutoff)) + ' the business day before. ' : '') + 'For same-day help call ' + linkPhones(helpPhone()) + '.</div>' +
        (nxt ? '<button class="btn btn-red" type="button" id="nextDay">Next open day: ' + esc(fmtD(nxt.date)) + ' ›</button>' : '') + '</div>';
      $('#pickSum').innerHTML = ''; b.slot = null;
      const nb = $('#nextDay'); if (nb) nb.onclick = () => { b.date = nxt.date; renderDays(); renderSlots(); };
      return;
    }
    if (d && d.open && dayCapped(d)) {
      // daily cap reached: don't show leftover times, they can't be booked
      const nxt = b.days.find((x) => x.date > d.date && x.open && bookable(x) > 0);
      $('#slots').innerHTML = '<div class="day-full"><b>' + DIRNAME[b.dir] + ' is fully booked for ' + esc(fmtD(d.date, true)) + '.</b><div>Please pick another day.</div>' +
        (nxt ? '<button class="btn btn-red" type="button" id="nextDay">Next open day: ' + esc(fmtD(nxt.date)) + ' ›</button>' : '') + '</div>';
      $('#pickSum').innerHTML = ''; b.slot = null;
      const nb = $('#nextDay'); if (nb) nb.onclick = () => { b.date = nxt.date; renderDays(); renderSlots(); };
      return;
    }
    const why = { full: 'Booked', blocked: 'Unavailable', too_soon: 'Too soon', past: 'Passed', too_far: '', day_full: 'Day full', break: 'Break', cutoff: 'Cutoff' };
    if (!d || !d.open) { $('#slots').innerHTML = '<div class="empty">The dock is closed this day.</div>'; $('#pickSum').innerHTML = ''; return; }
    const left = d.day_left != null && d.day_left < d.open_count ? d.day_left : null;
    $('#slots').innerHTML = '<div class="lbl-sm" style="margin-top:16px">' + esc(fmtD(d.date, true)) + ' · ' + b.interval + '-minute appointments</div>' +
      (left ? '<div class="note warn" style="margin-top:8px">Only <b>' + left + '</b> ' + DIRNAME[b.dir].toLowerCase() + ' appointment' + (left === 1 ? '' : 's') + ' left this day — book soon.</div>' : '') +
      '<div class="slots" style="margin-top:8px">' + d.slots.map((s) => s.ok
        ? '<button type="button" class="slot' + (b.slot && b.slot.start === s.start ? ' on' : '') + '" data-s="' + esc(s.start) + '" data-t="' + s.t + '">' + fmtT(s.t) + '</button>'
        : '<button type="button" class="slot no" disabled>' + fmtT(s.t) + '<small>' + (why[s.why] || 'Unavailable') + '</small></button>').join('') + '</div>' +
      (d.open_count ? '' : '<div class="note warn" style="margin-top:12px">' + (d.slots.some((x) => x.why === 'day_full') ? 'This day is fully booked. Please pick another date.' : 'No open times this day. Try another date.') + '</div>');
    $$('.slot[data-s]').forEach((x) => x.onclick = () => { b.slot = { start: x.dataset.s, t: x.dataset.t, date: b.date }; renderSlots(); });
    renderPickSum();
  }
  function renderPickSum() {
    const b = S.book;
    $('#pickSum').innerHTML = b.slot ? '<div class="pick-summary"><div><div style="font-size:13px;opacity:.85">' + DIRNAME[b.dir] + ' appointment</div><b>' + esc(fmtD(b.slot.date)) + ' · ' + fmtT(b.slot.t) + '</b></div>' +
      '<button class="btn btn-red" type="button" id="toDetails" style="background:#fff;color:var(--red)">' + (b.resched ? 'Confirm new time' : 'Continue') + ' ›</button></div>' : '';
    const t = $('#toDetails');
    if (t) { t.onclick = () => b.resched ? doReschedule() : go('details'); t.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  async function firstAvailable() {
    const b = S.book, max = addDays(S.cfg.today, S.cfg.max_days_ahead);
    busy(true, 'Finding the first open time…');
    try {
      let f = b.days.find((d) => bookable(d) > 0);
      while (!f && b.loadedTo < max) { await loadDays(addDays(b.loadedTo, 1), 14); f = b.days.find((d) => bookable(d) > 0); }
      if (!f) { toast('No open times in the booking window. Please call the office.', true); return; }
      const s = f.slots.find((x) => x.ok);
      b.date = f.date; b.slot = { start: s.start, t: s.t, date: f.date };
      renderDays(); renderSlots();
    } catch (e) { toast(e.message, true); } finally { busy(false); }
  }

  function vDetails() {
    dirTheme(S.book && S.book.dir);
    const b = S.book;
    if (!b || !b.slot) return go('book');
    const p = LS.get('profile', {});
    const f = Object.assign({ carrier_name: '', scac: '', contact_name: '', phone: '', email: '', trailer_type: '', ref_no: '', trailer_no: '', notes: '' }, p, { actual_carrier: '' }, b.form || {});
    app().innerHTML = stepsHtml(2) +
      '<div class="pick-summary" style="margin:0 0 16px"><div><div style="font-size:13px;opacity:.85">' + DIRNAME[b.dir] + ' appointment</div><b>' + esc(fmtD(b.slot.date)) + ' · ' + fmtT(b.slot.t) + '</b></div>' +
      '<button class="btn btn-sm btn-ghost" type="button" id="chgTime">Change time</button></div>' +
      (p.carrier_name ? '<div class="note good" style="margin-bottom:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><div style="flex:1">Filled in from your last booking on this device.</div><button class="btn btn-sm btn-ghost" type="button" id="clrProf">Clear</button></div>' : '') +
      '<form id="fDet" class="card" novalidate><div class="card-body">' +
      '<div class="field"><label>Trailer type <span class="req-star">*</span></label><div class="chips" id="trl">' + TRAILERS.map((t) => '<button type="button" class="chip' + (f.trailer_type === t ? ' on' : '') + '" data-t="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div></div>' +
      '<div class="form-grid">' +
      (b.dir === 'OUT'
        ? fld('ref_no', 'ArcBest order # (one per truck)', f.ref_no, true, 'class="input big" inputmode="numeric" maxlength="9" autocomplete="off" placeholder="801329932"', 'full') + '<div class="field full" id="ordChk" style="margin-top:-6px"></div>'
        : fld('ref_no', 'PO / BOL number', f.ref_no, true, 'class="input big" autocapitalize="characters" autocomplete="off" placeholder="PO or BOL #"', 'full')) +
      fld('carrier_name', 'Carrier name', f.carrier_name, true, 'class="input" autocomplete="organization"') +
      fld('scac', 'SCAC or MC #', f.scac, false, 'class="input" autocapitalize="characters" autocomplete="off"') +
      fld('actual_carrier', 'Trucking company hauling it (if you are a broker)', f.actual_carrier, false, 'class="input" autocomplete="off"', 'full') +
      fld('contact_name', 'Your name', f.contact_name, true, 'class="input" autocomplete="name"') +
      fld('phone', 'Phone', f.phone, true, 'class="input" type="tel" inputmode="tel" autocomplete="tel"') +
      fld('email', 'Email (for your confirmation)', f.email, true, 'class="input" type="email" inputmode="email" autocomplete="email" autocapitalize="off"', 'full') +
      fld('trailer_no', 'Trailer # (if known)', f.trailer_no, false, 'class="input" autocapitalize="characters" autocomplete="off"') +
      '<div class="field"><label>&nbsp;</label><label class="switch"><input type="checkbox" id="remember" ' + (LS.get('remember', true) ? 'checked' : '') + '> Remember my info on this device</label></div>' +
      '<div class="field full"><label>Notes for the dock (optional)</label><textarea class="input" name="notes" rows="2" maxlength="500" placeholder="Pallet count, special handling, etc.">' + esc(f.notes) + '</textarea></div>' +
      '</div><div id="detErr"></div><button class="btn btn-red btn-block" type="submit" style="padding:15px;font-size:17px">Book appointment</button></div></form>';
    $('#chgTime').onclick = () => { b.form = readForm(); go('book', { keep: true }); };
    const cp = $('#clrProf'); if (cp) cp.onclick = () => { LS.del('profile'); b.form = { ref_no: readForm().ref_no }; vDetails(); };
    $$('#trl .chip').forEach((c) => c.onclick = () => { $$('#trl .chip').forEach((x) => x.classList.remove('on')); c.classList.add('on'); });
    const ph = $('[name=phone]'); ph.addEventListener('input', () => retype(ph, fmtPhone));
    ['ref_no', 'scac', 'trailer_no'].forEach((n) => { const i = $('[name=' + n + ']'); i.addEventListener('input', () => retype(i, upper)); });
    $('#fDet').onsubmit = (e) => { e.preventDefault(); submitBooking(); };
    if (b.dir === 'OUT') { const ri = $('[name=ref_no]'); ri.value = ri.value.replace(/\D/g, '').slice(0, 9); ri.addEventListener('input', () => { retype(ri, (v) => v.replace(/\D/g, '').slice(0, 9)); orderCheck(ri.value, $('#ordChk')); }); if (ri.value) orderCheck(ri.value, $('#ordChk')); }
    if (!f.ref_no) setTimeout(() => $('[name=ref_no]').focus(), 50);
  }
  // v2.4.0 — outbound order # checked against ArcBest's open-orders list as the carrier types it. Not on the list = warning only
  // (the list can lag a new order); already booked = the same stop the server makes. Carriers see only units + city/state.
  let ordTimer = null, ordSeq = 0;
  function orderCheck(v, box) {
    clearTimeout(ordTimer);
    if (!box) return;
    if (v.length < 9) { box.innerHTML = ''; return; }
    const seq = ++ordSeq;
    ordTimer = setTimeout(async () => {
      try {
        const r = await rpc('appt_order_check', { p_ref: v });
        if (seq !== ordSeq) return;
        if (!r || !r.ok || !r.valid) { box.innerHTML = ''; return; }
        box.innerHTML = r.dup ? '<div class="note bad">' + esc(r.dup_message) + '</div>'
          : r.found ? '<div class="note good">✓ Order ' + esc(r.ref) + ' found: <b>' + esc(r.units) + ' unit' + (Number(r.units) === 1 ? '' : 's') + '</b> going to <b>' + esc([r.city, r.state].filter(Boolean).join(', ')) + '</b>.</div>'
          : '<div class="note warn">We don\'t see order ' + esc(r.ref) + ' on ArcBest\'s open order list yet. Please double-check the number. If it\'s right, you can still book.</div>';
        if (r.dup) { const bx = document.createElement('button'); bx.type = 'button'; bx.className = 'btn btn-sm btn-black'; bx.style.marginTop = '8px'; bx.textContent = 'Open the existing booking'; bx.onclick = () => openExisting(confIn(r.dup_message), r.ref, readForm().email); $('.note', box).append(document.createElement('br'), bx); }
      } catch (e) { box.innerHTML = ''; }
    }, 350);
  }
  function fld(name, label, val, req, attrs, cls) {
    return '<div class="field' + (cls ? ' ' + cls : '') + '"><label for="f_' + name + '">' + esc(label) + (req ? ' <span class="req-star">*</span>' : '') + '</label>' +
      '<input id="f_' + name + '" name="' + name + '" value="' + esc(val || '') + '" ' + attrs + '></div>';
  }
  function readForm() {
    const o = {};
    $$('#fDet [name]').forEach((i) => { o[i.name] = i.value.trim(); });
    const on = $('#trl .chip.on'); o.trailer_type = on ? on.dataset.t : '';
    return o;
  }
  // ---------- v2.10.0 — every refusal comes with a next step ----------
  const TIME_ERR = ['full', 'blocked', 'too_soon', 'past', 'cutoff', 'day_full', 'break', 'bad_time', 'closed', 'outside_hours', 'too_far'];
  const DUP_ERR = ['dup_order', 'duplicate_ref'];
  const confIn = (msg) => { const m = /confirmation (LW[A-Z0-9]+)/i.exec(msg || ''); return m ? m[1].toUpperCase() : ''; };
  // the next time that can really be booked at or after `after` (ISO); falls back to the first one in the window
  async function nextOpen(dir, after, o) {
    o = o || {};
    const today = ctNow().date, ad = after ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(after)) : today;
    const from = ad > today ? ad : today, t0 = after ? Date.parse(after) : 0;
    const get = async (d) => {
      const r = await rpc('appt_availability', Object.assign({ p_dir: dir, p_from: d, p_days: 15, p_exclude_conf: o.conf || null, p_site: o.team ? teamSite() : (S.cfg.site_id || 1) }, o.team ? { p_admin_token: S.team.token } : {}));
      const out = [];
      ((r && r.ok && r.days) || []).forEach((x) => { if (x.open && bookable(x) > 0) x.slots.forEach((s) => { if (s.ok) out.push({ start: s.start, t: s.t, date: x.date }); }); });
      return out;
    };
    const a = await get(from);
    return a.find((x) => Date.parse(x.start) >= t0) || (from > today ? (await get(today))[0] : a[0]) || null;
  }
  const slotTxt = (x) => esc(fmtD(x.date)) + ' at ' + fmtT(x.t);
  // shows the message in `box` with buttons that fit it. h: { dir, after, conf, team, use(slot), times(), open(conf) }
  async function refusal(box, r, h) {
    if (!box) return;
    const time = TIME_ERR.includes(r.error), dup = DUP_ERR.includes(r.error) && h.open;
    box.innerHTML = '<div class="note bad refusal"><div>' + linkPhones(r.message || 'That could not be booked.') + '</div><div class="btn-row"></div></div>';
    const row = $('.btn-row', box), btn = (txt, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-sm ' + cls; b.innerHTML = txt; b.onclick = fn; row.appendChild(b); };
    const help = () => { const s = document.createElement('div'); s.className = 'refusal-help'; s.innerHTML = 'Need a hand? Call ' + linkPhones(helpPhone()) + '.'; row.after(s); };
    box.scrollIntoView({ block: 'center' });
    if (dup) btn('Open the existing booking', 'btn-black', () => h.open(confIn(r.message)));
    if (time) {
      let n = null;
      try { n = await nextOpen(h.dir, h.after, { team: h.team, conf: h.conf }); } catch (e) { /* the other buttons still work */ }
      if (!row.isConnected) return;
      if (n) btn('Use next open time: ' + slotTxt(n), 'btn-black', () => h.use(n));
      if (h.times) btn('See all times', 'btn-ghost', h.times);
    }
    if (!h.team) help();
  }
  // a carrier's "already booked" load: open it if it is on this device or was booked with the same email, otherwise the Find page
  async function openExisting(conf, ref, email) {
    const norm = (x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const mine = LS.get('mine', []).filter((x) => (conf ? x.c === conf : norm(x.ref) === norm(ref))).pop();
    if (mine) return openManage(mine.c, mine.k);
    if (conf && email) {
      busy(true, 'Opening it…');
      try {
        const r = await rpc('appt_get', { p_conf: conf, p_key: email });
        if (r.ok) { rememberMine(r.appointment, r.token); S.manage = r; go('manage'); return; }
      } catch (e) { /* fall through to Find */ } finally { busy(false); }
    }
    modal('Booked by someone else', '<p>This load was booked from another device or with a different email, so it can\'t be opened here.</p><p style="margin-top:10px">To change it, use the link in that confirmation email, or call ' + linkPhones(helpPhone()) + '.</p>' ,
      '<button class="btn btn-ghost" type="button" id="oxF">Find by confirmation #</button><button class="btn btn-black" type="button" id="oxC">OK</button>');
    $('#oxC').onclick = closeModal; $('#oxF').onclick = () => { closeModal(); go('find'); };
  }
  async function openTeamLoad(conf, ref) {
    try {
      const r = await trpc('appt_admin_search', { p_q: conf || ref });
      const list = r.items || [], a = list.find((x) => conf ? x.conf_no === conf : ['BOOKED', 'ARRIVED', 'AT_DOOR'].includes(x.status)) || list[0];
      if (!a) { toast('Could not find that load. Try Search.', true); return; }
      S.team.search = list; apptModal(a.id);
    } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); }
  }
  async function submitBooking() {
    const b = S.book, f = readForm(), err = $('#detErr');
    const miss = [];
    if (!f.trailer_type) miss.push('trailer type');
    if (b.dir === 'OUT' && f.ref_no) { f.ref_no = f.ref_no.replace(/\D/g, ''); if (!/^8\d{8}$/.test(f.ref_no)) { err.innerHTML = '<div class="note bad" style="margin-bottom:12px">ArcBest order # must be 9 digits starting with 8, like 801329932.</div>'; err.scrollIntoView({ block: 'center' }); return; } }
    if (!f.ref_no) miss.push(b.dir === 'OUT' ? 'ArcBest order #' : 'PO / BOL');
    if (!f.carrier_name) miss.push('carrier name');
    if (!f.contact_name) miss.push('your name');
    if (f.phone.replace(/\D/g, '').length < 10) miss.push('phone');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) miss.push('email');
    if (miss.length) { err.innerHTML = '<div class="note bad" style="margin-bottom:12px">Please fill in: ' + esc(miss.join(', ')) + '.</div>'; err.scrollIntoView({ block: 'center' }); return; }
    err.innerHTML = '';
    const remember = $('#remember').checked; LS.set('remember', remember);
    busy(true, 'Booking your appointment…');
    try {
      const r = await rpc('appt_book', { p: Object.assign({}, f, { direction: b.dir, start: b.slot.start, site_id: S.cfg.site_id || 1 }) });
      if (!r.ok) {
        refusal(err, r, { dir: b.dir, after: b.slot.start,
          use: (n) => { b.form = readForm(); b.slot = n; b.date = n.date; b.days = []; vDetails(); toast('Time changed to ' + fmtD(n.date) + ' ' + fmtT(n.t) + '. Press Book appointment to finish.'); window.scrollTo(0, 0); },
          times: () => { b.form = readForm(); b.slot = null; b.days = []; go('book', { keep: true }); },
          open: (c) => openExisting(c, f.ref_no, f.email) });
        return;
      }
      if (remember) LS.set('profile', { carrier_name: f.carrier_name, scac: f.scac, contact_name: f.contact_name, phone: f.phone, email: f.email, trailer_type: f.trailer_type, last_dir: b.dir });
      rememberMine(r.appointment, r.token);
      S.lastBooked = { appointment: r.appointment, token: r.token };
      S.book = null;
      go('done');
    } catch (e) { err.innerHTML = '<div class="note bad" style="margin-bottom:12px">' + esc(e.message) + '</div>'; } finally { busy(false); }
  }
  function rememberMine(a, token) {
    const list = LS.get('mine', []).filter((x) => x.c !== a.conf_no);
    list.push({ c: a.conf_no, k: token, date: a.local_date, time: a.local_time, dir: a.direction, ref: a.ref_no });
    LS.set('mine', list.slice(-40));
  }

  function apptDetailsHtml(a) {
    const row = (k, v) => v ? '<div><span class="k">' + esc(k) + '</span><b>' + esc(v) + '</b></div>' : '';
    return '<div class="detail-list">' + row('Type', DIRNAME[a.direction]) + row('PO / BOL', a.ref_no) + row('Trailer', a.trailer_type + (a.trailer_no ? ' · #' + a.trailer_no : '')) +
      row('Carrier', a.carrier_name + (a.scac ? ' (' + a.scac + ')' : '')) + row('Contact', a.contact_name) + row('Phone', a.phone) + row('Email', a.email) +
      row('Door', a.door) + row('Notes', a.notes) + row('Cancel reason', a.status === 'CANCELLED' ? a.cancel_reason : '') + '</div>';
  }
  function vDone() {
    const L = S.lastBooked;
    if (!L) return go('home');
    const a = L.appointment;
    dirTheme(a.direction);
    const several = !L.resched && a.trailer_type === BATCH_TRAILER;   // v2.10.0 — Book Several is 53' dry vans only
    app().innerHTML = stepsHtml(3) + '<div class="confirm"><div class="check">✓</div><h2>' + (L.resched ? 'Appointment moved' : 'You\'re booked') + '</h2>' +
      '<div class="hint">Confirmation number</div><div class="conf-no">' + esc(a.conf_no) + '</div>' +
      '<div class="when">' + DIRNAME[a.direction] + ' · ' + esc(fmtD(a.local_date, true)) + ' at ' + fmtT(a.local_time) + '</div>' +
      '<div class="hint" style="margin-top:6px">A confirmation was sent to <b>' + esc(a.email) + '</b>. Use the link in it to reschedule or cancel.</div>' +
      (several ? '<button type="button" class="batch-cta" id="moreLoads" style="margin:18px 0 4px"><b>Have more loads?</b><span>Book them all at once. Your info is already filled in.</span><i>›</i></button>' : '') +
      apptDetailsHtml(a) +
      '<div class="note" style="text-align:left;margin-top:16px"><b>When you arrive:</b> ' + linkPhones(S.cfg.instructions) + '</div>' +
      '<div style="text-align:left;margin-top:14px">' + entryPhoto() + mapEmbed(220) + '</div>' +
      '<div class="btn-row"><button class="btn btn-red" type="button" id="ics">Add to calendar</button>' +
      '<a class="btn btn-ghost" href="' + mapsUrl() + '" target="_blank" rel="noopener">Directions</a>' +
      '<button class="btn btn-ghost" type="button" id="notif">Get notifications</button></div>' +
      '<div class="btn-row"><button class="btn btn-black" type="button" id="another">Book another</button><button class="btn btn-ghost" type="button" id="manage">Manage this appointment</button></div></div>';
    $('#ics').onclick = () => downloadIcs(a);
    $('#notif').onclick = () => enablePush('carrier', a.conf_no, L.token);
    $('#another').onclick = () => startBook(a.direction);
    const ml = $('#moreLoads'); if (ml) ml.onclick = () => { S.batch = batchFrom(a.direction, a.local_date, a, false); if (window.lwhTrack) window.lwhTrack('more_loads'); go('batch'); };
    $('#manage').onclick = () => openManage(a.conf_no, L.token);
  }

  function downloadIcs(a) {
    const st = new Date(a.start_at), en = new Date(st.getTime() + a.slot_minutes * 60000);
    const z = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const e = (s) => String(s || '').replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Logistics Warehouse//Dock Appointments//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      'UID:' + a.conf_no + '@logisticswarehouse.net', 'DTSTAMP:' + z(new Date()), 'DTSTART:' + z(st), 'DTEND:' + z(en),
      'SUMMARY:' + e(DIRNAME[a.direction] + ' dock appt ' + a.conf_no + ' – Logistics Warehouse'),
      'LOCATION:' + e(S.cfg.site_address),
      'DESCRIPTION:' + e('Confirmation ' + a.conf_no + '\nPO/BOL ' + a.ref_no + '\nTrailer ' + a.trailer_type + '\n' + S.cfg.instructions),
      'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:Dock appointment in 1 hour', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const l = document.createElement('a'); l.href = url; l.download = 'LWH-' + a.conf_no + '.ics'; document.body.appendChild(l); l.click(); l.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function loadMine(el, limit) {
    const list = LS.get('mine', []);
    if (!list.length) { el.innerHTML = '<div class="empty">No appointments saved on this device yet.</div>'; return; }
    try {
      const r = await rpc('appt_mine', { p_items: list.map((x) => ({ c: x.c, k: x.k })) });
      let items = (r.items || []);
      // keep local cache in sync (time may have been moved by LWH)
      LS.set('mine', items.map((i) => ({ c: i.appointment.conf_no, k: i.token, date: i.appointment.local_date, time: i.appointment.local_time, dir: i.appointment.direction, ref: i.appointment.ref_no })));
      const today = ctNow().date;
      const up = items.filter((i) => i.appointment.local_date >= today && i.appointment.status !== 'CANCELLED');
      const past = items.filter((i) => !up.includes(i)).reverse();
      items = limit ? up.slice(0, limit) : up.concat(past.slice(0, 15));
      el.innerHTML = items.length ? items.map(cardHtml).join('') : '<div class="empty">No upcoming appointments.</div>';
      $$('.appt-card', el).forEach((c) => c.onclick = () => openManage(c.dataset.c, c.dataset.k));
      renderChrome();
    } catch (e) { el.innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; }
  }
  function cardHtml(i) {
    const a = i.appointment;
    return '<div class="appt-card ' + a.direction + ' ' + a.status + '" data-c="' + esc(a.conf_no) + '" data-k="' + esc(i.token) + '" role="button" tabindex="0">' +
      '<div><div class="when">' + esc(fmtD(a.local_date)) + ' · ' + fmtT(a.local_time) + '</div><div class="sub">' + DIRNAME[a.direction] + ' · PO/BOL ' + esc(a.ref_no) + ' · ' + esc(a.carrier_name) + '</div></div>' +
      '<div class="right"><span class="st st-' + a.status + '">' + STATUS[a.status] + '</span><div class="hint" style="margin-top:4px">' + esc(a.conf_no) + '</div></div></div>';
  }
  function vMine() {
    app().innerHTML = '<div class="page-head"><div><h1>My appointments</h1><p>Appointments booked on this device.</p></div><button class="btn btn-ghost" type="button" id="findOther">Find another</button></div><div id="mineList"><div class="skel" style="height:70px"></div></div>';
    $('#findOther').onclick = () => go('find');
    loadMine($('#mineList'));
  }
  function vFind() {
    app().innerHTML = '<div class="page-head"><div><h1>Find an appointment</h1><p>Use the confirmation number from your email.</p></div></div>' +
      '<form class="card" id="fFind" style="max-width:520px"><div class="card-body">' +
      '<div class="field"><label>Confirmation number</label><input class="input big" name="c" autocapitalize="characters" autocomplete="off" placeholder="LW…" required></div>' +
      '<div class="field"><label>Email it was booked with</label><input class="input" name="e" type="email" autocomplete="email" autocapitalize="off" required></div>' +
      '<div id="findErr"></div><button class="btn btn-red btn-block" type="submit">Find appointment</button></div></form>';
    $('#fFind').onsubmit = async (ev) => {
      ev.preventDefault();
      const c = $('[name=c]').value.trim().toUpperCase(), e = $('[name=e]').value.trim();
      busy(true, 'Looking it up…');
      try {
        const r = await rpc('appt_get', { p_conf: c, p_key: e });
        if (!r.ok) { $('#findErr').innerHTML = '<div class="note bad" style="margin-bottom:12px">' + esc(r.message) + '</div>'; return; }
        rememberMine(r.appointment, r.token);
        S.manage = r; go('manage');
      } catch (er) { toast(er.message, true); } finally { busy(false); }
    };
  }
  async function openManage(c, k) {
    busy(true, 'Loading…');
    try {
      const r = await rpc('appt_get', { p_conf: c, p_key: k });
      if (!r.ok) { toast(r.message, true); return go('find'); }
      rememberMine(r.appointment, r.token);
      if (r.appointment.site_id) await useSite(r.appointment.site_id);
      S.manage = r; go('manage');
    } catch (e) { toast(e.message, true); } finally { busy(false); }
  }
  function vManage() {
    const M = S.manage;
    if (!M) return go('find');
    const a = M.appointment;
    app().innerHTML = '<div class="page-head"><div><h1>Appointment ' + esc(a.conf_no) + '</h1><p><span class="st st-' + a.status + '">' + STATUS[a.status] + '</span></p></div></div>' +
      '<div class="card"><div class="card-body"><div class="when" style="font-family:var(--head);font-size:24px;font-weight:600">' + DIRNAME[a.direction] + ' · ' + esc(fmtD(a.local_date, true)) + ' at ' + fmtT(a.local_time) + '</div>' +
      apptDetailsHtml(a) +
      (M.can_change ? '<div class="btn-row" style="margin-top:18px"><button class="btn btn-red" type="button" id="mRes">Reschedule</button><button class="btn btn-ghost" type="button" id="mCan" style="color:#9E0E26">Cancel appointment</button></div>'
        : (a.status === 'BOOKED' ? '<div class="note warn" style="margin-top:16px">This appointment is too close to change online. Please call the office.</div>' : '')) +
      (a.status !== 'CANCELLED' ? '<div class="btn-row" style="margin-top:10px"><button class="btn btn-ghost" type="button" id="mIcs">Add to calendar</button><a class="btn btn-ghost" href="' + mapsUrl() + '" target="_blank" rel="noopener">Directions</a><button class="btn btn-ghost" type="button" id="mNot">Get notifications</button></div>' : '') +
      (a.status !== 'CANCELLED' ? '<div style="margin-top:16px">' + entryPhoto() + mapEmbed(220) + '</div>' : '') +
      '</div></div>';
    const rs = $('#mRes'); if (rs) rs.onclick = () => startBook(a.direction, { c: a.conf_no, k: M.token });
    const cn = $('#mCan'); if (cn) cn.onclick = () => confirmCancel(a, M.token);
    const ic = $('#mIcs'); if (ic) ic.onclick = () => downloadIcs(a);
    const nt = $('#mNot'); if (nt) nt.onclick = () => enablePush('carrier', a.conf_no, M.token);
  }
  function confirmCancel(a, token) {
    const m = modal('Just need a different time?', '<p>You can move <b>' + esc(a.conf_no) + '</b> (' + esc(fmtD(a.local_date)) + ' at ' + fmtT(a.local_time) + ') to another day or time. You keep the same confirmation number and don\'t have to enter anything again.</p>',
      '<button class="btn btn-ghost" type="button" id="cNo" style="color:#9E0E26">No, cancel it</button><button class="btn btn-red" type="button" id="cMove">Pick a new time</button>');
    $('#cMove', m.el).onclick = () => { m.close(); if (window.lwhTrack) window.lwhTrack('cancel_to_move'); startBook(a.direction, { c: a.conf_no, k: token }); };
    $('#cNo', m.el).onclick = () => cancelFinal(a, token);
  }
  function cancelFinal(a, token) {
    const m = modal('Cancel appointment?', '<p>Cancel <b>' + esc(a.conf_no) + '</b> on ' + esc(fmtD(a.local_date)) + ' at ' + fmtT(a.local_time) + '?</p>' +
      '<div class="field" style="margin-top:12px"><label>Reason (optional)</label><input class="input" id="cReason" maxlength="200" placeholder="Load not ready, truck issue…"></div>',
    '<button class="btn btn-ghost" type="button" id="cKeep">Keep it</button><button class="btn btn-red" type="button" id="cGo">Yes, cancel</button>');
    $('#cKeep', m.el).onclick = m.close;
    $('#cGo', m.el).onclick = async () => {
      busy(true, 'Cancelling…');
      try {
        const r = await rpc('appt_cancel', { p_conf: a.conf_no, p_key: token, p_reason: $('#cReason').value });
        if (!r.ok) { toast(r.message, true); return; }
        m.close(); toast('Appointment cancelled. A confirmation email is on its way.');
        S.manage = { appointment: r.appointment, token, can_change: false }; vManage();
      } catch (e) { toast(e.message, true); } finally { busy(false); }
    };
  }
  async function doReschedule() {
    const b = S.book;
    busy(true, 'Moving your appointment…');
    try {
      const r = await rpc('appt_reschedule', { p_conf: b.resched.c, p_key: b.resched.k, p_start: b.slot.start });
      if (!r.ok) {
        const was = b.slot.start; b.days = []; b.slot = null;
        await vBook();
        const box = document.createElement('div'); box.style.marginBottom = '14px'; $('.page-head').after(box);
        refusal(box, r, { dir: b.dir, after: was, conf: b.resched.c, use: (n) => { b.slot = n; b.date = n.date; box.remove(); renderDays(); renderSlots(); } });
        return;
      }
      rememberMine(r.appointment, r.token);
      S.lastBooked = { appointment: r.appointment, token: r.token, resched: true };
      S.book = null; go('done');
    } catch (e) { toast(e.message, true); } finally { busy(false); }
  }

  // ---------- push notifications ----------
  function b64ToU8(s) { const p = '='.repeat((4 - (s.length % 4)) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }
  async function enablePush(kind, k1, k2) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      modal('Notifications', isIOS && !standalone()
        ? '<p>On iPhone, notifications work once the app is on your Home Screen.</p><ol style="margin:12px 0 0 20px;line-height:1.8"><li>Tap the <b>Share</b> button in Safari</li><li>Tap <b>Add to Home Screen</b></li><li>Open the app from your Home Screen and tap <b>Get notifications</b> again</li></ol><p class="ios-hint">You\'ll still get every update by email either way.</p>'
        : '<p>This browser does not support notifications. You\'ll still get every update by email.</p>');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('Notifications are blocked. You can turn them on in your browser settings.', true); return; }
      busy(true, 'Turning on notifications…');
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(S.cfg.vapid_public) });
      const r = await rpc('appt_push_sub', { p_kind: kind, p_key1: k1, p_key2: k2, p_sub: sub.toJSON(), p_ua: navigator.userAgent });
      if (!r.ok) throw new Error(r.message);
      LS.set('push_on_' + kind, true);
      fetch(SB + '/functions/v1/appt-push', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + KEY }, body: JSON.stringify({ action: 'test', endpoint: sub.endpoint }) }).catch(() => {});
      toast(kind === 'team' ? 'Notifications on for new bookings, changes and late arrivals.' : 'Notifications on. We\'ll alert you about reminders, door assignment and changes.');
    } catch (e) { toast(e.message || 'Could not turn on notifications.', true); } finally { busy(false); }
  }
  async function disablePush(kind) {
    try {
      const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
      if (sub) { await rpc('appt_push_unsub', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
      LS.del('push_on_' + kind); toast('Notifications turned off on this device.');
    } catch (e) { toast('Could not turn off notifications.', true); }
  }

  // =====================================================================
  //  LWH TEAM
  // =====================================================================
  function vLogin() {
    app().innerHTML = '<div class="login-wrap"><div class="login-card" style="max-width:420px;margin:20px auto"><div class="card-body" style="padding:26px">' +
      '<h1 style="font-family:var(--head)">LWH Team</h1><p class="sub" style="color:var(--ink-2);margin-bottom:16px">Sign in to the dock board.</p>' +
      '<form id="fLogin"><div class="field"><label>Name</label><input class="input" name="n" autocomplete="username" value="' + esc(LS.get('team_last', '')) + '" required></div>' +
      '<div class="field"><label>PIN</label><input class="input pin" name="p" type="password" inputmode="numeric" autocomplete="current-password" maxlength="8" required></div>' +
      '<div id="lErr"></div><button class="btn btn-red btn-block" type="submit">Sign in</button></form>' +
      '<div class="login-foot" style="margin-top:14px;text-align:center"><button class="how" type="button" id="backCarrier" style="background:none;border:0;color:var(--muted);text-decoration:underline;cursor:pointer">Back to carrier booking</button></div></div></div></div>';
    $('#backCarrier').onclick = () => go('home');
    const n = $('[name=n]'); (n.value ? $('[name=p]') : n).focus();
    $('#fLogin').onsubmit = async (e) => {
      e.preventDefault();
      busy(true, 'Signing in…');
      try {
        const r = await rpc('appt_admin_login', { p_name: n.value.trim(), p_pin: $('[name=p]').value });
        if (!r.ok) { $('#lErr').innerHTML = '<div class="note bad" style="margin-bottom:12px">' + esc(r.message) + '</div>'; return; }
        Object.assign(S.team, { token: r.token, name: r.name, role: r.role });
        LS.set('team_token', r.token); LS.set('team_name', r.name); LS.set('team_role', r.role); LS.set('team_last', r.name); if (window.lwhTrack) window.lwhTrack('team_sign_in');
        go(S.afterLogin || 'board'); S.afterLogin = null;
      } catch (er) { toast(er.message, true); } finally { busy(false); }
    };
  }
  async function teamLogout() {
    if (PQ.list.length && !confirm(PQ.list.length + ' photo' + (PQ.list.length === 1 ? ' has' : 's have') + ' not uploaded yet. They stay on this phone and finish after the next team sign in here.\n\nSign out anyway?')) return;
    try { await rpc('appt_admin_logout', { p_token: S.team.token }); } catch (e) { /* ignore */ }
    S.team.token = null; LS.del('team_token'); LS.del('team_name'); LS.del('team_role'); LS.del('team_shared');
    go('home');
  }
  const SITE_ARG = ['appt_admin_board', 'appt_admin_save_settings', 'appt_admin_send_wms'];
  const SITE_IN_P = ['appt_admin_book', 'appt_admin_block_add'];
  async function trpc(fn, args) {
    args = Object.assign({}, args);
    if (SITE_ARG.includes(fn) && args.p_site == null) args.p_site = teamSite();
    if (SITE_IN_P.includes(fn)) args.p = Object.assign({ site_id: teamSite() }, args.p);
    const r = await rpc(fn, Object.assign({ p_token: S.team.token }, args));
    if (r && r.error === 'not_allowed' && SITE_ARG.includes(fn) && teamSite() !== 1 && /location/.test(r.message || '')) { S.team.site = 1; LS.set('team_site', 1); }
    if (r && r.error === 'signed_out') { S.team.token = null; LS.del('team_token'); toast('Please sign in again.', true); go('login'); throw new Error('signed_out'); }
    return r;
  }
  // v2.12.0 — admin: everything. scheduler (ArcBest): see the board and Dock TV; book, move and cancel. viewer: look, check trucks in.
  const canEdit = () => S.team.role === 'admin';
  const isSched = () => teamMode() && S.team.role === 'scheduler';
  const canBook = () => canEdit() || isSched();
  // real trucking company (entered by LWH at check-in) vs. the name on the booking (often a broker)
  const carrierOf = (a) => a.actual_carrier || a.carrier_name;
  const carrierLong = (a) => a.actual_carrier && a.actual_carrier.toLowerCase() !== String(a.carrier_name || '').toLowerCase() ? a.actual_carrier + ' (booked by ' + a.carrier_name + ')' : a.carrier_name;
  const telLink = (p) => p ? '<a href="tel:' + esc(p.replace(/[^\d+]/g, '')) + '">' + esc(p) + '</a>' : '';

  function weekStart(d) { const x = pd(d); x.setDate(x.getDate() - x.getDay()); return ds(x); }
  async function vBoard() {
    if (!S.team.date) S.team.date = ctNow().date;
    if (S.team.focus == null) S.team.focus = LS.get('board_focus', '');   // v2.1.0 — remembered per phone/PC
    const d = S.team.date;
    app().innerHTML = '<div class="board-ctrl bctl"><button class="btn btn-ghost btn-sm sq" type="button" id="bPrev" aria-label="Previous day">‹</button><div class="date-lbl"><h1 id="bLbl">' + esc(fmtD(d, true)) + '</h1></div>' +
      '<button class="btn btn-ghost btn-sm sq" type="button" id="bNext" aria-label="Next day">›</button><button class="btn btn-ghost btn-sm" type="button" id="bToday">Today</button>' +
      '<input class="input" type="date" id="bDate" aria-label="Go to a date" value="' + d + '">' +
      '<span class="gap"></span><details class="menu" id="bMenu"><summary class="btn btn-ghost btn-sm">Print and email ▾</summary><div class="menu-list">' +
      '<button type="button" id="bPrint">Print dock sheet</button><button type="button" id="bCheckin">Print check-in sheets</button><button type="button" id="bStage">Print load summary</button><button type="button" id="bWms">Email WMS list</button>' +
      '<label class="switch"><input type="checkbox" id="bCan" ' + (S.team.showCancelled ? 'checked' : '') + '> Show cancelled</label></div></details>' +
      (canBook() ? '<button class="btn btn-red btn-sm" type="button" id="bBook">Book a load</button>' : '') + '</div>' +
      '<button type="button" class="glance-btn" id="bGlance"></button>' +
      '<section class="glance" aria-label="Day at a glance"><div class="gl-top"><div class="week" id="week"></div><div class="tiles" id="tiles"></div></div><div id="doors"></div></section>' +
      '<section class="units" id="units" aria-label="Units to stage" hidden></section><section class="sched" aria-label="Schedule"><div class="sched-top"><div class="ftabs" id="ftabs"></div><button type="button" class="link-btn" id="bPast"></button></div><div id="lanes"><div class="skel" style="height:300px"></div></div></section>';
    document.body.classList.toggle('gl-open', !!S.team.glance);
    $('#bGlance').onclick = () => { S.team.glance = !S.team.glance; document.body.classList.toggle('gl-open', S.team.glance); renderBoard(); };
    $('#bPast').onclick = () => { S.team.showPast = !S.team.showPast; renderBoard(); };
    const menu = $('#bMenu');
    $$('button', menu).forEach((x) => x.addEventListener('click', () => { menu.open = false; }));
    const move = (n) => { S.team.date = addDays(S.team.date, n); vBoard(); };
    $('#bPrev').onclick = () => move(-1); $('#bNext').onclick = () => move(1);
    $('#bToday').onclick = () => { S.team.date = ctNow().date; vBoard(); };
    $('#bDate').onchange = (e) => { if (e.target.value) { S.team.date = e.target.value; vBoard(); } };
    $('#bCan').onchange = (e) => { S.team.showCancelled = e.target.checked; renderBoard(); };
    const bb = $('#bBook'); if (bb) bb.onclick = () => teamBookModal({ date: S.team.date });
    $('#bWms').onclick = () => wmsModal(S.team.date);
    $('#bCheckin').onclick = () => printCheckinSheet(S.team.date, ((S.team.data && S.team.data.appointments) || []).filter((a) => a.local_date === S.team.date));
    $('#bStage').onclick = () => printLoadSummary(S.team.date, ((S.team.data && S.team.data.appointments) || []).filter((a) => a.local_date === S.team.date && !['CANCELLED', 'NO_SHOW'].includes(a.status)));
    $('#bPrint').onclick = () => printDockSheet(S.team.date, ((S.team.data && S.team.data.appointments) || []).filter((a) => a.local_date === S.team.date));
    await refreshBoard();
    S.team.timer = setInterval(() => { if (document.visibilityState === 'visible' && !$('#modalHost').innerHTML) refreshBoard(true); }, 30000);
  }
  document.addEventListener('click', (e) => { const m = $('#bMenu'); if (m && m.open && !m.contains(e.target)) m.open = false; });
  async function refreshBoard(quiet) {
    const ws = weekStart(S.team.date);
    try {
      const r = await trpc('appt_admin_board', { p_from: ws, p_to: addDays(ws, 6) });
      if (!r.ok) { toast(r.message, true); return; }
      S.team.data = r; S.team.role = r.me.level || r.me.role; if (LS.get('team_role', '') !== S.team.role) { LS.set('team_role', S.team.role); renderChrome(); if (S.view === 'board' && !$('#modalHost').innerHTML) { vBoard(); return; } }
      if (LS.get('team_shared', null) !== !!r.me.shared) { LS.set('team_shared', !!r.me.shared); renderChrome(); }   // shared logins (ArcBest) don't get Who's Booking
      setTeamLinks(r.settings && r.settings.team_links); setTeamSites(r.sites, r.site_id);
      renderBoard();
    } catch (e) { if (!quiet && e.message !== 'signed_out') $('#lanes').innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; }
  }
  function renderBoard() {
    const R = S.team.data, d = S.team.date, ws = weekStart(d), today = ctNow().date;
    if (!R || !$('#lanes')) return;
    const st = R.settings, iv = st.interval_min;
    const all = R.appointments;
    // week strip
    $('#week').innerHTML = [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const dd = addDays(ws, i), live = all.filter((a) => a.local_date === dd && a.status !== 'CANCELLED');
      const ni = live.filter((a) => a.direction === 'IN').length, no = live.length - ni;
      return '<button type="button" data-d="' + dd + '" class="' + (dd === d ? 'on ' : '') + (dd === today ? 'today' : '') + '"><div class="wd">' + DOW[i] + '</div><div class="wn">' + pd(dd).getDate() + '</div>' +
        '<div class="wc"><span>' + ni + ' in<i>, </i></span><span>' + no + ' out</span></div></button>';
    }).join('');
    $$('#week button').forEach((b) => b.onclick = () => { S.team.date = b.dataset.d; S.team.showDone = false; $('#bLbl').textContent = fmtD(S.team.date, true); $('#bDate').value = S.team.date; renderBoard(); });

    const day = all.filter((a) => a.local_date === d);
    const live = day.filter((a) => a.status !== 'CANCELLED');
    const cnt = (f) => live.filter(f).length;
    const now = ctNow();
    const nLate = live.filter((a) => isLate(a, d, now)).length, onSite = cnt((a) => a.status === 'ARRIVED' || a.status === 'AT_DOOR'), wait = cnt((a) => a.status === 'ARRIVED');
    const dirTile = (dir, max) => tile(DIRNAME[dir], cnt((a) => a.direction === dir) + (max ? '<small> / ' + max + '</small>' : ''), cnt((a) => a.direction === dir && a.status === 'DONE') + ' done', S.team.focus === dir ? 'focus-on' : '', dir);
    $('#tiles').innerHTML = dirTile('IN', st.daily_max_in) + dirTile('OUT', st.daily_max_out) +
      tile('On site', onSite, cnt((a) => a.status === 'AT_DOOR') + ' at door, ' + wait + ' waiting') +
      tile('Late', nLate, cnt((a) => a.status === 'NO_SHOW') + ' no-show, ' + day.filter((a) => a.status === 'CANCELLED').length + ' cancelled', nLate ? 'alert' : '');
    $('.bctl').classList.toggle('is-today', d === today);

    // v2.1.0 — Both / Inbound / Outbound tabs (tiles do the same). One direction = one wide column, bigger cards for phones.
    const focus = S.team.focus || '';
    const tot = (dir) => live.filter((a) => a.direction === dir).length, left = (dir) => live.filter((a) => a.direction === dir && a.status !== 'DONE' && a.status !== 'NO_SHOW').length;
    $('#ftabs').innerHTML = [['', 'Both'], ['IN', '↓ Inbound'], ['OUT', '↑ Outbound']].map(([k, l]) =>
      '<button type="button" data-f="' + k + '" class="' + (k || 'both') + (focus === k ? ' on' : '') + '" aria-pressed="' + (focus === k) + '">' + l + (k ? ' <span class="ft-n">' + left(k) + ' left of ' + tot(k) + '</span>' : '') + '</button>').join('');
    $$('#ftabs [data-f], #tiles [data-f]').forEach((b) => b.onclick = () => setFocus(b.dataset.f));
    $('#doors').innerHTML = doorsHtml(R, ws, today, focus);
    $$('#doors [data-id]').forEach((b) => b.onclick = () => apptModal(Number(b.dataset.id)));
    renderUnits(live, focus);
    const du = $('#doors .doors'), open = !!S.team.glance;
    $('#bGlance').innerHTML = '<span><b>' + onSite + '</b> on site</span>' + (nLate ? '<span class="late">' + nLate + ' late</span>' : '') + (du ? '<span><b>' + du.dataset.used + '</b> of ' + du.dataset.all + ' doors in use</span>' : '') + '<i aria-hidden="true">' + (open ? '▴' : '▾') + '</i>';
    $('#bGlance').setAttribute('aria-expanded', String(open));

    const h = st.hours.find((x) => x.dow === pd(d).getDay());
    const blocks = R.blocks.filter((b) => b.date === d);
    const shown = S.team.showCancelled ? day : live;
    const times = (h && h.is_open) ? daySlots(st, h) : [];
    const brks = (st.breaks || []).map((b) => ({ s: toMin(b.start), e: toMin(b.end), label: b.label || 'Break' }));
    // appointments outside the grid (old interval / forced / weekend) still get a row
    shown.filter((a) => !focus || a.direction === focus).forEach((a) => { const m = toMin(a.local_time); if (!times.some((t) => m >= t && m < t + iv)) times.push(m); });
    times.sort((x, y) => x - y);
    if (!times.length) {
      $('#bPast').hidden = true;
      $('#lanes').innerHTML = '<div class="empty">The dock is closed this day.' + (canEdit() ? ' Change hours in Settings, or book with an override.' : '') + '</div>' + blockListHtml(blocks);
      return;
    }
    const nowRow = d === now.date ? times.filter((t) => t <= now.min).pop() : null;
    const past = (m) => d < now.date || (nowRow != null && m < nowRow);
    const blocked = (dir, m) => blocks.find((b) => (b.direction === 'ALL' || b.direction === dir) && (!b.start || (m < toMin(b.end) && m + iv > toMin(b.start))));
    const dirs = focus ? [focus] : ['IN', 'OUT'];
    const at = (dir, m) => shown.filter((a) => a.direction === dir && toMin(a.local_time) >= m && toMin(a.local_time) < m + iv);
    let nPast = 0;
    const cell = (dir, m) => {
      const here = at(dir, m), blk = blocked(dir, m), cap = dir === 'IN' ? st.cap_in : st.cap_out;
      const free = cap - here.filter((a) => a.status !== 'CANCELLED').length;
      return '<div class="cell' + (blk ? ' blocked' : '') + (here.length ? '' : ' none') + '">' + (blk ? '<div class="blk">' + 'Blocked' + (blk.reason ? ': ' + esc(blk.reason) : '') + '</div>' : '') +
        here.map((a) => bkHtml(a, d, now, m)).join('') +
        (!blk && free > 0 && canBook() ? '<button type="button" class="open-slot" data-dir="' + dir + '" data-t="' + fromMin(m) + '"><span class="ph-only">' + fmtT(fromMin(m)) + (dirs.length > 1 ? ' ' + DIRNAME[dir].toLowerCase() : '') + ' </span>Open' + (free > 1 ? ' (' + free + ')' : '') + '</button>' : '') + '</div>';
    };
    const row = (r) => {
      const t = fmtT(fromMin(r.brk ? r.brk.s : r.m)).replace(' ', '&nbsp;');
      if (r.brk) return '<div class="lr brk-lr"><div class="tm brk">' + t + '</div><div class="cell brk-row">' + esc(r.brk.label) + ' · ' + fmtT(fromMin(r.brk.s)) + ' – ' + fmtT(fromMin(r.brk.e)) + '</div></div>';
      const p = past(r.m), empty = p && !dirs.some((x) => at(x, r.m).length || blocked(x, r.m));
      if (empty) nPast++;
      return '<div class="lr' + (p ? ' past' : '') + (empty ? ' empty-past' : '') + (r.m === nowRow ? ' now' : '') + '"><div class="tm">' + t + (r.m === nowRow ? '<small>Now</small>' : '') + '</div>' + dirs.map((x) => cell(x, r.m)).join('') + '</div>';
    };
    const body = rowsWithBreaks(times, brks, h).map(row).join('');
    const inView = live.filter((a) => !focus || a.direction === focus), nDone = inView.filter((a) => a.status === 'DONE').length, nLeft = inView.filter((a) => a.status !== 'DONE' && a.status !== 'NO_SHOW').length;
    $('#lanes').innerHTML = '<div class="lanes' + (focus ? ' one' : '') + (S.team.showPast ? ' show-past' : '') + (S.team.showDone ? ' show-done' : '') + (S.team.showOpen ? ' show-open' : '') + '">' +
      '<div class="lr lhead"><div class="lh">Time</div>' + dirs.map((x) => '<div class="lh ' + x.toLowerCase() + '">' + (x === 'IN' ? '↓ ' : '↑ ') + DIRNAME[x] + '</div>').join('') + '</div>' +
      (nLeft ? '' : '<div class="ph-only none-left">' + (inView.length ? 'Every load is finished.' : 'No loads booked.') + '</div>') + body +
      '<div class="ph-links ph-only">' + (nDone ? '<button type="button" class="link-btn" id="bDone">' + (S.team.showDone ? 'Hide' : 'Show') + ' ' + nDone + ' finished load' + (nDone === 1 ? '' : 's') + '</button>' : '') +
        (canBook() && d >= today ? '<button type="button" class="link-btn" id="bOpen">' + (S.team.showOpen ? 'Hide' : 'Show') + ' open times</button>' : '') + '</div></div>' + blockListHtml(blocks);
    $('#bPast').hidden = !nPast;
    $('#bPast').textContent = (S.team.showPast ? 'Hide ' : 'Show ') + nPast + ' past open time' + (nPast === 1 ? '' : 's');
    const bd = $('#bDone'); if (bd) bd.onclick = () => { S.team.showDone = !S.team.showDone; renderBoard(); };
    const bo = $('#bOpen'); if (bo) bo.onclick = () => { S.team.showOpen = !S.team.showOpen; renderBoard(); };
    $$('#lanes .bk').forEach((b) => b.onclick = () => apptModal(Number(b.dataset.id)));
    $$('#lanes [data-q]').forEach((b) => b.onclick = () => quickCheckIn(Number(b.dataset.q)));
    $$('#lanes .open-slot').forEach((b) => b.onclick = () => teamBookModal({ date: d, dir: b.dataset.dir, t: b.dataset.t }));
    $$('#lanes [data-unblock]').forEach((b) => b.onclick = () => delBlock(Number(b.dataset.unblock)));
  }
  function setFocus(k) {
    S.team.focus = k || ''; LS.set('board_focus', S.team.focus); if (window.lwhTrack) window.lwhTrack('board_focus_' + (k || 'both').toLowerCase());
    renderBoard();
    // jump to the current time so the next truck is on screen
    const n = $('#lanes .lr.now') || $('#ftabs');
    if (n && !isPhone()) { const y = n.getBoundingClientRect().top + window.scrollY - 110; window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); }
  }
  // "Doors": every dock door once, with the load at it (carrier, appt time, PO/load #). Tap a door to open the load.
  // v3.0.0 — a door used for both inbound and outbound is one door, not two.
  function doorsHtml(R, ws, today, focus) {
    if (today < ws || today > addDays(ws, 6)) return '';   // only when the week on screen includes today
    const st = R.settings;
    const split = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
    const list = [...new Set((focus !== 'OUT' ? split(st.doors_in) : []).concat(focus !== 'IN' ? split(st.doors_out) : []))].sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
    if (!list.length) return '';
    const occ = R.appointments.filter((a) => a.status === 'AT_DOOR' && a.door && a.local_date <= today);
    const used = list.filter((x) => occ.some((a) => String(a.door) === x)).length;
    const chip = (door) => {
      const here = occ.filter((a) => String(a.door) === door).sort((x, y) => (x.local_date + x.local_time).localeCompare(y.local_date + y.local_time));
      if (!here.length) return '<div class="dr free"><div class="dn">' + esc(door) + '</div><div class="dt">Open</div></div>';
      const a = here[0], stale = a.local_date < today;
      return '<button type="button" class="dr occ' + (stale ? ' stale' : '') + '" data-id="' + a.id + '" title="' + esc(DIRNAME[a.direction] + ' · ' + carrierOf(a) + ' · ' + a.ref_no + (a.trailer_no ? ' · trailer ' + a.trailer_no : '')) + '">' +
        '<div class="dn">' + esc(door) + (here.length > 1 ? ' <small>+' + (here.length - 1) + '</small>' : '') + '</div>' +
        '<div class="dt">' + (a.direction === 'IN' ? '↓ ' : '↑ ') + esc(carrierOf(a)) + '</div>' +
        '<div class="dl">' + (stale ? 'Since ' + esc(MON[pd(a.local_date).getMonth()] + ' ' + pd(a.local_date).getDate()) : fmtT(a.local_time)) + ' · ' + esc(a.ref_no) + '</div></button>';
    };
    return '<div class="doors" data-used="' + used + '" data-all="' + list.length + '"><div class="dr-h"><b>Doors</b><span>' + used + ' of ' + list.length + ' in use</span></div><div class="dr-grid">' + list.map(chip).join('') + '</div></div>' +
      (occ.some((a) => a.local_date < today) ? '<div class="hint dr-note">A door showing an earlier date still has a load marked <b>At door</b>. Open it and mark it Done.</div>' : '');
  }
  // slot grid for a day: a break splits the day and the grid restarts when it ends (matches appt_day_slots in Supabase)
  function daySlots(st, h) {
    const iv = st.interval_min, br = (st.breaks || []).map((b) => [toMin(b.start), toMin(b.end)]), out = [];
    let t = toMin(h.open), n = 0;
    const close = toMin(h.close);
    while (t + iv <= close && n++ < 300) {
      const b = br.find((x) => t < x[1] && t + iv > x[0] && x[1] > t);
      if (b) { t = b[1]; continue; }
      out.push(t); t += iv;
    }
    return out;
  }
  function rowsWithBreaks(times, brks, h) {
    const rows = times.map((m) => ({ m }));
    if (h && h.is_open) brks.filter((b) => b.s >= toMin(h.open) && b.s < toMin(h.close)).forEach((b) => rows.push({ m: b.s - 0.5, brk: b }));
    return rows.sort((a, b) => a.m - b.m);
  }
  function tile(k, v, h, cls, focusDir) {
    const tag = focusDir ? 'button' : 'div';
    return '<' + tag + (focusDir ? ' type="button" data-f="' + focusDir + '" title="Show only ' + esc(k.toLowerCase()) + '"' : '') + ' class="tile ' + (cls || '') + '"><div class="k">' + esc(k) + (focusDir ? ' <span class="tile-go">›</span>' : '') + '</div><div class="v">' + v + '</div><div class="h">' + esc(h) + '</div></' + tag + '>';
  }
  function blockListHtml(blocks) {
    if (!blocks.length) return '';
    return '<div class="card" style="margin-top:16px"><div class="card-head"><h2>Blocked time this day</h2></div><div class="card-body flush">' + blocks.map((b) =>
      '<div class="list-row"><div class="grow"><div class="t">' + (b.start ? fmtT(b.start) + ' – ' + fmtT(b.end) : 'All day') + ' · ' + (b.direction === 'ALL' ? 'Both' : DIRNAME[b.direction]) + '</div><div class="s">' + esc(b.reason || '') + ' · by ' + esc(b.created_by || '') + '</div></div>' +
      (canEdit() ? '<button class="btn btn-ghost btn-sm" type="button" data-unblock="' + b.id + '">Remove</button>' : '') + '</div>').join('') + '</div></div>';
  }
  const isLate = (a, d, now) => a.status === 'BOOKED' && d === now.date && now.min > toMin(a.local_time) + 30;
  function bkHtml(a, d, now, m) {   // m = the row's time, so a load at an odd time also shows its own
    const late = isLate(a, d, now), q = quickBtn(a, d, now), odd = toMin(a.local_time) !== m;
    return '<div class="load' + (q ? ' q' : '') + ' l-' + a.status + '"><button type="button" class="bk ' + a.direction + ' ' + a.status + (late ? ' late' : '') + '" data-id="' + a.id + '">' +
      '<span class="bt">' + fmtT(a.local_time) + '<i>' + (a.direction === 'IN' ? '↓ In' : '↑ Out') + '</i></span>' +
      '<span class="bi"><span class="c">' + esc(carrierOf(a)) + '</span><span class="r">' + esc(a.ref_no) + ' · ' + esc(a.trailer_type) + (odd ? '<span class="pc-only"> · ' + fmtT(a.local_time) + '</span>' : '') + ordLine(a) + '</span>' +
      (a.ship && a.ship.length ? '<span class="ship-line">' + esc(shipTxt(a.ship)) + '</span>' : '') + ordFlags(a) + '</span>' +
      '<span class="m">' + photoBadge(a) + (a.door ? '<span class="door">Door ' + esc(a.door) + '</span>' : '') +
      '<span class="st st-' + (late ? 'LATE' : a.status) + '">' + (late ? 'Late' : (a.status === 'DONE' ? '✓ ' : '') + STATUS[a.status]) + '</span></span></button>' + q + '</div>';
  }
  // v2.4.0 — outbound loads: where the order goes and how many units, from ArcBest's open-orders list
  // v3.3.0 — units to stage: the day's outbound loads that are not at a door yet, added up by unit (from ArcBest's open-orders list),
  // so the people pulling don't have to open each appointment. Units at a door are listed apart; done, cancelled and no-show loads drop off.
  // California-only units are never added together with regular ones.
  function unitTotals(list) {
    const by = {}, missing = [];
    list.slice().sort((x, y) => x.local_time.localeCompare(y.local_time)).forEach((a) => {
      const lines = (a.order && a.order.found && a.order.lines) || [];
      if (!lines.length) { missing.push(a); return; }
      lines.forEach((l) => {
        const ca = /california/i.test(l.ship_to || ''), q = Number(l.qty) || 0, k = (l.item || l.model) + (ca ? '|ca' : '');
        const u = by[k] || (by[k] = { item: l.item || '', model: l.model || l.item || '', ca, qty: 0, loads: [] });
        u.qty += q;
        const x = u.loads.find((z) => z.a.id === a.id); if (x) x.qty += q; else u.loads.push({ a, qty: q });
      });
    });
    const rows = Object.values(by);   // in the order they are needed: earliest appointment first
    return { rows, missing, units: rows.reduce((t, u) => t + u.qty, 0) };
  }
  const nUnits = (n) => n + ' unit' + (n === 1 ? '' : 's'), nLoads = (n) => n + ' load' + (n === 1 ? '' : 's');
  function unitsOf(live) {
    const out = live.filter((a) => a.direction === 'OUT');
    const todo = out.filter((a) => a.status === 'BOOKED' || a.status === 'ARRIVED'), door = out.filter((a) => a.status === 'AT_DOOR');
    return { todo, door, T: unitTotals(todo), D: unitTotals(door) };
  }
  function renderUnits(live, focus) {
    const el = $('#units'), { todo, door, T, D } = unitsOf(live);
    el.hidden = focus === 'IN' || !(todo.length || door.length);
    if (el.hidden) { el.innerHTML = ''; return; }
    const open = LS.get('units_open', false);
    const table = (X) => '<div class="u-list">' + X.rows.map((u) => '<div class="u-row"><div class="u-q">' + esc(u.qty) + '</div><div class="u-m"><b>' + esc(u.model) + '</b>' + (u.ca ? ' <span class="u-ca">CA only</span>' : '') + '<span>' + esc(u.item) + '</span></div>' +
      '<div class="u-l">' + u.loads.map((x) => '<button type="button" data-id="' + x.a.id + '">' + (u.loads.length > 1 ? '<b>' + esc(x.qty) + '</b> for ' : '') + fmtT(x.a.local_time) + ' · ' + esc(x.a.ref_no) + '</button>').join('') + '</div></div>').join('') + '</div>' +
      (X.missing.length ? '<div class="u-miss"><b>No unit info for ' + nLoads(X.missing.length) + ', check the BOL:</b> ' + X.missing.map((a) => '<button type="button" data-id="' + a.id + '">' + fmtT(a.local_time) + ' · ' + esc(a.ref_no) + '</button>').join('') + '</div>' : '');
    el.innerHTML = '<button type="button" class="u-bar" aria-expanded="' + open + '"><b>Units to stage</b><span>' + (todo.length ? nUnits(T.units) + ' on ' + nLoads(todo.length) : 'None left') + (T.missing.length ? ' (' + T.missing.length + ' with no unit info)' : '') + '</span><i aria-hidden="true">' + (open ? '▴' : '▾') + '</i></button>' +
      (open ? '<div class="u-body">' + (todo.length ? table(T) : '') + (door.length ? '<div class="u-h">At a door now: ' + nUnits(D.units) + ' on ' + nLoads(door.length) + '</div>' + table(D) : '') +
        (todo.length ? '<div class="u-foot"><button type="button" class="btn btn-ghost btn-sm" id="uPrint">Print this list</button></div>' : '') + '</div>' : '');
    $('.u-bar', el).onclick = () => { LS.set('units_open', !open); if (!open && window.lwhTrack) window.lwhTrack('units_to_stage'); renderUnits(live, focus); };
    $$('[data-id]', el).forEach((b) => b.onclick = () => apptModal(Number(b.dataset.id)));
    const pr = $('#uPrint'); if (pr) pr.onclick = () => printUnits(S.team.date, todo);
  }
  function printUnits(d, todo) {
    const T = unitTotals(todo), at = siteInfo();
    const printed = esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Units to stage ' + d + '</title><style>' +
      '@page{size:letter portrait;margin:0.4in}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.ban{display:flex;justify-content:space-between;align-items:flex-end;background:#16181B;color:#fff;padding:9px 12px}.t1{font-size:11px}.t2{font-size:24px;font-weight:bold}.r{text-align:right}.t3{font-size:16px;font-weight:bold}.m2{font-size:11px}' +
      'table{width:100%;border-collapse:collapse;margin-top:8px}thead{display:table-header-group}tr{break-inside:avoid}th{text-align:left;font-size:12px;padding:6px 8px;border-bottom:2px solid #16181B}td{border-bottom:1px solid #888;padding:9px 8px;font-size:14px;vertical-align:top}' +
      '.q{font-size:24px;font-weight:bold;width:60px;text-align:center}.s{font-size:12px;color:#333}.ld{font-size:12.5px;white-space:nowrap;line-height:1.5}.box{display:inline-block;width:20px;height:20px;border:2px solid #111}.ck{width:60px;text-align:center}.ca{background:#16181B;color:#fff;font-size:10px;font-weight:bold;padding:1px 5px}' +
      '.miss{margin-top:12px;border:2px solid #16181B;padding:8px 10px;font-size:13px}.bar{background:#16181B;padding:10px;text-align:center}.bar button{font-size:15px;padding:8px 18px;margin:0 6px;cursor:pointer}' +
      '@media print{.bar{display:none}}@media screen{body{background:#ddd}.pg{background:#fff;width:8.5in;min-height:11in;margin:14px auto;padding:0.4in}}</style></head><body><div class="bar"><button onclick="window.print()">Print</button><button onclick="window.close()">Close</button></div>' +
      '<section class="pg"><div class="ban"><div><div class="t1">' + esc(joinDot('Logistics Warehouse · ArcBest', at.street)) + '</div><div class="t2">↑ Units to stage</div></div><div class="r"><div class="t3">' + esc(fmtD(d, true)) + '</div><div class="m2">' + nUnits(T.units) + ' on ' + nLoads(todo.length) + ' · Printed ' + printed + '</div></div></div>' +
      '<table><thead><tr><th style="text-align:center">Qty</th><th>Unit</th><th>For</th><th class="ck">Staged</th></tr></thead><tbody>' +
      T.rows.map((u) => '<tr><td class="q">' + esc(u.qty) + '</td><td><b>' + esc(u.model) + '</b>' + (u.ca ? ' <span class="ca">CA ONLY</span>' : '') + '<div class="s">' + esc(u.item) + '</div></td><td class="ld">' + u.loads.map((x) => '<div><b>' + esc(x.qty) + '</b> for ' + fmtT(x.a.local_time) + ' · ' + esc(x.a.ref_no) + '</div>').join('') + '</td><td class="ck"><span class="box"></span></td></tr>').join('') + '</tbody></table>' +
      (T.missing.length ? '<div class="miss"><b>No unit info, check the BOL:</b> ' + T.missing.map((a) => fmtT(a.local_time) + ' · ' + esc(a.ref_no)).join(', ') + '</div>' : '') +
      '</section><script>setTimeout(function(){window.print()},400)<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to print the list.', true); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  const OPEN_ST = ['BOOKED', 'ARRIVED', 'AT_DOOR'];
  function ordLine(a) {
    const o = a.direction === 'OUT' && a.order;
    return o && o.found ? '<span class="ord-line"> · ' + esc([o.city, o.state].filter(Boolean).join(', ')) + ' · ' + esc(o.units) + ' unit' + (Number(o.units) === 1 ? '' : 's') + '</span>' : '';
  }
  function ordFlags(a) {
    const o = a.direction === 'OUT' && a.order;
    if (!o) return '';
    if (!o.found) return OPEN_ST.includes(a.status) ? '<span class="ord-flag miss" title="This order # is not on ArcBest\'s open-orders list">Not on open orders</span>' : '';
    return o.ca ? '<span class="ord-flag ca" title="California-only units on this load">CA units</span>' : '';
  }
  function ordDetailHtml(o) {
    if (!o) return '';
    if (!o.found) return '<div class="note warn">Not on ArcBest\'s open-orders list. Check the BOL, or upload the latest list in the CFMoto app.</div>';
    return '<div class="ord-box"><div class="ord-to"><b>' + esc(o.dealer || '') + '</b><br>' + esc(o.address || '') + '<br>' + esc([o.city, o.state].filter(Boolean).join(', ')) + ' ' + esc(o.zip || '') + '</div>' +
      (o.comments ? '<div class="hint" style="margin-top:4px">' + esc(o.comments) + '</div>' : '') +
      (o.ca ? '<div class="note warn" style="margin-top:8px;padding:6px 10px">California-only units on this load.</div>' : '') +
      '<table class="ord-tbl"><tr><th>Item #</th><th>Model</th><th>Ship to</th><th class="r">Qty</th></tr>' +
      (o.lines || []).map((l) => '<tr><td>' + esc(l.item) + '</td><td>' + esc(l.model) + '</td><td>' + esc(l.ship_to) + '</td><td class="r"><b>' + esc(l.qty) + '</b></td></tr>').join('') +
      '<tr class="tot"><td colspan="3">' + (o.load_id ? 'Load ID ' + esc(o.load_id) : '') + '</td><td class="r"><b>' + esc(o.units) + '</b></td></tr></table></div>';
  }
  // v2.0.0 — check in / assign a door straight from the board (today and earlier only), no need to open the load
  function quickBtn(a, d, now) {
    if (isSched()) return '';   // the dock team checks trucks in
    if (d > now.date) return '';
    if (a.status === 'BOOKED' || a.status === 'NO_SHOW') return '<button type="button" class="bk-quick" data-q="' + a.id + '">Check in</button>';
    if (a.status === 'ARRIVED') return '<button type="button" class="bk-quick door-q" data-q="' + a.id + '">Assign door</button>';
    return '';
  }
  function quickCheckIn(id) {
    const a = findAppt(id);
    if (!a) return;
    const st = S.team.data ? S.team.data.settings : null;
    const doors = st ? String(a.direction === 'IN' ? st.doors_in : st.doors_out).split(',').map((x) => x.trim()).filter(Boolean) : [];
    const checked = a.status === 'ARRIVED';
    const m = modal((checked ? 'Assign door' : 'Check in') + ' · ' + DIRNAME[a.direction],
      '<div style="font-weight:700;font-size:16px">' + esc(carrierOf(a)) + '</div><div class="hint" style="margin:2px 0 12px">PO/BOL ' + esc(a.ref_no) + ' · ' + fmtT(a.local_time) + ' · ' + esc(a.conf_no) + '</div>' +
      '<div class="field"><label>Trailer #</label><input class="input" id="qTrl" autocomplete="off" autocorrect="off" spellcheck="false" value="' + esc(a.trailer_no || '') + '" autocapitalize="characters"></div>' +
      '<div class="lbl-sm">Tap the dock door</div><div class="q-doors">' +
        (doors.length ? doors.map((x) => '<button type="button" class="q-door" data-door="' + esc(x) + '">' + esc(x) + '</button>').join('') : '<div class="hint">No doors set up in Settings.</div>') + '</div>' +
      (checked ? '' : '<button type="button" class="btn btn-ghost btn-block" id="qOnly" style="margin-top:12px">Check in only — no door yet</button>') +
      '<div class="hint" style="margin-top:10px">Picking a door marks the load <b>At door</b>. If the carrier turned on notifications, they get the door number too.</div>',
      '<button class="btn btn-ghost" type="button" id="qOpen">Open full load</button><button class="btn btn-ghost" type="button" id="qX">Cancel</button>');
    $('#qTrl', m.el).addEventListener('input', (e) => retype(e.target, upper));
    $('#qX', m.el).onclick = () => m.close();
    $('#qOpen', m.el).onclick = () => { m.close(); apptModal(a.id); };
    const save = async (p, label) => {
      busy(true, 'Saving…');
      try {
        const r = await trpc('appt_admin_update', { p_id: a.id, p: Object.assign({ trailer_no: $('#qTrl', m.el).value }, p) });
        if (!r.ok) { toast(r.message, true); return; }
        m.close(); toast(label); if (window.lwhTrack) window.lwhTrack('quick_checkin'); await refreshCurrent(true);
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
    $$('.q-door', m.el).forEach((b) => b.onclick = () => save({ status: 'AT_DOOR', door: b.dataset.door }, carrierOf(a) + ' checked in · Door ' + b.dataset.door + '.'));
    const only = $('#qOnly', m.el); if (only) only.onclick = () => save({ status: 'ARRIVED' }, carrierOf(a) + ' checked in.');
  }

  function findAppt(id) { return (S.team.data && S.team.data.appointments.find((a) => a.id === id)) || (S.team.cal && S.team.cal.appointments.find((a) => a.id === id)) || (S.team.search || []).find((a) => a.id === id); }
  const refreshCurrent = (q) => (S.view === 'calendar' ? loadCal() : S.view === 'shipments' ? loadShipments() : refreshBoard(q));
  function doorOptions(dir, cur) {
    const st = S.team.data ? S.team.data.settings : null;
    const list = st ? String(dir === 'IN' ? st.doors_in : st.doors_out).split(',').map((x) => x.trim()).filter(Boolean) : [];
    return '<option value="">—</option>' + list.map((x) => '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + (cur && !list.includes(cur) ? '<option selected>' + esc(cur) + '</option>' : '');
  }
  async function apptModal(id) {
    const a = findAppt(id);
    if (!a) return;
    const ed = canEdit();   // admin: reschedule / cancel / no-show. Every team user: details, check-in, door, status through Done.
    const m = modal(a.conf_no + ' · ' + DIRNAME[a.direction],
      '<div style="font-family:var(--head);font-size:22px;font-weight:600">' + esc(fmtD(a.local_date, true)) + ' · ' + fmtT(a.local_time) + '</div>' +
      '<div style="margin:6px 0 10px"><span class="st st-' + a.status + '">' + STATUS[a.status] + '</span> <span class="hint">Booked by ' + esc(a.booked_by === 'carrier' ? 'carrier online' : a.booked_by) + (a.reschedule_count ? ' · moved ' + a.reschedule_count + '×' : '') + '</span></div>' +
      (canUndo(a) ? '<button type="button" class="undo-bar" id="mUndo"><span><b>' + (a.status === 'AT_DOOR' ? (a.door ? 'At door ' + esc(a.door) : 'At a door') : 'Checked in') + '</b> Wrong load or wrong door?</span><i>Fix it</i></button>' : '') +
      photoSectionHtml(a, ed) +
      '<dl class="kv"><dt>PO / BOL</dt><dd><b>' + esc(a.ref_no) + '</b></dd><dt>Booked as</dt><dd>' + esc(a.carrier_name) + (a.scac ? ' (' + esc(a.scac) + ')' : '') + '</dd><dt>Trailer</dt><dd>' + esc(a.trailer_type) + '</dd>' +
      '<dt>Contact</dt><dd>' + esc(a.contact_name) + (a.phone ? ' · ' + telLink(a.phone) : '') + '</dd>' + (a.email ? '<dt>Email</dt><dd><a href="mailto:' + esc(a.email) + '">' + esc(a.email) + '</a></dd>' : '') +
      (a.ship && a.ship.length ? '<dt>ArcBest shipment</dt><dd>' + a.ship.map((s) => '<b>' + esc(s.origin) + '</b> · ' + esc(s.model) + ' × ' + esc(s.qty) + (s.ext_ref ? ' <span class="hint">(trailer ' + esc(s.ext_ref) + ')</span>' : '')).join('<br>') + '</dd>'
        : a.direction === 'OUT' ? '' : '<dt>ArcBest shipment</dt><dd class="hint">No shipment info uploaded for this PO/BOL yet</dd>') +
      (a.direction === 'OUT' && a.order ? '<dt>Open order</dt><dd>' + ordDetailHtml(a.order) + '</dd>' : '') +
      (a.notes ? '<dt>Carrier notes</dt><dd>' + esc(a.notes) + '</dd>' : '') + (a.cancel_reason && a.status === 'CANCELLED' ? '<dt>Cancel reason</dt><dd>' + esc(a.cancel_reason) + '</dd>' : '') +
      (a.arrived_at ? '<dt>Checked in</dt><dd>' + esc(fmtStamp(a.arrived_at)) + '</dd>' : '') + (a.done_at ? '<dt>Done</dt><dd>' + esc(fmtStamp(a.done_at)) + '</dd>' : '') + '</dl>' +
      '<div class="lbl-sm" style="margin-top:14px">Driver check-in</div>' +
      // v3.4.0 — must-capture boxes first (trucking company, then trailer / seal, then door); driver name and phone are optional
      '<div class="field"><label for="mAct">Trucking company <span class="req-note">needed before Done</span></label><input class="input" id="mAct" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" value="' + esc(a.actual_carrier || '') + '" placeholder="Name on the truck">' +
      (a.carrier_name ? '<button class="btn btn-ghost same-btn" type="button" id="mSame"' + (a.actual_carrier ? ' hidden' : '') + '><span>Same as booking: <b>' + esc(a.carrier_name) + '</b></span></button>' : '') + '</div>' +
      '<div class="row-2 keep2"><div class="field"><label for="mTrl">Trailer #</label><input class="input" id="mTrl" autocomplete="off" autocorrect="off" spellcheck="false" value="' + esc(a.trailer_no) + '" autocapitalize="characters"></div>' +
      '<div class="field"><label for="mSeal">Seal #</label><input class="input" id="mSeal"' + (ed ? '' : ' disabled') + ' autocomplete="off" autocorrect="off" spellcheck="false" value="' + esc(a.seal_no || '') + '" autocapitalize="characters"></div></div>' +
      '<div class="field"><label for="mDoor">Dock door</label><select class="input" id="mDoor"' + (isSched() ? ' disabled' : '') + '>' + doorOptions(a.direction, a.door) + '</select></div>' +
      '<div class="row-2 keep2"><div class="field"><label for="mDrv">Driver name</label><input class="input" id="mDrv" autocomplete="off" autocorrect="off" spellcheck="false" value="' + esc(a.driver_name || '') + '" autocapitalize="words" placeholder="Optional"></div>' +
      '<div class="field"><label for="mDph">Driver phone</label><input class="input" id="mDph" type="tel" inputmode="tel" autocomplete="off" value="' + esc(a.driver_phone || '') + '" placeholder="Optional"></div></div>' +
      '<div class="field"><label>Team notes (not shown to carrier)</label><textarea class="input" id="mNotes" rows="2">' + esc(a.team_notes || '') + '</textarea></div>' +
      (isSched() ? '<div class="status-btns" style="margin-top:14px">' + (a.status === 'BOOKED' ? '<button class="btn btn-black" type="button" id="mMove2">Move to a different time</button><button class="btn btn-ghost" data-s="CANCELLED" type="button" style="color:#9E0E26">✕ Cancel load</button>'
        : a.status === 'CANCELLED' ? '' : '<div class="hint">This load is already with the dock team. To change it, call ' + linkPhones(siteInfo(a.site_id).phone) + '.</div>') :
      '<div class="lbl-sm" style="margin-top:14px">Update status</div><div class="status-btns">' +
      (a.status === 'BOOKED' || a.status === 'NO_SHOW' ? '<button class="btn btn-black" data-s="ARRIVED" type="button">Checked in</button>' : '') +
      (['BOOKED', 'ARRIVED', 'NO_SHOW'].includes(a.status) ? '<button class="btn btn-red" data-s="AT_DOOR" type="button">At door</button>' : '') +
      (['ARRIVED', 'AT_DOOR'].includes(a.status) ? '<button class="btn btn-green" data-s="DONE" type="button">Done</button>' : '') +
      (ed && a.status === 'BOOKED' ? '<button class="btn btn-ghost" data-s="NO_SHOW" type="button">No-show</button>' : '') +
      (ed && !['BOOKED', 'CANCELLED', 'ARRIVED', 'AT_DOOR'].includes(a.status) ? '<button class="btn btn-ghost" data-s="BOOKED" type="button">Back to booked</button>' : '') +
      (ed && a.status !== 'CANCELLED' && a.status !== 'DONE' ? '<button class="btn btn-ghost" data-s="CANCELLED" type="button" style="color:#9E0E26">✕ Cancel load</button>' : '')) + '</div>' +
      '<div style="margin-top:16px"><button class="btn btn-ghost btn-sm" type="button" id="mHist">Show history &amp; emails</button><div id="histBox" class="hist"></div></div>',
    '<button class="btn btn-ghost" type="button" id="mClose">Close</button>' + (a.direction === 'OUT' ? '<button class="btn btn-ghost" type="button" id="mStage">Print staging sheet</button>' : '') + '<button class="btn btn-ghost" type="button" id="mEdit">Edit details</button>' +
      (ed ? '<button class="btn btn-ghost" type="button" id="mMove">Reschedule</button>' : '') + '<button class="btn btn-black" type="button" id="mSave">Save</button>', true);
    $('#mClose', m.el).onclick = $('.modal-x', m.el).onclick = () => { if (!ph.leaveOk()) return; m.close(); if (ph.waiting() && S.view === 'board') renderBoard(); };
    const un = $('#mUndo', m.el); if (un) un.onclick = () => { m.close(); undoModal(a); };
    const stg = $('#mStage', m.el); if (stg) stg.onclick = () => printStagingSheets(a.local_date, [a]);
    $('#mDph').addEventListener('input', (e) => retype(e.target, fmtPhone));
    $('#mTrl').addEventListener('input', (e) => retype(e.target, upper));
    const ph = wirePhotos(a, m, ed);
    // Trucking company is the one must-have: everything else still saves without it, but a load can't be marked Done (v3.4.0)
    const act = $('#mAct'), same = $('#mSame', m.el);
    const actChanged = () => { if (same) same.hidden = !!act.value.trim(); if (act.value.trim()) act.classList.remove('need'); };
    act.addEventListener('input', actChanged);
    if (same) same.onclick = () => { act.value = a.carrier_name; act.dispatchEvent(new Event('input', { bubbles: true })); };
    const save = async (extra) => {
      const p = Object.assign({ door: $('#mDoor').value, team_notes: $('#mNotes').value, trailer_no: $('#mTrl').value,
        actual_carrier: $('#mAct').value, driver_name: $('#mDrv').value, driver_phone: $('#mDph').value }, ed ? { seal_no: $('#mSeal').value } : {}, extra || {});
      if (!p.actual_carrier.trim() && (p.status === 'DONE' || (!p.status && a.status === 'DONE' && a.actual_carrier))) {
        toast('Enter the trucking company before this load can be Done.', true);
        act.classList.add('need'); act.scrollIntoView({ block: 'center' }); act.focus({ preventScroll: true }); return;
      }
      if (p.status === 'DONE') {
        const miss = ph.missing();
        if (miss && miss.length && !confirm('No photo yet of:\n\n' + miss.map((k) => '•  ' + kindName(k, a.direction)).join('\n') + '\n\nTap Cancel to go back and take ' + (miss.length === 1 ? 'it' : 'them') + ', or OK to mark this load done anyway.')) return;
      }
      if (!ph.leaveOk()) return;
      if (p.status === 'AT_DOOR' && !p.door) { toast('Pick a dock door first.', true); $('#mDoor').focus(); return; }
      if (p.status === 'CANCELLED') {
        const ans = await teamCancelAsk(a);
        if (ans === 'move') { teamMoveModal(a); return; }
        if (ans === null) { apptModal(a.id); return; }
        p.reason = ans.reason;
      }
      busy(true, 'Saving…');
      try {
        const r = await trpc('appt_admin_update', { p_id: a.id, p });
        if (!r.ok) { toast(r.message, true); return; }
        const w = ph.waiting(); m.close(); toast((p.status ? 'Marked ' + STATUS[p.status].toLowerCase() + '.' : 'Saved.') + (w ? ' ' + w + ' photo' + (w === 1 ? ' is' : 's are') + ' still uploading.' : '')); await refreshCurrent(true);
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
    $$('.status-btns [data-s]', m.el).forEach((b) => b.onclick = () => save({ status: b.dataset.s }));
    $('#mSave', m.el).onclick = () => save();
    const mv2 = $('#mMove2', m.el); if (mv2) mv2.onclick = () => { m.close(); teamMoveModal(a); };
    $('#mEdit', m.el).onclick = () => { m.close(); editDetailsModal(a); };
    if (ed) $('#mMove', m.el).onclick = () => { m.close(); teamMoveModal(a); };
    const FIELD = { ref_no: 'PO/BOL', carrier_name: 'Booked as', trailer_type: 'Trailer type', scac: 'SCAC', contact_name: 'Contact', phone: 'Phone', email: 'Email', notes: 'Carrier notes', actual_carrier: 'Trucking co.', driver_name: 'Driver', driver_phone: 'Driver phone', seal_no: 'Seal #' };
    $('#mHist', m.el).onclick = async () => {
      const r = await trpc('appt_admin_history', { p_id: a.id });
      $('#histBox').innerHTML = (r.items || []).map((h) => '<div><b>' + esc(h.action) + '</b> by ' + esc(h.actor) + ' <span class="w">' + esc(fmtStamp(h.at)) + '</span>' +
          (h.action === 'edited' && h.detail ? Object.keys(h.detail).map((k) => '<br><span class="w">' + esc(FIELD[k] || k) + ': “' + esc(h.detail[k].from || '') + '” → “' + esc(h.detail[k].to || '') + '”</span>').join('') : '') + '</div>').join('') +
        (r.emails || []).map((e) => '<div>✉ ' + esc(e.kind) + ' → ' + esc(e.to) + ' <span class="w">' + (e.sent_at ? 'sent ' + esc(fmtStamp(e.sent_at)) : e.error ? 'error: ' + esc(e.error) : 'queued') + '</span></div>').join('');
    };
  }
  // correct what the carrier/broker typed: PO/SO, carrier, contact, trailer type. Quiet: no email to the carrier; logged in history.
  // v4.0.0 — wrong load checked in: take it off the door, undo it, or hand the whole check-in to the right load (appt_admin_undo)
  const canUndo = (a) => !isSched() && ['ARRIVED', 'AT_DOOR'].includes(a.status);
  function undoModal(a) {
    const near = ((S.team.data && S.team.data.appointments) || []).filter((x) => x.id !== a.id && ['BOOKED', 'NO_SHOW'].includes(x.status) && x.local_date <= ctNow().date && x.local_date >= addDays(ctNow().date, -2))
      .sort((x, y) => (x.direction === a.direction ? 0 : 1) - (y.direction === a.direction ? 0 : 1) || y.local_date.localeCompare(x.local_date) || x.local_time.localeCompare(y.local_time));
    const opt = (v, t, d, on) => '<label class="un-opt"><input type="radio" name="un" value="' + v + '"' + (on ? ' checked' : '') + '><span><b>' + t + '</b>' + d + '</span></label>';
    const m = modal('Fix a check-in', '<div class="un-now"><b>' + esc(a.ref_no) + '</b> ' + esc(carrierOf(a)) + ' · ' + (a.status === 'AT_DOOR' ? 'at door ' + esc(a.door || '—') : 'checked in') + (a.trailer_no ? ' · trailer ' + esc(a.trailer_no) : '') + '</div>' +
      (near.length ? opt('move', 'This truck is here for a different load', 'Moves the door, trucking company, trailer, seal, driver and arrival time to the right load.', true) +
        '<div class="un-pick" id="unPick"><input class="input" id="unQ" type="search" autocomplete="off" placeholder="Find by PO, order # or carrier" aria-label="Find the right load"><div class="un-list" id="unList"></div></div>' : '') +
      (a.status === 'AT_DOOR' ? opt('door', 'Right load, wrong door', 'Takes it off door ' + esc(a.door || '—') + '. It stays checked in, waiting for a door.', !near.length) : '') +
      opt('booked', 'Undo the check-in', 'Puts the load back to Booked and clears the door, trucking company, seal, driver and times.', !near.length && a.status !== 'AT_DOOR') +
      (a.trailer_no ? '<label class="un-trl" id="unTrl"><input type="checkbox" id="unClr" checked> <span>Trailer ' + esc(a.trailer_no) + ' goes with the truck</span></label>' : '') +
      (a.photos ? '<div class="note warn" style="margin-top:12px"><b>' + a.photos + ' photo' + (a.photos === 1 ? ' was' : 's were') + ' taken under this PO.</b> Photos can\'t move because the PO is printed on them. Retake them on the right load, then delete these.</div>' : ''),
      '<button class="btn btn-ghost" type="button" id="unX">Never mind</button><button class="btn btn-red" type="button" id="unGo">Fix it</button>');
    let to = null;
    const mode = () => ($('[name=un]:checked', m.el) || {}).value;
    const list = () => {
      const l = $('#unList', m.el); if (!l) return;
      const q = $('#unQ', m.el).value.trim().toLowerCase(), rows = near.filter((x) => !q || (x.ref_no + ' ' + carrierOf(x) + ' ' + x.conf_no + ' ' + (x.trailer_no || '')).toLowerCase().includes(q));
      l.innerHTML = rows.slice(0, 30).map((x) => '<button type="button" data-to="' + x.id + '" class="' + (x.id === to ? 'on' : '') + '"><b>' + fmtT(x.local_time) + '</b><span>' + esc(x.ref_no) + '<small>' + (x.direction === 'IN' ? '↓ ' : '↑ ') + esc(carrierOf(x)) + (x.local_date !== ctNow().date ? ' · ' + esc(fmtD(x.local_date)) : '') + '</small></span></button>').join('') || '<div class="hint">No open load matches.</div>';
      $$('button', l).forEach((b) => b.onclick = () => { to = Number(b.dataset.to); list(); sync(); });
    };
    const sync = () => {
      const k = mode(), g = $('#unGo', m.el), p = $('#unPick', m.el), t = $('#unTrl', m.el);
      if (p) p.hidden = k !== 'move'; if (t) t.hidden = k === 'door';
      g.disabled = k === 'move' && !to; g.textContent = k === 'move' ? 'Move check-in' : k === 'door' ? 'Take off door' : 'Undo check-in';
    };
    $$('[name=un]', m.el).forEach((r) => r.onchange = sync);
    const q = $('#unQ', m.el); if (q) q.addEventListener('input', list);
    list(); sync();
    $('#unX', m.el).onclick = () => m.close();
    $('#unGo', m.el).onclick = async () => {
      const k = mode(), clr = $('#unClr', m.el);
      busy(true, 'Saving…');
      try {
        const r = await trpc('appt_admin_undo', { p_id: a.id, p_mode: k, p_to: k === 'move' ? to : null, p_clear_trailer: clr ? clr.checked : true });
        if (!r.ok) { toast(r.message, true); return; }
        const x = k === 'move' && findAppt(to);
        m.close(); toast(k === 'move' ? 'Check-in moved to ' + (x ? x.ref_no : 'the right load') + '.' : k === 'door' ? 'Off the door. Still checked in.' : 'Check-in undone. The load is back to Booked.');
        if (window.lwhTrack) window.lwhTrack('undo_' + k);
        await refreshCurrent(true);
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }

  function editDetailsModal(a) {
    const f = (k, label, attrs) => '<div class="field"><label>' + label + '</label><input class="input" id="ed_' + k + '" value="' + esc(a[k] || '') + '" ' + (attrs || '') + '></div>';
    const m = modal('Edit details · ' + a.conf_no,
      '<p class="hint" style="margin-bottom:12px">Fix bad info from the booking. The carrier is not emailed; every change is kept in the history.</p>' +
      '<div class="row-2">' + f('ref_no', 'PO / SO / BOL *', 'autocapitalize="characters"') +
      '<div class="field"><label>Trailer type *</label><select class="input" id="ed_trailer_type">' + TRAILERS.concat(TRAILERS.includes(a.trailer_type) ? [] : [a.trailer_type]).map((t) => '<option' + (t === a.trailer_type ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select></div></div>' +
      '<div class="row-2">' + f('carrier_name', 'Booked as (carrier / broker) *') + f('scac', 'SCAC / MC', 'autocapitalize="characters"') + '</div>' +
      f('actual_carrier', 'Actual trucking company') +
      '<div class="row-2">' + f('contact_name', 'Contact') + f('phone', 'Contact phone', 'type="tel"') + '</div>' +
      f('email', 'Carrier email (gets reminders and changes)', 'type="email" autocapitalize="off"') +
      '<div class="field"><label>Carrier notes</label><textarea class="input" id="ed_notes" rows="2">' + esc(a.notes || '') + '</textarea></div>',
    '<button class="btn btn-ghost" type="button" id="edX">Cancel</button><button class="btn btn-black" type="button" id="edGo">Save changes</button>', true);
    ['ref_no', 'scac'].forEach((k) => $('#ed_' + k).addEventListener('input', (e) => retype(e.target, upper)));
    $('#ed_phone').addEventListener('input', (e) => retype(e.target, fmtPhone));
    const back = () => { m.close(); if (findAppt(a.id)) apptModal(a.id); };
    $('#edX', m.el).onclick = back;
    $('#edGo', m.el).onclick = async () => {
      const p = {};
      ['ref_no', 'trailer_type', 'carrier_name', 'scac', 'actual_carrier', 'contact_name', 'phone', 'email', 'notes'].forEach((k) => {
        const v = $('#ed_' + k).value.trim();
        if (v !== String(a[k] || '').trim()) p[k] = v;
      });
      if (!Object.keys(p).length) { back(); return; }
      if (p.ref_no === '' || p.carrier_name === '') { toast('PO/BOL and carrier cannot be blank.', true); return; }
      if (p.actual_carrier === '' && a.status === 'DONE') { toast('A Done load needs its trucking company.', true); return; }
      busy(true, 'Saving…');
      try {
        const r = await trpc('appt_admin_update', { p_id: a.id, p });
        if (!r.ok) { toast(r.message, true); return; }
        m.close(); toast('Details updated.'); await refreshCurrent(true);
        if (findAppt(a.id)) apptModal(a.id);
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }

  // v2.10.0 — team cancel: offer a move first. Resolves 'move', null (keep it) or { reason }
  function teamCancelAsk(a) {
    return new Promise((done) => {
      const movable = a.status === 'BOOKED';
      const m = modal(movable ? 'Just need a different time?' : 'Cancel this load?',
        (movable ? '<p>Moving <b>' + esc(a.ref_no) + '</b> keeps the same confirmation number, and the carrier gets an email with the new time.</p><button class="btn btn-red btn-block" type="button" id="tcMove" style="margin:14px 0 18px">Move to a different time</button>' : '') +
        '<div class="field"><label>Or cancel it. Reason (the carrier will see this)</label><input class="input" id="tcWhy" maxlength="200" value="Cancelled by LWH"></div>',
        '<button class="btn btn-ghost" type="button" id="tcKeep">Keep it</button><button class="btn btn-ghost" type="button" id="tcGo" style="color:#9E0E26">Cancel the load</button>');
      const mv = $('#tcMove', m.el); if (mv) mv.onclick = () => done('move');
      $('#tcKeep', m.el).onclick = () => done(null);
      $('.modal-x', m.el).onclick = () => done(null);
      $('#tcGo', m.el).onclick = () => done({ reason: $('#tcWhy').value.trim() });
    });
  }

  // v2.10.0 — time picker for the team Book and Reschedule windows: starts on the next open time, times that can't be booked are
  // grayed out (Override opens full / blocked ones), and the list re-checks itself while the window sits open.
  function teamTimes(o) {   // o: { sel, note, force, dir(), date(), setDate(d), conf, want }
    const why = { full: 'FULL', blocked: 'BLOCKED', past: 'PAST', day_full: 'DAY FULL', cutoff: 'PAST CUTOFF' };
    let day = null, seq = 0, asked = 0;
    const el = () => $(o.sel), can = (s) => s.ok || ($(o.force).checked && s.why !== 'past');
    const say = (html, btnTxt, fn) => { const n = $(o.note); if (!n) return; n.innerHTML = html ? '<div class="note warn" style="margin:-4px 0 12px">' + html + (btnTxt ? '<div style="margin-top:8px"><button type="button" class="btn btn-sm btn-black">' + btnTxt + '</button></div>' : '') + '</div>' : ''; const b = $('button', n); if (b) b.onclick = fn; };
    const draw = (pick) => {
      const ok = day ? day.slots.filter(can) : [];
      el().innerHTML = (pick ? '' : '<option value="">' + (!day || !day.open ? 'Dock closed this day' : ok.length ? 'Pick a time' : 'No open times this day') + '</option>') +
        (day && day.open ? day.slots : []).map((s) => '<option value="' + esc(s.start) + '"' + (can(s) ? '' : ' disabled') + (pick === s.start ? ' selected' : '') + '>' + fmtT(s.t) + (s.ok ? '' : ' — ' + (why[s.why] || s.why)) + '</option>').join('');
    };
    const offerNext = async (msg, after) => {
      say(msg);
      const mine = seq;
      try { const n = await nextOpen(o.dir(), after, { team: true, conf: o.conf }); if (mine === seq && n) say(msg, 'Use next open time: ' + slotTxt(n), () => use(n)); } catch (e) { /* message is enough */ }
    };
    const fetchDay = async () => {
      const mine = ++seq, r = await rpc('appt_availability', { p_dir: o.dir(), p_from: o.date(), p_days: 1, p_exclude_conf: o.conf || null, p_admin_token: S.team.token, p_site: teamSite() });
      if (mine !== seq || !el()) return false;
      day = (r.days && r.days[0]) || null; asked = Date.now();
      return true;
    };
    async function load(want) {   // new date or direction
      el().innerHTML = '<option value="">Loading…</option>'; say('');
      try { if (!await fetchDay()) return; } catch (e) { el().innerHTML = '<option value="">Could not load times</option>'; say(esc(e.message)); return; }
      const ok = day && day.open ? day.slots.filter(can) : [];
      const w = want && day && day.slots.find((s) => s.start === want || s.t === want);
      const pick = w && can(w) ? w : ok.find((s) => !w || Date.parse(s.start) >= Date.parse(w.start)) || null;
      draw(pick && pick.start);
      if (!ok.length) offerNext((!day || !day.open ? 'The dock is closed ' : 'No open times left ') + esc(fmtD(o.date())) + '.', o.date() + 'T06:00:00Z');   // from that day forward
      else if (w && pick && pick !== w) say(fmtT(w.t) + ' isn\'t open any more, so this is set to ' + fmtT(pick.t) + '.');
    }
    async function use(n) { o.setDate(n.date); await load(n.start); }
    async function recheck() {   // quiet: keeps their pick; if it was taken or has passed, clears it and says so
      const cur = el().value; if (document.activeElement === el()) return;
      try { if (!await fetchDay()) return; } catch (e) { return; }
      const s = day && day.slots.find((x) => x.start === cur);
      if (cur && !(s && can(s))) { draw(null); offerNext((s ? fmtT(s.t) : 'That time') + (s && s.why === 'past' ? ' has passed.' : ' was just taken.'), cur); } else draw(cur || null);
    }
    const tick = () => { if (!el()) { clearInterval(iv); document.removeEventListener('visibilitychange', tick); return; } if (document.visibilityState === 'visible' && asked && Date.now() - asked > 55000) recheck(); };
    const iv = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    $(o.force).addEventListener('change', () => { const c = el().value, s = day && day.slots.find((x) => x.start === c); draw(s && can(s) ? c : null); if ($(o.force).checked) say(''); });
    return { load, use, val: () => el().value };
  }
  const overrideTip = (r) => (canEdit() && ['full', 'blocked', 'day_full'].includes(r.error) ? Object.assign({}, r, { message: r.message + ' Or tick Override to book it anyway.' }) : r);
  async function teamMoveModal(a) {
    const m = modal('Reschedule ' + a.conf_no, '<div class="row-2"><div class="field"><label>Date</label><input class="input" type="date" id="tvDate" value="' + a.local_date + '"></div>' +
      '<div class="field"><label>Time</label><select class="input" id="tvTime"><option value="">Loading…</option></select></div></div><div id="tvNote"></div>' +
      '<label class="switch lwh-only"><input type="checkbox" id="tvForce"> Override (allow full or blocked times)</label><p class="hint" style="margin-top:10px">The carrier gets an email with the new time.</p>',
    '<button class="btn btn-ghost" type="button" id="tvX">Close</button><button class="btn btn-red" type="button" id="tvGo">Move appointment</button>');
    const tt = teamTimes({ sel: '#tvTime', note: '#tvNote', force: '#tvForce', conf: a.conf_no, dir: () => a.direction, date: () => $('#tvDate').value, setDate: (d) => { $('#tvDate').value = d; } });
    $('#tvDate').onchange = () => tt.load(a.local_time); tt.load(a.local_time);
    $('#tvX', m.el).onclick = m.close;
    $('#tvGo', m.el).onclick = async () => {
      if (!$('#tvTime').value) { toast('Pick a time first.', true); return; }
      const was = $('#tvTime').value;
      busy(true, 'Moving…');
      try {
        const r = await trpc('appt_admin_update', { p_id: a.id, p: { start: was }, p_force: $('#tvForce').checked });
        if (!r.ok) { refusal($('#tvNote'), overrideTip(r), { dir: a.direction, after: was, conf: a.conf_no, team: true, use: tt.use }); return; }
        m.close(); toast('Moved. The carrier will get an email.'); await refreshCurrent(true);
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }
  async function teamBookModal(o) {
    if (!canBook()) { toast('View-only users cannot book.', true); return; }
    const date = o.date || S.team.date || ctNow().date, dir = o.dir || 'IN';
    const m = modal('Book for a carrier', '<div class="hint" style="margin-bottom:12px">More than one load? <button type="button" class="link-btn" id="tbMany">Book several at once</button></div>' +
      '<div class="seg" id="tbDir" style="margin-bottom:14px"><button type="button" data-d="IN" class="' + (dir === 'IN' ? 'on' : '') + '">↓ Inbound</button><button type="button" data-d="OUT" class="' + (dir === 'OUT' ? 'on' : '') + '">↑ Outbound</button></div>' +
      '<div class="row-2"><div class="field"><label for="tb_ref_no" id="tbRefL"></label><input class="input" id="tb_ref_no" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false"></div>' +
      '<div class="field"><label for="tb_carrier_name">Carrier *</label><input class="input" id="tb_carrier_name" autocapitalize="words" autocomplete="off" autocorrect="off" spellcheck="false"></div></div><div id="tbOrd"></div>' +
      '<div class="field"><label for="tb_trailer_type">Trailer type *</label><select class="input" id="tb_trailer_type"><option value="">Pick one</option>' + TRAILERS.map((t) => '<option>' + esc(t) + '</option>').join('') + '</select></div>' +
      '<div class="row-2 keep2"><div class="field"><label for="tbDate">Date</label><input class="input" type="date" id="tbDate" value="' + date + '"></div><div class="field"><label for="tbTime">Time *</label><select class="input" id="tbTime"></select></div></div><div id="tbNote"></div>' +
      '<details class="more-d"' + (isPhone() ? '' : ' open') + '><summary><b>More details</b><span>Contact, email, trucking company, notes</span></summary>' +
      '<div class="row-2"><div class="field"><label for="tb_actual_carrier">Trucking company, if booked by a broker</label><input class="input" id="tb_actual_carrier" autocapitalize="words" autocomplete="off" autocorrect="off" spellcheck="false"></div><div class="field"><label for="tb_scac">SCAC / MC</label><input class="input" id="tb_scac" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false"></div></div>' +
      '<div class="row-2"><div class="field"><label for="tb_contact_name">Contact</label><input class="input" id="tb_contact_name" autocapitalize="words" autocomplete="off" autocorrect="off" spellcheck="false"></div><div class="field"><label for="tb_phone">Phone</label><input class="input" id="tb_phone" type="tel" inputmode="tel" autocomplete="off"></div></div>' +
      '<div class="field"><label for="tb_email">Carrier email (gets the confirmation)</label><input class="input" id="tb_email" type="email" inputmode="email" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false"></div>' +
      '<div class="field"><label for="tb_team_notes">Team notes</label><input class="input" id="tb_team_notes" autocomplete="off"></div>' +
      '<label class="switch lwh-only"><input type="checkbox" id="tbForce"> Override (allow full, blocked or short-notice times)</label></details>',
    '<button class="btn btn-ghost" type="button" id="tbX">Close</button><button class="btn btn-red" type="button" id="tbGo">Book</button>', true);
    let d0 = dir;
    const tt = teamTimes({ sel: '#tbTime', note: '#tbNote', force: '#tbForce', dir: () => d0, date: () => $('#tbDate').value, setDate: (d) => { $('#tbDate').value = d; } });
    const load = () => tt.load(o.t);
    $('#tbMany').onclick = () => { const v = (k) => $('#tb_' + k).value.trim(), ref = v('ref_no'); S.batch = batchFrom(d0, $('#tbDate').value, { carrier_name: v('carrier_name'), scac: v('scac'), contact_name: v('contact_name'), phone: v('phone'), email: v('email') }, true);
      const bi = LS.get('team_batch_info', {}); Object.keys(S.batch.f).forEach((k) => { if (!S.batch.f[k]) S.batch.f[k] = bi[k] || ''; });
      if (ref) S.batch.rows = [Object.assign(newRow(), { ref: d0 === 'OUT' ? ref.replace(/\D/g, '').slice(0, 9) : ref, carrier: v('actual_carrier') }), newRow(), newRow()];
      m.close(); go('tbatch'); };
    // outbound order numbers are 9 digits, so phones show the number pad; inbound POs can have letters
    const refMode = () => { const o9 = d0 === 'OUT'; $('#tbRefL').textContent = o9 ? 'ArcBest order # *' : 'PO / BOL *'; $('#tb_ref_no').setAttribute('inputmode', o9 ? 'numeric' : 'text'); };
    m.el.dataset.dir = d0; refMode();
    $$('#tbDir button').forEach((b) => b.onclick = () => { d0 = b.dataset.d; m.el.dataset.dir = d0; refMode(); $$('#tbDir button').forEach((x) => x.classList.toggle('on', x === b)); load(); });
    $('#tbDate').onchange = load; load();
    let tbSeq = 0;
    const tbCheck = async () => {
      const box = $('#tbOrd'), v = $('#tb_ref_no').value.replace(/\D/g, '');
      if (d0 !== 'OUT' || v.length !== 9) { box.innerHTML = ''; return; }
      const seq = ++tbSeq;
      try {
        const r = await trpc('appt_admin_order', { p_ref: v });
        if (seq !== tbSeq || !r.ok || !r.valid) { if (seq === tbSeq) box.innerHTML = ''; return; }
        box.innerHTML = (r.dup ? '<div class="note bad" style="margin-bottom:8px">' + esc(r.dup_message) + '<div style="margin-top:8px"><button type="button" class="btn btn-sm btn-black" id="tbOpen">Open the existing booking</button></div></div>' : '') + ordDetailHtml(r.order);
        const ob = $('#tbOpen'); if (ob) ob.onclick = () => openTeamLoad(confIn(r.dup_message), v);
      } catch (e) { box.innerHTML = ''; }
    };
    $('#tb_ref_no').addEventListener('input', (e) => { retype(e.target, upper); tbCheck(); });
    $('#tb_scac').addEventListener('input', (e) => retype(e.target, upper));
    $$('#tbDir button').forEach((b) => b.addEventListener('click', tbCheck));
    $('#tb_phone').addEventListener('input', (e) => retype(e.target, fmtPhone));
    $('#tbX', m.el).onclick = m.close;
    $('#tbGo', m.el).onclick = async () => {
      const p = { direction: d0, start: $('#tbTime').value };
      ['ref_no', 'trailer_type', 'carrier_name', 'scac', 'actual_carrier', 'contact_name', 'phone', 'email', 'team_notes'].forEach((k) => { p[k] = $('#tb_' + k).value.trim(); });
      if (!p.start || !p.ref_no || !p.trailer_type || !p.carrier_name) { toast('Time, PO/BOL, trailer type and carrier are required.', true); return; }
      busy(true, 'Booking…');
      try {
        const r = await trpc('appt_admin_book', { p, p_force: $('#tbForce').checked });
        if (!r.ok) { refusal($('#tbNote'), overrideTip(r), { dir: d0, after: p.start, team: true, use: tt.use, open: (c) => openTeamLoad(c, p.ref_no) }); $('#tbNote').scrollIntoView({ block: 'center' }); return; }
        m.close(); toast('Booked ' + r.appointment.conf_no + (p.email ? '. Confirmation emailed.' : '.'));
        S.team.date = r.appointment.local_date; if (S.view === 'board') await refreshBoard(); else if (S.view === 'calendar') await loadCal(); else go('board');
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }

  // ---------- ArcBest shipment file upload (Reference -> origin / model / qty) ----------
  const shipTxt = (list) => (list || []).map((s) => [s.origin, s.model].filter(Boolean).join(' · ') + ' × ' + s.qty).join(', ');
  let xlsxReady = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve();
    if (!xlsxReady) xlsxReady = new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'assets/js/xlsx.full.min.js'; s.onload = ok; s.onerror = () => bad(new Error('Could not load the spreadsheet reader.')); document.head.appendChild(s); });
    return xlsxReady;
  }
  // Reads ArcBest's sheet: DATE | REF | Reference | ORIGIN | Model | Quantity (header names matched loosely)
  async function parseShipFile(file) {
    await loadXlsx();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    const norm = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9#/]+/g, ' ').trim();
    // v2.7.1 — ArcBest's open-orders list ("Orders Submitted Rolling") belongs in the CFMoto inventory app, not here
    if (grid.slice(0, 15).some((r) => r.some((x) => norm(x) === 'arcbest ref') && r.some((x) => norm(x) === 'product short code'))) {
      throw new Error('This is ArcBest\'s open-orders list (Orders Submitted Rolling). Upload it in the CFMoto Inventory app: Open Orders tab, Upload open orders. This Shipments page is for ArcBest\'s inbound shipment sheet (Date, REF, Reference, Origin, Model, Quantity).');
    }
    const hi = grid.findIndex((r) => r.some((c) => /reference|po|bol/.test(norm(c))) && r.some((c) => /model|origin|qty|quantity/.test(norm(c))));
    if (hi < 0) throw new Error('Could not find the header row (looking for Reference, Origin, Model, Quantity).');
    const H = grid[hi].map(norm);
    const col = (test) => H.findIndex(test);
    const c = {
      ref_no: col((h) => /^reference|^po|^bol|po bol|load/.test(h)),
      ext_ref: col((h) => h === 'ref' || h === 'ref #' || h === 'ref no'),
      ship_date: col((h) => /^date|ship date/.test(h)),
      origin: col((h) => /origin/.test(h)), model: col((h) => /model|item|part/.test(h)), qty: col((h) => /qty|quantity|units/.test(h)),
    };
    if (c.ref_no < 0) throw new Error('No Reference column found.');
    const toDate = (v) => { if (v instanceof Date) return ds(v); const m = String(v).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0'); return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : ''; };
    return grid.slice(hi + 1).map((r) => ({
      ref_no: String(r[c.ref_no] ?? '').trim(), ext_ref: c.ext_ref >= 0 ? String(r[c.ext_ref] ?? '').trim() : '',
      ship_date: c.ship_date >= 0 ? toDate(r[c.ship_date]) : '', origin: c.origin >= 0 ? String(r[c.origin] ?? '').trim() : '',
      model: c.model >= 0 ? String(r[c.model] ?? '').trim() : '', qty: c.qty >= 0 ? String(r[c.qty] ?? '').trim() : '',
    })).filter((x) => x.ref_no);
  }
  async function vShipments() {
    if (!S.team.shipFrom) { S.team.shipFrom = ctNow().date; S.team.shipTo = addDays(ctNow().date, 14); }
    app().innerHTML = '<div class="page-head"><div><h1>ArcBest shipments</h1><p>Upload ArcBest\'s shipment sheet. Each line is matched to a booking by its Reference (PO/BOL) number, so the dock board, calendar and WMS email show origin, model and quantity. The sheet\'s REF column is the trailer number and fills in Trailer # on bookings that don\'t have one.</p></div>' +
      (canEdit() ? '<label class="btn btn-red" style="cursor:pointer">Upload sheet<input type="file" id="shFile" accept=".xlsx,.xls,.csv" hidden></label>' : '') + '</div>' +
      '<div class="board-ctrl"><label class="lbl-sm" style="margin:0">From</label><input class="input" type="date" id="shFrom" value="' + S.team.shipFrom + '" style="width:auto;padding:7px 10px">' +
      '<label class="lbl-sm" style="margin:0">To</label><input class="input" type="date" id="shTo" value="' + S.team.shipTo + '" style="width:auto;padding:7px 10px">' +
      '<span style="flex:1"></span><label class="switch"><input type="checkbox" id="shOnly"' + (S.team.shipOnlyOpen ? ' checked' : '') + '> Only not booked yet</label></div>' +
      '<div id="shBody"><div class="skel" style="height:200px"></div></div>';
    const f = $('#shFile');
    if (f) f.onchange = async () => { const file = f.files[0]; f.value = ''; if (file) uploadShipFile(file); };
    $('#shFrom').onchange = (e) => { S.team.shipFrom = e.target.value; loadShipments(); };
    $('#shTo').onchange = (e) => { S.team.shipTo = e.target.value; loadShipments(); };
    $('#shOnly').onchange = (e) => { S.team.shipOnlyOpen = e.target.checked; renderShipments(); };
    loadShipments();
  }
  async function loadShipments() {
    try {
      const r = await trpc('appt_admin_shipments', { p_from: S.team.shipFrom, p_to: S.team.shipTo });
      if (!r.ok) { toast(r.message, true); return; }
      S.team.ship = r; renderShipments();
    } catch (e) { if (e.message !== 'signed_out') $('#shBody').innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; }
  }
  function renderShipments() {
    const R = S.team.ship; if (!R || !$('#shBody')) return;
    let list = R.shipments;
    const matched = list.filter((s) => s.appt).length;
    if (S.team.shipOnlyOpen) list = list.filter((s) => !s.appt);
    const units = R.shipments.reduce((t, s) => t + Number(s.qty || 0), 0);
    $('#shBody').innerHTML = '<div class="tiles">' + tile('Shipment lines', R.shipments.length, units + ' units') + tile('Booked', matched, 'matched to an appointment') +
      tile('Not booked yet', R.shipments.length - matched, 'no carrier appointment', 'amber') + tile('Bookings missing info', R.missing.length, 'booked, no shipment line', 'dark') + '</div>' +
      '<div class="card"><div class="card-head"><h2>Shipment lines</h2></div><div class="card-body flush" style="overflow-x:auto"><table class="tbl"><thead><tr><th>Date</th><th>Reference</th><th>Trailer #</th><th>Origin</th><th>Model</th><th>Qty</th><th>Booking</th>' + (canEdit() ? '<th></th>' : '') + '</tr></thead><tbody>' +
      (list.length ? list.map((s) => '<tr><td>' + esc(s.ship_date ? fmtD(s.ship_date) : '') + '</td><td><b>' + esc(s.ref_no) + '</b></td><td>' + esc(s.ext_ref) + '</td><td>' + esc(s.origin) + '</td><td>' + esc(s.model) + '</td><td>' + esc(s.qty) + '</td>' +
        '<td>' + (s.appt ? '<a href="#" data-appt="' + s.appt.id + '">' + esc(fmtD(s.appt.local_date)) + ' ' + fmtT(s.appt.local_time) + '</a> <span class="hint">' + esc(s.appt.carrier_name) + '</span>' : '<span class="st st-NO_SHOW">Not booked</span>') + '</td>' +
        (canEdit() ? '<td><button class="btn btn-ghost btn-sm" type="button" data-del="' + s.id + '">✕</button></td>' : '') + '</tr>').join('') : '<tr><td colspan="8" class="empty">No shipment lines in this range. Upload ArcBest\'s sheet.</td></tr>') + '</tbody></table></div></div>' +
      (R.missing.length ? '<div class="card"><div class="card-head"><h2>Booked with no shipment info</h2></div><div class="card-body flush">' + R.missing.map((a) => '<div class="list-row cal-row" data-appt="' + a.id + '"><div class="ct">' + fmtT(a.local_time) + '</div><div class="grow"><div class="t">' + esc(a.ref_no) + ' · ' + esc(a.carrier_name) + '</div><div class="s">' + esc(fmtD(a.local_date)) + ' · ' + DIRNAME[a.direction] + ' · ' + esc(a.conf_no) + ' · check the PO/BOL the carrier typed</div></div></div>').join('') + '</div></div>' : '');
    $$('#shBody [data-appt]').forEach((x) => x.onclick = async (e) => { e.preventDefault(); await openApptById(Number(x.dataset.appt)); });
    $$('#shBody [data-del]').forEach((x) => x.onclick = async () => { if (!confirm('Delete this shipment line?')) return; const r = await trpc('appt_admin_ship_del', { p_ids: [Number(x.dataset.del)] }); if (r.ok) loadShipments(); else toast(r.message, true); });
  }
  async function openApptById(id) {
    // load the appointment's day so the details window has the full record
    const s = (S.team.ship.shipments.find((x) => x.appt && x.appt.id === id) || {}).appt || S.team.ship.missing.find((x) => x.id === id);
    if (!s) return;
    const r = await trpc('appt_admin_board', { p_from: s.local_date, p_to: s.local_date });
    if (!r.ok) return;
    S.team.cal = Object.assign(S.team.cal || {}, { appointments: r.appointments, settings: r.settings, blocks: r.blocks });
    apptModal(id);
  }
  // v2.7.2 — ArcBest's open-orders list ("Orders Submitted Rolling") dropped here goes to the shared open-orders list
  // (same one the CFMoto inventory app uses). Same column rules as that app's upload.
  async function parseOrdersFile(file) {
    await loadXlsx();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const n = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const COLS = { arcbestref: 'arcbest_ref', '801numbers': 'arcbest_ref', '801number': 'arcbest_ref', '801no': 'arcbest_ref', '801ref': 'arcbest_ref', '801': 'arcbest_ref',
      loadid: 'load_id', ldnumber: 'load_id', ldnumbers: 'load_id', ldno: 'load_id', ld: 'load_id', loadnumber: 'load_id', orderno: 'order_no', ordernumber: 'order_no', customer: 'dealer', address: 'address', city: 'city', state: 'state',
      zipcode: 'zip', zip: 'zip', phone: 'phone', email: 'email', abfcomments: 'comments', comments: 'comments', productshortcode: 'item_number', item: 'item_number', qty: 'qty', quantity: 'qty',
      status: 'order_status', orderstatus: 'order_status', unitdesc: 'unit_desc', unitdescription: 'unit_desc', shippingzip: 'ship_zip', shipzip: 'ship_zip' };
    const clean = (v) => String(v ?? '').replace(/_x000D_/gi, '').replace(/\r/g, '').trim();
    // v2.13.1 — ArcBest's two groups lay the sheet out differently; one also swaps Email and Phone on many rows
    const isPhone = (v) => /^[\d\s().+-]{10,}$/.test(v || '');
    const fixContact = (o) => {
      const e = o.email || '', p = o.phone || '';
      if (!e.includes('@') && (p.includes('@') || (isPhone(e) && !isPhone(p)))) { o.email = p; o.phone = e; }
    };
    for (const name of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
      const hi = aoa.slice(0, 15).findIndex((row) => row.some((c) => COLS[n(c)] === 'arcbest_ref') && row.some((c) => n(c) === 'productshortcode'));
      if (hi < 0) continue;
      const map = aoa[hi].map((h) => COLS[n(h)] || (/deliver/.test(n(h)) ? 'delivery_no' : null));
      const rows = [], bad = [];
      aoa.slice(hi + 1).forEach((row, i) => {
        const o = {};
        map.forEach((k, j) => { if (k && !o[k]) o[k] = clean(row[j]); });
        if (!o.arcbest_ref && !o.item_number) return;
        const q = Number(o.qty);
        if (!o.arcbest_ref || !o.item_number || !(q > 0)) { bad.push(hi + i + 2); return; }
        o.arcbest_ref = o.arcbest_ref.replace(/\.0+$/, '').toUpperCase(); o.item_number = o.item_number.toUpperCase(); o.load_id = (o.load_id || '').toUpperCase(); o.qty = String(q);
        if (o.delivery_no) o.delivery_no = o.delivery_no.replace(/\.0+$/, '').toUpperCase();
        if (o.unit_desc) o.unit_desc = o.unit_desc.replace(/\s+/g, ' ');
        if (o.comments === '0') o.comments = '';
        fixContact(o);
        rows.push(o);
      });
      return { sheet: name, rows, bad };
    }
    return null;
  }
  // v2.14.0 — before anything is saved, checks what Replace would remove (orders not shipped yet that aren't in the file).
  // If it would remove any, or the check fails, Add is preselected and Replace asks again.
  async function uploadOrdersFile(file, p) {
    let ck = null;
    busy(true, 'Checking against the current list…');
    try { const r = await trpc('appt_admin_orders_check', { p_rows: p.rows }); if (r && r.ok) ck = r; else if (r && r.error === 'not_allowed') { toast(r.message, true); return; } }
    catch (e) { if (e.message === 'signed_out') return; } finally { busy(false); }
    const drops = ck ? ck.drops : [], safe = !!ck && !drops.length, s_ = (n, w) => n + ' ' + w + (Number(n) === 1 ? '' : 's');
    const warn = !ck ? '<div class="note bad" style="margin-top:12px"><b>Could not check this file against the current list.</b> Use Add unless you are sure this file has every open order.</div>'
      : drops.length ? '<div class="note bad" style="margin-top:12px"><b>Replace would remove ' + s_(drops.length, 'open order') + ' (' + s_(ck.drop_units, 'unit') + ') that ' + (drops.length === 1 ? 'has' : 'have') + ' not shipped and ' + (drops.length === 1 ? 'is' : 'are') + ' not in this file.</b> If this file is from only one ArcBest group, use Add.' +
        '<div style="max-height:150px;overflow:auto;margin-top:8px">' + drops.map((d) => '<div>' + esc(d.ref) + ' · ' + esc(d.dealer) + ' · ' + s_(d.units, 'unit') + '</div>').join('') + '</div></div>'
      : '<p class="hint" style="margin-top:8px">' + s_(ck.new, 'new line') + '. Every open order on the current list is in this file, so Replace will not remove any.</p>';
    const units = p.rows.reduce((t, r) => t + Number(r.qty), 0), loads = new Set(p.rows.map((r) => r.arcbest_ref)).size;
    const m = modal('Open-orders list: ' + file.name, '<p>This is ArcBest\'s <b>open-orders list</b>: <b>' + p.rows.length + '</b> order lines, <b>' + units + '</b> units on <b>' + loads + '</b> loads.' +
      (p.bad.length ? ' ' + p.bad.length + ' row' + (p.bad.length === 1 ? '' : 's') + ' missing a ref, item or qty will be skipped.' : '') + '</p>' +
      '<p class="hint" style="margin-top:8px">It updates the same list as the CFMoto Inventory app (Open Orders), which the outbound 801 checks, board, load window and load summary use.</p>' + warn +
      '<label class="switch" style="margin-top:12px"><input type="radio" name="omode" value="replace"' + (safe ? ' checked' : '') + '> <b>Replace</b> the list with this file (the full rolling list)</label>' +
      '<label class="switch" style="margin-top:6px"><input type="radio" name="omode" value="add"' + (safe ? '' : ' checked') + '> <b>Add</b> to the current list (a file with only new orders)</label>',
      '<button class="btn btn-ghost" type="button" id="uoX">Cancel</button><button class="btn btn-red" type="button" id="uoGo">Upload open orders</button>');
    $('#uoX', m.el).onclick = m.close;
    $('#uoGo', m.el).onclick = async () => {
      const mode = ($('input[name=omode]:checked', m.el) || {}).value || 'add';
      if (mode === 'replace' && !safe && !confirm(ck ? 'Remove ' + s_(drops.length, 'open order') + ' (' + s_(ck.drop_units, 'unit') + ') that ' + (drops.length === 1 ? 'is' : 'are') + ' not in this file?' : 'This file could not be checked. Replace the whole list anyway?')) return;
      busy(true, 'Uploading open orders…');
      try {
        const r = await trpc('appt_admin_orders_upload', { p_file: file.name, p_mode: mode, p_rows: p.rows });
        if (!r.ok) { toast(r.message, true); return; }
        m.close();
        toast('Open-orders list updated: ' + r.lines + ' lines, ' + r.units + ' units (' + r.added + ' new' + (r.removed ? ', ' + r.removed + ' removed' : '') + ').');
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }
  async function uploadShipFile(file) {
    busy(true, 'Reading ' + file.name + '…');
    let rows;
    try {
      const op = await parseOrdersFile(file);
      if (op) { busy(false); if (!op.rows.length) { toast('No order lines were found in that file.', true); return; } uploadOrdersFile(file, op); return; }
      rows = await parseShipFile(file);
    } catch (e) { toast(e.message, true); return; } finally { busy(false); }
    if (!rows.length) { toast('No shipment lines found in that file.', true); return; }
    const dates = rows.map((r) => r.ship_date).filter(Boolean).sort();
    const m = modal('Upload ' + file.name, '<p><b>' + rows.length + '</b> line' + (rows.length === 1 ? '' : 's') + (dates.length ? ' · ' + esc(fmtD(dates[0])) + (dates[dates.length - 1] !== dates[0] ? ' – ' + esc(fmtD(dates[dates.length - 1])) : '') : '') +
      '. Lines already uploaded (same Reference and Model) are updated, not duplicated.</p>' +
      '<div style="overflow-x:auto;margin-top:10px"><table class="tbl"><thead><tr><th>Date</th><th>Reference</th><th>Trailer #</th><th>Origin</th><th>Model</th><th>Qty</th></tr></thead><tbody>' +
      rows.slice(0, 8).map((r) => '<tr><td>' + esc(r.ship_date) + '</td><td><b>' + esc(r.ref_no) + '</b></td><td>' + esc(r.ext_ref) + '</td><td>' + esc(r.origin) + '</td><td>' + esc(r.model) + '</td><td>' + esc(r.qty) + '</td></tr>').join('') +
      (rows.length > 8 ? '<tr><td colspan="6" class="hint">…and ' + (rows.length - 8) + ' more</td></tr>' : '') + '</tbody></table></div>',
    '<button class="btn btn-ghost" type="button" id="upX">Cancel</button><button class="btn btn-red" type="button" id="upGo">Upload ' + rows.length + ' lines</button>', true);
    $('#upX', m.el).onclick = m.close;
    $('#upGo', m.el).onclick = async () => {
      busy(true, 'Uploading…');
      try {
        const r = await trpc('appt_admin_import_shipments', { p_rows: rows, p_file: file.name });
        if (!r.ok) { toast(r.message, true); return; }
        m.close(); toast(r.added + ' added, ' + r.updated + ' updated' + (r.skipped ? ', ' + r.skipped + ' skipped' : '') + (r.trailers ? ' · trailer # filled on ' + r.trailers + ' booking' + (r.trailers === 1 ? '' : 's') : '') + '.');
        if (dates.length) { S.team.shipFrom = dates[0] < S.team.shipFrom ? dates[0] : S.team.shipFrom; if (dates[dates.length - 1] > S.team.shipTo) S.team.shipTo = dates[dates.length - 1]; }
        vShipments();
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }

  // ---------- Dock TV: full-screen, auto-refreshing flight board for a warehouse display ----------
  const TV = { timer: null, clock: null, pager: null, page: 0, wake: null, data: null };
  function tvStop() {
    clearInterval(TV.timer); clearInterval(TV.clock); clearInterval(TV.pager); TV.timer = TV.clock = TV.pager = null;
    document.body.classList.remove('tv-mode');
    try { TV.wake && TV.wake.release(); } catch (e) { /* ignore */ } TV.wake = null;
  }
  async function tvWake() { try { if ('wakeLock' in navigator && !TV.wake) TV.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* not allowed */ } }
  function tvSite() {
    const st = TV.data && TV.data.site_id === teamSite() && TV.data.settings, i = siteInfo(teamSite(), st && { doors: st.doors_label, phone: st.dock_phone });
    return esc(joinDot(i.doors, 'Dock ' + i.phone));
  }
  function vTV() {
    document.body.classList.add('tv-mode');
    app().innerHTML = '<div class="tv">' +
      '<div class="tv-top"><div class="tv-brand"><img src="assets/img/logo.png" alt=""><div><div class="tv-t1">Logistics Warehouse · ArcBest' + (teamSites().length > 1 ? ' · ' + esc(siteName(teamSite(), teamSites())) : '') + '</div><div class="tv-t2">Dock Board</div></div></div>' +
      '<div class="tv-mid" id="tvDate"></div><div class="tv-right"><div class="tv-clock" id="tvClock"></div><div class="tv-wx" id="tvWx"></div></div>' +
      '</div>' +
      '<div class="tv-cols"><section class="tv-col in"><div class="tv-h"><span>Inbound</span><b id="tvInCnt"></b></div><div class="tv-rows" id="tvIn"></div></section>' +
      '<section class="tv-col out"><div class="tv-h"><span>Outbound</span><b id="tvOutCnt"></b></div><div class="tv-rows" id="tvOut"></div></section></div>' +
      '<div class="tv-foot"><span id="tvUpd"></span><span id="tvPage"></span><span><span id="tvSite">' + tvSite() + '</span> <button class="tv-fs" type="button" id="tvFs" title="Full screen">⛶ Full screen</button></span></div></div>';
    $('#tvFs').onclick = () => { const el = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : (el.requestFullscreen || el.webkitRequestFullscreen).call(el)).catch?.(() => {}); };
    const tick = () => {
      const n = new Date();
      $('#tvClock').textContent = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(n);
      $('#tvDate').textContent = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric' }).format(n);
      const wx = $('#wx'); if (wx) $('#tvWx').innerHTML = wx.innerHTML.replace(/<span style="color:var\(--muted\)">.*<\/span>/, '');
    };
    tick(); TV.clock = setInterval(tick, 5000);
    tvLoad(); TV.timer = setInterval(() => { tvLoad(); loadWeather(); tvWake(); }, 30000);
    TV.pager = setInterval(() => { TV.page++; tvRender(); }, 15000);
    tvWake();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.view === 'tv') { tvWake(); tvLoad(); } });
  }
  async function tvLoad() {
    const d = ctNow().date;
    try {
      const r = await trpc('appt_admin_board', { p_from: d, p_to: d });
      if (!r.ok) return;
      TV.data = r; TV.date = d; TV.updated = new Date(); tvRender();
    } catch (e) { const u = $('#tvUpd'); if (u) u.textContent = 'Connection lost — retrying…'; }
  }
  function tvStatus(a, now) {
    const t = toMin(a.local_time), inb = a.direction === 'IN';
    if (a.status === 'DONE') return ['done', inb ? 'Unloaded' : 'Loaded'];
    if (a.status === 'AT_DOOR') return ['door', 'Door ' + (a.door || '—') + ' · ' + (inb ? 'Unloading' : 'Loading')];
    if (a.status === 'ARRIVED') return ['arrived', 'Checked in'];
    if (a.status === 'NO_SHOW') return ['noshow', 'No-show'];
    if (now > t + 30) return ['late', 'Late'];
    if (now >= t - 30) return ['due', 'Due'];
    return ['sched', 'Scheduled'];
  }
  function tvRender() {
    const R = TV.data; if (!R || !$('#tvIn')) return;
    if ($('#tvSite')) $('#tvSite').innerHTML = tvSite();
    const now = ctNow().min;
    const live = R.appointments.filter((a) => a.status !== 'CANCELLED' && a.local_date === TV.date).sort((x, y) => x.local_time.localeCompare(y.local_time));
    const rowH = 58, avail = Math.max(4, Math.floor(($('#tvIn').clientHeight || 600) / rowH));
    let maxPages = 1;
    const panel = (dir, el, cnt) => {
      const list = live.filter((a) => a.direction === dir);
      const done = list.filter((a) => a.status === 'DONE').length, onsite = list.filter((a) => a.status === 'ARRIVED' || a.status === 'AT_DOOR').length;
      $(cnt).textContent = done + ' of ' + list.length + (dir === 'IN' ? ' unloaded' : ' loaded') + (onsite ? ' · ' + onsite + ' on site' : '');
      // first page starts near "now": skip loads finished more than an hour ago when they don't all fit
      // like departed flights: when the day doesn't fit, finished loads drop off (still counted above)
      let rows = list.length > avail ? list.filter((a) => a.status !== 'DONE') : list;
      const pages = Math.max(1, Math.ceil(rows.length / avail)); maxPages = Math.max(maxPages, pages);
      const pg = TV.page % pages;
      const nextId = (list.find((a) => a.status === 'BOOKED' && toMin(a.local_time) >= now - 30) || {}).id;
      $(el).innerHTML = rows.length ? rows.slice(pg * avail, pg * avail + avail).map((a) => {
        const [cls, label] = tvStatus(a, now), sh = a.ship || [];
        const load = sh.map((s) => [s.origin, s.model].filter(Boolean).join(' ') + ' × ' + s.qty).join(', ');
        return '<div class="tv-row s-' + cls + (a.id === nextId ? ' next' : '') + '"><div class="tv-time">' + fmtT(a.local_time) + '</div>' +
          '<div class="tv-main"><div class="tv-car">' + esc(carrierOf(a)) + '</div><div class="tv-sub">' + esc(a.ref_no) + (load ? ' · ' + esc(load) : '') + (a.trailer_no ? ' · TRL ' + esc(a.trailer_no) : '') + '</div></div>' +
          '<div class="tv-door">' + (a.door ? esc(a.door) : '') + '</div><div class="tv-st"><span>' + esc(label) + '</span></div></div>';
      }).join('') : '<div class="tv-empty">No ' + (dir === 'IN' ? 'inbound' : 'outbound') + ' appointments today</div>';
    };
    let ds = $('#tvDoors'); const host = $('#tvIn') && $('#tvIn').closest('.tv-cols, .tv-body, .tv-grid') || ($('#tvIn') && $('#tvIn').parentElement.parentElement);
    if (!ds && host) { ds = document.createElement('div'); ds.id = 'tvDoors'; ds.className = 'tv-doors'; host.parentElement.insertBefore(ds, host); }
    if (ds) { const sp = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean), dl = [...new Set(sp(R.settings.doors_in).concat(sp(R.settings.doors_out)))].sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
      ds.innerHTML = dl.map((x) => { const a = live.find((y) => y.status === 'AT_DOOR' && String(y.door) === x); return '<div class="' + (a ? 'on' : '') + '"><b>' + esc(x) + '</b><span>' + (a ? (a.direction === 'IN' ? '↓ ' : '↑ ') + esc(carrierOf(a)) : 'Open') + '</span></div>'; }).join(''); }
    panel('IN', '#tvIn', '#tvInCnt'); panel('OUT', '#tvOut', '#tvOutCnt');
    $('#tvPage').textContent = maxPages > 1 ? 'Page ' + (TV.page % maxPages + 1) + ' of ' + maxPages : '';
    $('#tvUpd').textContent = 'Updated ' + new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(TV.updated);
  }

  // ---------- printable dock sheet: landscape, page 1 inbound, page 2 outbound ----------
  // ---------- Trailer photos (v1.7.0; shot list and saved-on-the-phone queue v4.2.0) ----------
  // Stored privately in Supabase (bucket dock-photos, table appt_photos) through the dock-photos function.
  // A new photo type needs adding in three places: here, KINDS in the dock-photos function, and KINDS in the LWH_Load_Photos viewer.
  const PHOTO_MIN = 3;   // board only: a Done load with fewer shows its count in red
  const PHOTO_FN = SB + '/functions/v1/dock-photos';
  const PHOTO_NAMES = { seal: 'Seal', truck: 'Truck name', trailer: 'Trailer #', load: 'Product', full: 'Trailer loaded', doors: 'Doors and plate', damage: 'Damage', paperwork: 'BOL / paperwork', other: 'Other', open: 'Trailer open' };
  const SHOTS = ['seal', 'truck', 'trailer', 'load', 'full', 'doors', 'damage'];       // the big buttons, in order
  const PHOTO_NEED = ['seal', 'truck', 'load', 'full'];                                // asked for before Done
  const PHOTO_HINT = { trailer: 'if shown', doors: 'if you can' };
  // before v4.2.0 there was one "Trailer open" shot, and an outbound "load" photo meant the loaded trailer
  const NEW_SHOTS_AT = '2026-12-27T13:00:00Z';
  const kindName = (k, dir, at) => (k === 'load' && dir === 'OUT' && at && new Date(at) < new Date(NEW_SHOTS_AT) ? 'Loaded trailer' : PHOTO_NAMES[k] || k);
  const photoMissing = (kinds) => PHOTO_NEED.filter((k) => !kinds.includes(k) && !(k === 'full' && kinds.includes('open')));
  async function photoApi(body) {
    const lost = () => Object.assign(new Error('No connection. Check your signal and try again.'), { lost: true });
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), body.action === 'upload' ? 60000 : 25000);
    let r, j;
    try { r = await fetch(PHOTO_FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ token: S.team.token }, body)), signal: ac.signal }); j = await r.json(); }
    catch (e) { if (r && !r.ok) j = { ok: false, message: 'Server error ' + r.status }; else throw lost(); } finally { clearTimeout(t); }
    if (j && j.error === 'signed_out') { S.team.token = null; LS.del('team_token'); toast('Please sign in again.', true); go('login'); throw new Error('signed_out'); }
    return j;
  }
  // Resize to 1600px on the long side and burn a small stamp into the bottom (conf #, carrier, PO, time) so a
  // printed or forwarded photo always says which load it belongs to.
  async function shrinkPhoto(file, stamp) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { src = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = URL.createObjectURL(file); }); }
    const W0 = src.width, H0 = src.height, k = Math.min(1, 1600 / Math.max(W0, H0));
    const w = Math.round(W0 * k), h = Math.round(H0 * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.drawImage(src, 0, 0, w, h);
    const fs = Math.max(14, Math.round(w / 55)), pad = Math.round(fs * 0.5);
    g.fillStyle = 'rgba(0,0,0,.62)'; g.fillRect(0, h - fs - pad * 2, w, fs + pad * 2);
    g.fillStyle = '#fff'; g.font = '600 ' + fs + 'px Arial, Helvetica, sans-serif'; g.textBaseline = 'middle';
    g.fillText(stamp, pad, h - pad - fs / 2, w - pad * 2);
    if (src.close) src.close();
    // Small copy for the board grid (stays in Supabase even after the full photo is archived to Drive).
    const kt = Math.min(1, 360 / Math.max(w, h)), t = document.createElement('canvas');
    t.width = Math.round(w * kt); t.height = Math.round(h * kt);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    return { data: c.toDataURL('image/jpeg', 0.72), thumb: t.toDataURL('image/jpeg', 0.6), w, h };
  }
  function stampFor(a, kind, at) {
    const t = new Date(at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric', year: '2-digit', hour: 'numeric', minute: '2-digit' });
    return 'LWH · ' + a.conf_no + ' · ' + (a.direction === 'IN' ? 'IN' : 'OUT') + ' · ' + carrierOf(a) + ' · PO/BOL ' + a.ref_no + (a.trailer_no ? ' · TRL ' + a.trailer_no : '') + (a.seal_no ? ' · SEAL ' + a.seal_no : '') + ' · ' + kindName(kind, a.direction) + ' · ' + t;
  }
  /* v4.2.0 — photos waiting to upload. A photo is written to this phone first and stays until the server has it, so closing the
     load, closing the app or losing signal can't lose it. One queue for the whole app; the load window only shows its part. */
  const PQ = { list: [], busy: false, timer: null, view: null };
  function pdb(mode, f) {
    return Promise.race([new Promise((ok, bad) => {
      const o = indexedDB.open('lwhappt_photos', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('q', { keyPath: 'id' });
      o.onerror = () => bad(o.error);
      o.onsuccess = () => {
        const d = o.result, t = d.transaction('q', mode), r = f(t.objectStore('q'));
        t.oncomplete = () => { d.close(); ok(r.result); };
        t.onerror = t.onabort = () => { d.close(); bad(t.error || new Error('storage')); };
      };
    }), new Promise((ok, bad) => setTimeout(() => bad(new Error('storage slow')), 8000))]);
  }
  const newId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));
  const pqMeta = (x) => ({ id: x.id, appt_id: x.appt_id, conf: x.conf, dir: x.dir, who: x.who, kind: x.kind, note: x.note, stamp: x.stamp, at: x.at });
  function pqAdd(a, file, kind, note) {
    const at = new Date().toISOString();
    const x = { id: newId(), appt_id: a.id, conf: a.conf_no, dir: a.direction, who: carrierOf(a), kind, note, at, stamp: stampFor(a, kind, at), preview: URL.createObjectURL(file), tries: 0, next: 0, safe: false };
    PQ.list.push(x);
    x.ready = (async () => {
      const rec = Object.assign(pqMeta(x), { type: file.type || 'image/jpeg' });
      try { rec.buf = await file.arrayBuffer(); await pdb('readwrite', (s) => s.put(rec)); x.safe = true; }
      catch (e) { x.rec = Object.assign(rec, { file }); }   // private mode or a full phone: keep it in memory and say so before leaving
    })();
    pqPaint(); pqRun();
    return x;
  }
  async function pqDrop(x, sent) {
    if (!sent) x.kill = true;   // it may be uploading right now: pqRun takes it back off the server
    PQ.list = PQ.list.filter((y) => y !== x); URL.revokeObjectURL(x.preview);
    try { await x.ready; await pdb('readwrite', (s) => s.delete(x.id)); } catch (e) { /* the server keeps a photo once even if it is sent again */ }
  }
  async function pqRun() {
    clearTimeout(PQ.timer);
    if (PQ.busy) return;
    PQ.busy = true;
    let saved = 0;
    try {
      for (;;) {
        const x = S.team.token && PQ.list.find((y) => y.next <= Date.now());
        if (!x) break;
        try {
          await x.ready;
          let r = x.rec || await pdb('readonly', (s) => s.get(x.id));
          if (!r) { PQ.list = PQ.list.filter((y) => y !== x); continue; }   // another window already sent it
          if (!r.data) {
            let sm;
            try { sm = await shrinkPhoto(r.file || new Blob([r.buf], { type: r.type }), x.stamp); } catch (e) { throw new Error('This photo can\'t be read. Take it again.'); }
            if (x.kill) continue;
            r = Object.assign(pqMeta(x), sm);
            if (x.rec) x.rec = r; else await pdb('readwrite', (s) => s.put(r)).catch(() => {});
            if (x.kill) { await pdb('readwrite', (s) => s.delete(x.id)).catch(() => {}); continue; }
          }
          const res = await photoApi({ action: 'upload', appt_id: x.appt_id, kind: x.kind, note: x.note, data: r.data, thumb: r.thumb, w: r.w, h: r.h, client_id: x.id, taken_at: x.at });
          if (!res.ok) throw new Error(res.message);
          if (x.kill) { await photoApi({ action: 'delete', id: res.photo.id }).catch(() => {}); continue; }
          x.photo = res.photo; await pqDrop(x, true); saved++;
          if (PQ.view) PQ.view(x, res.photo);
          pqPaint();
        } catch (e) {
          if (e.message === 'signed_out') break;
          if (x.kill) continue;
          x.tries++; x.err = e.message || 'Not saved yet'; x.next = Date.now() + Math.min(300000, 4000 * Math.pow(2, x.tries));
          pqPaint();
          if (e.lost) { PQ.list.forEach((y) => { y.next = Math.max(y.next, x.next); }); break; }   // no signal: don't try the rest one by one
        }
      }
    } finally {
      PQ.busy = false;
      const nx = PQ.list.reduce((m, y) => Math.min(m, y.next), Infinity);
      if (nx < Infinity && S.team.token) PQ.timer = setTimeout(pqRun, Math.max(500, nx - Date.now()));
      PQ.saved = (PQ.saved || 0) + saved; pqTell();
      pqPaint();
    }
  }
  function pqTell() {   // held back while the camera is open
    const n = PQ.saved; if (!n || PQ.cam) return; PQ.saved = 0;
    toast(n + ' photo' + (n === 1 ? '' : 's') + ' saved.'); if (['board', 'calendar', 'shipments'].includes(S.view)) refreshCurrent(true);
  }
  const pqNow = () => { PQ.list.forEach((x) => { x.next = 0; }); return pqRun(); };
  let pqShown = '';
  function pqPaint() {
    if (PQ.view) PQ.view();
    const n = PQ.list.length, late = PQ.list.some((x) => x.tries || Date.now() - new Date(x.at) > 15000), el = $('#phWait');
    const text = !n || !late ? '' : n + ' photo' + (n === 1 ? '' : 's') + (S.team.token ? ' waiting to upload' : ' waiting. Sign in to the LWH team to finish');
    if (text === pqShown) return;
    pqShown = text; el.hidden = !text;
    el.innerHTML = text ? '<span>' + esc(text) + '</span><button type="button" class="btn btn-black btn-sm">See</button>' : '';
    if (text) el.querySelector('button').onclick = pqModal;
  }
  function pqModal() {
    const m = modal('Photos waiting to upload', '<p style="margin:0 0 14px">These are saved on this phone. They upload by themselves when there is a signal. Keep the app open until they finish.</p><div class="pw-list">' +
      PQ.list.map((x) => '<div><img src="' + x.preview + '" alt=""><div><b>' + esc(kindName(x.kind, x.dir)) + '</b><small>' + esc(x.conf + ' · ' + x.who) + '</small><small>' + esc(fmtStamp(x.at)) + (x.err ? ' · ' + esc(x.err) : '') + (x.safe ? '' : ' · Not stored on the phone. Keep this open.') + '</small></div><button type="button" class="btn btn-ghost btn-sm" data-x="' + x.id + '">Delete</button></div>').join('') + '</div>',
      '<button class="btn btn-ghost" type="button" id="pwX">Close</button><button class="btn btn-black" type="button" id="pwGo">Try now</button>');
    $('#pwX', m.el).onclick = () => m.close();
    $('#pwGo', m.el).onclick = async () => { if (!S.team.token) { m.close(); go('login'); return; } busy(true, 'Uploading…'); try { await pqNow(); } finally { busy(false); } m.close(); if (PQ.list.length) pqModal(); };
    $$('[data-x]', m.el).forEach((b) => b.onclick = async () => { const x = PQ.list.find((y) => y.id === b.dataset.x); if (x && !confirm('Delete this photo? It has not been uploaded, so this can\'t be undone.')) return; if (x) await pqDrop(x); m.close(); pqPaint(); if (PQ.list.length) pqModal(); });
  }
  async function pqStart() {
    window.addEventListener('beforeunload', (e) => { if (PQ.list.some((x) => !x.safe)) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('online', pqNow);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && PQ.list.length) pqNow(); });
    setInterval(() => { pqPaint(); if (PQ.list.length) pqRun(); }, 10000);
    if (!window.indexedDB) return;
    try {
      const old = await pdb('readonly', (s) => s.getAll());
      old.sort((a, b) => (a.at < b.at ? -1 : 1)).forEach((r) => {
        if (PQ.list.some((x) => x.id === r.id)) return;
        PQ.list.push(Object.assign(pqMeta(r), { preview: r.thumb || URL.createObjectURL(new Blob([r.buf], { type: r.type })), tries: 0, next: 0, safe: true, ready: Promise.resolve() }));
      });
      if (PQ.list.length) { pqPaint(); pqRun(); }
    } catch (e) { /* nothing saved, or storage is blocked */ }
  }

  /* v4.3.0 — camera that stays open. Every shot is a normal queued photo (same stamp, same upload); this only replaces the
     phone's "take it, Use Photo, back to the app" steps. If the browser can't open it, the single-shot buttons still work. */
  function openCamera(o) {   // o: { title, kinds() -> types already on the load, add(file, kind) -> queue item, undo(item), closed() }
    let kind = photoMissing(o.kinds())[0] || 'load', stream = null, lenses = [], lens = null, torch = false, dead = false, turn = 0, snapping = false;
    const shots = [], el = document.createElement('div');
    el.className = 'cam'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Camera');
    el.innerHTML = '<div class="cam-top"><span class="cam-t">' + esc(o.title) + '</span><button type="button" data-c="torch" hidden>Light</button><button type="button" data-c="done">Done</button></div>' +
      '<div class="cam-view"><video playsinline muted autoplay></video><div class="cam-msg" role="status">Opening the camera…</div><div class="cam-lens"></div></div>' +
      '<div class="cam-low"><div class="cam-kinds" role="group" aria-label="What this photo shows"></div><div class="cam-bar"><button type="button" class="cam-last" data-c="undo" hidden></button><button type="button" class="cam-shut" data-c="shoot" disabled aria-label="Take photo"></button><div class="cam-n" aria-live="polite"></div></div></div>';
    document.body.appendChild(el); document.body.classList.add('cam-on'); PQ.cam = true;
    const q = (s) => el.querySelector(s), v = q('video'), msg = (t) => { q('.cam-msg').textContent = t || ''; q('.cam-msg').hidden = !t; };
    const chips = (follow) => {
      const have = o.kinds(), miss = photoMissing(have), box = q('.cam-kinds'), x = box.scrollLeft;
      box.innerHTML = SHOTS.concat('paperwork', 'other').map((k) => { const n = have.filter((y) => y === k).length; return '<button type="button" data-k="' + k + '" aria-pressed="' + (k === kind) + '">' + esc(PHOTO_NAMES[k]) + '<small>' + (n ? '✓ ' + n : miss.includes(k) ? 'needed' : '&nbsp;') + '</small></button>'; }).join('');
      box.scrollLeft = x;
      if (follow) { const b = box.querySelector('[aria-pressed=true]'); box.scrollTo({ left: b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2, behavior: follow === 1 ? 'auto' : 'smooth' }); }
      const l = shots[shots.length - 1], u = q('.cam-last'); u.hidden = !l;
      if (l) u.innerHTML = '<img src="' + l.img + '" alt=""><span>Delete last</span>';
      q('.cam-n').textContent = shots.length ? shots.length + ' taken' : '';
    };
    const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; v.srcObject = null; q('.cam-shut').disabled = true; };
    const track = () => stream && stream.getVideoTracks()[0];
    const caps = () => { const t = track(); return (t && t.getCapabilities && t.getCapabilities()) || {}; };
    const drawLens = () => { q('.cam-lens').innerHTML = lenses.length < 2 ? '' : lenses.map((l, i) => '<button type="button" data-l="' + i + '" aria-pressed="' + (l === lens) + '">' + l.t + '</button>').join(''); };
    async function start(dev) {
      const my = ++turn; stop(); msg('Opening the camera…'); torch = false;
      const size = { width: { ideal: 2560 }, height: { ideal: 1920 } };
      let s;
      try { s = await navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign(dev ? { deviceId: { exact: dev } } : { facingMode: { ideal: 'environment' } }, size) }); }
      catch (e) {
        if (dead || my !== turn) return;
        if (dev) { lens = lenses.find((l) => l.t === '1x') || null; return start(); }
        msg(e.name === 'NotAllowedError' ? 'This phone is blocking the camera for this app. Allow Camera for it in the phone\'s settings, or tap Done and use the photo buttons on the load.' : 'The camera didn\'t open. Another app may be using it. Tap Done and use the photo buttons on the load.');
        return;
      }
      if (dead || my !== turn) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; v.srcObject = s; track().addEventListener('ended', () => { if (stream === s && !document.hidden) start(lens && lens.dev); });
      try { await v.play(); } catch (e) { /* autoplay attribute covers it */ }
      if (dead || stream !== s) return;
      const c = caps(), z = c.zoom;
      q('[data-c=torch]').hidden = !c.torch; q('[data-c=torch]').setAttribute('aria-pressed', 'false');
      if (!lenses.length) {   // 0.5x and 2x only where the phone offers them
        lenses = [{ t: '1x', zoom: z ? 1 : null }];
        if (z && z.min <= 0.6) lenses.unshift({ t: '.5x', zoom: Math.max(0.5, z.min) });
        else try { const w = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput' && /back ultra ?wide/i.test(d.label)); if (w) lenses.unshift({ t: '.5x', dev: w.deviceId }); } catch (e) { /* one lens */ }
        if (z && z.max >= 2) lenses.push({ t: '2x', zoom: 2 });
        lens = lenses.find((l) => l.t === '1x');
      }
      if (dead || stream !== s) return;
      drawLens(); msg(''); q('.cam-shut').disabled = false;
    }
    async function pickLens(l) {
      if (l === lens || !stream) return; const was = lens; lens = l; drawLens();
      if ((l.dev || null) !== (was.dev || null)) await start(l.dev);
      if (l.zoom && track()) try { await track().applyConstraints({ advanced: [{ zoom: l.zoom }] }); } catch (e) { /* stays as is */ }
    }
    async function shoot() {
      if (snapping || !stream || !v.videoWidth) return; snapping = true;
      try {
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
        el.classList.remove('snap'); void el.offsetWidth; el.classList.add('snap'); if (navigator.vibrate) navigator.vibrate(30);
        const k = kind, t = document.createElement('canvas'), r = 160 / Math.max(c.width, c.height); t.width = c.width * r; t.height = c.height * r; t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
        const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92)); c.width = c.height = 0;
        if (!blob) throw new Error('empty');
        const item = o.add(new File([blob], k + '.jpg', { type: 'image/jpeg' }), k);
        shots.push({ item, img: t.toDataURL('image/jpeg', 0.7) }); chips();
      } catch (e) { msg('That photo didn\'t take. Try again.'); setTimeout(() => { if (stream) msg(''); }, 2500); } finally { snapping = false; }
    }
    const vis = () => { if (document.hidden) { turn++; stop(); } else start(lens && lens.dev); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    function close() { if (dead) return; dead = true; stop(); document.removeEventListener('visibilitychange', vis); document.removeEventListener('keydown', key); el.remove(); document.body.classList.remove('cam-on'); PQ.cam = false; o.closed(); pqTell(); }
    el.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.k) { kind = d.k; chips(2); } else if (d.l) pickLens(lenses[+d.l]); else if (d.c === 'shoot') shoot(); else if (d.c === 'done') close();
      else if (d.c === 'torch') { torch = !torch; try { await track().applyConstraints({ advanced: [{ torch }] }); b.setAttribute('aria-pressed', String(torch)); } catch (x) { b.hidden = true; } }
      else if (d.c === 'undo' && shots.length && confirm('Delete the last photo?')) { const s = shots.pop(); b.disabled = true; try { await o.undo(s.item); } catch (x) { shots.push(s); if (x.message !== 'signed_out') toast(x.message, true); } b.disabled = false; if (!dead) chips(); }
    };
    document.addEventListener('visibilitychange', vis); document.addEventListener('keydown', key);
    chips(1); q('[data-c=done]').focus(); start();
    return { paint: () => { if (!dead) chips(); }, close };
  }

  function photoSectionHtml(a, ed) {
    const cam = (k) => '<input type="file" accept="image/*" capture="environment" data-k="' + k + '" hidden>';
    return '<div class="ph-sec ph-top"><div class="ph-head"><div class="lbl-sm" style="margin:0">Trailer photos</div><span id="phNeed" class="ph-need"></span></div>' +
      (ed ? (navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? '<button type="button" class="btn btn-red ph-cam" id="phCam">Open camera</button><div class="ph-or">Or take one at a time</div>' : '') + '<div class="ph-shoot">' + SHOTS.map((k) => '<label class="ph-shot' + (k === 'damage' ? ' dmg' : '') + '" data-k="' + k + '">' + cam(k) + '<span class="ic">📷</span><span class="nm">' + esc(PHOTO_NAMES[k]) + '</span><span class="ck" data-ck="' + k + '"></span></label>').join('') + '</div>' +
        '<div class="ph-q" id="phQ" hidden></div>' +
        '<div class="ph-row"><div class="field" style="margin:0;flex:1"><label for="phNote">Note (next photo)</label><input class="input" id="phNote" placeholder="e.g. crushed corner, pallet 3" maxlength="200"></div></div>' +
        '<details class="ph-more"><summary>More photo types · add from library · print</summary><div class="ph-btns">' +
          '<label class="btn btn-ghost btn-sm">📷 BOL / paperwork' + cam('paperwork') + '</label><label class="btn btn-ghost btn-sm">📷 Other' + cam('other') + '</label>' +
          '<select class="input" id="phPickKind" aria-label="Type for library photos" style="width:auto;padding:6px 8px">' + SHOTS.concat('paperwork', 'other').map((k) => '<option value="' + k + '"' + (k === 'load' ? ' selected' : '') + '>' + esc(PHOTO_NAMES[k]) + '</option>').join('') + '</select>' +
          '<label class="btn btn-ghost btn-sm">Add from library<input type="file" accept="image/*" multiple id="phPick" hidden></label>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="phPrint">Print photo record</button></div></details>'
        : '<div class="ph-btns">' + '<button type="button" class="btn btn-ghost btn-sm" id="phPrint">Print photo record</button></div>') +
      '<div class="ph-grid" id="phGrid"><div class="hint">Loading photos…</div></div></div>';
  }
  function wirePhotos(a, m, ed) {
    const st = { photos: [], loaded: false }; let cam = null;
    const mine = () => PQ.list.filter((x) => x.appt_id === a.id);
    const kinds = () => st.photos.concat(mine()).map((p) => p.kind);
    const draw = () => {
      if (cam) cam.paint();
      const saved = st.photos, q = mine(), n = saved.length, dmg = kinds().includes('damage'), all = kinds();
      if (st.loaded) { a.photos = n; a.damage = saved.some((p) => p.kind === 'damage'); }
      const need = $('#phNeed', m.el), miss = photoMissing(all), got = PHOTO_NEED.length - miss.length;
      if (need && st.loaded) { need.className = 'ph-need ' + (miss.length ? 'short' : 'ok'); need.textContent = (miss.length ? got + ' of ' + PHOTO_NEED.length + ' needed' : 'All ' + PHOTO_NEED.length + ' taken ✓') + (dmg ? ' · damage noted' : ''); }
      $$('[data-ck]', m.el).forEach((c) => { const k = c.dataset.ck, cnt = all.filter((x) => x === k).length;
        c.textContent = cnt ? '✓ ' + cnt : miss.includes(k) ? 'needed' : PHOTO_HINT[k] || ''; c.parentNode.classList.toggle('done', !!cnt); });
      const qb = $('#phQ', m.el);
      if (qb) { const bad = q.find((x) => x.tries), un = q.some((x) => x.tries && !x.safe);
        qb.hidden = !q.length;
        qb.innerHTML = !q.length ? '' : bad ? '<span class="bad" style="flex:1">' + q.length + ' photo' + (q.length === 1 ? '' : 's') + (un ? ' not saved yet. Keep this load open. ' : ' saved on this phone, waiting to upload. ') + esc(bad.err) + '</span><button type="button" class="btn btn-ghost btn-sm" id="phRetry">Try now</button>'
          : '<span class="spin dark sm"></span> Saving ' + q.length + ' photo' + (q.length === 1 ? '' : 's') + '… keep shooting';
        const rb = $('#phRetry', m.el); if (rb) rb.onclick = pqNow; }
      const fig = (cls, img, cap, del) => '<figure class="ph' + cls + '">' + img + '<figcaption>' + cap + '</figcaption>' + (ed ? '<button type="button" class="ph-del" ' + del + ' title="Delete photo" aria-label="Delete photo">×</button>' : '') + '</figure>';
      $('#phGrid', m.el).innerHTML = (n || q.length) ? saved.map((p) => fig(p.kind === 'damage' ? ' dmg' : '',
        '<a href="' + esc(p.url || '#') + '" target="_blank" rel="noopener"' + (p.archived ? ' title="Archived — opens the full photo in Google Drive"' : '') + '>' +
        ((p.thumb || p.url) ? '<img src="' + esc(p.thumb || p.url) + '" alt="' + esc(kindName(p.kind, a.direction, p.taken_at)) + ' photo" loading="lazy">' : '<span class="ph-drive">Open in<br>Google Drive</span>') + (p.archived ? '<span class="ph-arch">Drive</span>' : '') + '</a>',
        '<b>' + esc(kindName(p.kind, a.direction, p.taken_at)) + '</b><br>' + esc(fmtStamp(p.taken_at)) + ' · ' + esc(p.taken_by || '') + (p.note ? '<br><i>' + esc(p.note) + '</i>' : ''), 'data-del="' + p.id + '"')).join('') +
        q.map((x) => fig(' pend' + (x.kind === 'damage' ? ' dmg' : '') + (x.tries ? ' fail' : ''), '<a><img src="' + x.preview + '" alt=""></a>', '<b>' + esc(kindName(x.kind, a.direction)) + '</b><br>' + (x.tries ? (x.safe ? 'Waiting to upload' : 'Not saved') : 'Saving…'), 'data-drop="' + x.id + '"')).join('')
        : '<div class="hint">' + (st.loaded ? 'No photos yet.' + (ed ? ' Tap a button above for each one.' : '') : 'Loading photos…') + '</div>';
      $$('[data-del]', m.el).forEach((b) => b.onclick = async () => {
        if (!confirm('Delete this photo? This can\'t be undone.')) return;
        busy(true, 'Deleting…');
        try { const r = await photoApi({ action: 'delete', id: +b.dataset.del }); if (!r.ok) throw new Error(r.message); st.photos = st.photos.filter((p) => p.id !== +b.dataset.del); draw(); refreshCurrent(true); }
        catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
      });
      $$('[data-drop]', m.el).forEach((b) => b.onclick = async () => { if (!confirm('Delete this photo? It has not been uploaded, so this can\'t be undone.')) return; const x = PQ.list.find((y) => y.id === b.dataset.drop); if (x) await pqDrop(x); pqPaint(); });
    };
    const view = PQ.view = (x, photo) => {   // called whenever the queue changes; with a photo when one of ours was saved
      if (!m.el.isConnected) { if (cam) cam.close(); if (PQ.view === view) PQ.view = null; return; }
      if (photo && x.appt_id === a.id && !st.photos.some((p) => p.id === photo.id)) st.photos.push(photo);
      draw();
    };
    const load = async () => {
      try { const r = await photoApi({ action: 'list', appt_id: a.id }); if (!r.ok) throw new Error(r.message); st.photos = (r.photos || []).concat(st.photos.filter((p) => !(r.photos || []).some((x) => x.id === p.id))); st.loaded = true; if (m.el.isConnected) draw(); }
      catch (e) { if (e.message !== 'signed_out' && m.el.isConnected) { if (mine().length) draw(); else $('#phGrid', m.el).innerHTML = '<div class="note bad">Couldn\'t load photos: ' + esc(e.message) + '</div>'; } }
    };
    const add = (files, kind) => {
      files = [...(files || [])].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
      if (!files.length) return;
      const noteEl = $('#phNote', m.el), note = noteEl.value.trim();
      noteEl.value = '';
      const live = Object.assign({}, a, { trailer_no: ($('#mTrl') || {}).value || a.trailer_no, seal_no: ($('#mSeal') || {}).value || a.seal_no, actual_carrier: ($('#mAct') || {}).value || a.actual_carrier });
      return files.map((f) => pqAdd(live, f, kind, note))[0];
    };
    const cb = $('#phCam', m.el);
    if (cb) cb.onclick = () => {
      if (cam) return; if (window.lwhTrack) window.lwhTrack('camera');
      cam = openCamera({ title: carrierOf(a) + ' · ' + a.ref_no, kinds, add: (f, k) => add([f], k),
        undo: async (x) => {
          if (!x.photo) { await pqDrop(x); pqPaint(); return; }
          const r = await photoApi({ action: 'delete', id: x.photo.id }); if (!r.ok) throw new Error(r.message);
          st.photos = st.photos.filter((p) => p.id !== x.photo.id); draw();
        },
        closed: () => { cam = null; draw(); cb.focus({ preventScroll: true }); } });
    };
    if (ed) {
      $$('.ph-top input[data-k]', m.el).forEach((inp) => inp.onchange = (e) => { add(e.target.files, inp.dataset.k); e.target.value = ''; });
      $('#phPick', m.el).onchange = (e) => { add(e.target.files, $('#phPickKind', m.el).value); e.target.value = ''; };
      $('#mSeal', m.el).addEventListener('input', (e) => retype(e.target, upper));
    }
    $('#phPrint', m.el).onclick = () => printPhotoRecord(Object.assign({}, a, { seal_no: ($('#mSeal') || {}).value || a.seal_no }), st.photos);
    draw(); load();
    return {
      waiting: () => mine().length,
      // null = the saved photos couldn't be read (no signal), so there is nothing to check against
      missing: () => (st.loaded ? photoMissing(kinds()) : null),
      leaveOk: () => { const un = mine().filter((x) => !x.safe && x.rec).length; return !un || confirm(un + ' photo' + (un === 1 ? '' : 's') + ' could not be stored on this phone and ' + (un === 1 ? 'is' : 'are') + ' still uploading. Keep the app open until the yellow bar goes away, or ' + (un === 1 ? 'it' : 'they') + ' will be lost.\n\nLeave this load now?'); },
    };
  }

  function printPhotoRecord(a, photos) {
    if (!photos.length) { toast('No photos on this load yet.', true); return; }
    const kv = (k, v) => v ? '<div><span>' + k + '</span><b>' + esc(v) + '</b></div>' : '';
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Photo record ' + esc(a.conf_no) + '</title><style>' +
      '@page{size:letter portrait;margin:0.4in}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #16181B;padding-bottom:6px;margin-bottom:10px}' +
      '.t1{font-size:12px;color:#16181B;font-weight:bold}.t2{font-size:22px;font-weight:bold;color:#16181B}.r{text-align:right;font-size:11px;color:#444}' +
      '.kv{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 14px;font-size:12px;margin-bottom:12px}.kv span{display:block;color:#666;font-size:10px;text-transform:uppercase;letter-spacing:.4px}' +
      '.dmg-flag{background:#fde7ea;color:#9E0E26;border:1px solid #9E0E26;padding:6px 10px;font-weight:bold;font-size:12px;margin-bottom:10px}' +
      '.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}figure{margin:0;break-inside:avoid;page-break-inside:avoid;border:1px solid #ccc;padding:6px}figure.dmg{border:2px solid #9E0E26}' +
      'img{width:100%;height:3.3in;object-fit:contain;background:#f2f2f2;display:block}figcaption{font-size:11px;margin-top:4px}' +
      'footer{margin-top:12px;font-size:10px;color:#555;border-top:1px solid #ccc;padding-top:6px}.sig{display:flex;gap:40px;margin-top:18px;font-size:12px}' +
      '.bar{position:sticky;top:0;background:#16181B;color:#fff;padding:10px;text-align:center}.bar button{font-size:15px;padding:8px 18px;margin:0 6px;cursor:pointer}' +
      '@media print{.bar{display:none}}@media screen{body{background:#ddd}.pg{background:#fff;width:8.5in;margin:14px auto;padding:0.4in;box-shadow:0 2px 8px rgba(0,0,0,.2)}}' +
      '</style></head><body><div class="bar"><button onclick="window.print()">Print</button><button onclick="window.close()">Close</button></div><div class="pg">' +
      '<header><div><div class="t1">Logistics Warehouse · Dock photo record</div><div class="t2">' + (a.direction === 'IN' ? 'Inbound' : 'Outbound') + ' · ' + esc(a.ref_no) + '</div></div>' +
      '<div class="r">Conf # <b>' + esc(a.conf_no) + '</b><br>' + photos.length + ' photo' + (photos.length === 1 ? '' : 's') + '<br>Printed ' + esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</div></header>' +
      '<div class="kv">' + kv('Appointment', fmtD(a.local_date, true) + ' ' + fmtT(a.local_time)) + kv('Carrier', carrierLong(a) + (a.scac ? ' (' + a.scac + ')' : '')) + kv('PO / BOL', a.ref_no) +
      kv('Trailer', (a.trailer_type || '') + (a.trailer_no ? ' #' + a.trailer_no : '')) + kv('Seal #', a.seal_no) + kv('Door', a.door) + kv('Driver', [a.driver_name, a.driver_phone].filter(Boolean).join(' · ') || a.contact_name) +
      kv('Checked in', a.arrived_at ? fmtStamp(a.arrived_at) : '') + kv('Done', a.done_at ? fmtStamp(a.done_at) : '') + kv('Status', STATUS[a.status]) + '</div>' +
      (photos.some((p) => p.kind === 'damage') ? '<div class="dmg-flag">DAMAGE NOTED — ' + photos.filter((p) => p.kind === 'damage').length + ' damage photo(s), outlined in red below.</div>' : '') +
      '<div class="grid">' + photos.map((p) => '<figure class="' + (p.kind === 'damage' ? 'dmg' : '') + '"><img src="' + esc(p.print || p.url) + '"' + (p.thumb && p.print !== p.thumb ? ' data-fb="' + esc(p.thumb) + '"' : '') + ' alt=""><figcaption><b>' + esc(kindName(p.kind, a.direction, p.taken_at)) + '</b> · ' + esc(fmtStamp(p.taken_at)) + ' · ' + esc(p.taken_by || '') + (p.note ? '<br>' + esc(p.note) : '') + '</figcaption></figure>').join('') + '</div>' +
      '<div class="sig"><div>Verified by: ______________________________</div><div>Date: ______________</div></div>' +
      '<footer>' + esc(joinDot(siteInfo(a.site_id).address, 'Dock ' + siteInfo(a.site_id).phone)) + ' · Photos stored in the LWH dock appointment record' + (photos.some((p) => p.archived) ? ' (older photos archived to Google Drive)' : '') + '.</footer></div>' +
      // Archived photos load from Drive (needs a Google sign-in with access); if that fails, fall back to the small copy.
      '<script>(function(){var im=[].slice.call(document.images),n=im.length,go=function(){setTimeout(function(){window.print()},300)},one=function(){if(--n===0)go()};if(!n)return go();im.forEach(function(i){var fb=function(){if(i.dataset.fb){var f=i.dataset.fb;i.dataset.fb=\'\';i.src=f;return true}};if(i.complete&&i.naturalWidth){one()}else if(i.complete&&fb()){i.onload=one;i.onerror=one}else{i.onload=one;i.onerror=function(){if(!fb())one()}}})})()<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to print the photo record.', true); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  function photoBadge(a) {
    const w = PQ.list.filter((x) => x.appt_id === a.id).length;   // taken on this phone, not uploaded yet
    return photoCount(a) + (w ? '<span class="ph-badge wait">' + w + ' waiting to upload</span>' : '');
  }
  function photoCount(a) {
    const n = a.photos || 0;
    if (a.damage) return '<span class="ph-badge dmg" title="Damage photos on this load">' + n + ' photo' + (n === 1 ? '' : 's') + ', damage</span>';
    if (n) return '<span class="ph-badge' + (n < PHOTO_MIN && a.status === 'DONE' ? ' short' : '') + '" title="Trailer photos">' + n + ' photo' + (n === 1 ? '' : 's') + '</span>';
    return a.status === 'DONE' ? '<span class="ph-badge short" title="No photos on this load">No photos</span>' : '';
  }
  function printDockSheet(d, appts) {
    const at = siteInfo();
    const live = (appts || []).filter((a) => a.status !== 'CANCELLED').sort((x, y) => x.local_time.localeCompare(y.local_time));
    const page = (dir, title, chk) => {
      const list = live.filter((a) => a.direction === dir);
      const units = list.reduce((t, a) => t + (a.ship || []).reduce((u, s) => u + Number(s.qty || 0), 0), 0);
      const rows = list.length ? list.map((a) => {
        const sh = a.ship || [];
        const j = (k) => esc(sh.map((s) => s[k]).filter((v) => v !== '' && v != null).join(' / '));
        return '<tr><td class="ck"><span class="box"></span></td><td class="b">' + fmtT(a.local_time) + '</td><td class="b">' + esc(a.ref_no) + '</td><td>' + j('origin') + '</td><td>' + j('model') + '</td><td class="c">' + j('qty') + '</td>' +
          '<td>' + esc(carrierOf(a)) + (carrierLong(a) !== a.carrier_name && a.actual_carrier ? '<br><span class="m">booked by ' + esc(a.carrier_name) + '</span>' : (a.scac ? ' <span class="m">(' + esc(a.scac) + ')</span>' : '')) + '</td><td>' + esc(a.trailer_type) + (a.trailer_no ? '<br><span class="m">#' + esc(a.trailer_no) + '</span>' : '') + '</td>' +
          '<td class="c">' + esc(a.door || '') + '</td><td></td><td></td><td class="m">' + esc(a.conf_no) + '</td></tr>';
      }).join('') : '<tr><td colspan="12" class="none">No ' + title.toLowerCase() + ' appointments booked.</td></tr>';
      return '<section class="pg ' + dir + '"><header><div><div class="t1">Logistics Warehouse · ArcBest</div><div class="t2">' + (dir === 'IN' ? '↓ ' : '↑ ') + title + ' Dock Sheet</div></div>' +
        '<div class="r"><div class="t3">' + esc(fmtD(d, true)) + '</div><div class="m">' + list.length + ' load' + (list.length === 1 ? '' : 's') + (units ? ' · ' + units + ' units' : '') + (at.doors ? ' · ' + esc(at.doors) : '') + ' · Printed ' + esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</div></div></header>' +
        '<table><thead><tr><th class="ck">' + chk + ' ✓</th><th>Time</th><th>PO / BOL</th><th>Origin</th><th>Model</th><th>Qty</th><th>Carrier</th><th>Trailer</th><th>Door</th><th>Time ' + chk.toLowerCase() + '</th><th>Initials</th><th>Conf #</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<footer>' + esc(joinDot(at.address, 'Dock ' + at.phone)) + '</footer></section>';
    };
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Dock sheet ' + d + '</title><style>' +
      '@page{size:letter landscape;margin:0.35in}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.pg{page-break-after:always;break-after:page;padding:0}.pg:last-child{page-break-after:auto;break-after:auto}' +
      'header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #16181B;padding-bottom:6px;margin-bottom:8px}' +
      '.t1{font-size:12px;color:#16181B;font-weight:bold}.t2{font-size:24px;font-weight:bold;color:#16181B}.r{text-align:right}.t3{font-size:16px;font-weight:bold}' +
      'table{width:100%;border-collapse:collapse;font-size:11.5px}th{background:#16181B;color:#fff;text-align:left;padding:6px 5px;font-size:11px}.IN th{background:#fff;color:#16181B;border-bottom:2px solid #16181B}' +
      'td{border-bottom:1px solid #999;padding:7px 5px;height:30px;vertical-align:middle}tbody tr:nth-child(even) td{background:#F5F5F5}' +
      '.ck{width:58px;text-align:center}.box{display:inline-block;width:18px;height:18px;border:2px solid #111}.b{font-weight:bold}.c{text-align:center}.m{color:#555;font-size:10px}' +
      'th:nth-child(10),td:nth-child(10){width:80px}th:nth-child(11),td:nth-child(11){width:62px}th:nth-child(9),td:nth-child(9){width:46px}' +
      '.none{text-align:center;color:#777;padding:30px}footer{margin-top:8px;font-size:10px;color:#555}' +
      '.bar{position:sticky;top:0;background:#16181B;color:#fff;padding:10px;text-align:center;font-family:Arial}.bar button{font-size:15px;padding:8px 18px;margin:0 6px;cursor:pointer}' +
      '@media print{.bar{display:none}}@media screen{body{background:#ddd}.pg{background:#fff;width:11in;min-height:8.5in;margin:14px auto;padding:0.35in;box-shadow:0 2px 8px rgba(0,0,0,.2)}}' +
      '</style></head><body><div class="bar"><button onclick="window.print()">Print</button><button onclick="window.close()">Close</button></div>' +
      page('IN', 'Inbound', 'Arrived') + page('OUT', 'Outbound', 'Loaded') +
      '<script>setTimeout(function(){window.print()},400)<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to print the dock sheet.', true); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  // Driver check-in sheets: one for INBOUND (receiving, white heading) and one for OUTBOUND (shipping, solid black heading), never on the same page.
  // Drivers find their PO/SO number and fill the shaded boxes (trucking company, cell #, trailer #); warehouse writes the dock door.
  function printCheckinSheet(d, appts) {
    const live = (appts || []).filter((a) => a.status !== 'CANCELLED').sort((x, y) => x.local_time.localeCompare(y.local_time));
    const v = (x) => x ? '<span class="pre">' + esc(x) + '</span>' : '';
    const printed = esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
    const at = siteInfo();
    const PER_PAGE = 14;   // portrait letter (v2.2.3): fits a clipboard
    const sheet = (dir) => {
      const list = live.filter((a) => a.direction === dir), isIn = dir === 'IN';
      const blanks = Math.max(3, (Math.ceil((list.length + 3) / PER_PAGE) * PER_PAGE) - list.length);
      const rows = list.map((a) =>
        '<tr><td><b class="po' + (String(a.ref_no || '').length > 22 ? ' long' : '') + '">' + esc(a.ref_no) + '</b><div class="m">' + esc(a.carrier_name) + '</div><div class="m">' + esc(a.trailer_type) + ' · ' + esc(a.conf_no) + '</div></td><td class="b c">' + fmtT(a.local_time) + '</td>' +
        '<td class="drv">' + v(a.actual_carrier) + '</td><td class="drv">' + v(a.driver_phone) + '</td><td class="drv">' + v(a.trailer_no) + '</td><td class="c door">' + v(a.door) + '</td></tr>').join('') +
        Array.from({ length: blanks }, (_, i) => '<tr class="walk"><td class="m">' + (i === 0 ? 'No appointment — write PO / SO here' : '') + '</td><td></td><td class="drv"></td><td class="drv"></td><td class="drv"></td><td class="door"></td></tr>').join('');
      return '<section class="pg ' + dir + '"><table><colgroup><col style="width:30%"><col style="width:9%"><col style="width:24%"><col style="width:15%"><col style="width:13%"><col style="width:9%"></colgroup>' +
        '<thead><tr><td colspan="6" class="ban"><div class="ban-in"><div><div class="t1">' + esc(joinDot('Logistics Warehouse · ArcBest', at.street)) + '</div><div class="t2">' + (isIn ? '↓ INBOUND — Receiving' : '↑ OUTBOUND — Shipping') + '</div><div class="t4">Driver check-in</div></div>' +
        '<div class="r"><div class="t3">' + esc(fmtD(d, true)) + '</div><div class="m2">' + list.length + ' ' + (isIn ? 'inbound' : 'outbound') + ' appointment' + (list.length === 1 ? '' : 's') + (at.doors ? ' · ' + esc(at.doors) : '') + ' · Printed ' + printed + '</div></div></div>' +
        '<div class="how"><div class="dbox"><b>Drivers</b> — ' + (isIn ? 'delivering to us' : 'picking up from us') + '? Find your <b>PO / SO number</b> and fill in the shaded boxes: the trucking company you drive for (not the broker), your cell number and trailer number. Please print clearly.</div>' +
        '<div><b>Warehouse</b> — photo the driver\'s ID, write the dock door, then key it into the dock app (Checked in / At door).</div></div></td></tr>' +
        '<tr><th>PO / SO / BOL</th><th>Appt</th><th class="drv">Trucking company</th><th class="drv">Driver cell #</th><th class="drv">Trailer #</th><th class="c">Door</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<footer><span>Dock line ' + esc(at.phone) + '</span><span>' + (isIn ? 'INBOUND' : 'OUTBOUND') + ' sheet · key every check-in into the dock app before end of shift</span></footer></section>';
    };
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Driver check-in ' + d + '</title><style>' +
      '@page{size:letter portrait;margin:0.35in}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.pg{page-break-after:always;break-after:page}.pg:last-child{page-break-after:auto;break-after:auto}' +
      '.pg{--sh:#EDEEF0}.IN{--c:#fff;--t:#16181B}.OUT{--c:#16181B;--t:#fff}' +
      'table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11.5px}thead{display:table-header-group}tr{page-break-inside:avoid;break-inside:avoid}' +
      'td.ban{border:0;padding:0 0 6px;height:auto}.ban-in{display:flex;justify-content:space-between;align-items:flex-end;background:var(--c);color:var(--t);border:3px solid #16181B;padding:8px 12px;margin-bottom:6px}' +
      '.t1{font-size:10.5px}.t2{font-size:24px;font-weight:bold;letter-spacing:1px}.t4{font-size:13px}' +
      '.r{text-align:right}.t3{font-size:17px;font-weight:bold}.m2{font-size:10px;opacity:.9}' +
      '.how{display:flex;gap:10px;font-size:10.5px}.how div{flex:1;padding:5px 8px;border:1px solid #999}.how .dbox{background:var(--sh);border-color:#16181B}' +
      'th{background:var(--c);color:var(--t);text-align:left;padding:6px 5px;font-size:11px;border:1px solid #16181B;border-bottom-width:2px}' +
      'tbody td{border:1px solid #888;padding:3px 5px;height:0.56in;vertical-align:middle;overflow:hidden}td.drv{background:var(--sh)}td.door{border-left:2px solid #16181B}' +
      '.b{font-weight:bold}.c{text-align:center}.m{color:#555;font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.walk .m{white-space:normal;line-height:1.25}.sm{font-size:10px;color:#333}.po{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.po.long{font-size:12px}.pre{font-size:13px;font-weight:bold;color:#16181B}.door .pre{font-size:18px}' +
      'footer{margin-top:6px;font-size:10px;color:#555;display:flex;justify-content:space-between}' +
      '.bar{position:sticky;top:0;background:#16181B;color:#fff;padding:10px;text-align:center;font-family:Arial;z-index:2}.bar button{font-size:15px;padding:8px 18px;margin:0 6px;cursor:pointer}' +
      '@media print{.bar{display:none}}@media screen{body{background:#ddd}.pg{background:#fff;width:8.5in;min-height:11in;margin:14px auto;padding:0.35in;box-shadow:0 2px 8px rgba(0,0,0,.2)}}' +
      '</style></head><body><div class="bar"><button onclick="window.print()">Print</button><button onclick="window.close()">Close</button></div>' +
      sheet('IN') + sheet('OUT') +
      '<script>setTimeout(function(){window.print()},400)<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to print the check-in sheets.', true); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  // v2.7.0 — load summary: one quick-glance page for the day's inbound and one for outbound (no write-in lines).
  // Outbound rows carry the ship-to (dealer, city/state) and the items from ArcBest's open-orders list as a cross-check;
  // inbound rows carry origin / model / qty from ArcBest's shipment upload. The per-load staging sheet stays in each load's window.
  function printLoadSummary(d, appts) {
    const all = (appts || []).slice().sort((x, y) => x.local_time.localeCompare(y.local_time));
    if (!all.length) { toast('No loads this day.', true); return; }
    const printed = esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
    const site = esc((S.team.data && S.team.data.settings && (S.team.data.settings.short_name || S.team.data.settings.site_name)) || '');
    const st = (a) => (a.status === 'BOOKED' ? '' : '<div class="stt">' + esc(STATUS[a.status] || a.status) + '</div>');
    const outRow = (a) => {
      const o = a.order || { found: false };
      const items = o.found ? (o.lines || []).map((l) => '<div class="it"><b>' + esc(l.qty) + '</b> × ' + esc(l.model || l.item) + ' <span class="sm">' + esc(l.item) + '</span>' + (/california/i.test(l.ship_to) ? ' <span class="ca">CA ONLY</span>' : '') + '</div>').join('') : '<span class="miss">Not on open-orders list — check the BOL</span>';
      return '<tr><td class="tm">' + fmtT(a.local_time) + st(a) + '</td><td><b class="ref">' + esc(a.ref_no) + '</b><div class="sm">' + esc(carrierOf(a)) + (a.trailer_no ? ' · Trl ' + esc(a.trailer_no) : '') + '</div></td>' +
        '<td>' + (o.found ? '<b>' + esc(o.dealer || '') + '</b><div class="sm">' + esc([o.city, o.state].filter(Boolean).join(', ')) + ' ' + esc(o.zip || '') + '</div>' : '') + '</td>' +
        '<td>' + items + '</td><td class="c u">' + (o.found ? esc(o.units) : '') + '</td><td class="c dr">' + esc(a.door || '') + '</td></tr>';
    };
    const inRow = (a) => {
      const sh = a.ship || [];
      const units = sh.reduce((t, x) => t + (Number(x.qty) || 0), 0);
      const items = sh.length ? sh.map((x) => '<div class="it"><b>' + esc(x.qty) + '</b> × ' + esc(x.model || '') + '</div>').join('') : '<span class="sm">No shipment info uploaded</span>';
      const origin = [...new Set(sh.map((x) => x.origin).filter(Boolean))].join(', ');
      return '<tr><td class="tm">' + fmtT(a.local_time) + st(a) + '</td><td><b class="ref">' + esc(a.ref_no) + '</b><div class="sm">' + esc(carrierOf(a)) + (a.trailer_no ? ' · Trl ' + esc(a.trailer_no) : '') + '</div></td>' +
        '<td>' + esc(origin) + '</td><td>' + items + '</td><td class="c u">' + (units || '') + '</td><td class="c dr">' + esc(a.door || '') + '</td></tr>';
    };
    const sect = (dir) => {
      const list = all.filter((a) => a.direction === dir);
      if (!list.length) return '';
      const isOut = dir === 'OUT';
      const units = isOut ? list.reduce((t, a) => t + (a.order && a.order.found ? Number(a.order.units) || 0 : 0), 0) : list.reduce((t, a) => t + (a.ship || []).reduce((u, x) => u + (Number(x.qty) || 0), 0), 0);
      return '<section class="pg ' + (isOut ? 'out' : 'in') + '"><table><colgroup>' + (isOut ? '<col style="width:9%"><col style="width:19%"><col style="width:23%"><col style="width:37%"><col style="width:6%"><col style="width:6%">'
        : '<col style="width:9%"><col style="width:29%"><col style="width:17%"><col style="width:33%"><col style="width:6%"><col style="width:6%">') + '</colgroup><thead><tr><td colspan="6" class="hd">' +
        '<div class="ban"><div><div class="t1">Logistics Warehouse · ArcBest' + (site ? ' · ' + site : '') + '</div><div class="t2">' + (isOut ? '↑ OUTBOUND' : '↓ INBOUND') + ' load summary</div></div>' +
        '<div class="r"><div class="t3">' + esc(fmtD(d, true)) + '</div><div class="m2">' + list.length + ' load' + (list.length === 1 ? '' : 's') + (units ? ' · ' + units + ' units' : '') + ' · Printed ' + printed + '</div></div></div>' +
        '</td></tr><tr><th>Appt</th><th>' + (isOut ? 'Order # / carrier' : 'PO / SO / carrier') + '</th><th>' + (isOut ? 'Ship to' : 'Origin') + '</th><th>Units on the load</th><th class="c">Qty</th><th class="c">Door</th></tr></thead><tbody>' +
        list.map(isOut ? outRow : inRow).join('') + '</tbody></table></section>';
    };
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Load summary ' + d + '</title><style>' +
      '@page{size:letter portrait;margin:0.35in}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.pg{page-break-after:always;break-after:page}.pg:last-child{page-break-after:auto;break-after:auto}' +
      'table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11.5px}thead{display:table-header-group}tr{page-break-inside:avoid;break-inside:avoid}' +
      'td.hd{border:0;padding:0 0 6px}.ban{display:flex;justify-content:space-between;align-items:flex-end;border:3px solid #16181B;padding:8px 12px}.in .ban,.in th{background:#fff;color:#16181B}.out .ban,.out th{background:#16181B;color:#fff}' +
      '.t1{font-size:10.5px}.t2{font-size:22px;font-weight:bold;letter-spacing:.5px}.r{text-align:right}.t3{font-size:16px;font-weight:bold}.m2{font-size:10px;opacity:.95}' +
      'th{text-align:left;padding:5px 6px;font-size:10.5px;border:1px solid #16181B;border-bottom-width:2px}' +
      'tbody td{border:1px solid #999;padding:4px 6px;vertical-align:top;overflow:hidden;overflow-wrap:anywhere}tbody tr:nth-child(even) td{background:#F5F5F5}' +
      '.tm{font-weight:bold;white-space:nowrap}.ref{font-size:12.5px;white-space:nowrap}.sm{font-size:9.5px;color:#444}.it{line-height:1.35}.c{text-align:center}.u{font-size:14px;font-weight:bold}.dr{font-size:16px;font-weight:bold}' +
      '.stt{font-size:8.5px;font-weight:bold;text-transform:uppercase;color:#555;margin-top:2px}.ca{display:inline-block;background:#16181B;color:#fff;font-size:8.5px;font-weight:bold;padding:0 4px}.miss{color:#7A4900;font-weight:bold;font-size:10.5px}' +
      '.bar{position:sticky;top:0;background:#16181B;color:#fff;padding:10px;text-align:center;font-family:Arial;z-index:2}.bar button{font-size:15px;padding:8px 18px;margin:0 6px;cursor:pointer}' +
      '@media print{.bar{display:none}}@media screen{body{background:#ddd}.pg{background:#fff;width:8.5in;min-height:11in;margin:14px auto;padding:0.35in;box-shadow:0 2px 8px rgba(0,0,0,.2)}}' +
      '</style></head><body><div class="bar"><button onclick="window.print()">Print</button><button onclick="window.close()">Close</button></div>' +
      sect('IN') + sect('OUT') + '<script>setTimeout(function(){window.print()},400)<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to print the load summary.', true); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  // v2.4.0 — outbound staging sheet, one load per page: where it goes, what units, a line per unit to write the serial
  // and check it off as it's pulled and loaded. From the board (all of the day's open outbound loads) or a load's window.
  function printStagingSheets(d, appts) {
    const list = (appts || []).filter((a) => a.direction === 'OUT').sort((x, y) => x.local_time.localeCompare(y.local_time));
    if (!list.length) { toast('No open outbound loads this day.', true); return; }
    const printed = esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
    const unitsOf = (a) => (a.order && a.order.found ? (a.order.lines || []).reduce((t, l) => t + Math.max(1, Number(l.qty) || 0), 0) + (a.order.ca ? 1 : 0) : 99);   // CA warning takes a row's space
    const page = (a) => {
      const o = a.order || { found: false };
      const units = [];
      (o.lines || []).forEach((l) => { for (let i = 0; i < Math.max(1, Number(l.qty) || 0) && i < 60; i++) units.push(l); });
      const blanks = o.found ? 2 : 10;
      const rows = units.map((l, i) => '<tr><td class="c n">' + (i + 1) + '</td><td class="b">' + esc(l.item) + '</td><td>' + esc(l.model) + (/california/i.test(l.ship_to) ? ' <span class="ca">CA ONLY</span>' : '') + '</td><td class="w"></td><td class="w"></td><td class="ck"></td><td class="ck"></td></tr>').join('') +
        Array.from({ length: blanks }, (_, i) => '<tr><td class="c n">' + (units.length + i + 1) + '</td><td></td><td></td><td class="w"></td><td class="w"></td><td class="ck"></td><td class="ck"></td></tr>').join('');
      return '<div class="ld"><table><colgroup><col style="width:5%"><col style="width:17%"><col style="width:34%"><col style="width:20%"><col style="width:10%"><col style="width:7%"><col style="width:7%"></colgroup><thead><tr><td colspan="7" class="hd">' +
        '<div class="ban"><div><div class="t1">Logistics Warehouse · ArcBest · ↑ Outbound staging</div><div class="t2">Order ' + esc(a.ref_no) + '</div></div>' +
        '<div class="r"><div class="t3">' + esc(fmtD(a.local_date, true)) + ' · ' + fmtT(a.local_time) + '</div><div class="m2">' + esc(carrierOf(a)) + (a.door ? ' · Door ' + esc(a.door) : '') + ' · Printed ' + printed + '</div></div></div>' +
        (o.found
          ? '<div class="info"><div><span class="k">Ship to</span><b>' + esc(o.dealer || '') + '</b><br>' + esc(o.address || '') + ', ' + esc([o.city, o.state].filter(Boolean).join(', ')) + ' ' + esc(o.zip || '') + (o.comments ? '<div class="sm">' + esc(o.comments) + '</div>' : '') + '</div>' +
            '<div class="tot"><span class="k">Units</span><div class="big">' + esc(o.units) + '</div>' + (o.load_id ? '<div class="sm">Load ' + esc(o.load_id) + '</div>' : '') + '</div></div>' +
            (o.ca ? '<div class="cabox">California-only units on this load — pull the CA units listed below.</div>' : '')
          : '<div class="cabox">Order ' + esc(a.ref_no) + ' is not on ArcBest\'s open-orders list. Stage from the BOL and write the units below.</div>') +
        '</td></tr><tr><th>#</th><th>Item #</th><th>Model / color</th><th>Serial # (write in)</th><th>Location</th><th>Pulled</th><th>Loaded</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="sign"><div>Staged by ____________________</div><div>Loaded by ____________________</div><div>Seal # ______________</div></div></div>';
    };
    // two short loads (7 units or fewer) share a page, with a cut line; bigger loads get their own page
    const pages = [];
    for (let i = 0; i < list.length; i++) {
      if (unitsOf(list[i]) <= 7 && list[i + 1] && unitsOf(list[i + 1]) <= 7) { pages.push('<section class="pg two">' + page(list[i]) + '<div class="cut"></div>' + page(list[i + 1]) + '</section>'); i++; }
      else pages.push('<section class="pg">' + page(list[i]) + '</section>');
    }
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Staging sheets ' + d + '</title><style>' +
      '@page{size:letter portrait;margin:0.35in}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.pg{page-break-after:always;break-after:page}.pg:last-child{page-break-after:auto;break-after:auto}' +
      'table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}thead{display:table-header-group}tr{page-break-inside:avoid;break-inside:avoid}' +
      'td.hd{border:0;padding:0 0 6px}.ban{display:flex;justify-content:space-between;align-items:flex-end;background:#16181B;color:#fff;padding:8px 12px;margin-bottom:6px}' +
      '.t1{font-size:10.5px}.t2{font-size:26px;font-weight:bold;letter-spacing:1px}.r{text-align:right}.t3{font-size:16px;font-weight:bold}.m2{font-size:10px;opacity:.95}' +
      '.info{display:flex;gap:10px;font-size:12.5px}.info>div{border:1px solid #999;padding:6px 9px}.info>div:first-child{flex:1}.info .tot{width:1.3in;text-align:center}.k{display:block;font-size:9px;text-transform:uppercase;letter-spacing:1px;color:#666}.big{font-size:30px;font-weight:bold;line-height:1}.sm{font-size:10px;color:#444;margin-top:2px}' +
      '.cabox{margin-top:6px;border:3px solid #16181B;background:#fff;padding:6px 9px;font-weight:bold;font-size:12.5px}' +
      'th{background:#16181B;color:#fff;text-align:left;padding:6px 5px;font-size:11px;border:1px solid #16181B}' +
      'tbody td{border:1px solid #888;padding:3px 6px;height:0.42in;vertical-align:middle;overflow:hidden}td.w{background:#F5F5F5}td.ck{text-align:center}.c{text-align:center}.n{color:#666}.b{font-weight:bold}' +
      '.ca{display:inline-block;background:#16181B;color:#fff;font-size:9px;font-weight:bold;padding:1px 5px;margin-left:4px}' +
      '.sign{display:flex;justify-content:space-between;margin-top:14px;font-size:12px}' +
      '.two .ld{height:4.95in;overflow:hidden}.two tbody td{height:0.34in}.two .sign{margin-top:8px}.cut{border-top:1px dashed #999;margin:0.12in 0 0.16in}' +
      '.bar{position:sticky;top:0;background:#16181B;color:#fff;padding:10px;text-align:center;font-family:Arial;z-index:2}.bar button{font-size:15px;padding:8px 18px;margin:0 6px;cursor:pointer}' +
      '@media print{.bar{display:none}}@media screen{body{background:#ddd}.pg{background:#fff;width:8.5in;min-height:11in;margin:14px auto;padding:0.35in;box-shadow:0 2px 8px rgba(0,0,0,.2)}}' +
      '</style></head><body><div class="bar"><button onclick="window.print()">Print</button><button onclick="window.close()">Close</button></div>' +
      pages.join('') + '<script>setTimeout(function(){window.print()},400)<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to print the staging sheets.', true); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  // ---------- WMS load list email (any day, on demand) ----------
  function wmsModal(d) {
    const st = (S.team.data && S.team.data.settings) || (S.team.cal && S.team.cal.settings) || {};
    const m = modal('Email WMS load list', '<p>Sends <b>' + esc(fmtD(d, true)) + '</b>: appointment times, carriers and PO/BOL numbers (inbound and outbound), with a spreadsheet and the printable dock sheet (PDF) attached.</p>' +
      '<div class="field" style="margin-top:12px"><label>Send to</label><textarea class="input" id="wTo" rows="2">' + esc(st.wms_emails || '') + '</textarea><div class="hint">Separate with commas. The 5 AM email always goes to the list in Settings.</div></div>',
    '<button class="btn btn-ghost" type="button" id="wX">Cancel</button><button class="btn btn-red" type="button" id="wGo">Send now</button>');
    $('#wX', m.el).onclick = m.close;
    $('#wGo', m.el).onclick = async () => {
      busy(true, 'Sending…');
      try {
        const r = await trpc('appt_admin_send_wms', { p_date: d, p_to: $('#wTo').value });
        if (!r.ok) { toast(r.message, true); return; }
        m.close(); toast('Queued: ' + r.count + ' load' + (r.count === 1 ? '' : 's') + ' to ' + r.to + '. Arrives within a minute.');
      } catch (e) { if (e.message !== 'signed_out') toast(e.message, true); } finally { busy(false); }
    };
  }

  // ---------- month calendar ----------
  async function vCalendar() {
    if (!S.team.calMonth) S.team.calMonth = ctNow().date.slice(0, 7);
    const ym = S.team.calMonth, first = pd(ym + '-01');
    app().innerHTML = '<div class="board-ctrl"><button class="btn btn-ghost btn-sm" type="button" id="cPrev">‹</button>' +
      '<div class="date-lbl">' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][first.getMonth()] + ' ' + first.getFullYear() + '</div>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="cNext">›</button><button class="btn btn-ghost btn-sm" type="button" id="cToday">This month</button>' +
      '<span style="flex:1"></span><button class="btn btn-black btn-sm" type="button" id="cCsv">Export month (CSV)</button></div>' +
      '<div class="tiles" id="cStats"></div><div class="cal" id="cal"><div class="skel" style="height:420px;grid-column:1/-1"></div></div><div id="cDay"></div>';
    const mv = (n) => { const d = pd(ym + '-01'); d.setMonth(d.getMonth() + n); S.team.calMonth = ds(d).slice(0, 7); S.team.calSel = null; vCalendar(); };
    $('#cPrev').onclick = () => mv(-1); $('#cNext').onclick = () => mv(1);
    $('#cToday').onclick = () => { S.team.calMonth = ctNow().date.slice(0, 7); S.team.calSel = ctNow().date; vCalendar(); };
    $('#cCsv').onclick = exportMonthCsv;
    await loadCal();
  }
  async function loadCal() {
    const ym = S.team.calMonth, first = pd(ym + '-01');
    const gridStart = addDays(ym + '-01', -first.getDay());
    const last = pd(ym + '-01'); last.setMonth(last.getMonth() + 1); last.setDate(0);
    const gridEnd = addDays(ds(last), 6 - last.getDay());
    try {
      const r = await trpc('appt_admin_board', { p_from: gridStart, p_to: gridEnd });
      if (!r.ok) { toast(r.message, true); return; }
      S.team.cal = Object.assign(r, { gridStart, gridEnd, monthEnd: ds(last) });
      renderCal();
    } catch (e) { if (e.message !== 'signed_out') $('#cal').innerHTML = '<div class="note bad" style="grid-column:1/-1">' + esc(e.message) + '</div>'; }
  }
  function renderCal() {
    const C = S.team.cal, st = C.settings, ym = S.team.calMonth, today = ctNow().date;
    const inMonth = (d) => d.slice(0, 7) === ym;
    const byDay = {};
    C.appointments.forEach((a) => { (byDay[a.local_date] = byDay[a.local_date] || []).push(a); });
    // month summary
    const mon = C.appointments.filter((a) => inMonth(a.local_date));
    const live = mon.filter((a) => a.status !== 'CANCELLED');
    const arrived = live.filter((a) => a.arrived_at);
    const onTime = arrived.filter((a) => new Date(a.arrived_at) <= new Date(new Date(a.start_at).getTime() + 15 * 60000)).length;
    const turns = live.filter((a) => a.arrived_at && a.done_at).map((a) => (new Date(a.done_at) - new Date(a.arrived_at)) / 60000).filter((m) => m >= 0 && m < 24 * 60);
    const avgTurn = turns.length ? Math.round(turns.reduce((x, y) => x + y, 0) / turns.length) : null;
    const nIn = live.filter((a) => a.direction === 'IN').length;
    $('#cStats').innerHTML =
      tile('Booked', live.length, nIn + ' in · ' + (live.length - nIn) + ' out') +
      tile('Done', live.filter((a) => a.status === 'DONE').length, mon.filter((a) => a.status === 'CANCELLED').length + ' cancelled') +
      tile('On-time arrival', arrived.length ? Math.round(onTime / arrived.length * 100) + '%' : '—', 'within 15 min · ' + live.filter((a) => a.status === 'NO_SHOW').length + ' no-shows', 'amber') +
      tile('Avg time on site', avgTurn == null ? '—' : avgTurn + 'm', 'check-in to done · ' + turns.length + ' loads', 'dark');
    // grid
    const cells = [];
    for (let d = C.gridStart; d <= C.gridEnd; d = addDays(d, 1)) cells.push(d);
    const bar = (n, max, cls) => max ? '<div class="cbar ' + cls + '"><i style="width:' + Math.min(100, Math.round(n / max * 100)) + '%"></i></div>' : '';
    $('#cal').innerHTML = DOW.map((w) => '<div class="cal-h">' + w + '</div>').join('') + cells.map((d) => {
      const h = st.hours.find((x) => x.dow === pd(d).getDay()), open = h && h.is_open;
      const list = (byDay[d] || []).filter((a) => a.status !== 'CANCELLED');
      const ni = list.filter((a) => a.direction === 'IN').length, no = list.length - ni;
      const blk = C.blocks.filter((b) => b.date === d);
      const full = (n, max) => max && n >= max ? ' full' : '';
      return '<button type="button" class="cal-d' + (inMonth(d) ? '' : ' other') + (open ? '' : ' closed') + (d === today ? ' today' : '') + (d === S.team.calSel ? ' on' : '') + '" data-d="' + d + '">' +
        '<div class="cn">' + pd(d).getDate() + '</div>' +
        (open || list.length ? '<div class="cl in' + full(ni, st.daily_max_in) + '"><span>In</span><b>' + ni + (st.daily_max_in ? '<small>/' + st.daily_max_in + '</small>' : '') + '</b></div>' + bar(ni, st.daily_max_in, 'in') +
          '<div class="cl out' + full(no, st.daily_max_out) + '"><span>Out</span><b>' + no + (st.daily_max_out ? '<small>/' + st.daily_max_out + '</small>' : '') + '</b></div>' + bar(no, st.daily_max_out, 'out')
          : '<div class="cx">Closed</div>') +
        (blk.length ? '<div class="cb">' + esc(blk[0].reason || 'Blocked') + (blk.length > 1 ? ' +' + (blk.length - 1) : '') + '</div>' : '') + '</button>';
    }).join('');
    $$('#cal .cal-d').forEach((b) => b.onclick = () => { S.team.calSel = b.dataset.d; renderCal(); const el = $('#cDay'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    renderCalDay();
  }
  function renderCalDay() {
    const C = S.team.cal, d = S.team.calSel, el = $('#cDay');
    if (!d) { el.innerHTML = '<div class="hint" style="margin-top:12px">Tap a day to see its loads.</div>'; return; }
    const list = C.appointments.filter((a) => a.local_date === d).sort((x, y) => (x.local_time + x.direction).localeCompare(y.local_time + y.direction));
    const live = list.filter((a) => a.status !== 'CANCELLED');
    const ni = live.filter((a) => a.direction === 'IN').length;
    const blk = C.blocks.filter((b) => b.date === d);
    const row = (a) => '<div class="list-row cal-row' + (a.status === 'CANCELLED' ? ' cxl' : '') + '" data-id="' + a.id + '" role="button" tabindex="0">' +
      '<div class="ct">' + fmtT(a.local_time) + '</div><span class="dirtag ' + a.direction + '">' + (a.direction === 'IN' ? 'In' : 'Out') + '</span>' +
      '<div class="grow"><div class="t">' + esc(carrierLong(a)) + '</div><div class="s">PO/BOL <b>' + esc(a.ref_no) + '</b> · ' + esc(a.trailer_type) + ' · ' + esc(a.conf_no) + '</div>' +
      (a.ship && a.ship.length ? '<div class="ship-line">' + esc(shipTxt(a.ship)) + '</div>' : '<div class="ship-line none">No shipment info yet</div>') + '</div>' +
      '<div class="chips-r">' + (a.door ? '<span class="door-chip">Door ' + esc(a.door) + '</span>' : '') + '<span class="st st-' + a.status + '">' + STATUS[a.status] + '</span></div></div>';
    el.innerHTML = '<div class="card" style="margin-top:16px"><div class="card-head"><h2>' + esc(fmtD(d, true)) + ' · ' + ni + ' in · ' + (live.length - ni) + ' out</h2>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm" type="button" id="cdPrint">Print dock sheet</button><button class="btn btn-ghost btn-sm" type="button" id="cdWms">Email WMS list</button><button class="btn btn-ghost btn-sm" type="button" id="cdBoard">Open dock board</button>' + (canEdit() ? '<button class="btn btn-red btn-sm" type="button" id="cdBook">+ Book</button>' : '') + '</div></div>' +
      '<div class="card-body flush">' + (blk.length ? blk.map((b) => '<div class="list-row"><div class="grow s">' + (b.start ? fmtT(b.start) + ' – ' + fmtT(b.end) : 'All day') + ' · ' + esc(b.reason || 'Blocked') + '</div></div>').join('') : '') +
      (list.length ? list.map(row).join('') : '<div class="empty">No appointments this day.</div>') + '</div></div>';
    $$('#cDay .cal-row').forEach((r) => r.onclick = () => apptModal(Number(r.dataset.id)));
    $('#cdBoard').onclick = () => { S.team.date = d; go('board'); };
    $('#cdWms').onclick = () => wmsModal(d);
    $('#cdPrint').onclick = () => printDockSheet(d, list);
    const bk = $('#cdBook'); if (bk) bk.onclick = () => teamBookModal({ date: d });
  }
  function exportMonthCsv() {
    const C = S.team.cal; if (!C) return;
    const ym = S.team.calMonth;
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['Date', 'Time', 'Direction', 'Confirmation', 'PO/BOL', 'Origin', 'Model', 'Qty', 'Carrier', 'SCAC', 'Trailer type', 'Trailer #', 'Status', 'Door', 'Checked in', 'At door', 'Done', 'Booked by', 'Contact', 'Phone', 'Email', 'Actual carrier', 'Driver', 'Driver phone']];
    C.appointments.filter((a) => a.local_date.slice(0, 7) === ym).sort((x, y) => (x.local_date + x.local_time).localeCompare(y.local_date + y.local_time)).forEach((a) => rows.push([
      a.local_date, fmtT(a.local_time), DIRNAME[a.direction], a.conf_no, a.ref_no,
      (a.ship || []).map((s) => s.origin).join('; '), (a.ship || []).map((s) => s.model).join('; '), (a.ship || []).map((s) => s.qty).join('; '), a.carrier_name, a.scac, a.trailer_type, a.trailer_no, STATUS[a.status], a.door,
      fmtStamp(a.arrived_at), fmtStamp(a.at_door_at), fmtStamp(a.done_at), a.booked_by === 'carrier' ? 'Carrier online' : a.booked_by, a.contact_name, a.phone, a.email, a.actual_carrier, a.driver_name, a.driver_phone]));
    const url = URL.createObjectURL(new Blob(['﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
    const l = document.createElement('a'); l.href = url; l.download = 'LWH-ArcBest-dock-appointments-' + ym + '.csv'; document.body.appendChild(l); l.click(); l.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function vSearch() {
    app().innerHTML = '<div class="page-head"><div><h1>Search</h1><p>Confirmation #, PO/BOL, carrier, SCAC, email or trailer #.</p></div></div>' +
      '<input class="input big" id="sq" placeholder="Search…" autocomplete="off" style="margin-bottom:14px"><div class="card"><div class="card-body flush" id="sres"><div class="empty">Type at least 2 characters.</div></div></div>' +
      '<div class="card"><div class="card-head"><h2>Refused bookings · last 7 days</h2></div><div class="card-body flush" id="refList"><div class="skel" style="height:50px"></div></div></div>';
    loadRefusals();
    let t;
    $('#sq').oninput = (e) => { clearTimeout(t); t = setTimeout(async () => {
      try {
        const r = await trpc('appt_admin_search', { p_q: e.target.value });
        S.team.search = r.items || [];
        $('#sres').innerHTML = S.team.search.length ? S.team.search.map((a) => '<div class="list-row" style="cursor:pointer" data-id="' + a.id + '"><div class="grow"><div class="t">' + esc(a.conf_no) + ' · ' + esc(a.carrier_name) + '</div>' +
          '<div class="s">' + DIRNAME[a.direction] + ' · ' + esc(fmtD(a.local_date)) + ' ' + fmtT(a.local_time) + ' · PO/BOL ' + esc(a.ref_no) + '</div></div><span class="st st-' + a.status + '">' + STATUS[a.status] + '</span></div>').join('')
          : '<div class="empty">No matches.</div>';
        $$('#sres [data-id]').forEach((x) => x.onclick = () => apptModal(Number(x.dataset.id)));
      } catch (er) { /* handled */ }
    }, 250); };
    $('#sq').focus();
  }

  // v2.9.0 — every booking, reschedule or change the server turned down, with the exact message the person saw
  async function loadRefusals() {
    try {
      const r = await trpc('appt_admin_refusals', { p_days: 7 }), box = $('#refList');
      if (!box) return;
      if (!r.ok) { box.innerHTML = '<div class="empty">' + esc(r.message) + '</div>'; return; }
      const ACT = { book: 'Book', 'book several': 'Book Several', reschedule: 'Reschedule', change: 'Edit' };
      box.innerHTML = (r.items || []).length ? r.items.map((x) => '<div class="list-row"><div class="grow"><div class="t">' + esc(x.ref_no || 'No order / PO #') + (x.carrier_name ? ' · ' + esc(x.carrier_name) : '') + '</div>' +
        '<div class="s"><b>' + esc(x.message || x.code || 'Refused') + '</b></div>' +
        '<div class="s">' + esc(fmtStamp(x.at)) + ' · ' + esc(ACT[x.action] || x.action) + ' by ' + esc(x.who || 'unknown') + (x.source === 'team' ? ' (team)' : ' (carrier page)') +
        (x.direction ? ' · ' + esc(DIRNAME[x.direction] || x.direction) : '') + (x.want_date ? ' · wanted ' + esc(fmtD(x.want_date)) + ' ' + fmtT(x.want_time) : '') + (x.override ? ' · Override was ticked' : '') + '</div>' + reachHtml(x.contact && x.contact !== x.who ? x.contact : '', x.email, x.phone) + '</div></div>').join('')
        : '<div class="empty">No refused bookings.</div>';
    } catch (e) { const box = $('#refList'); if (box) box.innerHTML = '<div class="empty">Could not load this list.</div>'; }
  }

  const mailLink = (e) => '<a href="mailto:' + esc(e) + '">' + esc(e) + '</a>';
  const reachHtml = (name, email, phone) => { const p = [name ? esc(name) : '', phone ? telLink(phone) : '', email ? mailLink(email) : ''].filter(Boolean); return p.length ? '<div class="s">' + p.join(' · ') + '</div>' : ''; };

  // v2.11.0 — Who's Booking: one line per person, how to reach them, and whether they are running into trouble
  // v4.0.0 — Performance: what the dock did, from the same appointments the board uses (no extra data is stored)
  const ST_POS = { AK:[1,1],ME:[1,11],VT:[2,10],NH:[2,11],WA:[3,1],ID:[3,2],MT:[3,3],ND:[3,4],MN:[3,5],IL:[3,6],WI:[3,7],MI:[3,8],NY:[3,9],RI:[3,10],MA:[3,11],OR:[4,1],NV:[4,2],WY:[4,3],SD:[4,4],IA:[4,5],IN:[4,6],OH:[4,7],PA:[4,8],NJ:[4,9],CT:[4,10],
    CA:[5,1],UT:[5,2],CO:[5,3],NE:[5,4],MO:[5,5],KY:[5,6],WV:[5,7],VA:[5,8],MD:[5,9],DE:[5,10],AZ:[6,2],NM:[6,3],KS:[6,4],AR:[6,5],TN:[6,6],NC:[6,7],SC:[6,8],DC:[6,9],OK:[7,4],LA:[7,5],MS:[7,6],AL:[7,7],GA:[7,8],HI:[8,1],TX:[8,4],FL:[8,9] };
  const median = (v) => { if (!v.length) return null; const x = v.slice().sort((p, q) => p - q), h = x.length >> 1; return x.length % 2 ? x[h] : (x[h - 1] + x[h]) / 2; };
  // trucking companies: the name on the truck, or the booking's name unless it is just the broker. LLC, Inc and capitals don't split a company in two.
  const BROKER = /^(arc ?best|arrive)/i;
  const BROKER_ONLY = /^(arc ?best|arriver?( logistics)?( ?\(arvy\))?)$/i;   // typed as the truck's name, usually from Same as booking
  const haulerOf = (a) => { const t = String(a.actual_carrier || '').trim(), b = String(a.carrier_name || '').trim(); return t && !BROKER_ONLY.test(t) ? t : BROKER.test(b) ? '' : b; };
  const haulKey = (n) => n.toUpperCase().replace(/&/g, ' AND ').replace(/[^A-Z0-9 ]/g, ' ').replace(/\b(LLC|INC|CORP|CO|LTD)\b/g, ' ').replace(/TRANSPORTATION/g, 'TRANSPORT').replace(/\s+/g, ' ').trim();
  function haulers(done) {
    const by = new Map();
    done.forEach((a) => {
      const n = haulerOf(a), k = haulKey(n); if (!k) return;
      const x = by.get(k) || { k, n, IN: 0, OUT: 0, l: [] };
      if (n !== n.toUpperCase() && x.n === x.n.toUpperCase()) x.n = n;   // prefer the version that isn't all capitals
      x[a.direction]++; x.l.push(a); by.set(k, x);
    });
    return [...by.values()].sort((x, y) => y.l.length - x.l.length || x.n.localeCompare(y.n));
  }
  function haulersHtml(H, done) {
    const named = H.reduce((t, x) => t + x.l.length, 0); if (!named) return '';
    const once = H.filter((x) => x.l.length === 1).length, reg = H.filter((x) => x.l.length >= 3).slice(0, 10), mx = Math.max(1, ...H.map((x) => x.l.length));
    const side = (dir) => { const h = H.filter((x) => x[dir]); return h.length ? '<div><b>' + h.length + '</b><span>companies ' + (dir === 'IN' ? 'brought ' : 'picked up ') + nLoads(h.reduce((t, x) => t + x[dir], 0)) + '<br>' + h.filter((x) => x[dir] === 1).length + ' came only once</span></div>' : ''; };
    const min = (x) => { const v = x.l.filter((a) => a.at_door_at && a.done_at).map((a) => (Date.parse(a.done_at) - Date.parse(a.at_door_at)) / 60000).filter((t) => t >= 1 && t <= 600); return v.length >= 3 ? Math.round(median(v)) + ' min' : '–'; };
    return '<section class="wide hl"><h2>Who\'s hauling</h2><p class="hl-lead">' + H.length + ' trucking companies in all. ' + Math.round(once / H.length * 100) + '% of them came just once.</p>' +
      '<div class="hl-two">' + side('OUT') + side('IN') + '</div>' +
      '<p class="pf-key"><i class="o"></i>Outbound <i class="i"></i>Inbound <i class="b"></i>Both <span class="hl-tip">Each square is one company. Bigger means more loads. Select one to see them.</span></p>' +
      '<div class="hl-map">' + H.map((x, i) => '<button type="button" data-h="' + i + '" class="' + (x.IN && x.OUT ? 'b' : x.IN ? 'i' : 'o') + '" style="--s:' + (x.l.length === 1 ? 1 : x.l.length < 4 ? 2 : x.l.length < 9 ? 3 : 4) + '" title="' + esc(x.n) + ': ' + nLoads(x.l.length) + '" aria-label="' + esc(x.n) + ', ' + nLoads(x.l.length) + '">' + (x.l.length > 1 ? '<b>' + x.l.length + '</b>' : '') + (x.l.length > 3 ? '<span>' + esc(x.n) + '</span>' : '') + '</button>').join('') + '</div><div id="hlBox" aria-live="polite"></div>' +
      (reg.length ? '<h3>The regulars</h3><div class="hl-reg"><div class="hl-r hd"><span>Trucking company</span><i></i><b>Loads</b><b>At door</b></div>' + reg.map((x) => '<button type="button" class="hl-r" data-h="' + H.indexOf(x) + '"><span>' + esc(x.n) + '</span><i><u style="width:' + (x.OUT / mx * 100).toFixed(1) + '%"></u><s style="width:' + (x.IN / mx * 100).toFixed(1) + '%"></s></i><b>' + x.l.length + '</b><b>' + min(x) + '</b></button>').join('') + '</div>' : '') +
      '<p class="hint">Based on the ' + named + ' of ' + nLoads(done.length) + ' with a trucking company recorded. ArcBest and Arrive bookings count only when the name on the truck was entered. Different spellings count as different companies.</p></section>';
  }
  function haulerBox(x) {
    const l = x.l.slice().sort((p, q) => q.start_at.localeCompare(p.start_at));
    $('#hlBox').innerHTML = '<div class="hl-box"><b>' + esc(x.n) + '</b><span>' + nLoads(l.length) + '</span><ul>' + l.slice(0, 30).map((a) => '<li>' + esc(fmtD(a.local_date)) + ' · ' + (a.direction === 'IN' ? '↓ In' : '↑ Out') + ' · ' + esc(a.ref_no) + (a.order && a.order.found ? ' · ' + esc([a.order.city, a.order.state].filter(Boolean).join(', ')) : '') + (a.door ? ' · Door ' + esc(a.door) : '') + '</li>').join('') + '</ul></div>';
  }
  async function vStats() {
    const T = S.team, today = ctNow().date;
    T.statDays = T.statDays || 30;
    app().innerHTML = '<div class="pf-top"><h1>Dock performance</h1><div class="pf-seg">' + [[7, '7 days'], [30, '30 days'], [60, '60 days']].map(([n, l]) => '<button type="button" data-n="' + n + '" class="' + (T.statDays === n ? 'on' : '') + '">' + l + '</button>').join('') + '</div></div><div id="pf"><div class="skel" style="height:360px"></div></div>';
    $$('.pf-seg button').forEach((b) => b.onclick = () => { T.statDays = Number(b.dataset.n); vStats(); });
    const from = addDays(today, 1 - T.statDays);
    let r; try { r = await trpc('appt_admin_board', { p_from: from, p_to: today }); } catch (e) { if (e.message !== 'signed_out') $('#pf').innerHTML = '<div class="note bad">' + esc(e.message) + '</div>'; return; }
    if (!r.ok || S.view !== 'stats') { if (r && r.message) $('#pf').innerHTML = '<div class="note bad">' + esc(r.message) + '</div>'; return; }
    setTeamSites(r.sites, r.site_id);
    const all = r.appointments.filter((a) => a.status !== 'CANCELLED'), done = all.filter((a) => a.status === 'DONE');
    const n = (dir) => done.filter((a) => a.direction === dir).length;
    const mins = done.filter((a) => a.at_door_at && a.done_at).map((a) => (Date.parse(a.done_at) - Date.parse(a.at_door_at)) / 60000).filter((x) => x >= 1 && x <= 600);
    const seen = all.filter((a) => a.arrived_at), ontime = seen.filter((a) => Date.parse(a.arrived_at) <= Date.parse(a.start_at) + 15 * 60000).length;
    const med = median(mins), by = {}; let units = 0;
    done.filter((a) => a.direction === 'OUT' && a.order && a.order.found).forEach((a) => { const s = String(a.order.state || '').toUpperCase(), x = by[s] = by[s] || { l: 0, u: 0 }; x.l++; x.u += Number(a.order.units) || 0; units += Number(a.order.units) || 0; });
    const states = Object.keys(by).filter((s) => ST_POS[s]), top = Math.max(1, ...states.map((s) => by[s].l));
    const lv = (v) => (v > top * .66 ? 4 : v > top * .4 ? 3 : v > top * .18 ? 2 : 1);
    const map = Object.entries(ST_POS).map(([s, [y, x]]) => '<div class="st' + (by[s] ? ' s' + lv(by[s].l) : '') + '" style="grid-row:' + y + ';grid-column:' + x + '"' + (by[s] ? ' title="' + s + ': ' + nLoads(by[s].l) + ', ' + nUnits(by[s].u) + '"' : '') + '>' + s + (by[s] ? '<b>' + by[s].l + '</b>' : '') + '</div>').join('');
    // trucks per working day
    const days = {}; done.forEach((a) => { const x = days[a.local_date] = days[a.local_date] || { IN: 0, OUT: 0 }; x[a.direction]++; });
    const dk = Object.keys(days).sort(), dm = Math.max(1, ...dk.map((k) => days[k].IN + days[k].OUT));
    const hrs = {}; all.forEach((a) => { const h = Number(a.local_time.slice(0, 2)); hrs[h] = (hrs[h] || 0) + 1; });
    const hk = Object.keys(hrs).map(Number).sort((x, y) => x - y), hm = Math.max(1, ...Object.values(hrs));
    const dr = {}; done.forEach((a) => { if (a.door) dr[a.door] = (dr[a.door] || 0) + 1; });
    const dd = Object.keys(dr).sort((x, y) => x.localeCompare(y, 'en', { numeric: true })), dx = Math.max(1, ...Object.values(dr));
    const noDoor = done.filter((a) => !a.door).length, H = haulers(done);
    const row = (l, v, mx, t) => '<div class="pf-row"><span>' + l + '</span><i><u style="width:' + (v / mx * 100).toFixed(1) + '%"></u></i><b>' + (t || v) + '</b></div>';
    const h12 = (h) => (h % 12 || 12) + ' ' + (h < 12 ? 'AM' : 'PM');
    $('#pf').innerHTML = '<section class="pf-hero"><div class="pf-say"><span class="pf-big">' + done.length + '</span><h2>trucks handled in ' + (T.statDays === 7 ? 'the last week' : 'the last ' + T.statDays + ' days') + '</h2><p>' + n('IN') + ' inbound, ' + n('OUT') + ' outbound' + (r.settings.site_short ? ' at ' + esc(r.settings.site_short) : '') + '</p></div>' +
      '<div><div class="pf-map">' + map + '</div><p class="pf-cap">Outbound loads by state' + (units ? ': ' + units.toLocaleString() + ' units to ' + states.length + ' states' : '') + '. Counts loads on ArcBest\'s order list.</p></div></section>' +
      '<section class="pf-nums"><div><b>' + (med == null ? '–' : Math.round(med) + '<small> min</small>') + '</b><span>typical time at the door</span></div>' +
      '<div><b>' + (seen.length ? Math.round(ontime / seen.length * 100) + '<small>%</small>' : '–') + '</b><span>checked in within 15 minutes of their time</span></div>' +
      '<div><b>' + (dk.length ? Math.round(done.length / dk.length) : '–') + '</b><span>trucks on a normal day</span></div>' +
      '<div><b>' + all.filter((a) => a.status === 'NO_SHOW').length + '</b><span>no-shows</span></div></section>' +
      '<div class="pf-grid"><section class="wide"><h2>Trucks each day</h2><p class="pf-key"><i class="i"></i>Inbound <i class="o"></i>Outbound</p><div class="pf-days">' + dk.map((k) => '<div title="' + esc(fmtD(k)) + ': ' + days[k].IN + ' in, ' + days[k].OUT + ' out"><em>' + (days[k].IN + days[k].OUT) + '</em><s style="height:' + (days[k].OUT / dm * 150).toFixed(0) + 'px"></s><u style="height:' + (days[k].IN / dm * 150).toFixed(0) + 'px"></u><span>' + (pd(k).getMonth() + 1) + '/' + pd(k).getDate() + '</span></div>').join('') + '</div></section>' +
      '<section><h2>Busiest times</h2>' + hk.map((h) => row(h12(h), hrs[h], hm)).join('') + '</section>' +
      '<section><h2>Loads by door</h2>' + dd.map((k) => row('Door ' + esc(k), dr[k], dx)).join('') + (noDoor ? '<p class="hint">' + nLoads(noDoor) + ' had no door recorded.</p>' : '') + '</section>' + haulersHtml(H, done) + '</div>' +
      '<p class="pf-cap">Times come from when the team taps Check in, At door and Done, so late taps count as late trucks.</p>';
    $$('#pf [data-h]').forEach((b) => b.onclick = () => { $$('.hl-map .on').forEach((x) => x.classList.remove('on')); const q = $('.hl-map [data-h="' + b.dataset.h + '"]'); if (q) q.classList.add('on'); haulerBox(H[Number(b.dataset.h)]); if (b.classList.contains('hl-r')) $('#hlBox').scrollIntoView({ block: 'center', behavior: 'smooth' }); });
  }

  async function vPeople() {
    const days = S.team.peopleDays || 30;
    app().innerHTML = '<div class="page-head"><div><h1>Who\'s booking</h1><p>Everyone who booked or tried to, and how to reach them. Tap a person to see their latest loads.</p></div>' +
      '<div class="seg" id="ppDays">' + [7, 30, 90].map((n) => '<button type="button" data-n="' + n + '" class="' + (n === days ? 'on' : '') + '">' + n + ' days</button>').join('') + '</div></div>' +
      '<div class="card"><div class="card-body flush" id="ppList"><div class="skel" style="height:60px"></div></div></div>' +
      '<p class="hint">Names come from what people type when they book. Anything booked with the shared ArcBest login is listed under the contact name on the booking.</p>';
    $$('#ppDays button').forEach((b) => b.onclick = () => { S.team.peopleDays = Number(b.dataset.n); vPeople(); });
    let r;
    try { r = await trpc('appt_admin_people', { p_days: days }); } catch (e) { const l = $('#ppList'); if (l) l.innerHTML = '<div class="empty">Could not load this list.</div>'; return; }
    const box = $('#ppList'); if (!box) return;
    if (!r.ok) { box.innerHTML = '<div class="empty">' + esc(r.message) + '</div>'; return; }
    const P = r.people || [], n = (v, one, many) => v + ' ' + (v === 1 ? one : many || one + 's');
    box.innerHTML = P.length ? P.map((p, i) => '<div class="pp"><button type="button" class="list-row pp-row" data-i="' + i + '" aria-expanded="false"><div class="grow"><div class="t">' + esc(p.name || (p.emails[0] ? 'No name given' : 'Unknown')) +
        (p.refused ? ' <span class="st st-NO_SHOW">' + p.refused + ' refused</span>' : '') + '</div>' +
        '<div class="s">' + [n(p.booked, 'booking'), p.n_in && p.n_out ? p.n_in + ' in / ' + p.n_out + ' out' : p.n_in ? 'inbound' : p.n_out ? 'outbound' : '', p.upcoming ? p.upcoming + ' coming up' : '', p.moved ? p.moved + ' moved' : '', p.cancelled ? p.cancelled + ' cancelled' : '',
          p.last_at ? 'last booked ' + fmtStamp(p.last_at) : ''].filter(Boolean).map(esc).join(' · ') + '</div></div><span class="hint">▾</span></button>' +
        '<div class="pp-reach">' + p.phones.map(telLink).concat(p.emails.map(mailLink)).join(' · ') + (p.phones.length || p.emails.length ? '' : '<span class="hint">No phone or email on file</span>') + '</div>' +
        '<div class="pp-more" hidden></div></div>').join('') : '<div class="empty">No bookings in this time.</div>';
    $$('#ppList .pp-row').forEach((b) => b.onclick = () => {
      const p = P[Number(b.dataset.i)], m = $('.pp-more', b.parentElement), open = m.hidden;
      m.hidden = !open; b.setAttribute('aria-expanded', String(open));
      if (!open || m.dataset.done) return; m.dataset.done = '1';
      const how = [p.via_carrier ? n(p.via_carrier, 'booking') + ' on the carrier page' : '', p.booked - p.via_carrier ? n(p.booked - p.via_carrier, 'booking') + ' with the ' + p.logins.join(', ') + ' login' : ''].filter(Boolean).join(', ');
      m.innerHTML = (how ? '<div class="hint">' + esc(how) + '</div>' : '') +
        (p.last_refusal ? '<div class="note bad" style="margin:8px 0">Last refused ' + esc(fmtStamp(p.last_refusal.at)) + (p.last_refusal.ref_no ? ' on ' + esc(p.last_refusal.ref_no) : '') + ': <b>' + esc(p.last_refusal.message || '') + '</b></div>' : '') +
        (p.recent || []).map((a) => '<button type="button" class="pp-load" data-c="' + esc(a.conf_no) + '"><b>' + esc(a.ref_no) + '</b> · ' + esc(DIRNAME[a.direction]) + ' · ' + esc(fmtD(a.date)) + ' ' + fmtT(a.time) + ' <span class="st st-' + a.status + '">' + STATUS[a.status] + '</span></button>').join('');
      $$('.pp-load', m).forEach((x) => x.onclick = () => openTeamLoad(x.dataset.c));
    });
  }

  async function vBlocks() {
    const today = ctNow().date;
    app().innerHTML = '<div class="page-head"><div><h1>Block time</h1><p>Training, inventory, holidays — blocked times can\'t be booked.</p></div></div>' +
      (canEdit() ? '<form class="card" id="fBlk"><div class="card-head"><h2>Add a block</h2></div><div class="card-body">' +
      '<div class="row-2"><div class="field"><label>From date</label><input class="input" type="date" name="date" value="' + today + '" required></div><div class="field"><label>To date (optional)</label><input class="input" type="date" name="date_to"></div></div>' +
      '<label class="switch" style="margin-bottom:12px"><input type="checkbox" id="allDay"> All day</label>' +
      '<div class="row-2" id="blkTimes"><div class="field"><label>Start</label><input class="input" type="time" name="start" value="13:00" step="300"></div><div class="field"><label>End</label><input class="input" type="time" name="end" value="14:00" step="300"></div></div>' +
      '<div class="row-2"><div class="field"><label>Applies to</label><select class="input" name="direction"><option value="ALL">Inbound and outbound</option><option value="IN">Inbound only</option><option value="OUT">Outbound only</option></select></div>' +
      '<div class="field"><label>Reason</label><input class="input" name="reason" placeholder="Safety training" maxlength="120"></div></div>' +
      '<button class="btn btn-red" type="submit">Add block</button></div></form>' : '') +
      '<div class="card"><div class="card-head"><h2>Upcoming blocks</h2></div><div class="card-body flush" id="blkList"><div class="skel" style="height:50px"></div></div></div>';
    const f = $('#fBlk');
    if (f) {
      $('#allDay').onchange = (e) => { $('#blkTimes').hidden = e.target.checked; };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const p = Object.fromEntries(new FormData(f).entries());
        if ($('#allDay').checked) { p.start = ''; p.end = ''; }
        busy(true, 'Saving…');
        try {
          const r = await trpc('appt_admin_block_add', { p });
          if (!r.ok) { toast(r.message, true); return; }
          toast('Blocked ' + r.added + ' day' + (r.added > 1 ? 's' : '') + '.');
          if (r.conflicts) modal('Heads up', '<p><b>' + r.conflicts + '</b> booked appointment' + (r.conflicts > 1 ? 's fall' : ' falls') + ' inside this block. They were not moved — open them on the Dock Board to reschedule.</p>');
          vBlocks();
        } catch (er) { if (er.message !== 'signed_out') toast(er.message, true); } finally { busy(false); }
      };
    }
    try {
      const r = await trpc('appt_admin_board', { p_from: today, p_to: addDays(today, 60) });
      const bl = r.blocks || [];
      $('#blkList').innerHTML = bl.length ? bl.map((b) => '<div class="list-row"><div class="grow"><div class="t">' + esc(fmtD(b.date)) + ' · ' + (b.start ? fmtT(b.start) + ' – ' + fmtT(b.end) : 'All day') + '</div>' +
        '<div class="s">' + (b.direction === 'ALL' ? 'Inbound and outbound' : DIRNAME[b.direction] + ' only') + ' · ' + esc(b.reason || 'No reason') + ' · by ' + esc(b.created_by || '') + '</div></div>' +
        (canEdit() ? '<button class="btn btn-ghost btn-sm" type="button" data-unblock="' + b.id + '">Remove</button>' : '') + '</div>').join('') : '<div class="empty">No blocks in the next 60 days.</div>';
      $$('#blkList [data-unblock]').forEach((b) => b.onclick = () => delBlock(Number(b.dataset.unblock)));
    } catch (e) { /* handled */ }
  }
  async function delBlock(id) {
    if (!confirm('Remove this block? Those times become bookable again.')) return;
    const r = await trpc('appt_admin_block_del', { p_id: id });
    if (r.ok) { toast('Block removed.'); if (S.view === 'blocks') vBlocks(); else refreshBoard(true); }
  }

  async function vSettings() {
    app().innerHTML = '<div class="empty"><div class="spin dark"></div></div>';
    const today = ctNow().date;
    let R, U;
    try { R = await trpc('appt_admin_board', { p_from: today, p_to: today }); U = await trpc('appt_admin_users', { p_action: 'list' }); } catch (e) { return; }
    const s = R.settings, ed = canEdit(), dis = ed ? '' : ' disabled';
    const num = (n, l, v, h, min, max) => '<div class="field"><label>' + l + '</label><input class="input" type="number" name="' + n + '" value="' + v + '" min="' + min + '" max="' + max + '"' + dis + '>' + (h ? '<div class="hint">' + h + '</div>' : '') + '</div>';
    const sites = R.sites || [], allSites = !(R.me && R.me.sites && R.me.sites.length), multi = sites.length > 1;
    app().innerHTML = '<div class="page-head"><div><h1>Settings' + (multi ? ' · ' + esc(s.site_short || siteName(s.site_id, sites)) : '') + '</h1><p>' + (multi ? 'These settings are for this location only. Switch locations at the top. ' : '') + (s.updated_by ? 'Last changed by ' + esc(s.updated_by) + ' · ' + esc(fmtStamp(s.updated_at)) : '') + '</p></div></div>' +
      '<form id="fSet"><div class="grid grid-2">' +
      '<div class="card"><div class="card-head"><h2>Appointment slots</h2></div><div class="card-body">' +
      '<div class="field"><label>Appointment length</label><div class="seg" id="ivSeg">' + [15, 20, 30, 60].map((v) => '<button type="button" data-v="' + v + '" class="' + (s.interval_min === v ? 'on' : '') + '"' + dis + '>' + v + ' min</button>').join('') + '</div>' +
      '<div class="hint">30 = on the hour and half hour · 20 = three per hour · 15 = four per hour. Existing appointments keep their times.</div></div>' +
      '<div class="row-2">' + num('cap_in', 'Inbound trucks per slot', s.cap_in, 'Doors in use at once', 0, 20) + num('cap_out', 'Outbound trucks per slot', s.cap_out, '', 0, 20) + '</div>' +
      '<div class="field"><label>Book next-day by</label><input class="input" type="time" name="next_day_cutoff" value="' + esc(s.next_day_cutoff || '') + '" step="900"' + dis + '>' +
      '<div class="hint">Carriers must book (or move into) a day by this time on the business day before. Monday closes Friday at this time. Leave blank to turn off. At this time the team gets tomorrow\'s schedule by email.</div></div>' +
      '<div class="row-2">' + num('lead_hours', 'Minimum notice (hours)', s.lead_hours, 'How soon carriers can book', 0, 168) + num('change_cutoff_hours', 'Change cutoff (hours)', s.change_cutoff_hours, 'No online changes inside this', 0, 168) + '</div>' +
      '<div class="row-2">' + num('daily_max_in', 'Max inbound per day', s.daily_max_in, '0 = no daily limit', 0, 500) + num('daily_max_out', 'Max outbound per day', s.daily_max_out, '0 = no daily limit', 0, 500) + '</div>' +
      num('daily_max_total', 'Max total per day (in + out)', s.daily_max_total, '0 = no limit. Use if one crew works both.', 0, 1000) +
      '<div class="field"><label>Daily breaks (no appointments)</label><input class="input" name="breaks_txt" value="' + esc((s.breaks || []).map((b) => b.start + '-' + b.end + (b.label ? ' ' + b.label : '')).join(', ')) + '" placeholder="11:00-11:30 Lunch"' + dis + '>' +
      '<div class="hint">Every open day, both directions. Separate several with commas, e.g. 11:00-11:30 Lunch, 14:00-14:15 Break. Times restart right after a break.</div></div>' +
      num('max_days_ahead', 'Book up to (days ahead)', s.max_days_ahead, '', 1, 180) +
      '<div class="row-2"><div class="field"><label>Inbound doors</label><input class="input" name="doors_in" value="' + esc(s.doors_in) + '"' + dis + '></div><div class="field"><label>Outbound doors</label><input class="input" name="doors_out" value="' + esc(s.doors_out) + '"' + dis + '></div></div>' +
      '</div></div>' +
      '<div class="card"><div class="card-head"><h2>Dock hours</h2></div><div class="card-body">' + s.hours.map((h) =>
        '<div class="hours-row" data-dow="' + h.dow + '"><b>' + DOW[h.dow] + '</b><label class="switch"><input type="checkbox" class="hOpen" ' + (h.is_open ? 'checked' : '') + dis + '> Open</label>' +
        '<input class="input hFrom" type="time" value="' + h.open + '" step="900"' + dis + '><input class="input hTo" type="time" value="' + h.close + '" step="900"' + dis + '></div>').join('') +
      '<div class="hint" style="margin-top:8px">Close is when the last appointment must end (4:00 PM close = last 30-min slot at 3:30).</div></div></div>' +
      '<div class="card"><div class="card-head"><h2>Email</h2></div><div class="card-body">' +
      '<div class="field"><label>LWH team emails</label><textarea class="input" name="team_emails" rows="2"' + dis + '>' + esc(s.team_emails) + '</textarea><div class="hint">Separate with commas. New bookings, changes, cancels and the 6 AM schedule.</div></div>' +
      '<div class="field"><label>WMS load list emails</label><textarea class="input" name="wms_emails" rows="2"' + dis + '>' + esc(s.wms_emails || '') + '</textarea><div class="hint">Gets the day\'s loads (time, carrier, PO/BOL) every open day at the time below, to build loads in the WMS.</div></div>' +
      '<div class="field"><label>WMS email time</label><select class="input" name="wms_hour"' + dis + '>' + Array.from({ length: 24 }, (_, h) => '<option value="' + h + '"' + (Number(s.wms_hour) === h ? ' selected' : '') + '>' + fmtT(String(h).padStart(2, '0') + ':00') + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>ArcBest emails</label><textarea class="input" name="customer_emails" rows="2"' + dis + '>' + esc(s.customer_emails) + '</textarea><div class="hint">Optional. Get the same team emails.</div></div></div></div>' +
      '<div class="card"><div class="card-head"><h2>Carrier info</h2></div><div class="card-body">' +
      '<div class="row-2"><div class="field"><label>Location name</label><input class="input" name="site_short" value="' + esc(s.site_short || '') + '" placeholder="Hwy 45"' + dis + '><div class="hint">Short name carriers pick from once there is more than one location.</div></div>' +
      (s.site_id !== 1 ? '<div class="field"><label>Taking bookings</label><label class="switch" style="margin-top:10px"><input type="checkbox" id="sActive" ' + (s.active ? 'checked' : '') + dis + '> Live for carriers</label><div class="hint">Off = only the team sees it. Turn on when the building is ready.</div></div>' : '<div></div>') + '</div>' +
      '<div class="field"><label>Site address</label><input class="input" name="site_address" value="' + esc(s.site_address) + '"' + dis + '></div>' +
      '<div class="field"><label>Dock phone</label><input class="input" name="dock_phone" type="tel" maxlength="30" value="' + esc(s.dock_phone || '') + '"' + dis + '><div class="hint">Shown on the Dock TV, printed sheets and "call us" messages for this location. If the number is also in the arrival instructions, change it there too.</div></div>' +
      '<div class="row-2"><div class="field"><label>Map pin latitude</label><input class="input" name="site_lat" value="' + esc(s.site_lat) + '"' + dis + '></div>' +
      '<div class="field"><label>Map pin longitude</label><input class="input" name="site_lng" value="' + esc(s.site_lng) + '"' + dis + '></div></div>' +
      '<div class="hint" style="margin:-6px 0 12px">Where map and directions links point. In Google Maps, right-click the dock entrance to copy its coordinates.</div>' +
            '<div class="field"><label>Arrival instructions</label><textarea class="input" name="instructions" rows="3"' + dis + '>' + esc(s.instructions) + '</textarea></div>' +
      '<div class="field"><label>Team app links (menu buttons)</label><textarea class="input" name="links_txt" rows="2"' + dis + '>' + esc((s.team_links || []).map((x) => x.label + ' | ' + x.url).join('\n')) + '</textarea><div class="hint">One per line: Label | https://address. Shown in the team menu for everyone signed in (including ArcBest view-only users).</div></div>' +
      '<div class="field"><label>App link (used in emails)</label><input class="input" name="app_url" value="' + esc(s.app_url) + '"' + dis + '></div></div></div>' +
      '</div>' + (ed ? '<button class="btn btn-red" type="submit" style="margin-bottom:20px">Save settings</button>' : '') + '</form>' +
      '<div class="grid grid-2"><div class="card"><div class="card-head"><h2>Team users</h2></div><div class="card-body flush" id="uList"></div>' +
      (ed ? '<div class="card-body"><div class="row-2"><div class="field"><label>Name</label><input class="input" id="uN"></div><div class="field"><label>PIN (4–8 digits)</label><input class="input" id="uP" inputmode="numeric" maxlength="8"></div></div>' +
        '<div class="row-2"><div class="field"><label>Email</label><input class="input" id="uE" type="email"></div><div class="field"><label>Access</label><select class="input" id="uR"><option value="admin">Full</option><option value="scheduler">Scheduler (book, move, cancel)</option><option value="viewer">View only</option></select></div></div>' +
        '<button class="btn btn-black btn-sm" type="button" id="uAdd">Add / update user</button></div>' : '') + '</div>' +
      '<div class="card"><div class="card-head"><h2>This device</h2></div><div class="card-body">' +
      '<div class="field"><label>Notifications</label><div class="btn-row"><button class="btn btn-red btn-sm" type="button" id="pOn">Turn on</button><button class="btn btn-ghost btn-sm" type="button" id="pOff">Turn off</button></div>' +
      '<div class="hint">New bookings, reschedules, cancels and late arrivals.' + (isIOS && !standalone() ? ' On iPhone, add this app to your Home Screen first.' : '') + '</div></div>' +
      '<div class="field"><label>Change my PIN</label><div style="display:flex;gap:8px"><input class="input" id="myPin" inputmode="numeric" maxlength="8" placeholder="New PIN"><button class="btn btn-black btn-sm" type="button" id="myPinGo">Save</button></div></div>' +
      '<div class="hint">Version ' + VERSION + '</div></div></div></div>' +
      (ed && allSites ? '<div class="card" style="margin-top:16px"><div class="card-head"><h2>Locations</h2></div><div class="card-body flush">' +
        sites.map((x) => '<div class="list-row"><div class="grow"><div class="t">' + esc(x.short || x.name) + (x.active ? ' <span class="st st-DONE">Live</span>' : ' <span class="st st-CANCELLED">Off</span>') + '</div><div class="s">' + esc(x.address || '') + '</div></div>' +
          (x.id !== teamSite() ? '<button class="btn btn-ghost btn-sm" type="button" data-site="' + x.id + '">Open</button>' : '<span class="hint">Showing</span>') + '</div>').join('') + '</div>' +
        '<div class="card-body"><div class="lbl-sm">Add a location</div><div class="hint" style="margin-bottom:10px">Starts with Hwy 45\'s slot rules and hours, no doors or team emails, and switched off for carriers. Fill in its settings, then turn it on.</div>' +
        '<div class="row-2"><div class="field"><label>Name (short)</label><input class="input" id="nsShort" placeholder="e.g. Zero St"></div><div class="field"><label>Code (letters/numbers)</label><input class="input" id="nsCode" placeholder="e.g. zerost"></div></div>' +
        '<div class="field"><label>Full name</label><input class="input" id="nsName" placeholder="Logistics Warehouse – Zero Street"></div>' +
        '<div class="field"><label>Address</label><input class="input" id="nsAddr"></div>' +
        '<button class="btn btn-black btn-sm" type="button" id="nsAdd">Add location</button></div></div>' : '');
    const renderUsers = (items) => {
      const where = (u) => !multi ? '' : ' · ' + (u.sites && u.sites.length ? u.sites.map((id) => siteName(id, sites)).join(', ') : 'All locations');
      $('#uList').innerHTML = items.map((u) => '<div class="list-row"><div class="grow"><div class="t">' + esc(u.name) + (u.role === 'viewer' ? ' <span class="st st-CANCELLED">View only</span>' : u.role === 'scheduler' ? ' <span class="st st-BOOKED">Scheduler</span>' : '') + '</div><div class="s">' + esc(u.email || '') + (u.last_login ? ' · last in ' + esc(fmtStamp(u.last_login)) : ' · never signed in') + esc(where(u)) + '</div></div>' +
        (ed && allSites && multi ? '<button class="btn btn-ghost btn-sm" type="button" data-us="' + u.id + '">Locations</button>' : '') +
        (ed && u.name !== S.team.name ? '<button class="btn btn-ghost btn-sm" type="button" data-rm="' + u.id + '">Remove</button>' : '') + '</div>').join('');
      $$('#uList [data-us]').forEach((b) => b.onclick = () => {
        const u = items.find((x) => x.id === Number(b.dataset.us)), cur = u.sites || [];
        const m = modal('Locations · ' + u.name, '<p class="hint" style="margin-bottom:10px">Leave all unchecked for every location.</p>' +
          sites.map((x) => '<label class="switch" style="display:flex;margin:8px 0"><input type="checkbox" value="' + x.id + '"' + (cur.includes(x.id) ? ' checked' : '') + '> ' + esc(x.short || x.name) + '</label>').join(''),
          '<button class="btn btn-ghost" type="button" id="usX">Cancel</button><button class="btn btn-red" type="button" id="usGo">Save</button>');
        $('#usX', m.el).onclick = () => m.close();
        $('#usGo', m.el).onclick = async () => {
          const pick = $$('input:checked', m.el).map((i) => Number(i.value));
          const r = await trpc('appt_admin_users', { p_action: 'sites', p: { id: u.id, sites: pick.length === sites.length ? [] : pick } });
          if (!r.ok) { toast(r.message, true); return; }
          m.close(); toast('Locations saved.'); renderUsers(r.items);
        };
      });
      $$('#uList [data-rm]').forEach((b) => b.onclick = async () => { if (!confirm('Remove this user?')) return; const r = await trpc('appt_admin_users', { p_action: 'remove', p: { id: Number(b.dataset.rm) } }); if (r.ok) renderUsers(r.items); else toast(r.message, true); });
    };
    renderUsers(U.items || []);
    $$('[data-site]').forEach((b) => b.onclick = () => setTeamSite(b.dataset.site));
    const ns = $('#nsAdd');
    if (ns) ns.onclick = async () => {
      const p = { site_short: $('#nsShort').value, code: $('#nsCode').value || $('#nsShort').value, site_name: $('#nsName').value || $('#nsShort').value, site_address: $('#nsAddr').value };
      if (!p.site_short.trim()) { toast('Give the location a short name.', true); return; }
      busy(true, 'Adding…');
      try {
        const r = await trpc('appt_admin_site_add', { p });
        if (!r.ok) { toast(r.message, true); return; }
        toast('Location added. It is off for carriers until you turn it on.');
        setTeamSites(r.sites); setTeamSite(r.site_id);
      } catch (er) { if (er.message !== 'signed_out') toast(er.message, true); } finally { busy(false); }
    };
    let iv = s.interval_min;
    $$('#ivSeg button').forEach((b) => b.onclick = () => { iv = Number(b.dataset.v); $$('#ivSeg button').forEach((x) => x.classList.toggle('on', x === b)); });
    $('#fSet').onsubmit = async (e) => {
      e.preventDefault();
      const p = Object.fromEntries(new FormData($('#fSet')).entries());
      p.interval_min = iv;
      const lt = String(p.links_txt || ''); delete p.links_txt;
      p.team_links = lt.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('|'); return i < 0 ? { label: 'App', url: x } : { label: x.slice(0, i).trim(), url: x.slice(i + 1).trim() }; });
      if (p.team_links.some((x) => !/^https:\/\//.test(x.url))) { toast('Each team app link needs a full https:// address.', true); return; }
      const bt = String(p.breaks_txt || '').trim(); delete p.breaks_txt;
      p.breaks = [];
      for (const part of bt ? bt.split(',') : []) {
        const m = part.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*(.*)$/);
        if (!m) { toast('Break "' + part.trim() + '" should look like 11:00-11:30 Lunch', true); return; }
        const a = m[1].padStart(2, '0') + ':' + m[2], b = m[3].padStart(2, '0') + ':' + m[4];
        if (b <= a) { toast('Break end must be after start: ' + part.trim(), true); return; }
        p.breaks.push({ start: a, end: b, label: m[5].trim() });
      }
      const sa = $('#sActive'); if (sa) p.active = sa.checked;
      p.hours = $$('.hours-row').map((r) => ({ dow: Number(r.dataset.dow), is_open: $('.hOpen', r).checked, open: $('.hFrom', r).value, close: $('.hTo', r).value }));
      if (iv !== s.interval_min && !confirm('Change appointment length from ' + s.interval_min + ' to ' + iv + ' minutes? New bookings use the new length right away.')) return;
      busy(true, 'Saving…');
      try {
        const r = await trpc('appt_admin_save_settings', { p });
        if (!r.ok) { toast(r.message, true); return; }
        toast('Settings saved.'); S.cfg = await rpc('appt_public_config', { p_site: S.cfg && S.cfg.site_id || 1 }); vSettings();
      } catch (er) { if (er.message !== 'signed_out') toast(er.message, true); } finally { busy(false); }
    };
    const ua = $('#uAdd');
    if (ua) ua.onclick = async () => {
      const r = await trpc('appt_admin_users', { p_action: 'add', p: { name: $('#uN').value, pin: $('#uP').value, email: $('#uE').value, role: $('#uR').value } });
      if (!r.ok) { toast(r.message, true); return; }
      toast('User saved.'); renderUsers(r.items); ['#uN', '#uP', '#uE'].forEach((x) => { $(x).value = ''; });
    };
    $('#pOn').onclick = () => enablePush('team', S.team.token, null);
    $('#pOff').onclick = () => disablePush('team');
    $('#myPinGo').onclick = async () => {
      const r = await trpc('appt_admin_users', { p_action: 'pin', p: { pin: $('#myPin').value } });
      if (!r.ok) { toast(r.message, true); return; }
      toast('PIN changed.'); $('#myPin').value = '';
    };
  }

  // =====================================================================
  //  boot
  // =====================================================================
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; $('#installBtn').hidden = false; });
  $('#installBtn').onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('#installBtn').hidden = true; };
  $('#teamLink').onclick = () => { if (teamMode()) teamLogout(); else go('login'); };
  window.addEventListener('online', () => { $('#offline').hidden = true; });
  window.addEventListener('offline', () => { $('#offline').hidden = false; });

  async function boot() {
    tickClock(); setInterval(tickClock, 20000); loadWeather(); pqStart();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    try {
      S.cfg = await rpc('appt_public_config');
    } catch (e) {
      app().innerHTML = '<div class="note bad">' + esc(e.message) + '</div><div class="btn-row" style="margin-top:12px"><button class="btn btn-red" onclick="location.reload()">Try again</button></div>';
      return;
    }
    const q = new URLSearchParams(location.search);
    const want = q.get('site') ? (S.cfg.sites || []).find((x) => x.code === q.get('site').toLowerCase() || String(x.id) === q.get('site')) : null;
    if (want) LS.set('site', want.id);
    const mySite = LS.get('site', null);
    if (mySite && (S.cfg.sites || []).some((x) => x.id === mySite) && mySite !== S.cfg.site_id) { try { await useSite(mySite); } catch (e) { /* stay on default */ } }
    $('#footAddr').textContent = S.cfg.site_address;
    if (q.get('c') && q.get('k')) return openManage(q.get('c'), q.get('k'));
    if (q.get('c')) { const m = LS.get('mine', []).find((x) => x.c === q.get('c').toUpperCase()); if (m) return openManage(m.c, m.k); }
    const v = q.get('view');
    if (teamMode()) return go(['board', 'calendar', 'shipments', 'search', 'people', 'blocks', 'settings', 'stats', 'tv'].includes(v) ? v : 'board');
    if (v === 'tv') S.afterLogin = 'tv';
    if (v === 'board' || v === 'team' || v === 'tv') return go('login');
    go(['book', 'mine', 'find'].includes(v) ? v : 'home');
  }
  boot();
})();
