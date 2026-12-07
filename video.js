/* video.js — switch a voice call to video, only when BOTH people say yes.
 *
 *  R = the person who taps "Video", A = the other person.
 *  R sends vreq → A is asked → A allows (camera permission) → vyes → R's camera permission → vgo → picture flows.
 *  If either person says no, or the browser refuses the camera, nobody's camera turns on and the call stays voice.
 *  Either person can switch the camera off again at any time (vend); the call carries on as voice.
 */
(function () {
  'use strict';
  if (window.__twvid) return;
  window.__twvid = 1;
  ['vreq', 'vyes', 'vno', 'vgo', 'vend'].forEach(function (k) { if (ENUM.call.k.indexOf(k) < 0) ENUM.call.k.push(k); });

  var box = $('call');
  var rv = document.createElement('video'); rv.id = 'cvr'; rv.autoplay = true; rv.playsInline = true; rv.muted = true;
  var lv = document.createElement('video'); lv.id = 'cvl'; lv.autoplay = true; lv.playsInline = true; lv.muted = true;
  var pr = document.createElement('div'); pr.id = 'cvp'; pr.setAttribute('role', 'alertdialog');
  box.insertBefore(rv, box.firstChild); box.appendChild(lv); box.appendChild(pr);

  function cam() { return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } }); }
  function vtr(p) { return p.getTransceivers().filter(function (t) { return t.receiver && t.receiver.track && t.receiver.track.kind === 'video'; })[0]; }
  function note(t) { try { nToast('[warn] ' + t); } catch (e) {} }
  function name() { return (CALL && CALL.c && CALL.c.name) || 'Your friend'; }

  /* ---- show / hide pictures ---- */
  function showLocal(s) { lv.srcObject = s || null; if (s) lv.play().catch(function () {}); box.classList.toggle('vl', !!s); }
  function showRemote(s) { rv.srcObject = s || null; if (s) rv.play().catch(function () {}); box.classList.toggle('vr', !!s); }
  function stopCam() {
    if (!CALL) return;
    if (CALL.cam) CALL.cam.getTracks().forEach(function (t) { t.stop(); });
    CALL.cam = null; CALL.vs = 0; CALL.vwait = 0; clearTimeout(CALL.vt); showLocal(null);
    try { var t = vtr(CALL.c.pc); if (t && t.sender) t.sender.replaceTrack(null); } catch (e) {}
  }
  function attach() {                       /* put the camera on the wire */
    var p = CALL.c.pc, tr = CALL.cam.getVideoTracks()[0], t = vtr(p);
    tr.onended = function () { if (CALL && CALL.cam) vOff(1); };
    if (t && t.sender) { t.sender.replaceTrack(tr); try { t.direction = 'sendrecv'; } catch (e) {} return false; }
    p.addTrack(tr, CALL.cam); return true;
  }

  /* ---- the buttons ---- */
  window.vAsk = function () {
    if (!CALL || CALL.st !== 'conn' || CALL.vs) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { note('Video is not available on this device'); return; }
    CALL.vs = 'req'; tx(CALL.c, { t: 'call', k: 'vreq' }); callUI();
    CALL.vt = setTimeout(function () { if (CALL && CALL.vs === 'req') { CALL.vs = 0; tx(CALL.c, { t: 'call', k: 'vno' }); note(name() + ' did not answer. Staying on voice'); callUI(); } }, 30000);
  };
  window.vNo = function () { if (!CALL) return; CALL.vs = 0; tx(CALL.c, { t: 'call', k: 'vno' }); callUI(); };
  window.vYes = async function () {
    if (!CALL || CALL.vs !== 'ask') return;
    CALL.vs = 'wait'; callUI();
    try { CALL.cam = await cam(); } catch (e) { CALL.vs = 0; tx(CALL.c, { t: 'call', k: 'vno' }); note('Camera permission was not given. Staying on voice'); callUI(); return; }
    if (!CALL) { return; }
    tx(CALL.c, { t: 'call', k: 'vyes' });
    CALL.vt = setTimeout(function () { if (CALL && CALL.vs === 'wait') { stopCam(); CALL.vs = 0; callUI(); } }, 30000);
  };
  window.vOff = function (send) {
    if (!CALL) return;
    var had = CALL.vs || CALL.cam; stopCam(); CALL.vs = 0; showRemote(null);
    if (send !== 0 && had) tx(CALL.c, { t: 'call', k: 'vend' });
    callUI();
  };

  /* ---- the other side's messages ---- */
  var _crx = callRx;
  callRx = async function (c, o) {
    if (['vreq', 'vyes', 'vno', 'vgo', 'vend'].indexOf(o.k) < 0) return _crx.apply(this, arguments);
    if (!CALL || CALL.c !== c || CALL.st !== 'conn') { if (o.k === 'vreq') tx(c, { t: 'call', k: 'vno' }); return; }
    if (o.k === 'vreq') {
      if (CALL.vs) { tx(c, { t: 'call', k: 'vno' }); return; }
      CALL.vs = 'ask'; try { hp('t'); sound('n'); } catch (e) {} callUI();
    } else if (o.k === 'vno') {
      var was = CALL.vs; clearTimeout(CALL.vt); stopCam(); CALL.vs = 0;
      if (was === 'req') note(name() + ' chose to stay on voice'); callUI();
    } else if (o.k === 'vyes' && CALL.vs === 'req') {
      clearTimeout(CALL.vt); CALL.vs = 'cam'; callUI();
      try { CALL.cam = await cam(); } catch (e) { CALL.vs = 0; tx(c, { t: 'call', k: 'vend' }); note('Camera permission was not given. Staying on voice'); callUI(); return; }
      if (!CALL) return;
      CALL.vs = 'on'; showLocal(CALL.cam);
      tx(c, { t: 'call', k: 'vgo' });
      var fresh = attach();
      if (fresh) { try { var p = c.pc; await p.setLocalDescription(await p.createOffer()); tx(c, { t: 'sg', d: { type: p.localDescription.type, sdp: p.localDescription.sdp } }); } catch (e) { vOff(1); note('Video could not start'); } }
      callUI();
    } else if (o.k === 'vgo' && CALL.vs === 'wait') {
      clearTimeout(CALL.vt); CALL.vs = 'on'; showLocal(CALL.cam);
      if (vtr(c.pc) && vtr(c.pc).sender) { attach(); } else CALL.vwait = 1;     /* otherwise the offer is on its way */
      callUI();
    } else if (o.k === 'vend') {
      stopCam(); CALL.vs = 0; showRemote(null); callUI();
    }
  };

  /* the video offer: the person who was asked adds their camera before answering, whichever side placed the call */
  var _sg = sgRx;
  sgRx = async function (c, o) {
    if (CALL && CALL.c === c && c.pc && CALL.st === 'conn' && o.d && o.d.type === 'offer' && CALL.cam && (CALL.vwait || CALL.vs === 'on')) {
      var p = c.pc;
      try {
        CALL.vwait = 0;
        await p.setRemoteDescription({ type: 'offer', sdp: o.d.sdp });
        (CALL.q || []).forEach(function (i) { p.addIceCandidate(i).catch(function () {}); }); CALL.q = [];
        var t = vtr(p), tr = CALL.cam && CALL.cam.getVideoTracks()[0];
        if (t && tr) { await t.sender.replaceTrack(tr); try { t.direction = 'sendrecv'; } catch (e) {} tr.onended = function () { if (CALL && CALL.cam) vOff(1); }; }
        await p.setLocalDescription(await p.createAnswer());
        tx(c, { t: 'sg', d: { type: p.localDescription.type, sdp: p.localDescription.sdp } });
      } catch (e) { vOff(1); note('Video could not start'); }
      return;
    }
    return _sg.apply(this, arguments);
  };

  /* incoming video track goes to the picture, never into the voice element */
  var _cpc = callPC;
  callPC = function () {
    _cpc.apply(this, arguments);
    var p = CALL.c.pc, old = p.ontrack;
    p.ontrack = function (e) {
      if (e.track.kind === 'video') {
        var s = e.streams[0] || new MediaStream([e.track]);
        showRemote(s);
        e.track.onmute = function () { if (CALL) { rv.classList.add('hold'); } };
        e.track.onunmute = function () { rv.classList.remove('hold'); showRemote(s); };
        if (CALL && !CALL.vs) CALL.vs = 'on'; callUI(); return;
      }
      return old.apply(this, arguments);
    };
  };

  /* the receiving track is reused between rounds (no new track event), so look for it while video is on */
  setInterval(function () {
    if (!CALL || !CALL.c || !CALL.c.pc) return;
    var on = CALL.vs === 'on', t = vtr(CALL.c.pc), tr = t && t.receiver.track;
    if (on && tr && !box.classList.contains('vr')) { showRemote(new MediaStream([tr])); callUI(); }
    else if (!on && box.classList.contains('vr') && !CALL.cam) showRemote(null);
    rv.classList.toggle('hold', !!(on && tr && tr.muted));
  }, 400);

  /* labels and buttons */
  var _ui = callUI;
  callUI = function () {
    _ui.apply(this, arguments);
    if (!CALL || !CALL.c) { box.classList.remove('vl', 'vr', 'vid'); pr.innerHTML = ''; pr.classList.remove('on'); return; }
    var live = CALL.st === 'conn', v = CALL.vs, on = v === 'on' || !!CALL.cam || box.classList.contains('vr');
    box.classList.toggle('vid', on && live);
    var bt = $('cbt'), end = bt.querySelector('.cb.end');
    if (live && end) {
      var b = document.createElement('div');
      b.innerHTML = '<button class="cb ' + (on ? 'on' : '') + '" onclick="' + (on ? 'vOff(1)' : 'vAsk()') + '"' + (v === 'req' || v === 'cam' || v === 'wait' || v === 'ask' ? ' disabled' : '') + '><span class="ci">' + ic(on ? 'videooff' : 'video') + '</span><small>' + (on ? 'Camera off' : v === 'req' ? 'Asking…' : 'Video') + '</small></button>';
      bt.insertBefore(b.firstChild, end);
    }
    if (live && v === 'ask') {
      pr.innerHTML = '<b>' + esc(name()) + ' wants to switch to video</b><small>Your camera turns on only if you allow it</small><div><button class="btn tonal" onclick="vNo()">Not now</button><button class="btn" onclick="vYes()">Allow camera</button></div>';
      pr.classList.add('on');
    } else if (live && (v === 'req' || v === 'wait' || v === 'cam')) {
      pr.innerHTML = '<b>' + (v === 'req' ? 'Waiting for ' + esc(name()) + '…' : 'Starting video…') + '</b>';
      pr.classList.add('on');
    } else { pr.classList.remove('on'); }
  };

  var _cl = cleanup;
  cleanup = function () {
    if (CALL) { try { if (CALL.cam) CALL.cam.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} clearTimeout(CALL.vt); }
    showLocal(null); showRemote(null); box.classList.remove('vid');
    return _cl.apply(this, arguments);
  };
})();
