/* m3.js — Material 3 Expressive pieces for Telewish (plain JS, no build, no React).
 *
 * Shape library, shape morphing, the wavy progress bar and the morphing loading indicator are
 * ported from https://github.com/dinoy-raj/material-3-expressive-skill (MIT, (c) 2026 Dinoy Raj).
 *
 *   m3.shape(name, size, opts)   -> html for a static or slowly spinning shape
 *   m3.loader(size, contained)   -> html for the morphing loading indicator
 *   m3.wavy(value, opts)         -> html for a wavy progress bar; m3.wavySet(el, value) updates it
 *   m3.empty(...)                -> html for a calm empty state (slow rotating shape + text)
 *   lqSqueeze(el, axis)          -> the "squeeze from inside" effect used by a few special buttons
 */
(function () {
  'use strict';
  if (window.m3) return;
  var RM = window.matchMedia ? matchMedia('(prefers-reduced-motion:reduce)') : { matches: false };

  /* ---------- shape library (polar functions, t = 0 points up, clockwise) ---------- */
  function superformula(m, n, rot) {
    return function (t) { var a = m * (t + (rot || 0)) / 4; return Math.pow(Math.pow(Math.abs(Math.cos(a)), n) + Math.pow(Math.abs(Math.sin(a)), n), -1 / n); };
  }
  var SHAPES = {
    circle: function () { return 1; },
    cookie4: function (t) { return 1 + 0.08 * Math.cos(4 * t); },
    cookie6: function (t) { return 1 + 0.12 * Math.cos(6 * t); },
    cookie7: function (t) { return 1 + 0.09 * Math.cos(7 * t); },
    cookie9: function (t) { return 1 + 0.075 * Math.cos(9 * t); },
    cookie12: function (t) { return 1 + 0.05 * Math.cos(12 * t); },
    clover4: function (t) { return 0.9 + 0.22 * Math.pow(Math.abs(Math.cos(2 * t)), 1.6); },
    clover8: function (t) { return 0.86 + 0.16 * Math.pow(Math.abs(Math.cos(4 * t)), 1.4); },
    flower5: function (t) { return 1 + 0.16 * Math.cos(5 * t); },
    flower8: function (t) { return 1 + 0.17 * Math.cos(8 * t); },
    sunny: function (t) { return 1 + 0.04 * Math.cos(8 * t + 0.4); },
    softBurst: function (t) { return 1 + 0.07 * Math.cos(10 * t); },
    burst: function (t) { return 1 + 0.13 * Math.cos(10 * t); },
    pebble: function (t) { return 0.94 + 0.12 * Math.cos(3 * t); },
    square: superformula(4, 5),
    gem: superformula(6, 3.6, Math.PI / 6)
  };
  var NP = 180, radCache = {}, pathCache = {};
  function radii(name) {
    if (radCache[name]) return radCache[name];
    var fn = SHAPES[name] || SHAPES.circle, out = [], max = 0, i;
    for (i = 0; i < NP; i++) { var r = fn(i / NP * 2 * Math.PI); out.push(r); if (r > max) max = r; }
    for (i = 0; i < NP; i++) out[i] /= max;
    return (radCache[name] = out);
  }
  function radiiPath(rs) {
    var d = '';
    for (var j = 0; j < rs.length; j++) { var t = j / rs.length * 2 * Math.PI; d += (j ? 'L' : 'M') + (rs[j] * Math.sin(t)).toFixed(3) + ' ' + (-rs[j] * Math.cos(t)).toFixed(3); }
    return d + 'Z';
  }
  function shapePath(name) { return pathCache[name] || (pathCache[name] = radiiPath(radii(name))); }
  function morphPath(a, b, k) {
    var ra = radii(a), rb = radii(b), out = [];
    for (var i = 0; i < NP; i++) out.push(Math.max(0.02, ra[i] + (rb[i] - ra[i]) * k));
    return radiiPath(out);
  }
  var ease = function (f) { return f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2; };

  /* ---------- one shared animation loop for every live shape on screen ---------- */
  var LOAD_SEQ = ['cookie9', 'pebble', 'sunny', 'burst', 'flower5', 'cookie4', 'clover4'];
  var CALM_SEQ = ['cookie9', 'flower5', 'cookie6', 'clover4', 'softBurst', 'pebble'];
  var raf = 0, idle = 0, t0 = performance.now();
  function tick(ts) {
    raf = 0;
    var els = document.querySelectorAll('[data-m3a]');
    if (!els.length) { idle = setTimeout(wake, 400); return; }
    for (var i = 0; i < els.length; i++) {
      var el = els[i], path = el.querySelector('path'), kind = el.getAttribute('data-m3a');
      if (!path || el.offsetParent === null) continue;
      if (kind === 'load') {
        var t = (ts - t0) / 650, n = Math.floor(t), f = t - n;
        path.setAttribute('d', morphPath(LOAD_SEQ[n % LOAD_SEQ.length], LOAD_SEQ[(n + 1) % LOAD_SEQ.length], ease(f)));
        path.setAttribute('transform', 'rotate(' + ((ts - t0) / 4.2 % 360).toFixed(1) + ') scale(' + (0.92 + 0.08 * Math.sin(f * Math.PI)).toFixed(3) + ')');
      } else if (kind === 'calm') {
        /* slow: one turn every 24 s, a new shape every 4.5 s */
        var u = (ts - t0) / 4500, m = Math.floor(u), g = u - m, k = g < 0.22 ? ease(g / 0.22) : 1;
        path.setAttribute('d', morphPath(CALM_SEQ[m % CALM_SEQ.length], CALM_SEQ[(m + 1) % CALM_SEQ.length], k));
        path.setAttribute('transform', 'rotate(' + ((ts - t0) / 66.7 % 360).toFixed(2) + ')');
      }
    }
    raf = requestAnimationFrame(tick);
  }
  function wake() { clearTimeout(idle); if (!raf && !RM.matches && !document.hidden) raf = requestAnimationFrame(tick); }
  setInterval(function () { if (!raf && !RM.matches && document.querySelector('[data-m3a]')) wake(); }, 500);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wake(); });

  function shape(name, size, o) {
    o = o || {};
    var spin = o.spin && !RM.matches;
    return '<span class="m3s' + (o.cls ? ' ' + o.cls : '') + '" style="width:' + size + 'px;height:' + size + 'px"' + (spin ? ' data-m3a="calm"' : '') + '>' +
      '<svg viewBox="-1.12 -1.12 2.24 2.24" aria-hidden="true"><path d="' + shapePath(name || 'cookie9') + '"/></svg>' +
      (o.inner ? '<span class="m3c">' + o.inner + '</span>' : '') + '</span>';
  }
  function loader(size, contained) {
    size = size || 28;
    return '<span class="m3l' + (contained ? ' ct' : '') + '" style="width:' + size + 'px;height:' + size + 'px" role="progressbar" aria-label="Loading"' + (RM.matches ? '' : ' data-m3a="load"') + '>' +
      '<svg viewBox="-1.35 -1.35 2.7 2.7" aria-hidden="true"><path d="' + shapePath('cookie9') + '"/></svg></span>';
  }

  /* ---------- wavy progress: the finished part is a travelling wave, the rest a calm track ---------- */
  var WAVE = (function () {
    var W = 160, wl = 18, amp = 3.2, d = 'M0 8';
    for (var x = 0; x <= W + wl * 2; x += 2) d += 'L' + x + ' ' + (8 + amp * Math.sin(x / wl * 2 * Math.PI)).toFixed(2);
    return d;
  })();
  function wavy(v, o) {
    o = o || {};
    v = Math.max(0, Math.min(1, v || 0));
    return '<div class="wy' + (o.flat ? ' flat' : '') + (o.still || RM.matches ? ' still' : '') + '" style="--p:' + (v * 100).toFixed(1) + '%" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(v * 100) + '"' +
      (o.label ? ' aria-label="' + o.label + '"' : '') + '><i class="wyr"></i><div class="wyc"><svg viewBox="0 0 160 16" preserveAspectRatio="none" aria-hidden="true"><path d="' + (o.flat ? 'M0 8L340 8' : WAVE) + '"/></svg></div></div>';
  }
  function wavySet(el, v) {
    if (!el) return;
    v = Math.max(0, Math.min(1, v || 0));
    el.style.setProperty('--p', (v * 100).toFixed(1) + '%');
    el.setAttribute('aria-valuenow', Math.round(v * 100));
  }

  /* ---------- empty state: a slow rotating shape, a title and a line of help ---------- */
  function empty(title, hint, actions, inner) {
    return '<div class="m3e">' + shape('cookie9', 132, { spin: true, cls: 'big', inner: inner || '' }) +
      '<b>' + title + '</b>' + (hint ? '<p>' + hint + '</p>' : '') + (actions ? '<div class="m3a">' + actions + '</div>' : '') + '</div>';
  }

  window.m3 = { shape: shape, loader: loader, wavy: wavy, wavySet: wavySet, empty: empty, shapePath: shapePath, morphPath: morphPath, reduced: function () { return RM.matches; } };

  /* ---------- the squeeze: a controlled, volume-keeping liquid effect for a few special buttons ----------
     The button swells a little, is squeezed from the inside along one axis, slides a hair in that
     direction, then eases back. Fixed keyframes (no physics), so it can never run away or stack up. */
  var running = new WeakMap();
  window.lqSqueeze = function (el, axis) {
    if (!el || RM.matches || !el.animate) return;
    var prev = running.get(el); if (prev) { try { prev.cancel(); } catch (e) {} }
    var r = el.getBoundingClientRect(), w = r.width, h = r.height, base = getComputedStyle(el).borderTopLeftRadius;
    var round = parseFloat(base) >= Math.min(w, h) * 0.45 || /%/.test(base);
    var x = axis !== 'y';                                   /* x: squeezed sideways, y: squeezed top to bottom */
    var fat = x ? 'scale(1.07 .95)' : 'scale(.95 1.07)', sq = x ? 'scale(.84 1.1)' : 'scale(1.1 .84)', ov = x ? 'scale(1.03 .98)' : 'scale(.98 1.03)';
    var mv = x ? ['0 0', '2px 0', '-1px 0'] : ['0 0', '0 2px', '0 -1px'];
    function rad(a, b) { var m = Math.min(w, h); return round ? (a * m) + 'px ' + (b * m) + 'px ' + (a * m) + 'px ' + (b * m) + 'px / ' + (b * m) + 'px ' + (a * m) + 'px ' + (b * m) + 'px ' + (a * m) + 'px' : base; }
    function sc(s) { return s.replace('scale(', '').replace(')', ''); }
    var kf = [
      { scale: '1 1', translate: mv[0], borderRadius: base, offset: 0 },
      { scale: sc(fat), translate: mv[0], borderRadius: rad(.5, .5), offset: .2, easing: 'cubic-bezier(.3,0,.2,1)' },
      { scale: sc(sq), translate: mv[1], borderRadius: rad(.44, .56), offset: .46, easing: 'cubic-bezier(.3,0,.2,1)' },
      { scale: sc(ov), translate: mv[2], borderRadius: rad(.52, .48), offset: .74, easing: 'cubic-bezier(.3,0,.2,1)' },
      { scale: '1 1', translate: mv[0], borderRadius: base, offset: 1 }
    ];
    var an = el.animate(kf, { duration: 640, easing: 'linear' });
    running.set(el, an);
    an.onfinish = an.oncancel = function () { if (running.get(el) === an) running.delete(el); };
  };

  /* wire it up: a press on a [data-sq] element starts the squeeze; code can also call lqSqueeze directly */
  document.addEventListener('pointerdown', function (e) {
    var el = e.target.closest && e.target.closest('[data-sq]');
    if (el && !el.disabled) window.lqSqueeze(el, el.getAttribute('data-sq') === 'y' ? 'y' : 'x');
  }, { passive: true, capture: true });

  /* mark the special buttons: send, record, accept-file */
  function mark() {
    var q = [['.compose .ib.p', 'x'], ['#mic', 'y']];
    q.forEach(function (p) { document.querySelectorAll(p[0]).forEach(function (b) { if (!b.hasAttribute('data-sq')) b.setAttribute('data-sq', p[1]); }); });
    var pl = document.getElementById('mplay'); if (pl && !pl.hasAttribute('data-sq')) pl.setAttribute('data-sq', 'x');
  }
  if (document.readyState !== 'loading') mark(); else document.addEventListener('DOMContentLoaded', mark);
  addEventListener('load', mark);
  new MutationObserver(function () { clearTimeout(mark.t); mark.t = setTimeout(mark, 120); }).observe(document.documentElement, { childList: true, subtree: true });
})();

