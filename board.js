/* board.js — a smoother, more playful whiteboard.
 *  - every finger/pen sample is used (coalesced events) and drawing is tied to the screen refresh
 *  - old strokes are kept in a cached layer, so long drawings stay fast
 *  - your friend's pen glides: points that arrive in bursts are played out over a few frames instead of jumping
 *  - new pens: rainbow and glow, and the other person's cursor slides instead of teleporting */
(function () {
  'use strict';
  if (window.__twbd) return;
  window.__twbd = 1;

  BT.push(['rainbow', '<span class="bti rb"></span>'], ['glow', '<span class="bti gl"></span>']);

  var cache = null, ck = '', raf = 0, flushT = 0;

  /* pens */
  var _dS = dStroke;
  dStroke = function (x, s) {
    if (s.t === 'rainbow' && s.p.length) {
      var p = s.p; x.save(); x.lineCap = x.lineJoin = 'round'; x.lineWidth = s.w * 1.4;
      if (p.length === 1) { x.fillStyle = 'hsl(0 90% 55%)'; x.beginPath(); x.arc(p[0][0], p[0][1], x.lineWidth / 2, 0, 7); x.fill(); }
      for (var i = 1; i < p.length; i++) {
        x.strokeStyle = 'hsl(' + ((i * 7) % 360) + ' 90% 55%)'; x.beginPath();
        var a = p[i - 1], b = p[i], m1 = i > 1 ? [(p[i - 2][0] + a[0]) / 2, (p[i - 2][1] + a[1]) / 2] : a, m2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        x.moveTo(m1[0], m1[1]); x.quadraticCurveTo(a[0], a[1], m2[0], m2[1]); x.stroke();
      }
      x.restore(); return;
    }
    if (s.t === 'glow') {
      x.save(); x.lineCap = x.lineJoin = 'round'; x.strokeStyle = s.c;
      [[s.w * 5, .08], [s.w * 3, .16], [s.w * 1.6, .35], [Math.max(1.5, s.w * .6), 1]].forEach(function (L, k) {
        x.globalAlpha = L[1]; _dS(x, { t: 'pen', c: k === 3 ? '#ffffff' : s.c, w: L[0], p: s.p });
      });
      x.restore(); return;
    }
    return _dS(x, s);
  };
  /* drawing: one repaint per frame, finished strokes cached */
  function active(s) { return (s.q && s.q.length) || s === window.__bcs(); }
  window.__bcs = function () { return bcs; };
  function layer() { var c = document.createElement('canvas'); c.width = BW; c.height = BH; return c; }
  bRedraw = function () { if (!raf) raf = requestAnimationFrame(paint); };
  function paint() {
    raf = 0; if (!cur) return;
    var d = bd(cur), x = $('ink').getContext('2d'), S2 = d.s, f = S2.length;
    for (var i = 0; i < S2.length; i++) if (active(S2[i])) { f = i; break; }
    if (f) {
      var key = cur.id + ':' + f + ':' + (S2[f - 1].id) + ':' + (S2[0].id) + ':' + (d.ver || 0) + ':' + S2[f - 1].p.length;
      if (!cache) cache = layer();
      if (key !== ck) { var cx = cache.getContext('2d'); cx.clearRect(0, 0, BW, BH); for (var j = 0; j < f; j++) dStroke(cx, S2[j]); ck = key; }
    } else ck = '';
    x.clearRect(0, 0, BW, BH);
    if (f) x.drawImage(cache, 0, 0);
    for (var k = f; k < S2.length; k++) dStroke(x, S2[k]);
  }

  /* my pen */
  bInit = function () {
    if (bInit.d) return; bInit.d = 1;
    var k = $('ink'); k.width = $('bg0').width = BW; k.height = $('bg0').height = BH;
    var last = null;
    k.addEventListener('pointerdown', function (e) {
      e.preventDefault(); try { k.setPointerCapture(e.pointerId); } catch (x) {}
      bcs = { id: uid(), t: B.t, c: B.c, w: B.w, p: [bp(e)], me: 1, n: 0 }; bd(cur).s.push(bcs); last = bcs.p[0];
      try { hp('t'); } catch (x) {}
      bFlush(); bRedraw();
    });
    k.addEventListener('pointermove', function (e) {
      var p = bp(e);
      if (Date.now() - bls > 50) { bls = Date.now(); btx({ k: 'm', x: p[0], y: p[1]}); }
      if (!bcs) return;
      var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; if (!evs.length) evs = [e];
      evs.forEach(function (ev) { var q = bp(ev), l = bcs.p[bcs.p.length - 1]; if (Math.abs(q[0] - l[0]) + Math.abs(q[1] - l[1]) >= 2) bcs.p.push(q); });
      bRedraw();
      if (!flushT) flushT = setTimeout(function () { flushT = 0; bFlush(); }, 33);
    });
    ['pointerup', 'pointercancel'].forEach(function (v) { k.addEventListener(v, function () { if (bcs) { bFlush(); bcs = null; bRedraw(); } }); });
    addEventListener('resize', bFit);
  };

  /* their pen: play points out over a few frames, then merge */
  var play = 0;
  function tick() {
    play = 0; var more = false;
    S.chats.forEach(function (c) {
      if (!c.bd) return;
      c.bd.s.forEach(function (s) {
        if (!s.q || !s.q.length) return;
        var n = Math.max(1, Math.ceil(s.q.length / 4));           /* drains in ~4 frames, so it keeps up with the sender */
        for (var i = 0; i < n; i++) { var q = s.q.shift(); if (q && s.p.length < 6000) s.p.push(q); }
        more = true;
      });
    });
    if (cur && $('board').classList.contains('on')) bRedraw();
    if (more) play = requestAnimationFrame(tick);
  }
  var _bdRx = bdRx;
  bdRx = function (c, o) {
    if (o.k === 'p' && Array.isArray(o.p) && o.p.length <= 60 && cur === c && $('board').classList.contains('on')) {
      var d = bd(c), before = d.s.length; _bdRxPts(c, o);
      if (!play) play = requestAnimationFrame(tick); return;
    }
    if (o.k === 'u' || o.k === 'c' || o.k === 'req') { var d2 = bd(c); d2.ver = (d2.ver || 0) + 1; ck = ''; }
    return _bdRx.apply(this, arguments);
  };
  /* take the validated stroke from the original handler, but keep the new points in a queue */
  function _bdRxPts(c, o) {
    var d = bd(c), s = d.s.find(function (x) { return x.id == o.id; }), had = s ? s.p.length : 0;
    _bdRx(c, Object.assign({}, o, { _noui: 1 }));
    s = s || d.s.find(function (x) { return x.id == o.id; });
    if (!s || s.p.length - had < 1) return;
    var fresh = s.p.splice(had); s.q = (s.q || []).concat(fresh);
    if (!had && s.q.length) s.p.push(s.q.shift());               /* the very first point shows at once */
  }
  /* repaint after an original-handler paint pass is no longer needed; cursor slides */
  var st = document.createElement('style');
  st.textContent = '#bcur{transition:left .12s linear,top .12s linear,opacity .2s}#bcur::before{content:"";position:absolute;left:-5px;bottom:-5px;width:10px;height:10px;border-radius:50%;background:var(--bc,var(--ac));box-shadow:0 0 0 3px rgba(255,255,255,.7)}' +
    '.bti{display:block;width:22px;height:22px;border-radius:50%}.bti.rb{background:conic-gradient(#f43f5e,#f59e0b,#84cc16,#06b6d4,#6366f1,#d946ef,#f43f5e)}.bti.gl{background:radial-gradient(circle,#fff 0 25%,#7c5cfc 26% 55%,transparent 70%);box-shadow:0 0 10px #7c5cfc}' +
    '.tb{transition:transform .25s var(--spring),background .2s}.tb:active{transform:scale(.88)}.tb.on{transform:scale(1.08)}.tc{transition:transform .25s var(--spring)}.tc.on{transform:scale(1.25)}';
  document.head.appendChild(st);
})();
