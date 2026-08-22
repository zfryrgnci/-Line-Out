/* Line Out - rendering and input.
 *
 * One canvas, nothing over it, like the rest of the portfolio.
 *
 * The input problem specific to this game: a finger moving quickly skips
 * squares, and the engine only accepts single steps between neighbours. So
 * rather than snapping the line to wherever the finger landed - which would
 * let a fast swipe teleport across the board and break the whole rule - the
 * renderer walks the line towards the finger one legal square at a time and
 * stops the moment it cannot go further. Fast drawing works, cheating does
 * not.
 */
(function () {
  'use strict';

  var C = window.LineCore;
  var cv = document.getElementById('c');
  var ctx = cv.getContext('2d');

  var G = {
    W: 0, H: 0, dpr: 1, sx: 0, sw: 0,
    st: null, level: 1,
    cell: 40, ox: 0, oy: 0,
    drawing: false, t: 0,
    screen: 'play', overlayT: 0, buttons: [], stuckT: 0
  };

  var mem = {};
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) { mem[k] = v; } }
  function load(k, d) {
    try { var v = localStorage.getItem(k); return v === null ? d : v; }
    catch (e) { return k in mem ? mem[k] : d; }
  }

  var Audio2 = (function () {
    var actx = null, muted = load('lo_mute', '0') === '1';
    function ac() {
      if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = false; } }
      return actx;
    }
    function blip(f, dur, type, vol) {
      if (muted) return;
      var a = ac(); if (!a) return;
      try {
        if (a.state === 'suspended') a.resume();
        var o = a.createOscillator(), g = a.createGain();
        o.type = type || 'sine';
        o.frequency.setValueAtTime(f, a.currentTime);
        g.gain.setValueAtTime(vol || 0.05, a.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
        o.connect(g); g.connect(a.destination);
        o.start(); o.stop(a.currentTime + dur);
      } catch (e) {}
    }
    var step = 0;
    return {
      step: function () { step = (step + 1) % 8; blip(520 + step * 26, 0.045, 'sine', 0.035); },
      back: function () { blip(300, 0.05, 'triangle', 0.035); },
      stop: function () { blip(920, 0.12, 'sine', 0.07); },
      stuck: function () { blip(170, 0.13, 'square', 0.05); },
      win: function () { [660, 880, 1100, 1320].forEach(function (f, i) { setTimeout(function () { blip(f, 0.2, 'sine', 0.08); }, i * 95); }); },
      toggle: function () { muted = !muted; store('lo_mute', muted ? '1' : '0'); return muted; },
      muted: function () { return muted; }
    };
  }());

  var Ads = {
    interstitial: function () {
      try { if (window.AndroidBridge && AndroidBridge.showInterstitial) AndroidBridge.showInterstitial(); } catch (e) {}
    },
    rewarded: function (cb) {
      Ads._cb = cb;
      try { if (window.AndroidBridge && AndroidBridge.showRewarded) { AndroidBridge.showRewarded(); return; } } catch (e) {}
      cb(true);
    }
  };
  window.LineOut = {
    onRewardEarned: function () { if (Ads._cb) { var f = Ads._cb; Ads._cb = null; f(true); } },
    onRewardFailed: function () { if (Ads._cb) { var f = Ads._cb; Ads._cb = null; f(false); } }
  };

  /* ------------------------------------------------------------------ */
  function resize() {
    G.W = window.innerWidth; G.H = window.innerHeight;
    G.dpr = Math.min(window.devicePixelRatio || 1, 3);
    cv.width = Math.round(G.W * G.dpr);
    cv.height = Math.round(G.H * G.dpr);
    cv.style.width = G.W + 'px'; cv.style.height = G.H + 'px';
    ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
    G.sw = Math.min(G.W, G.H * 0.60, 560);
    G.sx = (G.W - G.sw) / 2;
    layout();
  }

  var TOPBAR = 0, FOOT = 0;

  function layout() {
    TOPBAR = Math.max(56, G.H * 0.09);
    FOOT = Math.max(66, G.H * 0.105);
    if (!G.st) return;
    var st = G.st;
    var availW = G.sw * 0.92, availH = G.H - TOPBAR - FOOT - G.sw * 0.06;
    G.cell = Math.min(availW / st.W, availH / st.H);
    G.ox = G.sx + (G.sw - st.W * G.cell) / 2;
    G.oy = TOPBAR + (availH - st.H * G.cell) / 2 + G.sw * 0.03;
  }

  function px(cx, cy) { return { x: G.ox + (cx + 0.5) * G.cell, y: G.oy + (cy + 0.5) * G.cell }; }
  function cellAt(x, y) {
    return { x: Math.floor((x - G.ox) / G.cell), y: Math.floor((y - G.oy) / G.cell) };
  }

  /* ------------------------------------------------------------------ */
  function levelData(n) {
    var pack = window.LINE_LEVELS;
    if (pack && pack[n - 1]) return pack[n - 1];
    return C.generateTuned(n, 55000 + n, { candidates: 4 }) || C.generate(n, 55000 + n);
  }

  function startLevel(n) {
    G.level = n;
    G.st = C.instantiate(levelData(n));
    G.screen = 'play'; G.overlayT = 0; G.drawing = false; G.stuckT = 0;
    store('lo_level', String(n));
    layout();
  }

  function nextLevel() {
    var n = G.level + 1;
    if (n % 3 === 1 && n > 3) Ads.interstitial();
    startLevel(n);
  }

  /* ------------------------------------------------------------------ */
  /* Walk the line towards the finger, one legal square at a time. */
  function towards(tx, ty) {
    var st = G.st;
    for (var guard = 0; guard < 10; guard++) {
      var h = C.head(st);
      if (!h || (h[0] === tx && h[1] === ty)) return;
      var dx = tx - h[0], dy = ty - h[1];
      var tried = [];
      if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx) tried.push([h[0] + (dx > 0 ? 1 : -1), h[1]]);
        if (dy) tried.push([h[0], h[1] + (dy > 0 ? 1 : -1)]);
      } else {
        if (dy) tried.push([h[0], h[1] + (dy > 0 ? 1 : -1)]);
        if (dx) tried.push([h[0] + (dx > 0 ? 1 : -1), h[1]]);
      }
      var moved = false;
      for (var i = 0; i < tried.length; i++) {
        var r = C.moveTo(st, tried[i][0], tried[i][1]);
        if (r.ok && !r.noop) {
          if (r.retreated) Audio2.back();
          else if (r.stop >= 0) Audio2.stop();
          else Audio2.step();
          moved = true;
          break;
        }
      }
      if (!moved) return;
      if (st.status === 'won') { winNow(); return; }
    }
  }

  function winNow() {
    G.screen = 'won'; G.overlayT = 0; G.drawing = false;
    Audio2.win();
    var best = parseInt(load('lo_best', '1'), 10) || 1;
    if (G.level + 1 > best) store('lo_best', String(G.level + 1));
  }

  function onDown(x, y) {
    for (var i = 0; i < G.buttons.length; i++) {
      var b = G.buttons[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) { b.fn(); return; }
    }
    if (G.screen !== 'play') return;
    G.drawing = true;
    var c = cellAt(x, y);
    towards(c.x, c.y);
  }
  function onMove(x, y) {
    if (!G.drawing || G.screen !== 'play') return;
    var c = cellAt(x, y);
    towards(c.x, c.y);
  }
  function onUp() {
    if (!G.drawing) return;
    G.drawing = false;
    if (G.screen === 'play' && C.deadEnd(G.st)) { G.stuckT = 1.6; Audio2.stuck(); }
  }

  function toStage(cx, cy) {
    var r = cv.getBoundingClientRect();
    return { x: cx - r.left, y: cy - r.top };
  }
  cv.addEventListener('touchstart', function (e) {
    if (e.cancelable) e.preventDefault();
    var t = e.changedTouches[0], p = toStage(t.clientX, t.clientY);
    onDown(p.x, p.y);
  }, { passive: false });
  cv.addEventListener('touchmove', function (e) {
    if (e.cancelable) e.preventDefault();
    var t = e.changedTouches[0], p = toStage(t.clientX, t.clientY);
    onMove(p.x, p.y);
  }, { passive: false });
  cv.addEventListener('touchend', function (e) {
    if (e.cancelable) e.preventDefault();
    onUp();
  }, { passive: false });
  cv.addEventListener('touchcancel', onUp);
  cv.addEventListener('mousedown', function (e) { var p = toStage(e.clientX, e.clientY); onDown(p.x, p.y); });
  window.addEventListener('mousemove', function (e) { var p = toStage(e.clientX, e.clientY); onMove(p.x, p.y); });
  window.addEventListener('mouseup', onUp);
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 60); });

  /* ------------------------------------------------------------------ */
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function text(s, x, y, size, colour, align, weight) {
    ctx.font = (weight || '800') + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = colour; ctx.fillText(s, x, y);
  }
  function button(x, y, w, h, label, fill, fn, size) {
    rr(x, y + h * 0.08, w, h, h * 0.3); ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fill();
    rr(x, y, w, h, h * 0.3);
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, fill[0]); g.addColorStop(1, fill[1]);
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.stroke();
    text(label, x + w / 2, y + h / 2, size || Math.round(h * 0.34), '#fff');
    G.buttons.push({ x: x, y: y, w: w, h: h, fn: fn });
  }

  var INK = ['#5b8cff', '#2b52c9'];

  function draw(dt) {
    G.t += dt;
    if (G.stuckT > 0) G.stuckT = Math.max(0, G.stuckT - dt);
    G.buttons = [];
    var st = G.st;

    var bg = ctx.createLinearGradient(0, 0, 0, G.H);
    bg.addColorStop(0, '#20304a'); bg.addColorStop(0.55, '#2c4566'); bg.addColorStop(1, '#3c6182');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, G.W, G.H);

    rr(G.ox - G.cell * 0.2, G.oy - G.cell * 0.2,
       st.W * G.cell + G.cell * 0.4, st.H * G.cell + G.cell * 0.4, G.cell * 0.28);
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();

    /* squares */
    for (var y = 0; y < st.H; y++) {
      for (var x = 0; x < st.W; x++) {
        if (C.isWall(st, x, y)) continue;
        var p = px(x, y), s = G.cell * 0.86;
        rr(p.x - s / 2, p.y - s / 2, s, s, s * 0.24);
        ctx.fillStyle = C.visited(st, x, y) ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.20)';
        ctx.fill();
      }
    }

    /* the line */
    if (st.path.length) {
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      var w = G.cell * 0.40;
      ctx.strokeStyle = INK[1]; ctx.lineWidth = w + G.cell * 0.10;
      ctx.beginPath();
      for (var i = 0; i < st.path.length; i++) {
        var q = px(st.path[i][0], st.path[i][1]);
        if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
      }
      if (st.path.length === 1) { var only = px(st.path[0][0], st.path[0][1]); ctx.lineTo(only.x + 0.1, only.y); }
      ctx.stroke();
      ctx.strokeStyle = INK[0]; ctx.lineWidth = w;
      ctx.stroke();
    }

    /* stops (before the head ring, so the ring frames whatever is underneath) */
    for (var s2 = 0; s2 < st.stops.length; s2++) {
      var sp = px(st.stops[s2][0], st.stops[s2][1]);
      var done = s2 < st.nextStop;
      var r = G.cell * 0.32;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, 6.2832);
      ctx.fillStyle = done ? '#ffd75e' : '#ffffff'; ctx.fill();
      ctx.lineWidth = Math.max(2, G.cell * 0.055);
      ctx.strokeStyle = done ? '#e0a010' : '#2c4566'; ctx.stroke();
      text(String(s2 + 1), sp.x, sp.y + 1, Math.round(G.cell * 0.34), '#20304a');
    }

    /* Head marker. Drawn as a ring around the square rather than a disc on it:
     * a filled dot sat on top of stop 1 at the start of every level and hid
     * the number underneath, so the board opened by covering up the one thing
     * the player needed to read. */
    var h = C.head(st);
    if (h && st.status === 'play') {
      var hp = px(h[0], h[1]);
      var pulse = 1 + Math.sin(G.t * 5) * 0.06;
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, G.cell * 0.44 * pulse, 0, 6.2832);
      ctx.lineWidth = Math.max(2, G.cell * 0.07);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
    }

    drawTopBar();
    drawFooter();
    if (G.screen === 'won') drawOverlay(dt);
  }

  function drawTopBar() {
    var st = G.st;
    var y = G.H * 0.018, h = TOPBAR - y - 8;
    rr(G.sx + G.sw * 0.03, y, G.sw * 0.94, h, h * 0.32);
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
    text('LEVEL ' + G.level, G.sx + G.sw * 0.5, y + h * 0.35, Math.round(h * 0.34), '#eaf3ff');
    var left = C.remaining(st);
    var stuck = G.stuckT > 0;
    text(stuck ? 'DEAD END — draw back over the line'
               : (left === 0 ? 'complete!' : left + ' square' + (left === 1 ? '' : 's') + ' to cover'),
         G.sx + G.sw * 0.5, y + h * 0.72, Math.round(h * 0.24),
         stuck ? '#ff9a9a' : 'rgba(230,242,255,0.75)', 'center', '700');

    var bs = h * 0.54;
    button(G.sx + G.sw * 0.055, y + (h - bs) / 2, bs, bs, Audio2.muted() ? '🔇' : '🔊',
           ['#ffd35c', '#f0a92b'], function () { Audio2.toggle(); }, Math.round(bs * 0.46));
    button(G.sx + G.sw * 0.945 - bs, y + (h - bs) / 2, bs, bs, '↻',
           ['#8fd6ff', '#3f9fe0'], function () { C.reset(G.st); G.stuckT = 0; }, Math.round(bs * 0.5));
  }

  function drawFooter() {
    var h = FOOT * 0.6;
    var y = G.H - FOOT + (FOOT - h) / 2 - G.H * 0.008;
    var bw = G.sw * 0.56;
    var can = G.st.revealsUsed < 2 && G.screen === 'play';
    button(G.sx + (G.sw - bw) / 2, y, bw, h,
           can ? 'REVEAL NEXT 5  (AD)' : 'NO REVEALS LEFT',
           can ? ['#ffcf5c', '#e8a010'] : ['#8fa0b4', '#5e6f82'],
           function () {
             if (!can) return;
             Ads.rewarded(function (granted) {
               if (!granted) return;
               var r = C.reveal(G.st, 5);
               if (r.ok) {
                 G.stuckT = 0;
                 Audio2.stop();
                 if (G.st.status === 'won') winNow();
               }
             });
           }, Math.round(h * 0.30));
  }

  function drawOverlay(dt) {
    G.buttons = [];
    G.overlayT += dt;
    var k = Math.min(1, G.overlayT / 0.32);
    ctx.fillStyle = 'rgba(8,16,30,' + (0.78 * k) + ')';
    ctx.fillRect(0, 0, G.W, G.H);

    var w = Math.min(G.sw * 0.84, 380), h = w * 0.8;
    var x = G.W / 2 - w / 2, y = G.H / 2 - h / 2 - G.H * 0.02;
    var c = 1.70158, s = 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2);
    ctx.save();
    ctx.translate(G.W / 2, G.H / 2 - G.H * 0.02); ctx.scale(s, s);
    ctx.translate(-G.W / 2, -(G.H / 2 - G.H * 0.02));

    rr(x, y, w, h, w * 0.09);
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#eef4ff');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(60,110,150,0.3)'; ctx.stroke();

    text('COVERED!', G.W / 2, y + h * 0.21, w * 0.12, '#2b52c9');
    text('Level ' + G.level + ' — every square, one line',
         G.W / 2, y + h * 0.37, w * 0.055, '#5b7186', 'center', '600');

    var bw = w * 0.72, bh = h * 0.18;
    button(G.W / 2 - bw / 2, y + h * 0.52, bw, bh, 'NEXT LEVEL', ['#54dd86', '#22a35a'], nextLevel);
    button(G.W / 2 - bw / 2, y + h * 0.76, bw, bh, 'REPLAY', ['#8fd6ff', '#3f9fe0'],
           function () { startLevel(G.level); });
    ctx.restore();
  }

  var last = 0;
  function frame(ts) {
    var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
    last = ts;
    draw(dt);
    requestAnimationFrame(frame);
  }

  resize();
  startLevel(parseInt(load('lo_level', '1'), 10) || 1);
  requestAnimationFrame(frame);

  window.__game = G;
  window.__core = C;
  window.__startLevel = startLevel;
}());
