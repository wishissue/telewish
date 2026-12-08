/* Telewish v22 layer. Loaded last. It adds:
   - the first-run agreement (shown until accepted, then never again)
   - optional saved chats (off by default, chosen before a chat starts)
   - a clear "connected to ..." cue, new-message alerts anywhere in the app
   - chats that open on both devices when a link is made
   - Save to device on received files and images
   - guards so nothing pretends to send while disconnected */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const rd = k => { try { return localStorage.getItem(k) } catch (e) { return null } };
  const wr = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true } catch (e) { return false } };
  const HEX16 = /^[a-f0-9]{16}$/;

  /* ---------- this device's id (sent to friends you chat with, so saved chats rejoin the same person) ---------- */
  let DID = rd('twdid');
  if (!HEX16.test(DID || '')) {
    DID = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
    wr('twdid', DID);
  }
  if (typeof SCH !== 'undefined' && SCH.pf && !SCH.pf.includes('did')) SCH.pf.push('did');
  const _tx = tx;
  tx = function (c, o) { if (o && o.t === 'pf') o = Object.assign({}, o, { did: DID }); return _tx.call(this, c, o) };

  /* ---------- save-chats choice ---------- */
  const saveOn = () => rd('twsave') === '1';
  function syncSave() { document.querySelectorAll('.svk').forEach(e => { e.checked = saveOn() }) }
  window.setSave = v => { wr('twsave', v ? '1' : '0'); syncSave() };

  /* ---------- agreement ---------- */
  let agFirst = false;
  window.agreeShow = function (first) {
    agFirst = !!first;
    $('agsave').checked = saveOn();
    $('agok').textContent = first ? 'I agree' : 'Close';
    $('agree').classList.add('on');
  };
  $('agok').onclick = () => {
    if (agFirst) wr('twagree', '1');
    wr('twsave', $('agsave').checked ? '1' : '0');
    syncSave();
    $('agree').classList.remove('on');
  };
  syncSave();
  if (rd('twagree') !== '1') agreeShow(1);

  /* ---------- saved chats ---------- */
  const IDR = /^[a-z0-9]{1,24}$/i, TYPR = /^[\w.+-]{1,60}\/[\w.+-]{1,60}$/;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  function packMsg(m) {
    const o = { id: m.id, m: typeof m.m === 'string' ? m.m : '', me: m.me ? 1 : 0 };
    for (const k of ['st', 'reply', 'poll', 'pv', 'closed', 're', 'edited', 'del']) if (m[k] !== undefined && m[k] !== null) o[k] = m[k];
    if (m.file) o.file = { name: m.file.name, type: m.file.type, size: m.file.size, dur: m.file.dur, sk: m.file.sk ? 1 : 0 };
    return o;
  }
  function readMsg(m) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !IDR.test(m.id) || typeof m.m !== 'string') return null;
    const o = { id: m.id, m: m.m.slice(0, 4000), me: m.me ? 1 : 0 };
    if (['s', 'd', 'r'].includes(m.st)) o.st = m.st;
    if (typeof m.reply === 'string' && IDR.test(m.reply)) o.reply = m.reply;
    if (m.edited) o.edited = 1;
    if (m.del) { o.del = 1; o.m = '' }
    if (m.closed) o.closed = 1;
    const p = pcl(m.poll); if (p) o.poll = p;
    if (m.pv && typeof m.pv === 'object') { const a = v => (Array.isArray(v) ? v.filter(i => Number.isInteger(i) && i >= 0 && i < 8) : []); o.pv = { me: a(m.pv.me), them: a(m.pv.them) } }
    if (m.re && typeof m.re === 'object') { const k = v => (typeof v === 'string' && v.length <= 40 ? v : null); o.re = { me: k(m.re.me), them: k(m.re.them) } }
    if (m.file && typeof m.file === 'object') {
      o.file = { name: String(m.file.name || 'file').slice(0, 200), type: TYPR.test(m.file.type || '') ? m.file.type : 'application/octet-stream', size: Math.max(0, num(m.file.size, 0)), dur: Math.max(0, Math.min(3600, num(m.file.dur, 0))), sk: m.file.sk ? 1 : 0, gone: 1 };
    }
    return o;
  }
  let lastSaved = '', warned = false;
  function persist() {
    const keep = S.chats.filter(c => c.keep && !c.bot);
    let s;
    try { s = JSON.stringify(keep.map(c => ({ id: c.id, name: c.name, pic: c.pic || '', near: c.near ? 1 : 0, did: c.did, unread: c.unread || 0, msgs: c.msgs.slice(-500).map(packMsg) }))) } catch (e) { return }
    if (s === lastSaved) return;
    if (!keep.length) { wr('twchats', null); lastSaved = s; return }
    if (wr('twchats', s)) { lastSaved = s; warned = false }
    else if (!warned) { warned = true; nToast('[warn] Could not save chats: browser storage is full') }
  }
  function loadSaved() {
    let a = []; try { a = JSON.parse(rd('twchats') || '[]') } catch (e) { return }
    if (!Array.isArray(a)) return;
    a.slice(0, 200).forEach(o => {
      if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !/^[A-Za-z0-9]{1,30}$/.test(o.id) || S.chats.some(c => c.id === o.id)) return;
      const c = { id: o.id, name: String(o.name || 'Friend').replace(/[\u0000-\u001f]/g, '').slice(0, 40) || 'Friend', pic: '', msgs: [], live: 0, unread: Math.max(0, num(o.unread, 0)), dc: null, pc: null, cs: 'closed', keep: 1, near: o.near ? 1 : 0 };
      if (typeof o.pic === 'string' && o.pic.length < 200000 && PICR.test(o.pic)) c.pic = o.pic;
      if (HEX16.test(o.did || '')) c.did = o.did;
      (Array.isArray(o.msgs) ? o.msgs : []).slice(-500).forEach(m => { const r = readMsg(m); if (r) c.msgs.push(r) });
      S.chats.push(c);
    });
    lastSaved = rd('twchats') || '';
  }
  loadSaved();
  setInterval(persist, 3000);
  addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist() });

  window.toggleKeep = function () {
    closeMenu(); if (!cur) return;
    cur.keep = cur.keep ? 0 : 1; persist();
    nToast(cur.keep ? 'This chat will be saved on this device' : 'This chat is no longer saved');
  };
  window.delSaved = function () {
    dlg('Delete all saved chats from this device?', 'Delete', () => {
      wr('twchats', null); lastSaved = '';
      S.chats = S.chats.filter(c => c.live);
      S.chats.forEach(c => { c.keep = 0 });
      if (cur && !S.chats.includes(cur)) { cur = null; go('home') }
      draw(); nToast('Saved chats deleted');
    });
  };

  /* a returning friend (same device id) rejoins their saved history */
  function mergeSaved(c) {
    if (!c.did) return;
    const s = S.chats.find(x => x !== c && !x.live && x.did === c.did);
    if (!s) return;
    c.msgs = s.msgs.concat(c.msgs);
    c.unread = (c.unread || 0) + (s.unread || 0);
    c.keep = (s.keep || c.keep) ? 1 : 0;
    if (s.near) c.near = 1;
    S.chats.splice(S.chats.indexOf(s), 1);
    if (cur === s) cur = c;
    if (s.keep) nToast('Your saved chat with ' + c.name + ' was restored');
  }
  const _rs = rxStrict;
  rxStrict = function (o, c) {
    const r = _rs.apply(this, arguments);
    if (r && r.t === 'pf' && c) {
      if (typeof r.did === 'string' && HEX16.test(r.did) && c.did !== r.did) { c.did = r.did; mergeSaved(c) }
      if (!c.hello) { c.hello = 1; setTimeout(() => announce(c), 0) }
    }
    return r;
  };

  /* ---------- opening the chat when a link is made ---------- */
  window.openChat = function (x) {
    const c = typeof x === 'string' ? S.chats.find(k => k.id === x) : x;
    if (!c || !S.chats.includes(c)) return;
    lpf = false;               /* a stale long-press flag must never swallow this */
    open_(c.id);
  };
  function announce(c) {
    if (!c.live) return;
    c.said = 1;
    nToast('[ck] Connected to ' + c.name);
    if (!(cur === c && $('chat').classList.contains('on'))) openChat(c);
    draw();
  }
  const _bind = bind;
  bind = function (ch) {
    _bind.apply(this, arguments);
    const c = window.__lb && window.__lb.dc === ch ? window.__lb : S.chats[S.chats.length - 1];
    if (!c) return;
    c.keep = saveOn() ? 1 : 0;
    const on = ch.onopen; let done = 0;
    ch.onopen = function () {
      if (done) return; done = 1;
      const r = on.apply(this, arguments);
      setTimeout(() => { openChat(c); if (!c.hello) setTimeout(() => { if (c.live && !c.said) announce(c) }, 3000) }, 0);
      return r;
    };
    /* some browsers hand over a channel that is already open */
    if (ch.readyState === 'open') setTimeout(() => { if (!done && ch.readyState === 'open') ch.onopen() }, 0);
  };
  /* a long press must not leave the "ignore next tap" flag set */
  ['pointerup', 'pointercancel'].forEach(e => document.addEventListener(e, () => setTimeout(() => { lpf = false }, 400)));

  /* ---------- who am I connected to, and new messages anywhere ---------- */
  const escH = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  function stat() {
    const e = $('hstat'); if (!e) return;
    const L = S.chats.filter(c => c.live && !c.bot);
    const h = L.length ? '<i class="dot on"></i><span>Connected to ' + escH(L.map(c => c.name).join(', ')) + '</span>' : '<i class="dot"></i><span>Not connected to anyone. Tap to find people nearby.</span>';
    if (e._h !== h) { e._h = h; e.innerHTML = h }
    const n = S.chats.reduce((a, c) => a + (c.unread || 0), 0);
    const t = (n ? '(' + n + ') ' : '') + 'Chats';
    if (document.title !== t) document.title = t;
  }
  function offbar() {
    const ch = $('chat'); if (!ch) return;
    ch.classList.toggle('offl', !!(cur && !cur.bot && !cur.live));
  }
  const _draw = draw;
  draw = function () { const r = _draw.apply(this, arguments); try { stat(); offbar() } catch (e) {} return r };
  const _status = status;
  status = function () { const r = _status.apply(this, arguments); try { offbar() } catch (e) {} return r };

  const lastAlert = {};
  const _rx = rx;
  rx = async function (c, s) {
    const n = c.msgs.length;
    const r = await _rx.apply(this, arguments);
    try {
      if (c.msgs.length > n) {
        const m = c.msgs[c.msgs.length - 1];
        const seen = cur === c && $('chat').classList.contains('on') && !document.hidden;
        if (m && !m.me && !seen && Date.now() - (lastAlert[c.id] || 0) > 1500) {
          lastAlert[c.id] = Date.now();
          const t = m.file ? 'sent a file' : m.poll ? 'started a poll' : String(m.m || '').slice(0, 80);
          nToast(c.name + ': ' + (t || '…'), () => openChat(c));
          hp('t');
        }
      }
    } catch (e) {}
    return r;
  };

  /* ---------- sending while disconnected ---------- */
  const _send = send;
  send = async function () {
    if (cur && !cur.bot && !cur.live) { nToast('[warn] Not connected to ' + cur.name + '. Reconnect to send messages.'); return }
    return _send.apply(this, arguments);
  };

  /* ---------- Save to device ---------- */
  window.saveFile = async function (u, n) {
    try {
      const b = await (await fetch(u)).blob();
      const f = new File([b], n || 'file', { type: b.type });
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (ios && navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b); a.download = n || 'file';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 4000);
      nToast('Saved ' + (n || 'file') + '. Check your downloads.');
    } catch (e) { if (!(e && e.name === 'AbortError')) nToast('[warn] Could not save this file') }
  };
  const _fh = fh;
  fh = function (f) {
    if (f && f.gone) return '<div class="fq"><b>' + esc(f.name) + '</b><small>File was not stored on this device</small></div>';
    const h = _fh.apply(this, arguments);
    if (!f || !f.url || f.pend || f.dec || f.sk) return h;
    return h + '<button class="fsv" data-u="' + esc(f.url) + '" data-n="' + esc(f.name) + '" onclick="event.stopPropagation();saveFile(this.dataset.u,this.dataset.n)">' + ic('dl') + 'Save to device</button>';
  };

  /* ---------- Nearby: someone asks to connect ---------- */
  function showReq() {
    const box = $('nreq'); if (!box || typeof NB === 'undefined') return;
    const d = Object.values(NB.d).find(x => x.st === 'incoming');
    if (!d) { box.classList.remove('on'); return }
    box.dataset.id = d.id;
    box.querySelector('h3').textContent = d.name + ' wants to connect';
    box.classList.add('on');
  }
  window.nReqPrompt = showReq;
  $('nreqy').onclick = () => { nAccept($('nreq').dataset.id); showReq() };
  $('nreqn').onclick = () => { nDecline($('nreq').dataset.id); showReq() };
  setInterval(showReq, 1000);

  /* Listen together: choose a song from this device */
  window.nAdd = function (mode) { (mode === 'q' && N.t ? $('mqf') : $('maf')).click() };

  stat();
  draw();
})();
