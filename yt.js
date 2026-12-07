/* yt.js — YouTube links and playlists in Listen together.
 *
 * Only YouTube's official embedded player is used: every phone plays the video itself, nothing is downloaded or
 * re-streamed. The player is wrapped so it looks like an <audio> element, which means the same shared-state
 * controller from sync.js keeps everyone in step. YouTube cannot change speed smoothly, so drift is fixed by seeking.
 * The video stays visible (docked in the music screen, a small floating player elsewhere), as YouTube requires.
 *
 *  - nyq message: { k:'q'|'g'|'a', ids:'id,id,…', i, pl }   q = new queue, g = go to track i, a = add tracks
 *  - Titles come from the player, lyrics from LRCLIB (the same lookup the file player uses).
 */
(function () {
  'use strict';
  if (window.__twyt) return;
  window.__twyt = 1;
  Object.assign(SCH, { nyq: ['k', 'ids', 'i', 'pl'] });
  Object.assign(RLT, { nyq: 20 });

  var AUDIO = N.a, ad = null, player = null, apiP = null, playerP = null, LAST_ERR = 0;
  var IDR = /^[\w-]{11}$/;
  N.yq = null;                                                       /* { ids:[], i:0, meta:{id:{title,author}} } */

  /* ---------- reading a link ---------- */
  function parse(u) {
    u = String(u || '').trim();
    if (!u) return null;
    try {
      var x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u), h = x.hostname.replace(/^(www|m|music)\./, ''), v = null, m;
      if (!/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(h)) return null;
      if (h === 'youtu.be') v = x.pathname.slice(1).split('/')[0];
      else if (x.pathname === '/watch') v = x.searchParams.get('v');
      else if ((m = x.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/))) v = m[1];
      var l = x.searchParams.get('list');
      if (v && !IDR.test(v)) v = null;
      if (l && (!/^[\w-]{10,64}$/.test(l) || /^RD/.test(l))) l = null;   /* auto-made mixes cannot be opened by the player */
      return v || l ? { v: v, l: l } : null;
    } catch (e) { return null; }
  }

  /* ---------- the player, wrapped like an audio element ---------- */
  function loadApi() {
    if (window.YT && YT.Player) return Promise.resolve();
    if (apiP) return apiP;
    return (apiP = new Promise(function (res, rej) {
      var prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () { if (prev) prev(); res(); };
      var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = function () { apiP = null; rej(new Error('offline')); };
      document.head.appendChild(s);
      setTimeout(function () { if (!(window.YT && YT.Player)) { apiP = null; rej(new Error('timeout')); } }, 12000);
    }));
  }
  function YA() {
    var et = new EventTarget();
    var o = { coarse: true, isYT: true, ended: false, readyState: 0, playbackRate: 1, muted: false, src: '', _v: 1, _paused: true, p: null };
    var api = {
      get currentTime() { try { return o.p && o.p.getCurrentTime ? o.p.getCurrentTime() || 0 : 0; } catch (e) { return 0; } },
      set currentTime(v) { try { o.p && o.p.seekTo(v, true); } catch (e) {} },
      get duration() { try { var d = o.p && o.p.getDuration && o.p.getDuration(); return d > 0 ? d : NaN; } catch (e) { return NaN; } },
      get paused() { return o._paused; },
      get volume() { return o._v; },
      set volume(v) { o._v = v; try { o.p && o.p.setVolume(v * 100); } catch (e) {} },
      get ended() { return o.ended; },
      get readyState() { return o.readyState; },
      get playbackRate() { return 1; }, set playbackRate(v) {},        /* YouTube only has a few fixed speeds, so we never nudge it */
      get coarse() { return true; }, get isYT() { return true; },
      get muted() { return o.muted; }, set muted(v) { o.muted = v; },
      src: '', load: function () {},
      play: function () {
        o._paused = false; o.ended = false;
        try { o.p.playVideo(); } catch (e) {}
        return new Promise(function (res, rej) {
          var n = 0, t = setInterval(function () {
            var st = o.p && o.p.getPlayerState && o.p.getPlayerState();
            if (st === 1 || st === 3) { clearInterval(t); res(); }
            else if (++n > 14) { clearInterval(t); o._paused = true; var e = new Error('blocked'); e.name = 'NotAllowedError'; rej(e); }
          }, 120);
        });
      },
      pause: function () { o._paused = true; try { o.p.pauseVideo(); } catch (e) {} },
      addEventListener: et.addEventListener.bind(et), removeEventListener: et.removeEventListener.bind(et),
      dispatchEvent: et.dispatchEvent.bind(et),
      _o: o
    };
    return api;
  }
  function ensurePlayer() {
    if (playerP) return playerP;
    return (playerP = loadApi().then(function () {
      return new Promise(function (res) {
        ad = YA(); window.syncHook(ad);
        var vars = { controls: 0, disablekb: 1, playsinline: 1, rel: 0, fs: 0, iv_load_policy: 3, modestbranding: 1 };
        if (/^https?:/.test(location.protocol)) vars.origin = location.origin;
        player = new YT.Player('ytp', { width: '100%', height: '100%', playerVars: vars, events: {
          onReady: function () { ad._o.p = player; ad.volume = ad._o._v; res(); },
          onStateChange: onState, onError: onError } });
      });
    }).catch(function (e) { playerP = null; throw e; }));
  }
  function ev(n) { ad.dispatchEvent(new Event(n)); }
  function onState(e) {
    var o = ad._o, st = e.data;
    if (!N.t || !N.t.yt) return;
    if (st === 1) { var was = o._paused; o._paused = false; o.readyState = 4; if (was) ev('play'); ev('playing'); }
    else if (st === 2) { if (!o._paused) { o._paused = true; ev('pause'); } }
    else if (st === 3) { o.readyState = Math.max(o.readyState, 2); ev('waiting'); }
    else if (st === 0) { o.ended = true; o._paused = true; ev('ended'); }
    else if (st === 5) { o.readyState = 4; onCued(); ev('loadedmetadata'); ev('canplay'); }
  }
  function onError(e) {
    var code = e.data, now = Date.now();
    if (!N.t || !N.t.yt) return;
    if (now - LAST_ERR > 2500) {
      LAST_ERR = now;
      nToast('[x] ' + (code === 101 || code === 150 ? 'The owner of this video does not allow playing it here' : code === 100 ? 'This video is private or no longer exists' : 'This video could not be played'));
    }
    if (N.yq && N.yq.i + 1 < N.yq.ids.length) go(N.yq.i + 1, { auto: 1 });   /* skip to the next one */
    else syncAct(0, 0, 0);
  }

  /* ---------- which source is in charge ---------- */
  function useYT() {
    if (N.a === ad) return;
    try { AUDIO.pause(); } catch (e) {}
    N.a = ad; $('music').classList.add('yt'); dockOn(true);
  }
  window.ytLeave = function () {
    if (!N.yq && N.a !== ad) return;
    N.yq = null;
    if (N.a === ad) { try { player.stopVideo(); } catch (e) {} N.a = AUDIO; }
    $('music').classList.remove('yt'); dockOn(false); yqUI();
  };
  var _pick = nPick;
  nPick = function (f) { if (f) ytLeave(); return _pick.apply(this, arguments); };

  /* ---------- loading a track ---------- */
  function mk(id) {
    var url = 'yt:' + id;
    if (!MC[url]) MC[url] = { title: (N.yq && N.yq.meta[id] && N.yq.meta[id].title) || 'YouTube', artist: (N.yq && N.yq.meta[id] && N.yq.meta[id].author) || '', cover: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', lines: null, plain: '', ly: 'wait', _n: '', _yt: 1 };
    return MC[url];
  }
  function go(i, o) {
    o = o || {};
    var q = N.yq; if (!q || i < 0 || i >= q.ids.length) return Promise.resolve();
    q.i = i;
    var id = q.ids[i];
    return ensurePlayer().then(function () {
      useYT();
      var m = mk(id);
      N.t = { id: 'yt:' + id, name: m.title, url: 'yt:' + id, yt: 1, own: o.own !== false ? 1 : 0 };
      N.have = {}; N.prog = {}; N.sh = 0; ad._o._paused = true; ad._o.ended = false; ad._o.readyState = 0;
      player.cueVideoById({ videoId: id, startSeconds: 0 });
      yqUI(); nMusicUI();
      if (o.bc) nTargets().forEach(function (c) { tx(c, { t: 'nyq', k: 'g', i: i }); });
      if (o.act) syncAct(o.act === 'play' ? 1 : 0, 0, o.act === 'play' ? syncLead() : 0, o.by);
    }).catch(function () { nToast('[warn] YouTube could not be reached. Check your internet connection'); });
  }
  function onCued() {                                                /* title, length and lyrics */
    var q = N.yq; if (!q || !N.t || !N.t.yt) return;
    var id = q.ids[q.i], url = 'yt:' + id, m = mk(id), vd = {};
    try { vd = player.getVideoData() || {}; } catch (e) {}
    if (vd.title) { m.title = vd.title; N.t.name = vd.title; q.meta[id] = { title: vd.title, author: vd.author || '' }; }
    if (vd.author && !m.artist) m.artist = String(vd.author).replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '');
    mDone(url); yqUI();
    /* tell the others this phone is ready */
    nTargets().forEach(function (c) { tx(c, { t: 'nplay', id: url, k: 'ready' }); });
    if (m.ly === 'wait' && !m._ly) { m._ly = 1; lyrics(url, m, vd); }
  }
  function lyrics(url, m, vd) {
    var title = mClean(m.title), cands = [], add = function (t, a) { t = mClean(t); a = mClean(a); if (t && !cands.some(function (x) { return x.t == t && x.a == a; })) cands.push({ t: t, a: a }); };
    var raw = String(m.title || ''), k = raw.indexOf(' - ');
    if (k > 0) { add(raw.slice(k + 3), raw.slice(0, k)); add(raw.slice(0, k), raw.slice(k + 3)); }
    add(title, m.artist); add(title, '');
    var dur = ad.duration;
    mLyrics(url, m, cands, isFinite(dur) ? dur : 0).catch(function () {}).then(function () { m.ly = 'done'; mDone(url); });
  }

  /* ---------- starting from a link ---------- */
  function playlistIds(list) {
    return ensurePlayer().then(function () {
      return new Promise(function (res, rej) {
        var n = 0;
        try { player.cuePlaylist({ listType: 'playlist', list: list }); } catch (e) { rej(e); return; }
        var t = setInterval(function () {
          var ids = []; try { ids = player.getPlaylist() || []; } catch (e) {}
          if (ids.length) { clearInterval(t); res(ids.filter(function (x) { return IDR.test(x); }).slice(0, 200)); }
          else if (++n > 40) { clearInterval(t); rej(new Error('empty')); }
        }, 250);
      });
    });
  }
  window.ytStart = function (url, add) {
    var p = parse(url);
    if (!p) return Promise.reject(new Error('That is not a YouTube link'));
    return (p.l ? playlistIds(p.l).then(function (ids) {
      if (p.v) { var k = ids.indexOf(p.v); if (k > 0) ids = ids.slice(k); else if (k < 0) ids.unshift(p.v); }
      return ids;
    }, function () { if (p.v) return [p.v]; throw new Error('This playlist is private or empty'); }) : Promise.resolve([p.v])).then(function (ids) {
      if (!ids.length) throw new Error('Nothing to play in that link');
      if (add && N.yq) {                                            /* append to the running queue */
        N.yq.ids = N.yq.ids.concat(ids.filter(function (x) { return N.yq.ids.indexOf(x) < 0; }));
        nTargets().forEach(function (c) { tx(c, { t: 'nyq', k: 'a', ids: ids.join(',') }); });
        yqUI(); fillMeta(); return ids.length;
      }
      N.yq = { ids: ids, i: 0, meta: {}, own: 1 };
      nTargets().forEach(function (c) { tx(c, { t: 'nyq', k: 'q', ids: ids.join(','), i: 0, pl: ids.length > 1 ? 1 : 0 }); });
      return go(0, { act: 'pause' }).then(function () { fillMeta(); return ids.length; });
    });
  };
  window.ytJump = function (i) { if (N.yq) go(i, { bc: 1, act: 'play' }); };
  window.ytEnded = function () {                                      /* the track finished on this phone */
    if (!N.t || !N.t.yt || !N.yq || N.yq.i + 1 >= N.yq.ids.length) return false;
    var n = N.yq.i + 1; go(n, { auto: 1, act: 'play', by: '~nx' + n });
    return true;
  };

  /* what other phones send */
  var _nrx = nrx;
  nrx = async function (c, o) {
    if (o.t === 'nyq') {
      var ids = String(o.ids || '').split(',').filter(function (x) { return IDR.test(x); }).slice(0, 200);
      if (o.k === 'q' && ids.length) { N.yq = { ids: ids, i: Math.max(0, Math.min(ids.length - 1, o.i | 0)), meta: {}, own: 0 }; go(N.yq.i, { own: false }); fillMeta(); }
      else if (o.k === 'g' && N.yq) { var i = o.i | 0; if (i >= 0 && i < N.yq.ids.length && i !== N.yq.i) go(i, { own: false }); }
      else if (o.k === 'a' && N.yq) { N.yq.ids = N.yq.ids.concat(ids.filter(function (x) { return N.yq.ids.indexOf(x) < 0; })).slice(0, 200); yqUI(); fillMeta(); }
      return;
    }
    if (o.t === 'nst' && N.yq && /^yt:/.test(o.id)) {                 /* a phone that missed the track change catches up */
      var k = N.yq.ids.indexOf(String(o.id).slice(3));
      if (k >= 0 && k !== N.yq.i) await go(k, { own: false });
    }
    return _nrx.apply(this, arguments);
  };
  /* a phone that joins late gets the queue */
  var _hello = nSayHello;
  nSayHello = function (c) { _hello.apply(this, arguments); if (N.yq) setTimeout(function () { tx(c, { t: 'nyq', k: 'q', ids: N.yq.ids.join(','), i: N.yq.i, pl: 1 }); }, 600); };

  /* titles for the queue list (best effort; YouTube's oEmbed answers with the title) */
  function fillMeta() {
    var q = N.yq; if (!q) return;
    var todo = q.ids.filter(function (id) { return !q.meta[id]; }).slice(0, 60), n = 0;
    function next() {
      var id = todo[n++]; if (!id || N.yq !== q) return;
      fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))
        .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
          if (j && j.title) { q.meta[id] = { title: j.title, author: j.author_name || '' }; var m = MC['yt:' + id]; if (m && m.title === 'YouTube') { m.title = j.title; m.artist = String(j.author_name || '').replace(/\s*-\s*Topic$/i, ''); } }
        }).catch(function () {}).then(function () { yqUI(); next(); });
    }
    next(); next();
  }

  /* ---------- the queue list ---------- */
  function yqUI() {
    var c = $('yqc'), q = N.yq;
    if (!c) return;
    c.hidden = !(q && q.ids.length > 1);
    if (c.hidden) return;
    var h = q.ids.map(function (id, i) {
      var t = (q.meta[id] && q.meta[id].title) || (MC['yt:' + id] && MC['yt:' + id].title !== 'YouTube' ? MC['yt:' + id].title : 'Track ' + (i + 1));
      return '<button class="yqi' + (i === q.i ? ' on' : '') + '" onclick="ytJump(' + i + ')"><span class="yqn">' + (i === q.i ? ic('music') : (i + 1)) + '</span><span class="yqt">' + esc(t) + '</span></button>';
    }).join('');
    if (c._h !== h) { c._h = h; c.querySelector('.yql').innerHTML = h; }
    var on = c.querySelector('.yqi.on'); if (on && !c._s) { c._s = 1; on.scrollIntoView({ block: 'nearest' }); }
    c.querySelector('h3 span').textContent = 'Playlist · ' + (q.i + 1) + ' of ' + q.ids.length;
  }

  /* ---------- the video: docked in the music screen, a small floating player elsewhere ---------- */
  var dockRaf = 0, dockWant = false;
  function dockOn(on) { dockWant = on; var d = $('ytdock'); d.classList.toggle('on', on); if (on && !dockRaf) dockRaf = requestAnimationFrame(place); }
  function place() {
    dockRaf = 0; if (!dockWant) return;
    var d = $('ytdock'), mus = $('music').classList.contains('on'), slot = $('ytslot'), r;
    if (mus && slot && slot.offsetParent) {
      r = slot.getBoundingClientRect(); d.classList.remove('mini');
      d.style.cssText = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
    } else {
      d.classList.add('mini');
      d.style.cssText = '';
    }
    dockRaf = requestAnimationFrame(place);
  }
  window.ytMiniClose = function () { if (N.t && N.t.yt && window.syncState.pl) syncAct(0, window.syncWant(Date.now()), 0); };

  /* ---------- the "Add music" popup ---------- */
  var mode = 'play';
  window.nAdd = function (m) {
    mode = m === 'q' ? 'q' : 'play';
    var d = $('nadd'); d.hidden = false; d.classList.remove('yt'); $('nay').value = ''; $('nae').textContent = '';
    $('nay2').textContent = mode === 'q' && N.t ? 'Add to queue' : 'Play together';
    requestAnimationFrame(function () { d.classList.add('on'); });
    hp('t');
  };
  window.nAddClose = function () { var d = $('nadd'); d.classList.remove('on'); setTimeout(function () { d.hidden = true; }, 220); };
  window.nAddFiles = function () { nAddClose(); (mode === 'q' && N.t ? $('mqf') : $('maf')).click(); };
  window.nAddYt = function () { var d = $('nadd'); d.classList.add('yt'); setTimeout(function () { $('nay').focus(); }, 120); };
  window.nAddGo = function () {
    var v = $('nay').value.trim(), e = $('nae'), b = $('nay2');
    if (!parse(v)) { e.textContent = 'Paste a YouTube video or playlist link'; return; }
    if (!nTargets().length && !(N.tgt === 'all')) { /* playing alone is fine */ }
    e.textContent = ''; b.disabled = true; b.innerHTML = m3.loader(22) ;
    ytStart(v, mode === 'q' && !!N.yq).then(function (n) {
      nAddClose(); nToast('[music] ' + (n > 1 ? n + ' tracks added from the playlist' : 'YouTube song ready. Tap play'));
    }, function (er) { e.textContent = er && er.message ? er.message : 'Could not open that link'; }).then(function () { b.disabled = false; b.textContent = mode === 'q' && N.t ? 'Add to queue' : 'Play together'; });
  };
  window.nAddPaste = function () { if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (t) { $('nay').value = t; }).catch(function () { $('nay').focus(); }); else $('nay').focus(); };

  /* markup */
  var root = document.createElement('div');
  root.innerHTML =
    '<div id="ytdock"><div id="ytp"></div><button class="ytx" onclick="ytMiniClose()" aria-label="Pause">' + ic('pause') + '</button></div>' +
    '<div id="nadd" class="m3dlg" hidden onclick="if(event.target===this)nAddClose()"><div class="m3sh" role="dialog" aria-label="Add music">' +
    '<div class="m3grab"></div><h3>Add music</h3>' +
    '<div class="m3opts"><button class="m3opt" onclick="nAddFiles()"><span class="ht">' + ic('file') + '</span><span><b>Choose from files</b><small>Share a song from this device</small></span></button>' +
    '<button class="m3opt" onclick="nAddYt()"><span class="ht">' + ic('link') + '</span><span><b>YouTube link</b><small>A song or a whole playlist</small></span></button></div>' +
    '<div class="m3yt"><div class="m3f"><input id="nay" type="text" inputmode="url" autocomplete="off" placeholder="Paste a YouTube link" onkeydown="if(event.key===\'Enter\')nAddGo()"><button class="ib sm" onclick="nAddPaste()" aria-label="Paste">' + ic('copy') + '</button></div>' +
    '<p class="m3er" id="nae" role="alert"></p><button class="btn" id="nay2" onclick="nAddGo()">Play together</button></div></div></div>';
  while (root.firstChild) document.body.appendChild(root.firstChild);
  var slot = document.createElement('div'); slot.id = 'ytslot';
  var mps = document.querySelector('#music .mps'); if (mps) mps.insertBefore(slot, mps.firstChild);
  var yq = document.createElement('div'); yq.className = 'nc qn'; yq.id = 'yqc'; yq.hidden = true;
  yq.innerHTML = '<h3><span class="ht">' + ic('queue') + '</span><span></span></h3><div class="yql"></div>';
  var lst = $('mlist') && $('mlist').closest('.nc'); if (lst) lst.parentNode.insertBefore(yq, lst);
  setInterval(function () { if (N.yq && $('music').classList.contains('on')) { mpaint(); } }, 400);
})();
