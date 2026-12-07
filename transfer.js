/* transfer.js — file and song transfer, v20.
 *
 * What changed and why
 *  - Data now travels as binary frames (no base64, no JSON per chunk) in 60 KB pieces, and the sender waits on the
 *    data channel's own "buffered amount low" event instead of sleeping. Same link, several times the speed.
 *  - Every transfer can be cancelled from both ends, and deleting the message stops the transfer too.
 *
 * Rules (the same for files in a chat and for songs shared in Listen together)
 *   R1  Sender taps Cancel while waiting or sending   -> stops at once, receiver discards what it got, both bubbles say who cancelled.
 *   R2  Receiver taps Cancel / Decline                 -> sender stops at once, bubble says "Cancelled by <name>" (or "Declined" before accepting).
 *   R3  Sender deletes the message (unsend)            -> transfer is cancelled first, then the message is deleted on both sides.
 *   R4  Receiver deletes the message                   -> transfer is cancelled, the sender is told.
 *   R5  Connection drops                               -> both sides stop, memory is freed, the bubble offers "Resend" on the sender.
 *   R6  Receiver never answers                         -> after 2 minutes the offer expires and is withdrawn on both sides.
 *   R7  Several files to one person                    -> they are offered together but sent one after another; each can be cancelled while it waits.
 *   R8  Bad data (wrong order, too large, wrong total) -> receiver cancels, sender is told, nothing half-written is kept.
 */