/* ---------- glue: scrims behind menus, empty states ---------- */
(function () {
  'use strict';
  if (typeof menu !== 'function' || typeof closeMenu !== 'function' || typeof draw !== 'function') return;
  var $$ = function (id) { return document.getElementById(id); };

  /* menus: blur everything behind the open menu; the message that opened it stays sharp */
  function scrim() {
    var host = $$('chat'); if (!host || host.querySelector('.m3scrim')) return;
    var s = document.createElement('div'); s.className = 'm3scrim';
    s.addEventListener('click', function (e) { e.stopPropagation(); closeMenu(); });
    host.appendChild(s);
    var m = host.querySelector('.menu'); if (m) host.appendChild(m);          /* keep the menu above the scrim */
  }
  var _close = closeMenu;
  closeMenu = function () {
    var r = _close.apply(this, arguments);
    document.querySelectorAll('.m3scrim').forEach(function (s) { s.remove(); });
    document.querySelectorAll('.b.sel').forEach(function (b) { b.classList.remove('sel'); });
    return r;
  };
  var _menu = menu;
  menu = function (e) {
    var b = e && e.currentTarget;
    var r = _menu.apply(this, arguments);
    if (b && b.classList) b.classList.add('sel');
    var host = $$('chat'), m = host && host.querySelector('.menu') || $$('msgs').querySelector('.menu');
    if (m) { var s = document.createElement('div'); s.className = 'm3scrim'; s.addEventListener('click', function (ev) { ev.stopPropagation(); closeMenu(); }); host.appendChild(s); }
    return r;
  };
  var _cmenu = cmenu;
  cmenu = function () { var r = _cmenu.apply(this, arguments); if ($$('chat').querySelector(':scope > .menu')) scrim(); return r; };

  /* empty states: a slow rotating shape instead of a blank screen */
  var _draw = draw;
  draw = function () {
    var r = _draw.apply(this, arguments);
    if (!S.chats.length) {
      $$('list').innerHTML = m3.empty('No chats yet', 'Find a friend on your network, or pair two phones with a QR code.',
        '<button class="btn" onclick="go(\'nearby\')">Add someone nearby</button><button class="btn g" onclick="newConn()">Pair with a QR</button>', ic('chat'));
    }
    return r;
  };
  var _rm = renderMsgs;
  renderMsgs = function () {
    var r = _rm.apply(this, arguments);
    var m = $$('msgs');
    if (cur && !m.children.length) {
      var q = $$('ms').value.trim();
      m.innerHTML = m3.empty(q ? 'No matches' : 'Say hello to ' + esc(cur.name), q ? 'Try a different word.' : 'Messages, photos and songs go straight to their device.', '', ic(q ? 'search' : 'chat'));
    }
    return r;
  };
  var e = document.querySelector('#emp .emi');
  if (e) { e.insertAdjacentHTML('afterend', m3.shape('cookie9', 120, { spin: true, cls: 'big', inner: ic('chat') })); e.remove(); }
  try { draw(); } catch (x) {}
})();
