/* Ask (v4.5.0): plain questions about the dock, typed or spoken, for the LWH team side and the dock app. Never shown to carriers.
   It only reads. There is no AI service: a question is matched to words this file knows and answered from the loads already on the screen's list.
   Every answer says how the question was read, so a misheard word is easy to spot.
   DockAsk.answer(question, ctx) is plain logic (tested in Node). DockAsk.mount(...) draws the screen. */
(function (root) {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const at = (s) => new Date(s + 'T12:00:00Z'), iso = (d) => d.toISOString().slice(0, 10);
  const add = (s, n) => { const d = at(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const dow = (s) => at(s).getUTCDay();
  const fd = (s, long) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric' }).format(at(s));
  const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  const ft = (t) => { const [h, m] = String(t).split(':').map(Number); return (h % 12 || 12) + ':' + pad(m) + (h < 12 ? ' AM' : ' PM'); };
  const pl = (n, w, ws) => n + ' ' + (n === 1 ? w : ws || w + 's');
  const be = (n) => (n === 1 ? 'is' : 'are');
  const andList = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const dur = (m) => (m < 60 ? pl(m, 'minute') : m < 1440 ? Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : pl(Math.floor(m / 1440), 'day'));
  const WD = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const MO = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const STATUS = { BOOKED: 'Booked', ARRIVED: 'Checked in', AT_DOOR: 'At door', DONE: 'Done', NO_SHOW: 'No-show', CANCELLED: 'Cancelled' };
  const DIR = { IN: 'inbound', OUT: 'outbound' };
  const PHOTOS = { seal: 'seal', truck: 'truck name', load: 'product', full: 'trailer loaded' };

  /* ---------- units ---------- */
  const MODELS = [{ k: 'Z10-4', name: 'Z10-4 (4-seat)', re: /\bZ10-4\b/ }, { k: 'Z10', name: 'Z10 (2-seat)', re: /\bZ10\b/ }, { k: 'U10 XL', name: 'U10 XL (4-door)', re: /\bU10\s*XL\b/ }, { k: 'U10', name: 'U10 (2-door)', re: /\bU10\b/ }];
  const COLORS = [['NEBULA BLACK', 'black'], ['FOREST GREEN', 'green'], ['TWILIGHT BLUE', 'blue'], ['ZEPHYR BLUE', 'blue'], ['TT KANATI', 'Kanati camo']];
  function unitOf(l) {
    const t = String(l.model || l.item || '').toUpperCase(), m = MODELS.find((x) => x.re.test(t)), c = COLORS.find((x) => t.includes(x[0]));
    return { k: m ? m.k : '', name: m ? m.name : l.model || l.item || 'Unit', color: c ? c[1] : '', ca: /california/i.test(l.ship_to || ''), qty: Number(l.qty) || 0, model: l.model, item: l.item };
  }
  function tally(loads) {
    const by = new Map(), missing = [];
    loads.forEach((a) => {
      const lines = (a.order && a.order.lines) || []; if (!lines.length) { missing.push(a); return; }
      lines.map(unitOf).forEach((u) => { const id = [u.name, u.color, u.ca].join('|'), h = by.get(id) || by.set(id, Object.assign({}, u, { qty: 0, loads: [] })).get(id); h.qty += u.qty; if (!h.loads.includes(a)) h.loads.push(a); });
    });
    const rows = [...by.values()]; return { rows, missing, n: rows.reduce((t, u) => t + u.qty, 0) };
  }
  const label = (u) => (u.color ? u.color + ' ' : '') + u.name + (u.ca ? ', California only' : '');

  /* ---------- reading the question ---------- */
  const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
  function clean(raw) {
    return (' ' + String(raw || '').toLowerCase() + ' ')
      .replace(/[’']/g, '').replace(/^\s*(?:(?:hey|hay|hi|ok|okay|play|pay)[\s,.!]+)?logistics?\b[\s,.!?:-]*/, ' ')
      .replace(/\b(a|p)\.\s?m\.?/g, '$1m').replace(/[?!,;"]/g, ' ').replace(/\.(?!\d)/g, ' ')
      .replace(/\bin[\s-]bounds?\b|\binbounds\b/g, 'inbound').replace(/\bout[\s-]bounds?\b|\boutbounds\b|\bout bound\b/g, 'outbound')
      .replace(/\b(?:you|u|ute)[\s-]*(?:10|ten)(?=\D)/g, 'u10').replace(/\b(?:z|zee|zed|c)[\s-]*(?:10|ten)(?=\D)/g, 'z10')
      .replace(/\bz10[\s-]*(?:4|four|for)(?![\d:]|[\s-]*(?:today|tomorrow|this|next|do|did|are|the))(?:[\s-]*(?:seats?|seaters?|doors?))?\b/g, 'z10-4')
      .replace(/\b(?:4|four|for)[\s-]*(?:doors?|seats?|seaters?|passengers?)\b/g, 'fourdoor').replace(/\b(?:2|two|to|too)[\s-]*(?:doors?|seats?|seaters?|passengers?)\b/g, 'twodoor')
      .replace(/\b(?:x\s*l|excel|extra large|crew)\b/g, 'xl').replace(/\bu10xl\b/g, 'u10 xl')
      .replace(/\bstage(?:d|ing)?\b/g, 'stage').replace(/\s+/g, ' ');
  }
  function readUnits(q) {
    const col = /\b(black|nebula)\b/.test(q) ? 'black' : /\b(green|forest)\b/.test(q) ? 'green' : /\b(blue|blew|twilight|zephyr)\b/.test(q) ? 'blue' : /\b(kanati|camo|canadi|canady|connecti)\b/.test(q) ? 'Kanati camo' : '';
    let ks = null; const xl = /\bxl\b/.test(q), d4 = /\bfourdoor\b/.test(q), d2 = /\btwodoor\b/.test(q);
    if (/\bz10-4\b/.test(q)) ks = ['Z10-4']; else if (/\bz10\b/.test(q)) ks = d4 ? ['Z10-4'] : d2 ? ['Z10'] : ['Z10', 'Z10-4'];
    if (/\bu10\b/.test(q)) ks = (ks || []).concat(xl || d4 ? ['U10 XL'] : d2 ? ['U10'] : ['U10', 'U10 XL']);
    if (!ks && xl) ks = ['U10 XL']; if (!ks && d4) ks = ['U10 XL', 'Z10-4']; if (!ks && d2) ks = ['U10', 'Z10'];
    return { ks, col, ca: /\bcalifornia\b/.test(q) };
  }
  const RELDAY = (d, t) => (d === t ? 'today' : d === add(t, 1) ? 'tomorrow' : d === add(t, -1) ? 'yesterday' : fd(d, true));
  function readDate(q, t) {   // { from, to, say, given, rest }
    const one = (d, m) => ({ from: d, to: d, say: RELDAY(d, t), given: true, rest: q.replace(m, ' ') });
    let m;
    if ((m = q.match(/\bday after tomorrow\b/))) return one(add(t, 2), m[0]);
    if ((m = q.match(/\b(tomorrows?|tmrw|tomorow)\b/))) return one(add(t, 1), m[0]);
    if ((m = q.match(/\byesterdays?\b/))) return one(add(t, -1), m[0]);
    if ((m = q.match(/\b(this|next|last) week\b/))) { const s = add(t, -dow(t) + (m[1] === 'next' ? 7 : m[1] === 'last' ? -7 : 0)); return { from: s, to: add(s, 6), say: m[0], given: true, rest: q.replace(m[0], ' ') }; }
    if ((m = q.match(/\b(todays?|tonight|this morning|this afternoon|right now|now)\b/))) return one(t, m[0]);
    if ((m = q.match(/\b(last |next |this |on )?(sun|mon|tues|wednes|thurs|fri|satur)days?\b/))) {
      const w = WD.findIndex((x) => x.startsWith(m[2])); let n = (w - dow(t) + 7) % 7; if (/last/.test(m[1])) n = n - 7 || -7; else if (/next/.test(m[1]) && !n) n = 7; return one(add(t, n), m[0]);
    }
    const y = +t.slice(0, 4), near = (mo, d) => [y - 1, y, y + 1].map((x) => x + '-' + pad(mo) + '-' + pad(d)).sort((a, b) => Math.abs(at(a) - at(t)) - Math.abs(at(b) - at(t)))[0];
    if ((m = q.match(new RegExp('\\b(' + MO.map((x) => x.slice(0, 3) + '(?:' + x.slice(3) + ')?').join('|') + ')\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b'))) && +m[2] <= 31 && +m[2]) return one(near(MO.findIndex((x) => x.startsWith(m[1].slice(0, 3))) + 1, +m[2]), m[0]);
    if ((m = q.match(/\b(\d{1,2})[/](\d{1,2})(?:[/]\d{2,4})?\b/)) && +m[1] <= 12 && +m[1] && +m[2] <= 31 && +m[2]) return one(near(+m[1], +m[2]), m[0]);
    if ((m = q.match(/\bthe (\d{1,2})(?:st|nd|rd|th)\b/)) && +m[1] <= 31 && +m[1]) { const d = [-1, 0, 1].map((k) => { const x = new Date(Date.UTC(y, +t.slice(5, 7) - 1 + k, +m[1], 12)); return iso(x); }).filter((x) => +x.slice(8) === +m[1]).sort((a, b) => Math.abs(at(a) - at(t)) - Math.abs(at(b) - at(t)))[0]; if (d) return one(d, m[0]); }
    return { from: t, to: t, say: 'today', given: false, rest: q };
  }
  function readTime(q) {
    let m = q.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/) || q.match(/\b(?:at|the) (\d{1,2}) (\d{2})\s*(am|pm)?\b/) || q.match(/\b(\d{1,2})()\s*(am|pm)\b/) || q.match(/\b(?:at|the) (\d{1,2})()()(?: oclock)?(?= (?:load|truck|oclock|appointment|outbound|inbound|one)|\s*$)/);
    if (!m) { const w = q.match(new RegExp('\\b(?:at|the) (' + Object.keys(NUM).join('|') + ')(?: (oh five|ten|fifteen|twenty|thirty|forty|fifty))?(?= |$)')); if (!w || (!w[2] && !/oclock|load|truck/.test(q)) || /\bthe (one|two|three)\b/.test(w[0]) && !w[2]) return null; m = [w[0], NUM[w[1]], { 'oh five': 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 }[w[2]] || 0, '']; }
    let h = +m[1]; const mi = +(m[2] || 0); if (h > 23 || mi > 59) return null; if (m[3] === 'pm' && h < 12) h += 12; else if (m[3] === 'am' && h === 12) h = 0; else if (!m[3] && h >= 1 && h <= 5) h += 12;   // nobody books 2 in the morning
    return pad(h) + ':' + pad(mi);
  }
  const digits = (s) => String(s || '').replace(/\D/g, '');

  const STATES = 'AL:alabama AK:alaska AZ:arizona AR:arkansas CA:california CO:colorado CT:connecticut DE:delaware FL:florida GA:georgia HI:hawaii ID:idaho IL:illinois IN:indiana IA:iowa KS:kansas KY:kentucky LA:louisiana ME:maine MD:maryland MA:massachusetts MI:michigan MN:minnesota MS:mississippi MO:missouri MT:montana NE:nebraska NV:nevada NH:new_hampshire NJ:new_jersey NM:new_mexico NY:new_york NC:north_carolina ND:north_dakota OH:ohio OK:oklahoma OR:oregon PA:pennsylvania RI:rhode_island SC:south_carolina SD:south_dakota TN:tennessee TX:texas UT:utah VT:vermont VA:virginia WA:washington WV:west_virginia WI:wisconsin WY:wyoming'.replace(/_/g, ' ').split(/ (?=[A-Z]{2}:)/);

  const TRY = ['How many inbound today?', 'How many outbound today?', "What's left to stage?", "What's next?", "Who's late?", 'Which doors are open?'];

  /* ---------- answering ----------
     ctx: { loads, today 'YYYY-MM-DD', min (minutes since midnight), from, to (dates the list covers), listAt (time of ArcBest's order list), doors: [..], now: Date } */
  function answer(raw, ctx) {
    const q = clean(raw), T = ctx.today, all = ctx.loads;
    const has = (re) => re.test(q);
    const dirs = has(/\b(inbound|incoming|receiv\w*|deliver\w*|unload\w*|coming in|arriving)\b/), out = has(/\b(outbound|outgoing|ship|shipping|shipped|going out|pick ?ups?|picking up|leaving|went out|loading)\b/);
    let dir = dirs && !out ? 'IN' : out && !dirs ? 'OUT' : has(/\binbound\b/) && !has(/\boutbound\b/) ? 'IN' : has(/\boutbound\b/) && !has(/\binbound\b/) ? 'OUT' : '';
    const U = readUnits(q), D = readDate(q, T), R = { read: [], rows: [], units: [], notes: [], big: '', say: '' };
    const noUnits = D.rest.replace(/\b(u10|z10-4|z10|xl|twodoor|fourdoor)\b/g, ' ').replace(/\s+/g, ' ');
    const past = D.rest;   // the question without its day, so "next week" is not "what's next"
    const time = readTime(noUnits), half = has(/\bmorning\b/) ? 'am' : has(/\bafternoon\b|\bafter lunch\b/) ? 'pm' : '';
    const inDay = (a) => a.local_date >= D.from && a.local_date <= D.to && (!half || (mins(a.local_time) < 720) === (half === 'am'));
    const byTime = (a, b) => (a.local_date + a.local_time < b.local_date + b.local_time ? -1 : 1);
    const day = all.filter((a) => inDay(a) && (!dir || a.direction === dir)).sort(byTime), live = day.filter((a) => a.status !== 'CANCELLED');
    const dsay = D.say + (half ? (D.from === T ? (half === 'am' ? ' before noon' : ' after noon') : half === 'am' ? ' morning' : ' afternoon') : ''), multi = D.from !== D.to;
    const isLate = (a) => a.status === 'BOOKED' && a.local_date === T && ctx.min > mins(a.local_time) + 30;
    const who = (a) => a.carrier || a.carrier_name || 'No carrier';
    const on = (a) => a.status === 'ARRIVED' || a.status === 'AT_DOOR', atDoor = (a) => a.status === 'AT_DOOR';
    const since = (iso_) => (iso_ ? Math.max(0, Math.round((ctx.now - new Date(iso_)) / 60000)) : null);
    const line = (a, extra) => ({ id: a.id, t: ft(a.local_time), d: a.local_date === T ? '' : fd(a.local_date), dir: a.direction, who: who(a), ref: a.ref_no, st: isLate(a) ? 'Late' : atDoor(a) && a.door ? 'Door ' + a.door : STATUS[a.status], cls: isLate(a) ? 'LATE' : a.status, extra: extra || '' });
    const show = (l, f) => { R.rows = l.map((a) => line(a, f && f(a))); };
    const fin = (kind, big, say, read) => { R.kind = kind; R.big = String(big); R.say = say; R.read = read.filter(Boolean).join(', '); return R; };
    const load = (n) => (dir ? DIR[dir] + ' ' : '') + (n === 1 ? 'load' : 'loads');
    const dirSay = dir ? cap(DIR[dir]) : 'Inbound and outbound';
    const listNote = () => { if (!ctx.listAt) return "Unit counts come from ArcBest's order list."; const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ctx.listAt)), age = Math.round((at(T) - at(p)) / 864e5); return "Per ArcBest's order list from " + (age <= 0 ? 'today' : fd(p) + ', ' + pl(age, 'day') + ' ago') + '.' + (age > 1 ? ' Newer orders may not be on it.' : ''); };
    const none = (say) => { R.none = true; return fin('none', '', say, []); };

    if (!q.trim()) return none('Ask about loads, doors, late trucks or units to stage.');
    /* it never changes anything */
    if (has(/^\s*(please |can you |could you )?(check in|check out|cancel|move|reschedule|re-?book|book|assign|put|mark|delete|undo|change|add|send|text|call|email)\b/)) { R.none = true; return fin('readonly', '', 'I only look things up. To change a load, open it from the list.', []); }

    /* outside the dates on hand */
    if (D.given && (D.to < ctx.from || D.from > ctx.to)) return none('I can only see ' + fd(ctx.from) + ' through ' + fd(ctx.to) + '. Use the date picker or Search for ' + D.say + '.');
    if (D.given && multi && (D.from < ctx.from || D.to > ctx.to)) R.notes.push('I can only see ' + fd(ctx.from) + ' through ' + fd(ctx.to) + '.');

    if (has(/\b(month|year|quarter|average)\b/)) return none('I can only see ' + fd(ctx.from) + ' through ' + fd(ctx.to) + '. The Performance page in the full app covers longer stretches.');

    /* one load, by its number */
    const joined = noUnits.replace(/\bdoors? \d+\b/g, ' ').replace(/\b\d{1,2}:\d\d\b/g, ' ').replace(/(\d)[\s-]+(?=\d)/g, '$1'), nums = (joined.match(/\d{4,}/g) || []).sort((a, b) => b.length - a.length);
    if (nums.length) {
      const n = nums[0], f = all.filter((a) => [a.ref_no, a.conf_no, a.trailer_no, a.seal_no].some((v) => digits(v).includes(n))).sort((a, b) => (a.status === 'CANCELLED') - (b.status === 'CANCELLED') || Math.abs(at(a.local_date) - at(T)) - Math.abs(at(b.local_date) - at(T)) || byTime(a, b));
      if (!f.length) return none('No load with ' + n + ' from ' + fd(ctx.from) + ' through ' + fd(ctx.to) + '. Check the number, or use Search for older loads.');
      if (f.length > 1) { show(f.slice(0, 12)); return fin('load', f.length, 'loads match ' + n + '.', ['Number ' + n]); }
      return oneLoad(f[0], ['Number ' + n]);
    }
    function oneLoad(a, read) {
      show([a]); const wait = on(a) ? since(a.arrived_at) : null, when = RELDAY(a.local_date, T) + ' at ' + ft(a.local_time);
      const s = a.status === 'BOOKED' ? (isLate(a) ? 'is late. It was due ' + when : a.local_date < T ? 'was booked for ' + when + ' and never checked in' : 'is not here yet. It is booked for ' + when) : a.status === 'ARRIVED' ? 'is checked in and waiting for a door' : a.status === 'AT_DOOR' ? 'is at door ' + (a.door || '(not entered)') : a.status === 'DONE' ? 'is done' + (a.local_date === T ? '' : '. It was booked for ' + when) : a.status === 'NO_SHOW' ? 'was marked a no-show for ' + when : 'was cancelled. It was booked for ' + when;
      const big = a.status === 'BOOKED' ? (isLate(a) ? 'Late' : 'Not here yet') : a.status === 'AT_DOOR' && a.door ? 'Door ' + a.door : STATUS[a.status];
      if (a.direction === 'OUT') { const y = tally([a]); if (y.n) { R.units = y.rows; R.notes.push(pl(y.n, 'unit') + ': ' + andList(y.rows.map((u) => u.qty + ' ' + label(u))) + '.' + (a.order.city ? ' Going to ' + (a.order.dealer ? a.order.dealer + ', ' : '') + a.order.city + ', ' + a.order.state + '.' : '')); R.notes.push(listNote()); } else if (a.status !== 'CANCELLED') R.notes.push('No unit list for this load. Check the BOL.'); }
      return fin('load', big, cap(DIR[a.direction]) + ' ' + a.ref_no + ', ' + who(a) + ', ' + s + (wait != null ? '. Here for ' + dur(wait) : '') + '.', read);
    }

    /* stock questions belong in the inventory app */
    if (has(/\b(in stock|on hand|inventory|do we have in|in the building|in the warehouse)\b/) && !has(/\b(trucks?|loads?|trailers?|drivers?|appointments?)\b/)) return none("I don't have stock counts here, only loads. For what is on hand, use the CFMOTO inventory app.");

    /* doors */
    const dm = noUnits.match(/\bdoors? (?:number |#)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
    if (dm) {
      const n = String(NUM[dm[1]] || +dm[1]), h = all.filter((a) => atDoor(a) && String(a.door) === n);
      if (ctx.doors.length && !ctx.doors.includes(n) && !h.length) return none("There's no door " + n + ' here. Doors are ' + andList(ctx.doors) + '.');
      show(h); const a = h[0], w = a && since(a.at_door_at || a.arrived_at);
      return fin('door', h.length ? 'Door ' + n : 'Open', h.length ? andList(h.map((x) => who(x) + ', ' + DIR[x.direction] + ' ' + x.ref_no)) + (h.length === 1 && w != null ? (a.at_door_at ? '. At the door for ' : '. Checked in ') + dur(w) + (a.at_door_at ? '' : ' ago') : '') + '.' : 'Door ' + n + ' has no truck on it.', ['Door ' + n, 'right now']);
    }
    if (has(/\bdoors?\b/)) {
      const used = all.filter(atDoor).sort(byTime), nd = used.filter((a) => !a.door).length, free = ctx.doors.filter((d) => !used.some((a) => String(a.door) === d)); show(used);
      if (nd) R.notes.push(pl(nd, 'load') + ' at a door with no door number entered.');
      if (has(/\b(open|free|empty|available)\b/)) return fin('door', free.length, (free.length === 1 ? 'door is open' : 'doors are open') + (free.length ? ': ' + andList(free) : '') + '.', ['Open doors', 'right now']);
      return fin('door', used.length, 'of ' + ctx.doors.length + ' doors in use' + (free.length ? '. Open: ' + andList(free) : '') + '.', ['Doors', 'right now']);
    }

    /* missing paperwork and photos */
    if (has(/\b(missing|need|needs|without|no|forgot|dont have|not have)\b/) && has(/\b(photos?|pictures?|pics?|seals?|carriers?|trucking|trailers? (number|#|no)|names?)\b/) && !has(/\bno[- ]shows?\b/)) {
      const came = live.filter((a) => on(a) || a.status === 'DONE').concat(all.filter((a) => on(a) && a.local_date < T && D.from === T && (!dir || a.direction === dir)));
      const what = has(/\b(photos?|pictures?|pics?)\b/) ? 'photo' : has(/\bseals?\b/) ? 'seal' : has(/\btrailers?\b/) ? 'trailer' : 'carrier';
      if (what === 'photo' && ctx.noKinds) return none("I couldn't reach the photo list just now. Try again in a moment.");
      if (what === 'photo') {
        const need = (a) => { const k = a.kinds; return Object.keys(PHOTOS).filter((x) => !k[x] && !(x === 'full' && k.open)); }, only = has(/\bseals?\b/) ? 'seal' : has(/\b(truck|carrier) name\b/) ? 'truck' : '';
        const f = came.filter((a) => (only ? !a.kinds[only] : need(a).length)); show(f, (a) => 'No photo of: ' + need(a).map((x) => PHOTOS[x]).join(', '));
        return fin('missing', f.length, (f.length === 1 ? 'load is' : 'loads are') + ' missing ' + (only ? 'a ' + PHOTOS[only] + ' photo' : 'photos') + ', out of ' + came.length + ' checked in ' + dsay + '.', [dirSay, dsay, only ? cap(PHOTOS[only]) + ' photo' : 'Photos']);
      }
      const key = { seal: 'seal_no', trailer: 'trailer_no', carrier: 'actual_carrier' }[what], nm = { seal: 'a seal number', trailer: 'a trailer number', carrier: 'a trucking company name' }[what], f = came.filter((a) => !String(a[key] || '').trim()); show(f);
      return fin('missing', f.length, (f.length === 1 ? 'load is' : 'loads are') + ' missing ' + nm + ', out of ' + came.length + ' checked in ' + dsay + '.', [dirSay, dsay, cap(nm.replace(/^a /, ''))]);
    }

    /* units: to stage, or already gone */
    const stage = has(/\b(stage|pull|pulled|units?|load up)\b/) || (has(/\bmodels?\b/) && dir !== 'IN');
    if (stage || U.ks || (U.col && !nums.length)) {
      if (dir === 'IN') return none("I don't have unit lists for inbound loads. Check the BOL, or ask how many inbound loads there are.");
      const gone = has(/\b(shipped|gone|went|left the|already|loaded|done|finished|did we (ship|load))\b/) && !has(/\b(left to|to stage|need)\b/), O = all.filter((a) => a.direction === 'OUT' && inDay(a)).sort(byTime);
      const set = gone ? O.filter((a) => a.status === 'DONE') : O.filter((a) => a.status === 'BOOKED' || a.status === 'ARRIVED'), door = gone ? [] : O.filter(atDoor), X = tally(set), XD = tally(door);
      const fits = (u) => (!U.ks || U.ks.includes(u.k)) && (!U.col || u.color === U.col) && (!U.ca || u.ca), pick = X.rows.filter(fits), n = pick.reduce((t, u) => t + u.qty, 0), asked = !!(U.ks || U.col || U.ca);
      const one = !U.ks ? '' : U.ks.length === 1 ? MODELS.find((m) => m.k === U.ks[0]).name : U.ks.join(' and '), what = [U.ca ? 'California-only' : '', U.col, one].filter(Boolean).join(' ') || 'unit';
      const loads = set.filter((a) => pick.some((u) => u.loads.includes(a)));
      R.units = pick; show(asked ? loads : set, (a) => (a.order && a.order.lines ? tally([a]).rows.filter(fits).map((u) => u.qty + ' ' + label(u)).join(', ') : 'No unit list, check the BOL'));
      if (n && pick.length > 1) R.notes.push(andList(pick.map((u) => u.qty + ' ' + label(u))) + '.');
      const can = pick.filter((u) => u.ca).reduce((t, u) => t + u.qty, 0); if (can && can < n && !gone) R.notes.push('Keep apart: ' + can + ' of the ' + n + ' ' + be(can) + ' California only.');
      if (U.ks && U.ks.length === 1) { const sib = { U10: 'U10 XL', 'U10 XL': 'U10', Z10: 'Z10-4', 'Z10-4': 'Z10' }[U.ks[0]], s = X.rows.filter((u) => u.k === sib && (!U.col || u.color === U.col)), sn = s.reduce((t, u) => t + u.qty, 0); if (sn) R.notes.push('Not counted: ' + sn + ' ' + (U.col ? U.col + ' ' : '') + MODELS.find((m) => m.k === sib).name + '.'); }
      const dn = XD.rows.filter(fits).reduce((t, u) => t + u.qty, 0); if (dn) R.notes.push(dn + ' more already at a door.');
      if (X.missing.length) R.notes.push('Not counted: ' + pl(X.missing.length, 'load') + ' with no unit list (' + X.missing.map((a) => a.ref_no).join(', ') + '). Check the BOL.');
      if (O.length) R.notes.push(listNote());
      const w = asked ? what + (U.ks && !/unit$/.test(what) ? '' : what === 'unit' ? (n === 1 ? '' : 's') : n === 1 ? ' unit' : ' units') : n === 1 ? 'unit' : 'units';
      const tail = gone ? 'shipped' : D.from > T || D.from < T ? 'to stage' : 'left to stage';
      return fin('units', n, w + ' ' + tail + ' ' + (gone ? dsay : 'for ' + dsay) + (n ? ', on ' + pl(loads.length, 'load') : '') + '.' + (!O.filter((a) => a.status !== 'CANCELLED').length ? ' No outbound loads are booked.' : ''), ['Outbound', dsay, asked ? cap(what) : gone ? 'Units shipped' : 'Units to stage']);
    }

    /* where loads are going: a state, city or dealer on ArcBest's list */
    if (dir !== 'IN') {
      const O = live.filter((a) => a.direction === 'OUT' && a.order), low = (s) => ' ' + String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim() + ' ', lq = low(q), sName = STATES.map((x) => x.split(':')).filter((x) => lq.includes(' ' + x[1] + ' ')).sort((a, b) => b[1].length - a[1].length)[0];
      const spot = sName ? cap(sName[1]).replace(/ [a-z]/g, (m) => m.toUpperCase()) : (O.flatMap((a) => [a.order.city, a.order.dealer]).find((x) => x && low(x).trim().length > 3 && lq.includes(low(x))) || '');
      if (spot) { const f = O.filter((a) => (sName ? String(a.order.state).toUpperCase() === sName[0] : [a.order.city, a.order.dealer].some((x) => low(x) === low(spot)))); show(f, (a) => a.order.city + ', ' + a.order.state); const no = live.filter((a) => a.direction === 'OUT' && !a.order).length; if (no) R.notes.push('Not counted: ' + pl(no, 'load') + ' with no address on file.'); R.notes.push(listNote()); return fin('dest', f.length, 'outbound ' + (f.length === 1 ? 'load' : 'loads') + ' going to ' + spot + ' ' + dsay + '.', ['Outbound', dsay, spot]); }
      if (has(/\b(where)\b/) && has(/\b(going|headed|heading|shipping)\b/)) { const f = live.filter((a) => a.direction === 'OUT'); show(f, (a) => (a.order && a.order.city ? a.order.city + ', ' + a.order.state : 'No address on file')); R.notes.push(listNote()); return fin('dest', f.length, 'outbound ' + (f.length === 1 ? 'load' : 'loads') + ' ' + dsay + '. The list shows where each one is going.', ['Outbound', dsay, 'Destinations']); }
    }

    /* one appointment, by its time */
    if (time && !has(/\b(after|before|by|until|since)\b/)) {
      const f = live.filter((a) => a.local_time === time);
      if (f.length === 1) return oneLoad(f[0], [dirSay, dsay, ft(time)]);
      show(f); return fin('time', f.length || 'None', f.length ? 'loads booked at ' + ft(time) + ' ' + dsay + '.' : 'No ' + load(1) + ' booked at ' + ft(time) + ' ' + dsay + '.', [dirSay, dsay, ft(time)]);
    }

    /* a carrier by name */
    const skip = /^(arcbest|the|and|llc|inc|corp|usa|us|co|carriers?|trucking|transport\w*|logistics?|freight|express|solutions?|service|group|trans|american|north\w*|best|portion|arrive|prime|orange|universe|progressive|max|top|rush|fox|ace)$/, names = [...new Set(all.flatMap((a) => [a.carrier_name, a.actual_carrier]).filter((x) => x && !/^arc\s*best$/i.test(x.trim())))];
    const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9& ]/g, ' ').replace(/\s+/g, ' ').trim(), fq = ' ' + flat(q) + ' ';
    const hit = names.filter((n) => { const f = flat(n).replace(/ (llc|inc|corp|co)$/, ''); return f.length > 2 && !/^\d+$/.test(f) && (fq.includes(' ' + f + ' ') || f.split(' ').some((w) => w.length > 3 && !skip.test(w) && fq.includes(' ' + w + ' '))); });
    if (hit.length) {
      let f = all.filter((a) => (hit.includes(a.carrier_name) || hit.includes(a.actual_carrier)) && (!dir || a.direction === dir) && a.status !== 'CANCELLED').sort(byTime), nm = who(f[0] || { carrier: hit[0] });
      f = D.given ? f.filter(inDay) : f.filter((a) => a.local_date >= T || on(a)).concat(f.filter((a) => a.local_date < T && !on(a)).reverse());
      const up = f.filter((a) => a.status === 'BOOKED' && a.local_date >= T); show(f.slice(0, 15));
      if (!D.given && up.length) return fin('carrier', up.length, (up.length === 1 ? 'load' : 'loads') + ' still to come for ' + nm + '. Next is ' + RELDAY(up[0].local_date, T) + ' at ' + ft(up[0].local_time) + '.', [nm]);
      return fin('carrier', f.length, (f.length === 1 ? 'load' : 'loads') + ' for ' + nm + ' ' + (D.given ? dsay : 'from ' + fd(ctx.from) + ' on, none still to come') + '.', [nm, D.given ? dsay : '']);
    }

    /* how trucks are doing */
    if (/\b(late|behind|overdue|running late)\b/.test(past)) { const f = all.filter((a) => isLate(a) && (!dir || a.direction === dir)).sort(byTime); show(f, (a) => dur(ctx.min - mins(a.local_time)) + ' past its time'); return fin('late', f.length || 'None', f.length ? (f.length === 1 ? 'truck is' : 'trucks are') + ' late: ' + andList(f.slice(0, 3).map((a) => who(a) + ', due ' + ft(a.local_time))) + (f.length > 3 ? ' and more' : '') + '.' : 'No truck is late right now.', [dirSay, 'more than 30 minutes past their time']); }
    if (has(/\bno[- ]?shows?\b|\bdidnt (show|come)\b|\bnever (showed|came)\b/)) { const f = live.filter((a) => a.status === 'NO_SHOW'); show(f); return fin('noshow', f.length, 'no-show' + (f.length === 1 ? '' : 's') + ' ' + dsay + '.', [dirSay, dsay, 'No-shows']); }
    if (has(/\bcancel\w*\b/)) { const f = day.filter((a) => a.status === 'CANCELLED'); show(f); return fin('cancelled', f.length, load(f.length) + ' cancelled ' + (multi ? dsay : 'for ' + dsay) + '.', [dirSay, dsay, 'Cancelled']); }
    if (has(/\bnot (here|checked in|arrived)\b|\bisnt here\b|\barent here\b|\bhavent (arrived|come|checked)\b|\byet to\b|\bstill (to come|coming)\b/)) { const f = live.filter((a) => a.status === 'BOOKED'); show(f); const lt = f.filter(isLate).length; if (lt) R.notes.push(lt + ' of them late.'); return fin('nothere', f.length, load(f.length) + ' not here yet, out of ' + live.length + ' booked ' + (multi ? dsay : 'for ' + dsay) + '.', [dirSay, dsay, 'Not checked in']); }
    if (has(/\bdamaged?\b/)) { if (ctx.noKinds) return none("I couldn't reach the photo list just now. Try again in a moment."); const f = live.filter((a) => a.kinds.damage); show(f, (a) => pl(a.kinds.damage, 'damage photo')); return fin('damage', f.length, (f.length === 1 ? 'load has' : 'loads have') + ' damage photos ' + dsay + '.', [dirSay, dsay, 'Damage photos']); }
    if (has(/\b(came in|come in|checked in|arrived|showed up|shown up|got here)\b/)) { const f = live.filter((a) => on(a) || a.status === 'DONE'), h = f.filter(on).length; show(f); if (h) R.notes.push(h + ' ' + be(h) + ' still here.'); return fin('arrived', f.length, 'of ' + live.length + ' ' + load(live.length) + ' booked ' + (multi ? dsay : 'for ' + dsay) + ' checked in.', [dirSay, dsay, 'Checked in']); }
    if (has(/\b(waiting|sitting|how long|here|on ?site|in the yard|on the yard|longest|in the building)\b/) && !has(/\bnot (here|checked)\b|\byet to\b|\bget here\b/)) {
      const f = all.filter((a) => (has(/\bwaiting\b/) && !has(/how long/) ? a.status === 'ARRIVED' : on(a)) && (!dir || a.direction === dir)).sort((a, b) => (since(b.arrived_at) || 0) - (since(a.arrived_at) || 0)); show(f, (a) => (a.arrived_at ? 'Here ' + dur(since(a.arrived_at)) : ''));
      const w = has(/\bwaiting\b/) && !has(/how long/) ? 'waiting for a door' : 'here now', top = f[0] && since(f[0].arrived_at);
      return fin('here', f.length || 'None', f.length ? (f.length === 1 ? 'truck is ' : 'trucks are ') + w + (top != null ? '. Longest: ' + who(f[0]) + ', ' + dur(top) : '') + '.' : 'No ' + (dir ? DIR[dir] + ' ' : '') + 'trucks are ' + w + '.', [dirSay, 'right now']);
    }
    if (has(/\b(done|finished|complete\w*|shipped|received|unloaded|loaded|went out|already|did we (ship|load|receive|unload|get|do))\b/) && !has(/\bnot (done|finished)\b/)) { const f = live.filter((a) => a.status === 'DONE'); show(f); return fin('done', f.length, 'of ' + live.length + ' ' + load(live.length) + ' done ' + (multi ? dsay : 'for ' + dsay) + '.', [dirSay, dsay, 'Done']); }

    /* next, first, last */
    if (/\b(next|coming up|whats up)\b/.test(past)) {
      const up = all.filter((a) => a.status === 'BOOKED' && (!dir || a.direction === dir) && (D.given && D.from !== T ? inDay(a) : a.local_date > T || (a.local_date === T && mins(a.local_time) >= ctx.min))).sort(byTime), a = up[0]; if (!a) return fin('next', 'None', 'No more ' + load(2) + ' booked' + (D.given ? ' ' + dsay : ' through ' + fd(ctx.to)) + '.', [dirSay]);
      const same = up.filter((x) => x.local_date === a.local_date && x.local_time === a.local_time); show(up.filter((x) => x.local_date === a.local_date).slice(0, 5)); const lt = all.filter((x) => isLate(x) && (!dir || x.direction === dir)).length; if (lt) R.notes.push(pl(lt, 'truck') + ' still late from earlier.');
      return fin('next', ft(a.local_time), (a.local_date === T ? '' : cap(RELDAY(a.local_date, T)) + '. ') + andList(same.map((x) => cap(DIR[x.direction]) + ', ' + who(x) + ', ' + x.ref_no)) + '.', [dirSay, 'next booked']);
    }
    const fl = /\bfirst\b/.test(past) ? 'first' : /\b(last|latest|final)\b/.test(past) ? 'last' : '';
    if (fl) { const f = live.filter((a) => a.status !== 'NO_SHOW'), a = fl === 'first' ? f[0] : f[f.length - 1]; if (a) { show([a]); return fin(fl, ft(a.local_time), cap(fl) + ' ' + load(1) + ' ' + (multi ? RELDAY(a.local_date, T) : dsay) + ': ' + who(a) + ', ' + DIR[a.direction] + ' ' + a.ref_no + '.', [dirSay, dsay, cap(fl)]); } return fin(fl, 'None', 'No ' + load(2) + ' ' + dsay + '.', [dirSay, dsay]); }

    /* what's still to come, and plain counts */
    if (dir || D.given || time || has(/\b(loads?|trucks?|shipments?|appointments?|scheduled?|trailers?|busy|board|left|remaining|how many|day)\b/)) {
      const rest = has(/\b(left|remaining|still|more|to go|not (here|done|finished)|get here|yet)\b/) && D.to >= T, lim = time && has(/\bafter|since\b/) ? 1 : time ? -1 : 0;
      let f = rest ? live.filter((a) => a.status !== 'DONE' && a.status !== 'NO_SHOW') : live; if (lim) f = f.filter((a) => (lim > 0 ? a.local_time >= time : a.local_time < time)); show(f);
      const c = day.filter((a) => a.status === 'CANCELLED').length, ns = f.filter((a) => a.status === 'NO_SHOW').length, dn = f.filter((a) => a.status === 'DONE').length, i = f.filter((a) => a.direction === 'IN').length, here = f.filter(on).length, X = tally(f.filter((a) => a.direction === 'OUT'));
      const tm = lim ? (lim > 0 ? ' from ' : ' before ') + ft(time) + (lim > 0 ? ' on' : '') : '';
      if (!dir && f.length) R.notes.push(i + ' inbound, ' + (f.length - i) + ' outbound.');
      const bits = [dn ? dn + ' done' : '', here ? here + ' here now' : '', ns ? pl(ns, 'no-show') : ''].filter(Boolean); if (bits.length) R.notes.push(cap(andList(bits)) + '.');
      if (dir === 'OUT' && X.n) R.notes.push(pl(X.n, 'unit') + (X.missing.length ? ', plus ' + pl(X.missing.length, 'load') + ' with no unit list' : '') + '.');
      if (c && !rest && !lim) R.notes.push('Not counting ' + c + ' cancelled.');
      if (multi && f.length) { const by = {}; f.forEach((a) => { by[a.local_date] = (by[a.local_date] || 0) + 1; }); R.notes.push(Object.entries(by).map(([d, n]) => fd(d) + ': ' + n).join(', ') + '.'); }
      return fin('count', f.length, load(f.length) + (rest ? ' left ' : D.to < T ? ' ' : ' booked ') + (multi ? dsay : (rest || D.to < T ? '' : 'for ') + dsay) + tm + '.', [dirSay, dsay + tm, rest ? 'Not finished' : '']);
    }
    return none("I didn't get that one. Try one of the questions below, a load number or a door.");
  }

  /* an answer the way a person would say it */
  const speak = (R) => { const n = R.notes.filter((x) => /^(Not counted|Keep apart|\d+ more already|\d+ inbound)/.test(x)); return ((R.big && !/^(None|Open)$/.test(R.big) ? R.big + (/^\d+$/.test(R.big) ? ' ' : '. ') : '') + R.say + ' ' + n.slice(0, 2).join(' ')).replace(/\bCFM-[\w-]+/g, 'the order on screen').replace(/\b(\d{6,})\b/g, (m) => m.slice(-4).split('').join(' ')).replace(/Z10-4 \(4-seat\)/g, 'Z ten four').replace(/Z10 \(2-seat\)/g, 'Z ten two seat').replace(/U10 XL \(4-door\)/g, 'U ten XL').replace(/U10 \(2-door\)/g, 'U ten two door').replace(/\bU10\b/g, 'U ten').replace(/\bZ10\b/g, 'Z ten').replace(/\s+/g, ' ').trim(); };

  /* ---------- the screen ----------
     o: { host, load: () => Promise(ctx + { stale }), open: (id) => {}, key: storage prefix, track, pic: (unit) => svg } */
  let voice = null;
  function mount(o) {
    stop(); const host = o.host, esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
    const SR = root.SpeechRecognition || root.webkitSpeechRecognition, TTS = root.speechSynthesis, st = { get: (k, d) => { try { const v = localStorage.getItem(o.key + k); return v === null ? d : v === '1'; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(o.key + k, v ? '1' : '0'); } catch (e) { /* fine */ } } };
    let talk = st.get('ask_talk', true), run = 0;
    host.innerHTML = '<div class="ask"><form class="ask-f"><input class="input ask-in" type="text" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="160" placeholder="Ask about loads, doors or units" aria-label="Your question"><button class="btn btn-black ask-go">Ask</button></form>' +
      (SR ? '<button type="button" class="btn ask-mic" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><span>Speak</span></button>' : '') +
      '<div class="ask-out" aria-live="polite"></div><div class="ask-try" role="group" aria-label="Common questions">' + TRY.map((t) => '<button type="button" data-ask="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>' + (SR && TTS ? '<button type="button" class="ask-talk"></button>' : '') + '</div>';
    const $ = (s) => host.querySelector(s), inp = $('.ask-in'), res = $('.ask-out'), mic = $('.ask-mic'), tk = $('.ask-talk');
    const paint = () => { if (tk) tk.textContent = 'Read spoken answers out loud: ' + (talk ? 'on' : 'off'); }; paint();
    const msg = (t) => { res.innerHTML = '<p class="ask-msg">' + esc(t) + '</p>'; };
    async function ask(q, spoken) {
      q = String(q || '').trim(); if (!q) { inp.focus(); return; }
      const my = ++run; inp.value = q; msg('Looking…'); let c, R;
      try { c = await o.load(); } catch (e) { if (my === run && host.isConnected) msg(e && e.message !== 'signed_out' ? 'The loads could not be reached. Check the signal and ask again.' : 'Please sign in again.'); return; }
      if (my !== run || !host.isConnected) return;
      try { R = answer(q, c); } catch (e) { R = { none: true, kind: 'error', big: '', say: "I couldn't work that one out. Try asking it another way.", notes: [], rows: [], units: [], read: '' }; }
      draw(q, R, c); if (o.track) { o.track('ask'); if (R.none && R.kind !== 'readonly') o.track('ask miss: ' + q.toLowerCase().slice(0, 48)); }
      if (spoken && talk) say(speak(R));
    }
    function draw(q, R, c) {
      const row = (r) => '<button type="button" class="ask-row" data-load="' + r.id + '"><span class="ask-t">' + (r.d ? '<small>' + esc(r.d) + '</small>' : '') + esc(r.t) + '<small>' + (r.dir === 'IN' ? '↓ In' : '↑ Out') + '</small></span><span class="ask-w"><b>' + esc(r.who) + '</b><span>' + esc(r.ref) + '</span>' + (r.extra ? '<span>' + esc(r.extra) + '</span>' : '') + '</span><span class="ask-st ' + r.cls + '">' + esc(r.st) + '</span></button>';
      const N = 6; res.innerHTML = '<article class="ask-a"><p class="ask-q">' + esc(q) + '</p>' + (R.big ? '<p class="ask-big">' + esc(R.big) + '</p>' : '') + '<p class="ask-say">' + esc(R.say) + '</p>' + R.notes.map((n) => '<p class="ask-n' + (/^(Not counted|Keep apart)/.test(n) ? ' hot' : '') + '">' + esc(n) + '</p>').join('') +
        (R.units.length && o.pic ? '<div class="ask-u">' + R.units.map((u) => '<span>' + o.pic(u) + '<b>' + u.qty + '</b> ' + esc(label(u)) + '</span>').join('') + '</div>' : '') +
        (R.rows.length ? '<div class="ask-rows">' + R.rows.slice(0, N).map(row).join('') + (R.rows.length > N ? '<button type="button" class="ask-more">Show all ' + R.rows.length + ' loads</button>' : '') + '</div>' : '') +
        '<p class="ask-r">' + (R.read ? 'I read that as: ' + esc(R.read) + '. ' : '') + (c.stale ? '<b>No signal. Loads are from ' + esc(c.asOf) + '.</b>' : 'As of ' + esc(c.asOf) + '.') + '</p></article>';
      const m = $('.ask-more'); if (m) m.onclick = () => { $('.ask-rows').innerHTML = R.rows.map(row).join(''); };
    }
    host.onclick = (e) => { const b = e.target.closest('button'); if (!b || !host.contains(b)) return; if (b.dataset.ask) { stop(); ask(b.dataset.ask); } else if (b.dataset.load) { stop(); o.open(+b.dataset.load); } };
    $('.ask-f').onsubmit = (e) => { e.preventDefault(); stop(); inp.blur(); ask(inp.value); };
    if (tk) tk.onclick = () => { talk = !talk; st.set('ask_talk', talk); if (!talk) TTS.cancel(); paint(); };

    /* speaking: tap, ask, and it stops listening by itself */
    const look = (on) => { if (!mic) return; mic.classList.toggle('on', on); mic.setAttribute('aria-pressed', String(on)); mic.querySelector('span').textContent = on ? 'Listening. Tap to stop' : 'Speak'; };
    function say(t) { if (!TTS) return; TTS.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'en-US'; const v = TTS.getVoices().filter((x) => /^en[-_]US/i.test(x.lang)); u.voice = v.find((x) => /natural|premium|enhanced/i.test(x.name)) || v.find((x) => /google us|samantha|aria|jenny/i.test(x.name)) || v[0] || null; TTS.speak(u); }
    const TROUBLE = { 'not-allowed': 'Allow the microphone for this site, then tap Speak again. You can also type or tap a question.', 'service-not-allowed': "This phone won't let the app listen from the home screen icon. Open it in Safari or Chrome, or type your question.", 'audio-capture': 'No microphone was found. Type or tap a question.', network: 'Speaking needs a signal. Type or tap a question.' };
    let primed = false;
    function listen() {
      stop(); run++; if (TTS && talk && !primed) { primed = true; const u = new SpeechSynthesisUtterance(' '); u.volume = 0; TTS.speak(u); }   // iPhones only talk back after a tap
      const r = new SR(); let last = '', done = false, quiet = 0, cap_ = 0; r.lang = 'en-US'; r.interimResults = true; r.maxAlternatives = 1;
      const end = (t) => { if (done) return; done = true; clearTimeout(quiet); clearTimeout(cap_); if (voice === V) voice = null; look(false); try { r.abort(); } catch (e) { /* already closed */ } if (t) setTimeout(() => { if (host.isConnected) ask(t, true); }, 250); };
      const V = voice = { off: () => end('') };
      r.onresult = (e) => { if (done) return; last = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim() || last; inp.value = last; clearTimeout(quiet); if (e.results[e.results.length - 1].isFinal) end(last); else quiet = setTimeout(() => end(last), 2200); };
      r.onerror = (e) => { if (done) return; const m = TROUBLE[e.error]; if (m) { end(''); msg(m); } };
      r.onend = () => { if (done) return; const t = last; end(t); if (!t) msg("I didn't hear anything. Tap Speak and try again."); };
      cap_ = setTimeout(() => { if (done) return; const t = last; end(t); if (!t) msg("I didn't hear anything. Tap Speak and try again."); }, 15000);
      look(true); res.innerHTML = ''; try { r.start(); } catch (e) { end(''); msg('The microphone is busy. Tap Speak again.'); }
    }
    if (mic) mic.onclick = () => { if (voice) stop(); else listen(); };
  }
  function stop() { if (voice) voice.off(); voice = null; if (root.speechSynthesis && root.speechSynthesis.speaking) root.speechSynthesis.cancel(); }
  if (root.document) document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

  const api = { answer, speak, mount, stop };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DockAsk = api;
})(typeof window !== 'undefined' ? window : globalThis);
