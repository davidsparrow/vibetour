// The Harvest Garden: a world that is not a tour. Six beds inside a wall fill with plants as the
// journey goes on, bed by bed, seed to fruit. Gardeners come out while agents work, one per
// agent, and water (tool calls) where they kneel. A shower passes over the beds while tests run.
// Pests sit on a plant while problems are open and fly off when they clear. Nothing grows while
// the car is stopped; the lamp by the gate blinks amber when someone waits for you, red when
// blocked. Arrival is the harvest: the baskets fill and the cart rolls out of the gate.
// No words anywhere: the display's HUD says what is going on.
//
// A world pack page: it runs in a sandboxed frame inside a VibeTour display and hears the
// session through VibeTourWorld (vibetour-world.js). Themes are the pack's variants.
(function () {
  'use strict';
  var W = 1600;
  var H = 900;
  var BEDS = 6;
  var BED_Y = 520;
  var BED_W = 190;
  var BED_H = 120;
  var BED_X0 = 150;
  var BED_GAP = 36;
  var PLANTS_PER_BED = 5;
  var GATE_X = 1500;

  var THEMES = {
    vegetables: { leaf: '#4f8a3c', leafDark: '#2f5a26', fruit: '#e0563c', bloom: '#f2c14e', soil: '#5a3d26' },
    flowers: { leaf: '#5c9a4a', leafDark: '#355f2c', fruit: '#d9497a', bloom: '#f5d76e', soil: '#5e4028' },
    orchard: { leaf: '#3f7f3a', leafDark: '#2a5527', fruit: '#e85d3b', bloom: '#f8e3f0', soil: '#56402a' },
    'night-garden': { leaf: '#3c6b4a', leafDark: '#233f2b', fruit: '#f2b84b', bloom: '#cfe6ff', soil: '#3b2b1e' },
  };
  var SKY = {
    dawn: ['#7f8fc2', '#f3c19a'], morning: ['#8fbce8', '#e6eef7'], day: ['#7fb2ea', '#d9e8f5'], golden: ['#8a97c7', '#ffc47c'],
    sunset: ['#6a6ca6', '#ff9c6b'], dusk: ['#374070', '#a890b6'], night: ['#0c1230', '#1c2650'],
  };

  var canvas = document.getElementById('garden');
  var ctx = canvas.getContext('2d');
  var manifest = null;
  var prefs = { lowGpu: false, fps: 60 };
  var mode = 'tour';
  var state = null;
  var snapshot = null;
  var theme = THEMES.vegetables;

  var growth = 0;          // 0..BEDS*PLANTS_PER_BED, how many plant-stages exist: follows progress, never shrinks mid-journey
  var sway = 0;            // wind, from the car's speed
  var v = 0;
  var time = 0;
  var gardeners = [];      // { x, targetX, bed, kneel }
  var drops = [];          // watering drops
  var rain = 0;            // 0..1 shower strength (verifying)
  var cloudX = -400;
  var pests = [];          // { bed, plant, x, y, wing }
  var lamp = 0;
  var harvest = 0;         // 0..1 baskets filled and cart out
  var butterflies = [];
  var worldKey = null;

  var running = false;
  var raf = 0;
  var last = 0;
  var fps = 0;
  var fpsFrames = 0;
  var fpsAt = 0;
  var seedRand = 1;
  function rnd() { seedRand = (seedRand * 16807) % 2147483647; return seedRand / 2147483647; }

  for (var i = 0; i < 3; i++) butterflies.push({ x: 300 + i * 400, y: 300 + i * 40, t: i * 2 });

  var vt = VibeTourWorld.connect({
    onInit: function (init) { manifest = init.manifest; prefs = init.prefs; mode = init.mode; },
    onState: function (st) {
      state = st;
      theme = THEMES[st.variantId] || THEMES.vegetables;
      if (worldKey !== st.worldKey) {
        worldKey = st.worldKey;
        seedRand = (st.seed || 1) % 2147483646 + 1;
        growth = st.progress * BEDS * PLANTS_PER_BED;
        harvest = st.behavior === 'arrived' ? 1 : 0;
        pests = [];
      }
    },
    onSnapshot: function (snap) { snapshot = snap; },
    onPrefs: function (p) { prefs = p; resize(); },
    onMode: function (m) { mode = m; if (m === 'work') pause(); else resume(); },
    onStart: function () { running = true; resize(); resume(); },
    onStop: function () { running = false; pause(); },
    onCapture: function () { return canvas; },
  });

  function cruiseSpeed() { return manifest && manifest.cruiseSpeed ? manifest.cruiseSpeed : 12; }
  function pause() { cancelAnimationFrame(raf); raf = 0; }
  function resume() {
    if (!running || raf || document.hidden || mode === 'work') return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) pause(); else resume(); });
  window.addEventListener('resize', resize);
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1) * (prefs.lowGpu ? 0.75 : 1);
    canvas.width = Math.max(1, Math.round(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.round(window.innerHeight * dpr));
  }

  function frame(now) {
    raf = 0;
    if (!running) return;
    var dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now;
    tick(dt);
    draw();
    fpsFrames++;
    if (now - fpsAt > 1000) {
      fps = Math.round((fpsFrames * 1000) / (now - fpsAt));
      fpsFrames = 0;
      fpsAt = now;
      vt.sendStats({ fps: fps, pixelRatio: window.devicePixelRatio || 1, speed: v * cruiseSpeed() });
    }
    if (prefs.fps === 30) setTimeout(function () { raf = requestAnimationFrame(frame); }, 16);
    else raf = requestAnimationFrame(frame);
  }

  function bedX(i) { return BED_X0 + i * (BED_W + BED_GAP); }

  function tick(dt) {
    var st = state;
    var snap = snapshot;
    time += dt;
    var stopped = snap ? snap.motion.stopped : st ? ['scenic-stop', 'pull-over', 'arrived', 'parked'].indexOf(st.behavior) >= 0 : true;
    var want = stopped || !st ? 0 : Math.max(0.2, st.targetSpeed);
    v += Math.max(-2 * dt, Math.min(0.8 * dt, want - v));
    if (v < 0.01 && want === 0) v = 0;
    sway = v;

    var a = snap ? snap.activity : null;
    var problems = !!a && (a.warning || a.errorIntensity > 0.3);
    var verifying = !!a && a.state === 'VERIFYING';
    var workers = a ? Math.min(3, (a.agentsWorking > 0 ? a.agentsWorking : 0) + (a.agentActivity > 0.15 ? 1 : 0)) : 0;

    // Growth follows the journey, and only while the car moves.
    if (st && !stopped) growth = Math.max(growth, Math.min(BEDS * PLANTS_PER_BED, st.progress * BEDS * PLANTS_PER_BED));

    // Gardeners: one per agent at work, each at the bed that is growing now.
    while (gardeners.length < workers) gardeners.push({ x: GATE_X - 60, targetX: 0, bed: 0, kneel: 0 });
    while (gardeners.length > workers) gardeners.pop();
    var activeBed = Math.min(BEDS - 1, Math.floor(growth / PLANTS_PER_BED));
    gardeners.forEach(function (g, i) {
      g.bed = Math.max(0, activeBed - i);
      g.targetX = bedX(g.bed) + BED_W / 2 + (i % 2 ? 40 : -40);
      var dx = g.targetX - g.x;
      if (Math.abs(dx) > 2 && !stopped) { g.x += Math.sign(dx) * Math.min(Math.abs(dx), 140 * dt); g.kneel = Math.max(0, g.kneel - 2 * dt); }
      else g.kneel = Math.min(1, g.kneel + (stopped ? -1 : 1.5) * dt);
    });

    // Watering: tool calls, from the kneeling gardeners.
    if (a && a.toolCalls > 0 && gardeners.length && !stopped && Math.random() < Math.min(0.6, a.toolCalls / 30 + 0.1)) {
      var g0 = gardeners[Math.floor(Math.random() * gardeners.length)];
      if (g0.kneel > 0.5) drops.push({ x: g0.x + 26, y: BED_Y - 30, vx: 30 + Math.random() * 40, vy: -40, life: 0.8 });
    }
    drops.forEach(function (d) { d.x += d.vx * dt; d.y += d.vy * dt; d.vy += 420 * dt; d.life -= dt; });
    drops = drops.filter(function (d) { return d.life > 0 && d.y < BED_Y + 40; });

    // A shower while tests run.
    rain += ((verifying ? 1 : 0) - rain) * Math.min(1, dt * 1.2);
    cloudX = verifying || rain > 0.05 ? cloudX + (60 + 40 * v) * dt : -400;
    if (cloudX > W + 400) cloudX = -400;

    // Pests while problems are open, on the plants that exist.
    var wantPests = problems ? Math.min(4, 1 + Math.round((a.errorIntensity || 0) * 3)) : 0;
    while (pests.length < wantPests && growth > 0) {
      var p = Math.floor(Math.random() * Math.min(BEDS * PLANTS_PER_BED, Math.ceil(growth)));
      pests.push({ bed: Math.floor(p / PLANTS_PER_BED), plant: p % PLANTS_PER_BED, wing: Math.random() * 6, fly: 0 });
    }
    pests.forEach(function (p) { if (pests.indexOf(p) >= wantPests) p.fly += dt * 1.4; });
    pests = pests.filter(function (p) { return p.fly < 1; });

    // Harvest on arrival; back to seedlings on a refuel.
    if (st && st.behavior === 'arrived') harvest = Math.min(1, harvest + 0.2 * dt);
    else if (st && st.progress < 0.05) { harvest = Math.max(0, harvest - 0.5 * dt); if (harvest === 0 && growth > st.progress * BEDS * PLANTS_PER_BED + 1) growth = st.progress * BEDS * PLANTS_PER_BED; }

    butterflies.forEach(function (b) { b.t += dt * (0.6 + v * 0.6); b.x += Math.sin(b.t) * 40 * dt + v * 10 * dt; b.y += Math.cos(b.t * 1.7) * 30 * dt; if (b.x > W + 40) b.x = -40; });

    lamp = a && a.state === 'BLOCKED' ? 2 : a && a.state === 'WAITING_FOR_USER' ? 1 : 0;
  }

  function draw() {
    var st = state;
    if (!ctx || !st) return;
    var cw = canvas.width;
    var ch = canvas.height;
    var scale = Math.max(cw / W, ch / H);
    ctx.setTransform(scale, 0, 0, scale, (cw - W * scale) / 2, (ch - H * scale) / 2);
    var tod = st.timeOfDay;
    var night = tod === 'night' || tod === 'dusk';
    var sky = SKY[tod] || SKY.day;

    // Sky, far hills, wall, lawn.
    var g = ctx.createLinearGradient(0, -H, 0, 380);
    g.addColorStop(0, sky[0]);
    g.addColorStop(1, sky[1]);
    ctx.fillStyle = g;
    ctx.fillRect(-W, -H, W * 3, H + 380);
    if (rain > 0.02 || cloudX > -300) cloud(cloudX, 120, 1 + rain * 0.4, night);
    ctx.fillStyle = night ? '#1e2e22' : '#6d9a55';
    ctx.beginPath();
    ctx.moveTo(-W, 380);
    for (var hx = -W; hx <= W * 2; hx += 100) ctx.lineTo(hx, 330 + Math.sin(hx / 260) * 30);
    ctx.lineTo(W * 2, 400);
    ctx.closePath();
    ctx.fill();
    // Garden wall with a gate on the right.
    ctx.fillStyle = night ? '#4a3a30' : '#a08870';
    ctx.fillRect(-W, 300, W * 3, 110);
    ctx.fillStyle = night ? '#3b2d25' : '#8a7460';
    for (var bx = -W; bx < W * 2; bx += 70) for (var by = 300; by < 410; by += 28) ctx.fillRect(bx + ((by / 28) % 2 ? 35 : 0), by, 64, 22);
    ctx.fillStyle = '#2b2b2b';
    ctx.fillRect(GATE_X - 60, 300, 120, 110);
    ctx.fillStyle = night ? '#54432f' : '#9c7a4b';
    for (var gi = 0; gi < 5; gi++) ctx.fillRect(GATE_X - 52 + gi * 24, 304, 10, 104);
    // Lawn.
    ctx.fillStyle = night ? '#1f3324' : '#5a7a3a';
    ctx.fillRect(-W, 410, W * 3, H);
    ctx.fillStyle = night ? '#24392a' : '#648845';
    for (var lx = -W; lx < W * 2; lx += 120) ctx.fillRect(lx, 700, 60, 8);

    // Lamp by the gate.
    var lampOn = lamp && Math.sin(time * 6) > 0;
    ctx.fillStyle = '#2b2f36';
    ctx.fillRect(GATE_X + 90, 180, 8, 240);
    ctx.fillRect(GATE_X + 78, 170, 32, 14);
    ctx.fillStyle = lamp === 2 ? (lampOn ? '#ff4d4d' : '#5a1d1d') : lamp === 1 ? (lampOn ? '#ffbf47' : '#5f4a1c') : night ? '#ffe9b3' : '#3a4150';
    ctx.beginPath();
    ctx.arc(GATE_X + 94, 160, 12, 0, Math.PI * 2);
    ctx.fill();
    if (lampOn || (night && !lamp)) {
      var lg = ctx.createRadialGradient(GATE_X + 94, 160, 8, GATE_X + 94, 160, 220);
      lg.addColorStop(0, lamp === 2 ? 'rgba(255,77,77,0.35)' : lamp === 1 ? 'rgba(255,191,71,0.35)' : 'rgba(255,233,179,0.25)');
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = lg;
      ctx.fillRect(GATE_X - 130, -60, 450, 450);
    }

    // Beds and plants.
    for (var b = 0; b < BEDS; b++) {
      var x = bedX(b);
      ctx.fillStyle = night ? '#5a4634' : '#8a6a45';
      ctx.fillRect(x - 8, BED_Y - 8, BED_W + 16, BED_H + 16);
      ctx.fillStyle = theme.soil;
      ctx.fillRect(x, BED_Y, BED_W, BED_H);
      for (var p = 0; p < PLANTS_PER_BED; p++) {
        var stage = Math.max(0, Math.min(1, growth - (b * PLANTS_PER_BED + p)));
        if (stage <= 0) continue;
        plant(x + 24 + p * ((BED_W - 48) / (PLANTS_PER_BED - 1)), BED_Y + BED_H - 18, stage, b * 7 + p);
      }
    }
    pests.forEach(function (p) {
      var px = bedX(p.bed) + 24 + p.plant * ((BED_W - 48) / (PLANTS_PER_BED - 1)) + 8;
      var py = BED_Y + BED_H - 70 - p.fly * 260;
      ctx.fillStyle = 'rgba(40, 30, 20, ' + (1 - p.fly) + ')';
      ctx.beginPath();
      ctx.ellipse(px, py, 5, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(px - 7 + Math.sin(time * 30 + p.wing) * 2, py - 3, 4, 2);
      ctx.fillRect(px + 3 - Math.sin(time * 30 + p.wing) * 2, py - 3, 4, 2);
    });

    // Gardeners.
    gardeners.forEach(function (gd, i) { gardener(gd.x, BED_Y + BED_H + 10, gd.kneel, i); });

    // Water drops.
    ctx.fillStyle = 'rgba(120, 190, 255, 0.9)';
    drops.forEach(function (d) { ctx.fillRect(d.x, d.y, 3, 5); });

    // Harvest: baskets by the gate and the cart.
    for (var k = 0; k < 4; k++) basket(GATE_X - 240 + k * 50, 690, Math.max(0, Math.min(1, harvest * 4 - k)));
    cart(GATE_X - 90 + harvest * 420, 640, harvest);

    // Butterflies by day; fireflies by night.
    butterflies.forEach(function (bf) {
      ctx.fillStyle = night ? 'rgba(255, 240, 160, ' + (0.5 + 0.5 * Math.sin(bf.t * 3)) + ')' : theme.bloom;
      var wing = Math.abs(Math.sin(bf.t * 9)) * 8 + 2;
      if (night) { ctx.beginPath(); ctx.arc(bf.x, bf.y, 3, 0, Math.PI * 2); ctx.fill(); return; }
      ctx.beginPath();
      ctx.ellipse(bf.x - wing / 2, bf.y, wing / 2, 5, 0, 0, Math.PI * 2);
      ctx.ellipse(bf.x + wing / 2, bf.y, wing / 2, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    });

    // Rain.
    if (rain > 0.02) {
      ctx.strokeStyle = 'rgba(170, 200, 240, ' + 0.5 * rain + ')';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (var r = 0; r < 90 * rain; r++) {
        var rx = ((r * 173 + time * 240) % (W + 200)) - 100;
        var ry = (r * 97 + time * 700) % 900;
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 6, ry + 22);
      }
      ctx.stroke();
    }

    // Shade for the time of day.
    if (night) { ctx.fillStyle = 'rgba(8, 10, 22, 0.3)'; ctx.fillRect(-W, -H, W * 3, H * 3); }
    else if (tod === 'golden' || tod === 'sunset') { ctx.fillStyle = 'rgba(255, 150, 70, 0.1)'; ctx.fillRect(-W, -H, W * 3, H * 3); }
  }

  function plant(x, y, stage, seed) {
    var lean = Math.sin(time * 1.6 + seed) * 6 * (0.3 + sway);
    var h = 10 + stage * 70;
    ctx.strokeStyle = theme.leafDark;
    ctx.lineWidth = 3 + stage * 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + lean * 0.5, y - h * 0.6, x + lean, y - h);
    ctx.stroke();
    ctx.fillStyle = theme.leaf;
    var leaves = 1 + Math.floor(stage * 4);
    for (var i = 0; i < leaves; i++) {
      var t = (i + 1) / (leaves + 1);
      var ly = y - h * t;
      var lx = x + lean * t;
      var side = i % 2 ? 1 : -1;
      ctx.beginPath();
      ctx.ellipse(lx + side * 9, ly, 11, 5, side * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    if (stage > 0.6) {
      ctx.fillStyle = theme.bloom;
      ctx.beginPath();
      ctx.arc(x + lean, y - h, 4 + (stage - 0.6) * 10, 0, Math.PI * 2);
      ctx.fill();
    }
    if (stage > 0.85 || harvest > 0) {
      ctx.fillStyle = theme.fruit;
      ctx.beginPath();
      ctx.arc(x + lean - 8, y - h * 0.55, 6, 0, Math.PI * 2);
      ctx.arc(x + lean + 7, y - h * 0.4, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function gardener(x, y, kneel, i) {
    var bob = Math.sin(time * 5 + i) * 3 * kneel;
    var top = y - 70 + kneel * 24 + bob;
    ctx.fillStyle = ['#3d6ea5', '#a5533d', '#5d8a4a'][i % 3];
    ctx.fillRect(x - 12, top, 24, 36);
    ctx.fillStyle = '#2f3139';
    ctx.fillRect(x - 12, top + 36, 10, kneel > 0.5 ? 10 : 30);
    ctx.fillRect(x + 2, top + 36, 10, 30);
    ctx.fillStyle = '#e8c9a6';
    ctx.beginPath();
    ctx.arc(x, top - 10, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d9c27a';
    ctx.fillRect(x - 15, top - 22, 30, 6);
    ctx.fillRect(x - 9, top - 30, 18, 9);
    ctx.strokeStyle = '#e8c9a6';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x + 10, top + 8);
    ctx.lineTo(x + 24 + kneel * 6, top + 22 + kneel * 10);
    ctx.stroke();
  }

  function basket(x, y, fill) {
    ctx.fillStyle = '#9c7a4b';
    ctx.fillRect(x, y, 36, 26);
    ctx.fillStyle = '#7a5c36';
    ctx.fillRect(x, y, 36, 4);
    if (fill > 0) {
      ctx.fillStyle = theme.fruit;
      for (var i = 0; i < Math.round(fill * 5); i++) { ctx.beginPath(); ctx.arc(x + 6 + i * 6, y - 2, 4, 0, Math.PI * 2); ctx.fill(); }
    }
  }

  function cart(x, y, fill) {
    ctx.fillStyle = '#7a5c36';
    ctx.fillRect(x, y, 110, 50);
    ctx.fillStyle = '#4b4f58';
    ctx.fillRect(x + 6, y + 6, 98, 38);
    if (fill > 0) { ctx.fillStyle = theme.fruit; ctx.fillRect(x + 6, y + 6 + 38 * (1 - Math.min(1, fill)), 98, 38 * Math.min(1, fill)); }
    ctx.fillStyle = '#111';
    [x + 22, x + 88].forEach(function (wx) { ctx.beginPath(); ctx.arc(wx, y + 54, 13, 0, Math.PI * 2); ctx.fill(); });
    ctx.fillStyle = '#7a5c36';
    ctx.fillRect(x + 110, y + 20, 40, 6);
  }

  function cloud(x, y, size, night) {
    ctx.fillStyle = night ? 'rgba(60, 70, 90, 0.9)' : 'rgba(225, 232, 240, 0.95)';
    [[0, 0, 70], [60, -20, 60], [120, 0, 70], [60, 20, 50]].forEach(function (c) { ctx.beginPath(); ctx.arc(x + c[0] * size, y + c[1] * size, c[2] * size, 0, Math.PI * 2); ctx.fill(); });
  }
})();
