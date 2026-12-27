/* Trailer photos: the shot list, the queue that keeps every photo on the phone until the server has it, and the camera that stays
   open. Used by the full appointment app (assets/js/app.js) and the dock app (dock/dock.js), so change it once here.
   env: { fn, db, token(), signedOut(), login(), saved(), esc, toast, modal, busy, fmtStamp, carrierOf } */
window.LWHPhotos = function (env) {
  'use strict';
  const { esc, toast, modal, busy, fmtStamp, carrierOf } = env;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  // ---------- Trailer photos (v1.7.0; shot list and saved-on-the-phone queue v4.2.0) ----------
  // Stored privately in Supabase (bucket dock-photos, table appt_photos) through the dock-photos function.
  // A new photo type needs adding in three places: here, KINDS in the dock-photos function, and KINDS in the LWH_Load_Photos viewer.
  const PHOTO_MIN = 3;   // board only: a Done load with fewer shows its count in red
  const PHOTO_FN = env.fn;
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
    try { r = await fetch(PHOTO_FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ token: env.token() }, body)), signal: ac.signal }); j = await r.json(); }
    catch (e) { if (r && !r.ok) j = { ok: false, message: 'Server error ' + r.status }; else throw lost(); } finally { clearTimeout(t); }
    if (j && j.error === 'signed_out') { env.signedOut(); throw new Error('signed_out'); }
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
      const o = indexedDB.open(env.db, 1);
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
        const x = env.token() && PQ.list.find((y) => y.next <= Date.now());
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
      if (nx < Infinity && env.token()) PQ.timer = setTimeout(pqRun, Math.max(500, nx - Date.now()));
      PQ.saved = (PQ.saved || 0) + saved; pqTell();
      pqPaint();
    }
  }
  function pqTell() {   // held back while the camera is open
    const n = PQ.saved; if (!n || PQ.cam) return; PQ.saved = 0;
    toast(n + ' photo' + (n === 1 ? '' : 's') + ' saved.'); env.saved();
  }
  const pqNow = () => { PQ.list.forEach((x) => { x.next = 0; }); return pqRun(); };
  let pqShown = '';
  function pqPaint() {
    if (PQ.view) PQ.view();
    const n = PQ.list.length, late = PQ.list.some((x) => x.tries || Date.now() - new Date(x.at) > 15000), el = $('#phWait');
    const text = !n || !late ? '' : n + ' photo' + (n === 1 ? '' : 's') + (env.token() ? ' waiting to upload' : ' waiting. Sign in to the LWH team to finish');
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
    $('#pwGo', m.el).onclick = async () => { if (!env.token()) { m.close(); env.login(); return; } busy(true, 'Uploading…'); try { await pqNow(); } finally { busy(false); } m.close(); if (PQ.list.length) pqModal(); };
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

  return { PHOTO_MIN, PHOTO_NAMES, SHOTS, PHOTO_NEED, PHOTO_HINT, kindName, photoMissing, photoApi, PQ, pqAdd, pqDrop, pqNow, pqPaint, pqRun, pqStart, openCamera };
};
