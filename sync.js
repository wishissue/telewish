/* sync.js — Listen together, v20.
 *
 * Why the old version drifted and got stuck
 *  - "play" carried a position but no time, so the other phone started late by network delay + audio start-up delay, and stayed late.
 *  - Play and pause were separate messages that could cross each other, and the button was drawn from the audio element's
 *    `paused` flag, which changes before playback really starts and is ignored while the button is pressed. On phones, two quick taps
 *    left the button on "pause" while the music was stopped (or the other way round).
 *
 * How it works now
 *  1. One shared state for the song: { v, by, pl, p, at }  = version, who set it, playing?, position in seconds, and WHEN (wall clock).
 *     The newest version wins everywhere (a Lamport counter, ties broken by id), so quick taps from both phones always settle on the same state.
 *  2. Clocks are measured between the phones (NTP style, best of the last few pings). A start is scheduled a short moment ahead,
 *     so both phones begin on the same instant instead of "as soon as the message arrives".
 *  3. The play button is drawn from that shared state, not from the audio element. A controller runs every 120 ms, makes the audio
 *     follow the state, and removes drift: a tiny speed change for small errors, a seek for big ones.
 *  4. A song only counts as "ready" once the audio element can really play it.
 */
(function () {
  'use strict';
  if (window.__tws20) return;
  window.__tws20 = 1;

  Object.assign(SCH, { nst: ['id', 'v', 'by', 'pl', 'p', 'at'], nclk: ['k', 'a', 'b', 'c'] });
  Object.assign(ENUM, { nclk: { k: ['p', 'q'] } });
  Object.assign(RLT, { nst: 40, nclk: 40 });

  var ME = Math.random().toString(36).slice(2, 8);
  var SS = N.ss = { v: 0, by: '', id: null, pl: 0, p: 0, at: 0 };   /* at = local clock, ms */
  var clk = {};                                                      /* connection id -> { off, rtt, s:[samples], n } */
  var lat = 0.08;                                                    /* measured audio start-up latency, seconds */
  var lastEnd = 0;

  /* ---------- shared clock ---------- */
  function ping(c) { if (c.live && c.dc && c.dc.readyState === 'open') tx(c, { t: 'nclk', k: 'p', a: Date.now() }); }
  function clkOf(c) { return clk[c.id] || (clk[c.id] = { off: 0, rtt: 120, s: [], n: 0 }); }
  function clkRx(c, o) {
    if (o.k === 'p') { var b = Date.now(); tx(c, { t: 'nclk', k: 'q', a: o.a, b: b, c: Date.now() }); return; }
    var t3 = Date.now(), t0 = +o.a, b2 = +o.b, c2 = +o.c;
    if (!isFinite(t0) || !isFinite(b2) || !isFinite(c2)) return;
    var rtt = Math.max(0, (t3 - t0) - (c2 - b2)), off = ((b2 - t0) + (c2 - t3)) / 2, k = clkOf(c);
    var busy = Object.keys(N.inc || {}).length > 0 || Object.keys(N.prog || {}).some(function (i) { return N.prog[i] >= 0 && N.prog[i] < 100; });
    k.s.push({ rtt: rtt, off: off, t: t3, busy: busy }); k.s = k.s.filter(function (x) { return t3 - x.t < 60000; }).slice(-10);
    var calm = k.s.filter(function (x) { return !x.busy; }), pool = calm.length ? calm : k.s;     /* pings stuck behind a song transfer measure the queue, not the network */
    var best = pool.reduce(function (a, x) { return x.rtt < a.rtt ? x : a; }, pool[0]);
    k.off = best.off; k.rtt = calm.length ? best.rtt : Math.min(best.rtt, 250); N.rtt[c.id] = Math.round(k.rtt);
    if (++k.n === 1 && SS.id) pushTo(c);                              /* a new device learns the state as soon as clocks are known */
  }
  function burst(c) { for (var i = 0; i < 6; i++) setTimeout(function () { ping(c); }, i * 140); }
  setInterval(function () {
    nLive().forEach(function (c) {
      var k = clk[c.id];
      if (!k) { clkOf(c); burst(c); } else if (Date.now() - (k.last || 0) > (k.n < 12 ? 2000 : 5000)) { k.last = Date.now(); ping(c); }
    });
  }, 1000);
  var _drop = nMusicDrop;
  nMusicDrop = function (c) { delete clk[c.id]; return _drop.apply(this, arguments); };

  /* ---------- shared state ---------- */
  function newer(a, b) { return a.v > b.v || (a.v === b.v && a.by > b.by); }
  function wire(extra) { return { t: 'nst', id: SS.id, v: SS.v, by: SS.by, pl: SS.pl, p: +SS.p.toFixed(3), at: SS.at }; }
  function pushTo(c) { if (SS.id) tx(c, wire()); }
  function pushAll(skip) { nTargets().forEach(function (c) { if (c.id !== skip) pushTo(c); }); }
  function stRx(c, o) {
    var off = clkOf(c).off, now = Date.now();
    var at = (+o.at || now) - off;
    if (Math.abs(at - now) > 600000) at = now;                         /* nonsense clock, play it as "now" */
    var st = { id: String(o.id), v: (+o.v | 0), by: String(o.by || ''), pl: o.pl ? 1 : 0, p: Math.max(0, +o.p || 0), at: at };
    if (!newer(st, SS)) return;
    Object.assign(SS, st);
    pushAll(c.id);                                                     /* forward so devices that only see us stay in step */
    ctl(); nMusicUI();
  }
  function lead() {
    var t = nTargets(), m = 0;
    t.forEach(function (c) { m = Math.max(m, clkOf(c).rtt / 2); });
    return t.length ? Math.min(900, Math.max(160, m * 1.2 + 110)) : 0;
  }
  function want(now) {
    if (!SS.pl) return SS.p;
    return SS.p + Math.max(0, (now - SS.at) / 1000);
  }
  function act(pl, p, ld, by) {
    SS.v = (SS.v | 0) + 1; SS.by = by || ME; SS.id = N.t ? N.t.id : SS.id;
    SS.pl = pl ? 1 : 0; SS.p = Math.max(0, p || 0); SS.at = Date.now() + (ld || 0);
    pushAll(); ctl(); nMusicUI();
  }
  var mine = function () { return !!(N.t && SS.id === N.t.id); };

  /* ---------- the controller ---------- */
  function seekTo(p) { try { N.a.currentTime = p; } catch (e) {} N.sk = Date.now(); }
  function stopAudio() { if (!N.a.paused) { N.ep = Date.now(); N.a.pause(); } }
  function startAudio() {
    if (N.pp) return;
    N.sp = Date.now(); var t0 = performance.now();
    var pr; try { pr = N.a.play(); } catch (e) { pr = null; }
    N.pp = pr || true;
    if (pr && pr.then) {
      pr.then(function () { N.blocked = 0; lat = Math.min(.4, Math.max(.02, lat * .6 + (performance.now() - t0) / 1000 * .4)); })
        .catch(function (err) { if (err && err.name === 'NotAllowedError') { N.blocked = 1; nMusicUI(); } })
        .then(function () { N.pp = null; });
    } else N.pp = null;
  }
  function ctl() {
    if (!N.t || !N.t.url || !SS.id) return;
    if (SS.id !== N.t.id) { stopAudio(); return; }                     /* the others moved to a song we do not have yet */
    if (N.drag || N.a.readyState < 1) return;
    var now = Date.now(), dur = N.a.duration;
    if (!SS.pl) {
      stopAudio(); N.blocked = 0; N.buf = 0; if (N.a.playbackRate !== 1) N.a.playbackRate = 1;
      if (Math.abs(N.a.currentTime - SS.p) > .08 && now - (N.sk || 0) > 150) seekTo(SS.p);
      return;
    }
    var exp = want(now);
    if (isFinite(dur) && dur > 0 && exp >= dur - .05) { if (window.ytEnded && ytEnded()) return; stopAudio(); if (now - lastEnd > 1500) { lastEnd = now; act(0, 0, 0, '~end'); } return; }
    if (now < SS.at) {                                                /* a scheduled start: hold at the position, begin on time */
      stopAudio(); if (Math.abs(N.a.currentTime - SS.p) > .05) seekTo(SS.p);
      clearTimeout(ctl.t); ctl.t = setTimeout(ctl, Math.max(0, SS.at - now - lat * 1000));
      return;
    }
    if (N.a.paused) {
      if (N.blocked) return;                                          /* waiting for a tap, see nToggle */
      if (N.a.readyState < 2) { N.buf = 1; return; }
      seekTo(exp + lat); startAudio(); return;
    }
    N.buf = N.a.readyState < 3;
    if (now - (N.sk || 0) < 500) return;                              /* let a seek settle before judging */
    var err = N.a.currentTime - exp;
    N.drift = err;
    var hard = N.a.coarse ? .6 : .35;
    if (Math.abs(err) > hard) { seekTo(exp + .05); if (!N.a.coarse && N.a.playbackRate !== 1) N.a.playbackRate = 1; }
    else if (N.a.coarse) { /* seek only */ }
    else if (Math.abs(err) > .04) { var r = 1 - Math.max(-.06, Math.min(.06, err * .7)); if (Math.abs(N.a.playbackRate - r) > .005) N.a.playbackRate = r; }
    else if (N.a.playbackRate !== 1) N.a.playbackRate = 1;
  }
  setInterval(ctl, 120);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) ctl(); });

  /* the phone's own controls (lock screen, headset) count as a tap. Hooked on the audio element, and on the YouTube adapter. */
  function hook(el) {
    el.addEventListener('pause', function () {
      if (el !== N.a || !mine() || !SS.pl || el.ended || Date.now() - (N.ep || 0) < 400 || N.drag) return;
      act(0, el.currentTime, 0);
    });
    el.addEventListener('play', function () {
      if (el !== N.a || !mine() || SS.pl || Date.now() - (N.sp || 0) < 400) return;
      act(1, el.currentTime, lead());
    });
    el.addEventListener('playing', function () { N.buf = 0; N.blocked = 0; setTimeout(function () { N.sk = 0; ctl(); }, 60); });
    el.addEventListener('waiting', function () { N.buf = 1; });
    el.addEventListener('loadedmetadata', ctl);
    el.addEventListener('canplay', ctl);
  }
  hook(N.a); window.syncHook = hook;
  window.syncAct = function (pl, p, ld, by) { act(pl, p, ld, by); };
  window.syncBurst = burst; window.syncLead = lead; window.syncWant = want; window.syncCtl = ctl; window.syncState = SS;

  /* ---------- the buttons ---------- */
  nToggle = function () {
    if (!N.t || !N.t.url) { $('maf').click(); return; }
    if (nSyncState().busy) { var t = Date.now(); if (t - (N._w || 0) > 2500) { N._w = t; nToast('[warn] Syncing with everyone…'); } return; }
    var now = Date.now(), pl = mine() && SS.pl;
    if (pl && N.blocked) { N.blocked = 0; ctl(); startAudio(); nMusicUI(); return; }   /* "Join": this tap is the permission the browser wanted */
    if (pl) act(0, want(now), 0); else act(1, mine() ? want(now) : 0, lead());
      };
  /* A tap is a user gesture. Phones only let a page start audio from a gesture the first time, so use the first tap
     to play a muted instant; later scheduled starts and remote "play" messages are then allowed. If a phone still
     refuses, the button turns into "Join" and the next tap starts the music in time. */
  function prime() {
    if (N.blocked && N.t && mine() && SS.pl) { N.blocked = 0; ctl(); return; }
    if (N.primed || !N.a.paused || !N.t || !N.t.url || N.a.readyState < 2) return;
    N.primed = 1; N.sp = N.ep = Date.now();
    try {
      N.a.muted = true;
      var p = N.a.play();
      var undo = function () { N.ep = Date.now(); if (!(mine() && SS.pl)) N.a.pause(); N.a.muted = false; };
      if (p && p.then) p.then(undo, function () { N.a.muted = false; N.primed = 0; }); else undo();
    } catch (e) { N.a.muted = false; N.primed = 0; }
  }
  document.addEventListener('pointerdown', prime, { capture: true, passive: true });

  nSeek = function (v) {                                              /* while dragging: preview only */
    if (!N.t || !N.a.duration) return;
    N.drag = 1; clearTimeout(N.dt); N.dp = v / 1000 * N.a.duration; $('mcur').textContent = mfmt(N.dp);
    N.dt = setTimeout(function () { N.drag = 0; N.dp = null; }, 6000);
  };
  nCast = function (k, p) {
    if (!N.t) return;
    if (k === 'seek') {
      var pos = N.dp != null ? N.dp : p; N.dp = null; N.drag = 0; clearTimeout(N.dt);
      var pl = mine() && SS.pl; act(pl ? 1 : 0, pos, pl ? lead() : 0);
    }
  };
  nPlayAt = function () {};                                           /* old entry point, no longer used */

  /* a new song starts paused at 0 for everyone */
  var _pick = nPick;
  nPick = function (f) { var r = _pick.apply(this, arguments); if (f && N.t) { N.blocked = 0; act(0, 0, 0); } return r; };

  window.nSongReady = function (c, q) {
    var done = false, el = N.a;
    function go() { if (done) return; done = true; ['loadedmetadata', 'canplay', 'durationchange'].forEach(function (e) { el.removeEventListener(e, go); }); tx(c, { t: 'nplay', id: q.id, k: 'ready' }); setTimeout(function () { burst(c); }, 150); ctl(); nMusicUI(); }
    if (el.readyState >= 1) { go(); return; }
    /* Phones often never buffer an unplayed element, so we only wait for the metadata, and never longer than a moment */
    ['loadedmetadata', 'canplay', 'durationchange'].forEach(function (e) { el.addEventListener(e, go); });
    setTimeout(go, 700);
  };

  var _nrx = nrx;
  nrx = async function (c, o) {
    if (o.t === 'nclk') { clkRx(c, o); return; }
    if (o.t === 'nst') { stRx(c, o); return; }
    if (o.t === 'nplay') {
      if (o.k === 'ready') { N.have[c.id] = String(o.id); setTimeout(function () { burst(c); }, 150); if (SS.id) pushTo(c); nMusicUI(); nDraw(); }
      return;                                                          /* the old play/pause/seek/sync messages are ignored */
    }
    return _nrx.apply(this, arguments);
  };

  /* ---------- what the screen shows ---------- */
  window.mplayHtml = function () { var t = N.t, pl = !!(t && mine() && SS.pl); return pl && !N.blocked ? ic('pause') : ic('play'); };
  var _ui = nMusicUI;
  nMusicUI = function () {
    _ui();
    var m = $('music'); if (!m || !m.classList.contains('on')) return;
    var t = N.t, busy = !!N._busy, pl = !!(t && mine() && SS.pl), b = $('mplay');
    if (!busy) {
      var h = mplayHtml();
      if (b._m !== h) { var was = b._m; b._m = h; b.innerHTML = h; if (was && window.lqSqueeze) lqSqueeze(b, 'x'); }
      b.classList.toggle('on', pl); b.classList.toggle('join', !!(N.blocked && pl));
      b.title = N.blocked && pl ? 'Join the session' : pl ? 'Pause' : 'Play';
    } else b._m = '';
    var st = !t ? 'Choose a song to share and play together' : busy ? 'Syncing…' : pl && N.blocked ? 'Tap Join to listen' : pl ? (N.buf ? 'Buffering…' : (N.drift != null && Math.abs(N.drift) > .12 ? 'Catching up…' : 'Playing in sync')) : 'Paused';
    if ($('mst').textContent !== st) $('mst').textContent = st;
    $('mdisc').classList.toggle('spin', pl && !N.a.paused);
  };

  /* progress bar + cancel for sending/receiving a song, and the listener rows */
  window.syPaint = function (y) {
    var sy = $('msy'); if (!sy) return;
    if (!sy._b) {
      sy._b = 1; sy.innerHTML = '<span class="mpt"></span>' + m3.wavy(0, { label: 'Sync progress' }) + '<button class="ib sm mcx" onclick="nSyncCancel()" title="Cancel" aria-label="Cancel sync">' + ic('x') + '</button>';
    }
    m3.wavySet(sy.querySelector('.wy'), y.pct / 100);
    var tx2 = (y.dir === 'in' ? 'Receiving' : 'Sending' + (y.n > 1 ? ' to ' + y.n : '')) + ' · ' + y.pct + '%';
    var pt = sy.querySelector('.mpt'); if (pt.textContent !== tx2) pt.textContent = tx2;
  };
  window.mlistHtml = function (all, t) {
    if (!all.length) return '<p class="hint" style="margin:0">No one yet</p>';
    return all.map(function (c) {
      var cx = !!(t && t.cx && t.cx[c.id]), ok = t && N.have[c.id] == t.id, sending = t && N.prog[c.id] >= 0 && N.prog[c.id] < 100;
      var label = !t ? 'Ready' : ok ? 'In sync' : cx ? 'Stopped' : sending ? 'Sending ' + N.prog[c.id] + '%' : 'Waiting';
      var cls = ok ? 'ok' : cx ? 'bad' : 'wt';
      var again = cx ? '<button class="ib sm" onclick="nRetrySong(\'' + c.id + '\')" title="Send again" aria-label="Send again">' + ic('reset') + '</button>' : '';
      return '<div class="np">' + av(c.name, 34, c.pic) + '<div class="m"><b>' + esc(c.name) + '</b></div><span class="pill ' + cls + '">' + label + '</span>' + again + '</div>';
    }).join('');
  };
  window.nRetrySong = function (id) {
    var c = S.chats.find(function (x) { return x.id == id; }), t = N.t;
    if (!c || !t || !t.f) return;
    if (t.cx) delete t.cx[id];
    nShare([c]); nMusicUI();
  };

  /* the first message after pairing: start measuring right away */
  var _hello = nSayHello;
  nSayHello = function (c) { _hello.apply(this, arguments); setTimeout(function () { clkOf(c); burst(c); }, 400); };
})();
