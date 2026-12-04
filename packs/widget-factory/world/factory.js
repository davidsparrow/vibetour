// The Widget Factory: a world that is not a tour. Raw stock comes off a truck at the receiving
// dock, rides a belt through the press, the assembly arms, the paint booth, inspection and
// packing, and ships out of the other end. The line keeps time with the session: the belt runs
// at the journey's speed and halts when the car would stop; the arms work when agents work;
// sparks fly with tool calls; the scanner sweeps while tests run; a bad part drops into the
// reject chute while problems are open; the truck fills with the journey's progress and pulls
// out on arrival. A wall lamp is the only attention cue: amber when someone is waiting for you,
// red when blocked. No words anywhere: the display's HUD says what is going on.
//
// A world pack page: it runs in a sandboxed frame inside a VibeTour display and hears the
// session through VibeTourWorld (vibetour-world.js). Themes come from the pack's variants: the
// same line can make nuts and bolts or skateboards.
(function () {
  'use strict';
  var W = 1600;
  var H = 900;
  var BELT_Y = 560;
  var BELT_X0 = 270;
  var BELT_X1 = 1330;
  var FLOOR_Y = 640;
  var SPAWN_EVERY = 150;
  var BATCH = 24;
  var STATIONS = [
    { x: 480, stage: 1 },
    { x: 700, stage: 2 },
    { x: 900, stage: 3 },
    { x: 1080, stage: 3 },
    { x: 1230, stage: 4 },
  ];
  var WINDOW_SKY = {
    dawn: ['#8fa0cf', '#f4c39c'],
    morning: ['#9cc4ee', '#e8eef6'],
    day: ['#86b5ec', '#dbe7f3'],
    golden: ['#8e9ccc', '#ffc27a'],
    sunset: ['#6d6fa8', '#ff9a6a'],
    dusk: ['#39406e', '#a98fb5'],
    night: ['#0d1330', '#1d2750'],
  };

  var canvas = document.getElementById('line');
  var ctx = canvas.getContext('2d');
  var manifest = null;
  var prefs = { lowGpu: false, fps: 60 };
  var mode = 'tour';
  var state = null;
  var snapshot = null;
  var theme = 'nuts-bolts';

  var items = [];
  var travelled = 0;
  var sinceSpawn = 0;
  var v = 0;
  var time = 0;
  var press = 0;
  var pressHit = 0;
  var scan = 0;
  var sparks = [];
  var loaded = 0;
  var truckOut = 0;
  var lamp = 0;

  var running = false;
  var raf = 0;
  var last = 0;
  var fps = 0;
  var fpsFrames = 0;
  var fpsAt = 0;

  // A few parts already on the line, so the first frame isn't an empty belt.
  for (var i = 0; i < 7; i++) items.push({ x: BELT_X0 + i * SPAWN_EVERY, stage: 0, bad: false, fallY: 0, lift: 0 });
  items.forEach(function (it) {
    it.stage = STATIONS.filter(function (s) { return s.x < it.x; }).reduce(function (m, s) { return Math.max(m, s.stage); }, 0);
  });

  var vt = VibeTourWorld.connect({
    onInit: function (init) {
      manifest = init.manifest;
      prefs = init.prefs;
      mode = init.mode;
    },
    onState: function (st) {
      var prev = state;
      state = st;
      theme = st.variantId === 'skateboards' ? 'skateboards' : 'nuts-bolts';
      if (!prev || prev.worldKey !== st.worldKey) {
        loaded = Math.round(st.progress * BATCH);
        truckOut = 0;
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
  function accentColor() { return manifest && manifest.palette && manifest.palette.accents && manifest.palette.accents[0] ? manifest.palette.accents[0] : '#ff8a4c'; }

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

  function armsActive(a) {
    return a ? Math.min(3, (a.agentsWorking > 0 ? a.agentsWorking : 0) + (a.agentActivity > 0.15 ? 1 : 0)) : 0;
  }

  function tick(dt) {
    var st = state;
    var snap = snapshot;
    time += dt;
    var stopped = snap ? snap.motion.stopped : st ? ['scenic-stop', 'pull-over', 'arrived', 'parked'].indexOf(st.behavior) >= 0 : true;
    var want = stopped || !st ? 0 : Math.max(0.2, st.targetSpeed);
    v += Math.max(-2 * dt, Math.min(0.8 * dt, want - v));
    if (v < 0.01 && want === 0) v = 0;
    var px = v * 110 * dt;
    travelled += px;
    sinceSpawn += px;

    var a = snap ? snap.activity : null;
    var problems = !!a && (a.warning || a.errorIntensity > 0.3);
    var verifying = a && a.state === 'VERIFYING';
    var arms = armsActive(a);

    // Parts ride the belt and change at each station.
    if (sinceSpawn >= SPAWN_EVERY && v > 0) {
      sinceSpawn = 0;
      items.push({ x: BELT_X0 - 20, stage: 0, bad: false, fallY: 0, lift: 0 });
    }
    items.forEach(function (it) {
      if (it.fallY > 0) { it.fallY += 260 * dt; return; }
      if (it.lift > 0) { it.lift = Math.min(1, it.lift + 1.4 * dt); return; }
      var before = it.x;
      it.x += px;
      STATIONS.forEach(function (s) {
        if (before < s.x && it.x >= s.x) {
          if (s.x === 480) pressHit = 1;
          if (s.x === 1080) {
            if (problems && !it.bad) it.bad = true;
            if (it.bad) it.fallY = 1;
          } else if (!it.bad) it.stage = Math.max(it.stage, s.stage);
        }
      });
      if (it.x >= BELT_X1) {
        it.lift = 0.01;
        loaded = Math.min(BATCH, loaded + 1);
      }
    });
    items = items.filter(function (it) { return it.fallY < 400 && it.lift < 1; });

    // Machines.
    pressHit = Math.max(0, pressHit - 2.2 * dt);
    press = v > 0 ? (press + dt * 2.4) % 1 : press;
    scan = verifying ? (scan + dt * 0.9) % 1 : 0;
    if (a && a.toolCalls > 0 && arms > 0 && Math.random() < Math.min(0.5, a.toolCalls / 40 + 0.08)) {
      sparks.push({ x: 700 + (Math.random() - 0.5) * 60, y: BELT_Y - 30, vx: (Math.random() - 0.5) * 160, vy: -120 - Math.random() * 120, life: 0.5 + Math.random() * 0.3 });
    }
    sparks.forEach(function (sp) { sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.vy += 500 * dt; sp.life -= dt; });
    sparks = sparks.filter(function (sp) { return sp.life > 0; });

    // The truck fills with the journey and leaves on arrival.
    if (st) loaded = Math.max(loaded, Math.round(st.progress * BATCH));
    if (st && st.behavior === 'arrived') truckOut = Math.min(1, truckOut + 0.25 * dt);
    else if (st && st.progress < 0.05) truckOut = Math.max(0, truckOut - 0.5 * dt);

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
    var a = snapshot ? snapshot.activity : null;
    var arms = armsActive(a);
    var accent = accentColor();

    // Walls, windows, floor.
    ctx.fillStyle = night ? '#1b1f2a' : '#2f3542';
    ctx.fillRect(-W, -H, W * 3, H * 3);
    var sky = WINDOW_SKY[tod] || WINDOW_SKY.day;
    for (var i = 0; i < 6; i++) {
      var x = 120 + i * 230;
      var g = ctx.createLinearGradient(0, 90, 0, 330);
      g.addColorStop(0, sky[0]);
      g.addColorStop(1, sky[1]);
      ctx.fillStyle = g;
      ctx.fillRect(x, 90, 150, 240);
      ctx.strokeStyle = night ? '#0e1119' : '#1d222c';
      ctx.lineWidth = 6;
      ctx.strokeRect(x, 90, 150, 240);
      ctx.beginPath();
      ctx.moveTo(x + 75, 90);
      ctx.lineTo(x + 75, 330);
      ctx.moveTo(x, 210);
      ctx.lineTo(x + 150, 210);
      ctx.stroke();
    }
    if (night) {
      for (var k = 0; k < 5; k++) {
        var lx = 260 + k * 270;
        var lg = ctx.createRadialGradient(lx, 40, 10, lx, 40, 420);
        lg.addColorStop(0, 'rgba(255,236,190,0.35)');
        lg.addColorStop(1, 'rgba(255,236,190,0)');
        ctx.fillStyle = lg;
        ctx.fillRect(lx - 420, 0, 840, 700);
      }
    }
    ctx.fillStyle = night ? '#242833' : '#3b414d';
    ctx.fillRect(-W, FLOOR_Y, W * 3, H);
    ctx.fillStyle = 'rgba(255,220,0,0.35)';
    for (var fx = -W; fx < W * 2; fx += 90) ctx.fillRect(fx, FLOOR_Y + 40, 50, 6);

    // Attention lamp on the wall.
    var lampOn = lamp && Math.sin(time * 6) > 0;
    ctx.fillStyle = '#20242d';
    ctx.fillRect(1500, 120, 40, 60);
    ctx.fillStyle = lamp === 2 ? (lampOn ? '#ff4d4d' : '#5a1d1d') : lamp === 1 ? (lampOn ? '#ffbf47' : '#5f4a1c') : a && a.state === 'COMPLETE' ? '#6fe0a2' : '#2b3340';
    ctx.beginPath();
    ctx.arc(1520, 150, 16, 0, Math.PI * 2);
    ctx.fill();
    if (lampOn) {
      var glow = ctx.createRadialGradient(1520, 150, 10, 1520, 150, 160);
      glow.addColorStop(0, lamp === 2 ? 'rgba(255,77,77,0.35)' : 'rgba(255,191,71,0.35)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(1360, 0, 320, 320);
    }

    // Trucks.
    truck(40, true, 1);
    truck(1350 + truckOut * 520, false, loaded / BATCH);

    // Belt and rollers.
    ctx.fillStyle = '#171a21';
    ctx.fillRect(BELT_X0, BELT_Y, BELT_X1 - BELT_X0, 26);
    ctx.fillStyle = '#4a5160';
    var roll = (travelled * 0.9) % 60;
    for (var rx = BELT_X0 + 10 - roll; rx < BELT_X1; rx += 60) {
      ctx.beginPath();
      ctx.arc(rx, BELT_Y + 13, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#2a2f3a';
    for (var lx2 = BELT_X0; lx2 < BELT_X1; lx2 += 180) ctx.fillRect(lx2 + 20, BELT_Y + 26, 14, FLOOR_Y - BELT_Y - 26);

    // Stations.
    pressMachine(480, accent);
    armsDraw(700, arms, accent);
    paintBooth(900, accent, v > 0);
    scanner(1080, scan > 0 ? scan : -1);
    packer(1230);
    ctx.fillStyle = '#1b1e26';
    ctx.fillRect(1100, BELT_Y + 30, 60, FLOOR_Y - BELT_Y - 30);
    ctx.fillStyle = '#7a2a2a';
    ctx.fillRect(1104, BELT_Y + 34, 52, 8);

    // Parts.
    items.forEach(function (it) {
      var y = it.fallY > 0 ? BELT_Y - 14 + it.fallY : BELT_Y - 14 - it.lift * 90;
      var x = it.lift > 0 ? it.x + it.lift * 60 : it.fallY > 0 ? 1130 : it.x;
      part(x, y, it, accent);
    });

    // Sparks.
    sparks.forEach(function (sp) {
      ctx.fillStyle = 'rgba(255, ' + (180 + Math.round(60 * sp.life)) + ', 90, ' + Math.min(1, sp.life * 2) + ')';
      ctx.fillRect(sp.x, sp.y, 3, 3);
    });

    // Shade for the time of day over everything but the windows.
    if (night) {
      ctx.fillStyle = 'rgba(8, 10, 22, 0.28)';
      ctx.fillRect(-W, -H, W * 3, H * 3);
    } else if (tod === 'golden' || tod === 'sunset') {
      ctx.fillStyle = 'rgba(255, 150, 70, 0.08)';
      ctx.fillRect(-W, -H, W * 3, H * 3);
    }
  }

  function truck(x, receiving, fill) {
    var y = FLOOR_Y - 150;
    ctx.fillStyle = '#d9d4c7';
    ctx.fillRect(x, y, 180, 110);
    ctx.fillStyle = receiving ? '#2f6ea5' : '#7c4a1c';
    if (receiving) ctx.fillRect(x + 180, y + 30, 50, 80);
    else ctx.fillRect(x - 50, y + 30, 50, 80);
    ctx.fillStyle = '#4b4f58';
    ctx.fillRect(x + 8, y + 8, 164, 94);
    ctx.fillStyle = receiving ? '#9c7a4b' : '#c99a5b';
    var level = Math.max(0, Math.min(1, fill));
    ctx.fillRect(x + 8, y + 8 + 94 * (1 - level), 164, 94 * level);
    ctx.fillStyle = '#111';
    (receiving ? [x + 30, x + 140, x + 205] : [x - 25, x + 40, x + 150]).forEach(function (wx) {
      ctx.beginPath();
      ctx.arc(wx, y + 112, 14, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function pressMachine(x, accent) {
    var drop = pressHit > 0 ? 1 - Math.abs(pressHit * 2 - 1) : Math.max(0, Math.sin(press * Math.PI * 2)) * 0.25;
    ctx.fillStyle = '#505868';
    ctx.fillRect(x - 60, BELT_Y - 240, 120, 40);
    ctx.fillRect(x - 70, BELT_Y - 200, 16, 200);
    ctx.fillRect(x + 54, BELT_Y - 200, 16, 200);
    ctx.fillStyle = '#6b7384';
    ctx.fillRect(x - 14, BELT_Y - 200, 28, 60 + drop * 90);
    ctx.fillStyle = accent;
    ctx.fillRect(x - 40, BELT_Y - 140 + drop * 90, 80, 18);
  }

  function armsDraw(x, active, accent) {
    for (var i = 0; i < 3; i++) {
      var ax = x - 70 + i * 70;
      var on = i < active;
      var swing = on ? Math.sin(time * 3 + i * 1.3) * 0.5 : -0.2;
      ctx.strokeStyle = on ? '#9aa5b8' : '#4b5261';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ax, BELT_Y - 190);
      var mx = ax + Math.cos(swing + 1.2) * 70;
      var my = BELT_Y - 190 + Math.sin(swing + 1.2) * 70;
      ctx.lineTo(mx, my);
      ctx.lineTo(mx + Math.cos(swing - 0.6) * 60, my + Math.sin(swing - 0.6) * 60 + 20);
      ctx.stroke();
      ctx.fillStyle = on ? accent : '#3a4150';
      ctx.beginPath();
      ctx.arc(ax, BELT_Y - 190, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#3a4150';
    ctx.fillRect(x - 110, BELT_Y - 230, 220, 30);
  }

  function paintBooth(x, accent, on) {
    ctx.fillStyle = 'rgba(70, 80, 100, 0.55)';
    ctx.fillRect(x - 70, BELT_Y - 200, 140, 200);
    ctx.strokeStyle = '#8a93a6';
    ctx.lineWidth = 4;
    ctx.strokeRect(x - 70, BELT_Y - 200, 140, 200);
    if (on) {
      ctx.fillStyle = accent;
      for (var i = 0; i < 8; i++) {
        var t = (time * 2 + i * 0.37) % 1;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(x - 30 + i * 8, BELT_Y - 160 + t * 120, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  function scanner(x, phase) {
    ctx.fillStyle = '#505868';
    ctx.fillRect(x - 50, BELT_Y - 210, 100, 24);
    ctx.fillRect(x - 6, BELT_Y - 186, 12, 40);
    ctx.fillStyle = phase >= 0 ? '#7ed5a9' : '#2d3542';
    ctx.fillRect(x - 24, BELT_Y - 146, 48, 10);
    if (phase >= 0) {
      var sx = x - 60 + phase * 120;
      ctx.strokeStyle = 'rgba(126, 213, 169, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, BELT_Y - 140);
      ctx.lineTo(sx, BELT_Y);
      ctx.stroke();
    }
  }

  function packer(x) {
    ctx.fillStyle = '#505868';
    ctx.fillRect(x - 60, BELT_Y - 220, 120, 30);
    ctx.fillRect(x - 70, BELT_Y - 190, 14, 190);
    ctx.fillRect(x + 56, BELT_Y - 190, 14, 190);
    var t = (time * 1.5) % 1;
    ctx.fillStyle = '#c99a5b';
    ctx.fillRect(x - 30, BELT_Y - 190 + (v > 0 ? Math.abs(Math.sin(t * Math.PI)) * 40 : 0), 60, 24);
  }

  function part(x, y, it, accent) {
    if (it.stage >= 4) {
      ctx.fillStyle = '#c99a5b';
      ctx.fillRect(x - 22, y - 22, 44, 36);
      ctx.fillStyle = '#9c7a4b';
      ctx.fillRect(x - 22, y - 8, 44, 4);
      return;
    }
    var color = it.bad ? '#8a3b3b' : it.stage >= 3 ? accent : it.stage >= 1 ? '#aeb6c6' : '#7d8596';
    if (theme === 'skateboards') {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y - 6, 34, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      if (it.stage >= 2) {
        ctx.fillStyle = '#222';
        [x - 20, x + 20].forEach(function (wx) {
          ctx.beginPath();
          ctx.arc(wx, y + 6, 5, 0, Math.PI * 2);
          ctx.fill();
        });
      }
      return;
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    for (var i = 0; i < 6; i++) {
      var ang = (i / 6) * Math.PI * 2;
      var px = x + Math.cos(ang) * 18;
      var py = y - 4 + Math.sin(ang) * 18;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    if (it.stage >= 1) {
      ctx.fillStyle = '#2a2f3a';
      ctx.beginPath();
      ctx.arc(x, y - 4, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    if (it.stage >= 2) {
      ctx.fillStyle = color;
      ctx.fillRect(x - 4, y - 34, 8, 30);
      ctx.fillRect(x - 10, y - 38, 20, 8);
    }
  }
})();