(function () {
  'use strict';
  if (window.__tw20) return;
  window.__tw20 = 1;

  var KIND_FILE = 1, KIND_SONG = 2, ENC = 0xE1;
  var enc = new TextEncoder(), dec = new TextDecoder();
  var OFFER_TTL = 120000;                 /* R6 */
  var HIGH = 2 * 1024 * 1024, LOW = 512 * 1024;
  var SMALL = 200 * 1024;                 /* below this a transfer is too quick to need a progress card */

  /* ---------- binary frames: [kind][idLen][id…][index u32][payload…], sealed with AES-GCM when a passphrase is set ---------- */
  function chunkSize(c) {
    var m = c && c.pc && c.pc.sctp && c.pc.sctp.maxMessageSize;
    return m && m >= 65536 ? 60000 : 15000;
  }
  function frame(kind, id, i, bytes) {
    var idb = enc.encode(id), out = new Uint8Array(6 + idb.length + bytes.length);
    out[0] = kind; out[1] = idb.length; out.set(idb, 2);
    new DataView(out.buffer).setUint32(2 + idb.length, i);
    out.set(bytes, 6 + idb.length);
    return out;
  }
  async function seal(u8) {
    if (!key) return u8;
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, u8));
    var out = new Uint8Array(13 + ct.length);
    out[0] = ENC; out.set(iv, 1); out.set(ct, 13);
    return out;
  }
  async function open(buf) {
    var u = new Uint8Array(buf);
    if (u[0] === ENC) {
      if (!key || u.length < 30) return null;
      try { u = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(1, 13) }, key, u.subarray(13))); } catch (e) { return null; }
    } else if (key) return null;          /* a passphrase is set, so plain frames are not accepted */
    var kind = u[0], il = u[1];
    if ((kind !== KIND_FILE && kind !== KIND_SONG) || il < 1 || il > 32 || u.length < 6 + il) return null;
    return { kind: kind, id: dec.decode(u.subarray(2, 2 + il)), i: new DataView(u.buffer, u.byteOffset).getUint32(2 + il), data: u.subarray(6 + il) };
  }

  /* wait until the channel has drained a little, or closes; never hangs */
  function drain(dc) {
    return new Promise(function (res) {
      var done = false;
      function fin() { if (done) return; done = true; dc.removeEventListener('bufferedamountlow', fin); dc.removeEventListener('close', fin); clearTimeout(t); res(); }
      var t = setTimeout(fin, 400);
      dc.addEventListener('bufferedamountlow', fin); dc.addEventListener('close', fin);
    });
  }
  async function pump(dc, fr, stopped) {
    while (dc.readyState === 'open' && dc.bufferedAmount > HIGH && !stopped()) await drain(dc);
    if (dc.readyState !== 'open' || stopped()) return false;
    try { dc.send(fr); } catch (e) { return false; }
    return true;
  }
  async function flush(dc, stopped) {
    while (dc.readyState === 'open' && dc.bufferedAmount > 0 && !stopped()) await new Promise(function (r) { setTimeout(r, 50); });
  }

  /* the frames arrive as ArrayBuffer */
  var _bind = bind;
  bind = function (ch) {
    try { ch.binaryType = 'arraybuffer'; ch.bufferedAmountLowThreshold = LOW; } catch (e) {}
    var r = _bind.apply(this, arguments);
    var c = S.chats[S.chats.length - 1];
    if (c && c.dc === ch) {
      ch.addEventListener('close', function () { lost(c); }); ch.addEventListener('error', function () { lost(c); });
      /* a chat only joins the list once its channel really opens, so codes that are never scanned leave no ghost "Friend 0" */
      window.__lb = c;
      var ix = S.chats.indexOf(c); if (ix >= 0) S.chats.splice(ix, 1);
      var on = ch.onopen, dn = c.name;
      ch.onopen = function () { if (S.chats.indexOf(c) < 0) { if (c.name === dn) c.name = 'Friend ' + (S.chats.length + 1); S.chats.push(c); } return on.apply(this, arguments); };
    }
    return r;
  };
  var _rx = rx;
  rx = async function (c, s) {
    if (typeof s === 'string') return _rx(c, s);
    if (typeof Blob !== 'undefined' && s instanceof Blob) s = await s.arrayBuffer();
    if (!(s instanceof ArrayBuffer) || s.byteLength > 70000 || s.byteLength < 8) return;
    var f = await open(s);
    if (!f) return;
    if (f.kind === KIND_FILE) fChunk(c, f); else songChunk(c, f);
  };

  /* ---------- state helpers ---------- */
  function msgOf(c, id) { return c.msgs.find(function (m) { return m.id == id; }); }
  function view(c) { return cur === c && $('chat').classList.contains('on'); }
  function setX(c, id, xf) { var x = msgOf(c, id); if (x && x.file) x.file.xf = xf; }
  function repaint(c) { if (view(c)) renderMsgs(); draw(); }
  var speed = {};                         /* id -> [lastTime, lastBytes, bytesPerSecond] */
  function rate(id, bytes) {
    var now = performance.now(), s = speed[id] || (speed[id] = [now, bytes, 0]);
    if (now - s[0] > 600) { s[2] = (bytes - s[1]) / ((now - s[0]) / 1000) * 0.6 + s[2] * 0.4; s[0] = now; s[1] = bytes; }
    return s[2];
  }
  var paintT = {};
  function paint(id, xf) {                /* update just the progress UI, never the whole list */
    if (paintT[id]) return;
    paintT[id] = setTimeout(function () {
      delete paintT[id];
      document.querySelectorAll('[data-xid="' + id + '"]').forEach(function (el) {
        m3.wavySet(el.querySelector('.wy'), xf.pct);
        var s = el.querySelector('.xs'); if (s) s.textContent = xst(xf);
      });
      if (window.xrPaint) xrPaint();
    }, 90);
  }
  function mbs(b) { return b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB/s' : Math.max(1, Math.round(b / 1e3)) + ' KB/s'; }
  function xst(xf) {
    var p = Math.round(xf.pct * 100) + '%';
    if (xf.s === 'wait') return xf.dir === 'out' ? 'Waiting for them to accept…' : 'Starting…';
    if (xf.s === 'queue') return 'Queued';
    return (xf.dir === 'out' ? 'Sending · ' : 'Receiving · ') + p + (xf.bps > 1000 ? ' · ' + mbs(xf.bps) : '');
  }

  /* ---------- outgoing file ---------- */
  function sendFileV20(f, name, dur, sk) {
    if (!f || !cur) return;
    var c = cur;
    if (!c.dc || c.dc.readyState !== 'open') { push(c, '(not connected)', 0); return; }
    var id = uid(), CH = chunkSize(c), n = Math.ceil(f.size / CH) || 1, nm = name || f.name || 'file', ty = f.type || 'application/octet-stream';
    var big = f.size > SMALL;
    var xf = big ? { s: 'wait', dir: 'out', pct: 0 } : null;
    c.msgs.push({ id: id, m: nm, me: 1, st: 's', file: { name: nm, type: ty, size: f.size, dur: dur, sk: sk, mid: id, url: URL.createObjectURL(f), xf: xf, _f: f, _dur: dur, _sk: sk } });
    renderMsgs(); sound('s');
    var w = FW[id] = { c: c, stop: 0, live: 0, id: id };
    run(c, w, f, id, nm, ty, n, CH, dur, sk, xf);
  }
  async function run(c, w, f, id, nm, ty, n, CH, dur, sk, xf) {
    var done = false;
    function stopped() { return w.stop || c.dc.readyState !== 'open'; }
    /* keep=true: whoever stopped the transfer (cancel, decline, lost connection) already set the bubble */
    function finish(state, keep) {
      if (done) return; done = true;
      if (FW[id] === w) delete FW[id];
      delete speed[id];
      if (XF.o && XF.o.id == id) XF.o = null;
      var x = msgOf(c, id);
      if (!keep && x && x.file && !x.del) x.file.xf = state || null;
      repaint(c);
    }
    /* offer */
    var ok = await new Promise(function (r) {
      var tm = setTimeout(function () { r(-1); }, OFFER_TTL);
      w.res = function (v) { clearTimeout(tm); r(v); };
      tx(c, { t: 'f', id: id, name: nm, type: ty, size: f.size, n: n, dur: dur, sk: sk, cs: CH });
    });
    if (ok !== 1) {
      if (ok === -1) { tx(c, { t: 'fcx', id: id }); finish({ s: 'cx', by: 'none', dir: 'out' }); }   /* R6 */
      else finish(null, true);            /* cancelled or declined: fCancel / fAcc already updated the bubble */
      return;
    }
    /* R7: one file at a time per person */
    var prev = c.xl || Promise.resolve(), rel;
    c.xl = new Promise(function (r) { rel = r; });
    if (xf) { xf.s = 'queue'; paint(id, xf); }
    await prev;
    try {
      if (w.stop) { finish(null, true); return; }
      w.live = 1;
      if (xf) { xf.s = 'live'; repaint(c); }
      var dc = c.dc, sent = 0, nextBuf = f.slice(0, CH).arrayBuffer();
      XF.o = { id: id, n: n, i: 0, name: nm };
      for (var i = 0; i < n; i++) {
        if (stopped()) break;
        var u8 = new Uint8Array(await nextBuf);
        if (i + 1 < n) nextBuf = f.slice((i + 1) * CH, (i + 2) * CH).arrayBuffer();
        var fr = await seal(frame(KIND_FILE, id, i, u8));
        if (!(await pump(dc, fr, stopped))) break;
        sent += u8.length;
        if (xf) { xf.pct = Math.max(0, (sent - dc.bufferedAmount) / f.size); xf.bps = rate(id, sent - dc.bufferedAmount); paint(id, xf); }
        if (XF.o && XF.o.id == id) XF.o.i = i + 1;
      }
      if (!stopped()) await flush(dc, stopped);
      if (w.stop) finish(null, true);
      else if (c.dc.readyState !== 'open') finish({ s: 'fail', dir: 'out' });   /* R5 */
      else finish(null);
    } finally { rel(); }
  }

  /* ---------- incoming file ---------- */
  fOk = function (c, id) {
    var p = c.pend && c.pend[id]; if (!p) return;
    delete c.pend[id]; c.inc = c.inc || {};
    var cs = Math.min(Math.max(+p.meta.cs || 15000, 1000), 65000);
    c.inc[id] = { n: p.n, got: 0, next: 0, buf: [], bs: 0, bl: [], tot: 0, parts: [], meta: p.meta, cs: cs, t: Date.now() };
    var x = msgOf(c, id);
    if (x) { x.file.pend = 0; if (p.meta.size > SMALL) x.file.xf = { s: 'wait', dir: 'in', pct: 0 }; }
    tx(c, { t: 'fa', id: id });
    repaint(c);
  };
  fNo = function (c, id) {                /* decline before accepting */
    var x = msgOf(c, id);
    if (c.pend) delete c.pend[id];
    if (c.inc) delete c.inc[id];
    if (x) { x.file.dec = 1; x.file.pend = 0; x.file.xf = null; }
    tx(c, { t: 'fx', id: id });
    repaint(c);
  };
  fcRx = function () {};                  /* the old base64 chunks are gone */
  function fChunk(c, f) {
    var q = c.inc && c.inc[f.id]; if (!q) return;
    if (f.i !== q.next || f.data.length > q.cs || q.tot + f.data.length > q.meta.size) { bad(c, f.id); return; }   /* R8 */
    q.tot += f.data.length; q.buf.push(f.data); q.bs += f.data.length; q.next++; q.got++;
    if (q.bs >= 8e6) { q.bl.push(new Blob(q.buf)); q.buf = []; q.bs = 0; }
    var x = msgOf(c, f.id), xf = x && x.file && x.file.xf;
    if (xf) { xf.s = 'live'; xf.pct = q.tot / q.meta.size; xf.bps = rate(f.id, q.tot); paint(f.id, xf); }
    if (q.got === q.n) {
      if (q.tot !== q.meta.size) { bad(c, f.id); return; }
      var m = q.meta; delete c.inc[f.id]; delete speed[f.id];
      if (x) {
        x.file.type = m.type; x.file.xf = null;
        try { x.file.url = URL.createObjectURL(new Blob(q.bl.concat(q.buf), { type: m.type })); } catch (e) { x.file.dec = 1; nToast('[x] Not enough space to save the file'); }
      }
      tx(c, { t: 'ack', id: f.id }); sound('r');
      if (view(c)) { renderMsgs(); markRead(); } else c.unread = (c.unread || 0) + 1;
      draw();
    }
  }
  function bad(c, id) {
    var x = msgOf(c, id);
    delete c.inc[id]; delete speed[id];
    if (x && x.file) x.file.xf = { s: 'fail', dir: 'in', why: 'bad' };
    tx(c, { t: 'fx', id: id });
    nToast('[warn] A transfer from ' + c.name + ' was stopped: the data was not valid');
    repaint(c);
  }

  /* ---------- cancelling (R1-R4) ---------- */
  window.fCancel = function (id) {
    var c = cur; if (!c) return;
    var w = FW[id];
    if (w && w.c === c) {                 /* I am the sender */
      w.stop = 1; w.by = 'me';
      if (w.res) { w.res(0); w.res = null; }
      tx(c, { t: 'fcx', id: id });
      setX(c, id, { s: 'cx', by: 'me', dir: 'out' });
      delete FW[id]; if (XF.o && XF.o.id == id) XF.o = null;
      hp('t'); repaint(c); return;
    }
    if ((c.inc && c.inc[id]) || (c.pend && c.pend[id])) {    /* I am the receiver */
      var started = !!(c.inc && c.inc[id]);
      if (started) { delete c.inc[id]; delete speed[id]; tx(c, { t: 'fx', id: id }); setX(c, id, { s: 'cx', by: 'me', dir: 'in' }); hp('t'); repaint(c); }
      else fNo(c, id);
    }
  };
  /* the other side cancelled */
  window.fCancelRx = function (c, o) {
    var id = o.id, x = msgOf(c, id);
    var had = (c.inc && c.inc[id]) || (c.pend && c.pend[id]);
    if (c.inc) delete c.inc[id]; if (c.pend) delete c.pend[id]; delete speed[id];
    if (x && x.file && !x.del) { x.file.pend = 0; x.file.xf = { s: 'cx', by: 'them', dir: 'in' }; }
    if (had) nToast(c.name + ' cancelled the file');
    repaint(c);
  };
  /* sender side: receiver declined or cancelled */
  fAcc = function (c, o, y) {
    var w = FW[o.id]; if (!w || w.c !== c) return;
    if (y) { if (w.res) { w.res(1); w.res = null; } return; }
    var started = w.live;
    w.stop = 1; w.by = 'them';
    if (w.res) { w.res(0); w.res = null; }
    var x = msgOf(c, o.id);
    if (x && x.file) { if (started) x.file.xf = { s: 'cx', by: 'them', dir: 'out' }; else { x.file.dec = 1; x.file.xf = null; } }
    delete FW[o.id]; if (XF.o && XF.o.id == o.id) XF.o = null;
    nToast('[x] ' + c.name + (started ? ' cancelled the file' : ' declined the file'));
    repaint(c);
  };
  /* R3 / R4: deleting a message ends its transfer; also used when the other side deletes */
  window.fKill = function (c, id, local) {
    var w = FW[id], hadIn = (c.inc && c.inc[id]) || (c.pend && c.pend[id]);
    if (w && w.c === c) { w.stop = 1; w.by = 'me'; if (w.res) { w.res(0); w.res = null; } if (local) tx(c, { t: 'fcx', id: id }); delete FW[id]; if (XF.o && XF.o.id == id) XF.o = null; }
    if (hadIn) { if (c.inc) delete c.inc[id]; if (c.pend) delete c.pend[id]; if (local) tx(c, { t: 'fx', id: id }); }
    delete speed[id];
    var x = msgOf(c, id);
    if (x && x.file && x.file.url && local) { try { URL.revokeObjectURL(x.file.url); } catch (e) {} }
  };
  var _dlt = dlt;
  dlt = async function (id) { if (cur) fKill(cur, id, true); return _dlt.apply(this, arguments); };

  /* R5: connection lost */
  function lost(c) {
    Object.keys(FW).forEach(function (id) {
      var w = FW[id]; if (w.c !== c) return;
      w.stop = 1; if (w.res) { w.res(0); w.res = null; }
      setX(c, id, { s: 'fail', dir: 'out' }); delete FW[id];
    });
    Object.keys(c.inc || {}).forEach(function (id) { delete c.inc[id]; setX(c, id, { s: 'fail', dir: 'in' }); });
    Object.keys(c.pend || {}).forEach(function (id) { delete c.pend[id]; setX(c, id, { s: 'cx', by: 'them', dir: 'in' }); });
    XF.o = null;
    if (typeof N !== 'undefined') songLost(c);
    repaint(c);
  }
  window.fRetry = function (id) {
    var c = cur, x = c && msgOf(c, id);
    if (!x || !x.file || !x.file._f) return;
    if (!c.dc || c.dc.readyState !== 'open') { nToast('[warn] Connect with ' + c.name + ' first'); return; }
    var f = x.file._f, d = x.file._dur, s = x.file._sk, nm = x.file.name;
    c.msgs.splice(c.msgs.indexOf(x), 1);
    try { URL.revokeObjectURL(x.file.url); } catch (e) {}
    sendFileV20(f, nm, d, s);
  };

  /* ---------- how a transfer looks in the chat ---------- */
  var _fh = fh;
  fh = function (f) {
    var xf = f.xf;
    if (!xf) return _fh(f);
    var id = f.mid, esc2 = esc(f.name);
    if (xf.s === 'cx' || xf.s === 'fail') {
      var why = xf.s === 'fail' ? (xf.why === 'bad' ? 'Stopped · the data was not valid' : 'Connection lost')
        : xf.by === 'me' ? 'Cancelled' : xf.by === 'them' ? 'Cancelled by ' + esc((cur && cur.name) || 'them') : 'No answer · offer expired';
      var again = xf.dir === 'out' && f._f ? '<button class="xc" onclick="event.stopPropagation();fRetry(\'' + id + '\')" title="Send again" aria-label="Send again">' + ic('reset') + '</button>' : '';
      return '<div class="xf cx"><span class="xi">' + ic(xf.s === 'fail' ? 'warn' : 'x') + '</span><div class="xm"><b>' + esc2 + '</b><small>' + why + '</small></div>' + again + '</div>';
    }
    return '<div class="xf" data-xid="' + id + '"><span class="xi">' + (xf.s === 'live' ? m3.loader(26) : m3.loader(26)) + '</span><div class="xm"><b>' + esc2 + '</b><small class="xs">' + xst(xf) + '</small>' +
      m3.wavy(xf.pct, { label: 'Transfer progress' }) + '</div><button class="xc" onclick="event.stopPropagation();fCancel(\'' + id + '\')" title="Cancel" aria-label="Cancel transfer">' + ic('x') + '</button></div>';
  };

  /* a small pill at the top, only while a transfer is running that is not visible in the open chat */
  (function () {
    var el = document.createElement('div'); el.id = 'xp'; el.setAttribute('role', 'status');
    el.innerHTML = '<span class="xpr"><i></i></span><span class="xpm"><b></b><small></small></span><button class="xpc" aria-label="Cancel transfer">' + ic('x') + '</button>';
    document.body.appendChild(el);
    var nm = el.querySelector('b'), sm = el.querySelector('small'), ring = el.querySelector('.xpr'), was = 0, T = null, shown = 0;
    function active() {
      var L = [];
      Object.keys(FW).forEach(function (id) { var w = FW[id]; if (w && w.c && XF.o && XF.o.id == id && XF.o.i > 0 && XF.o.i < XF.o.n) L.push({ id: id, c: w.c, p: XF.o.i / XF.o.n, l: 'Sending', n: XF.o.name }); });
      S.chats.forEach(function (c) { Object.keys(c.inc || {}).forEach(function (k) { var q = c.inc[k]; if (q && q.n && q.got > 0) L.push({ id: k, c: c, p: q.got / q.n, l: 'Receiving', n: q.meta && q.meta.name || 'file' }); }); });
      return L;
    }
    function seen(c) { var ch = document.getElementById('chat'); return ch && ch.classList.contains('on') && cur === c; }
    el.onclick = function (e) { if (e.target.closest('.xpc')) return; if (T && T.c) { try { open_(T.c.id); } catch (x) {} } };
    el.querySelector('.xpc').onclick = function (e) { e.stopPropagation(); if (!T) return; var keep = cur; cur = T.c; try { fCancel(T.id); } finally { cur = keep; } };
    setInterval(function () {
      var L = active(), v = L.filter(function (x) { return !seen(x.c); }); T = v[0] || null;
      if (L.length) was = 1; else if (was) { was = 0; hp('ok'); }
      if (!T) { if (shown) { shown = 0; el.classList.remove('on'); } return; }
      var pc = Math.max(0, Math.min(100, Math.round(T.p * 100)));
      ring.style.setProperty('--p', pc + '%'); nm.textContent = T.n;
      sm.textContent = T.l + ' · ' + pc + '%' + (v.length > 1 ? ' · +' + (v.length - 1) + ' more' : '');
      if (!shown) { shown = 1; el.classList.add('on'); }
    }, 200);
  })();

  /* a cancel button for the file prompts and a calmer sendFile entry point */
  sendFile = function (f, name, dur, sk) { return sendFileV20(f, name, dur, sk); };

  /* ---------- songs for Listen together (same frames, same rules) ---------- */
  Object.assign(SCH, { fcx: ['id'], nmx: ['id', 'w'] });
  SCH.f.push('cs'); SCH.nmus.push('cs');
  Object.assign(RLT, { fcx: 20, nmx: 20 });

  nShare = async function (L) {
    var t = N.t; if (!t || !t.f) return;
    var f = t.f;
    await Promise.all(L.map(function (c) { return sendSong(c, t, f); }));
  };
  async function sendSong(c, t, f) {
    if (N.have[c.id] === t.id || (N.prog[c.id] >= 0 && N.prog[c.id] < 100)) return;
    t.cx = t.cx || {};
    if (t.cx[c.id]) return;               /* they cancelled this song; Retry on their row starts it again */
    var CH = chunkSize(c), n = Math.ceil(f.size / CH) || 1, dc = c.dc;
    N.prog[c.id] = 0;
    function stopped() { return !c.live || N.t !== t || t.cx[c.id] || !dc || dc.readyState !== 'open'; }
    await tx(c, { t: 'nmus', id: t.id, name: t.name, size: f.size, n: n, type: f.type || 'audio/mpeg', cs: CH });
    var nextBuf = f.slice(0, CH).arrayBuffer(), sent = 0;
    for (var i = 0; i < n; i++) {
      if (stopped()) break;
      var u8 = new Uint8Array(await nextBuf);
      if (i + 1 < n) nextBuf = f.slice((i + 1) * CH, (i + 2) * CH).arrayBuffer();
      var fr = await seal(frame(KIND_SONG, t.id, i, u8));
      if (!(await pump(dc, fr, stopped))) break;
      sent += u8.length;
      N.prog[c.id] = Math.min(99, Math.round(Math.max(0, sent - dc.bufferedAmount) / f.size * 100));
    }
    if (!stopped()) { await flush(dc, stopped); }
    if (stopped()) { delete N.prog[c.id]; return; }
    N.prog[c.id] = 100;
  }
  /* receiving a song */
  function songChunk(c, f) {
    var q = N.inc[c.id];
    if (!q || q.id != f.id) return;
    if (f.i !== q.got || f.data.length > q.cs) { songStop(c, true); return; }
    q.parts[f.i] = f.data; q.got++; q.tot = (q.tot || 0) + f.data.length;
    if (q.got === q.n) {
      if (q.size && q.tot !== q.size) { songStop(c, true); return; }
      delete N.inc[c.id];
      if (N.t && N.t.url) URL.revokeObjectURL(N.t.url);
      N.t = { id: q.id, name: q.name, url: URL.createObjectURL(new Blob(q.parts, { type: q.type })) };
      N.sh = 0; N.a.src = N.t.url; N.a.load();
      N.tgt = N.tgt == 'all' ? 'all' : c.id; N.have[c.id] = q.id;
      if (window.nSongReady) nSongReady(c, q); else tx(c, { t: 'nplay', id: q.id, k: 'ready' });
      nToast('[music] “' + q.name + '” ready. Tap to listen together', function () { nMusicOpen('all'); });
      nDraw();
    }
    if (window.nMusicUI) nMusicUI();
  }
  /* cancel from the music screen: sender stops sending, receiver stops receiving */
  window.nSyncCancel = function () {
    var t = N.t, any = false;
    nTargets().forEach(function (c) {
      if (N.inc[c.id]) { songStop(c, false); any = true; }
    });
    if (t && t.own) {
      t.cx = t.cx || {};
      nTargets().forEach(function (c) { if (N.prog[c.id] >= 0 && N.prog[c.id] < 100) { t.cx[c.id] = 1; tx(c, { t: 'nmx', id: t.id }); delete N.prog[c.id]; any = true; } });
    }
    if (any) { hp('t'); nToast('Sync cancelled'); }
    nMusicUI();
  };
  function songStop(c, bad) {
    var q = N.inc[c.id]; if (!q) return;
    delete N.inc[c.id];
    tx(c, { t: 'nmx', id: q.id, w: 1 });  /* w=1: the receiver stopped, tell the sender */
    if (bad) nToast('[warn] The shared song was not valid and was dropped');
    nMusicUI();
  }
  function songLost(c) { delete N.inc[c.id]; delete N.prog[c.id]; }
  var _nrx = nrx;
  nrx = async function (c, o) {
    if (o.t === 'nmx') {
      if (o.w) { if (N.t && N.t.own && N.t.id == o.id) { N.t.cx = N.t.cx || {}; N.t.cx[c.id] = 1; delete N.prog[c.id]; nToast(c.name + ' stopped receiving the song'); } }
      else if (N.inc[c.id] && N.inc[c.id].id == o.id) { delete N.inc[c.id]; nToast(c.name + ' cancelled sharing the song'); }
      nMusicUI(); return;
    }
    if (o.t === 'nmus') {
      if (!(o.size > 0 && isFinite(o.size) && o.n > 0 && o.n <= 1e7)) return;
      N.inc[c.id] = { id: String(o.id), n: o.n, got: 0, tot: 0, size: o.size, cs: Math.min(Math.max(+o.cs || 15000, 1000), 65000), parts: [], name: String(o.name || 'Song').slice(0, 80), type: /^audio\//.test(o.type) ? o.type : 'audio/mpeg' };
      nToast('[music] ' + c.name + ' is sharing a song…'); nMusicUI(); return;
    }
    if (o.t === 'nmc') return;            /* old base64 chunks */
    return _nrx.apply(this, arguments);
  };
})();

/* chats saved by older versions that never connected (the "Friend 0" ghost) */
try { var _n = S.chats.length; S.chats = S.chats.filter(function (c) { return c.live || (c.msgs && c.msgs.length) || c.bot || !/^Friend \d+$/.test(c.name || ''); }); if (S.chats.length !== _n) { try { save(); } catch (e) {} draw(); } } catch (e) {}
