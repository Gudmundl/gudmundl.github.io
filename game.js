// K2 200 m, first person from the back seat. Your crewmate sets the rhythm;
// match each of their strokes, on the same side, at the same moment.

(() => {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const statusEl = document.getElementById('game-status');
  const startBtn = document.getElementById('game-start');
  const padBtns = [...document.querySelectorAll('[data-stroke]')];
  const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

  const DIST = 200;
  // One mode: your crewmate starts at a relaxed 60 strokes a minute and lifts the
  // rate toward a full sprint at 180 while you stay in sync.
  const MODE = { spm: 60, max: 180, rival: 45, guide: true };

  // Timing windows (seconds from your crewmate's catch).
  const PERFECT = 0.07;
  const GOOD = 0.14;
  const WINDOW = 0.26;

  // Your crewmate lifts the stroke rate (strokes per minute) while you're in sync
  // and drops it when you're not. Each stroke adds the same push, so rate = speed.
  const RATE = { perfect: 2, good: 1, off: -2, miss: -3 };

  // World, in metres. The camera is your eyes; +z is straight ahead.
  const EYE = 1.0;       // eye height above the water
  const DECK = 0.12;     // deck height above the water
  const CREW_Z = 2.1;    // your crewmate's back
  const BOW = 5.4;       // bow tip
  const LANE = 9;        // lane width
  const RIVAL_X = -LANE; // the rival boat's lane, to your left
  const DRAG = 0.9;
  const START_DELAY = 0.35;
  const ARM = 0.62;      // paddle angle (radians) at full depth during the pull

  // Crewmate body and paddle, in metres.
  const SHOULDER = 0.6;  // shoulders above the seat
  const HANDS = 0.14;    // hands below the shoulders
  const SHAFT = 1.05;    // half the shaft length
  const BLADE_OFF = 0.16;
  const BLADE_LEN = 0.24;
  const TIP = SHAFT + BLADE_OFF + BLADE_LEN;
  const BLADE_Z = CREW_Z + 0.25; // the blades reach in a little ahead of the body

  // The paddle angle at which the blade tip touches the water. The catch, which
  // is what you time your press to, happens exactly at this angle.
  const WATER_A = Math.asin(
    ((EYE * CREW_Z) / BLADE_Z - (EYE - DECK - SHOULDER + HANDS)) / TIP
  );

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };

  let state = 'idle'; // idle | countdown | race | done
  let W = 0, H = 0, F = 400, cx = 0, horizon = 0;
  let t = 0, countdown = 0, frameT = 0, last = 0, doneAt = 0;
  let running = false, inView = false;
  let boat, crew, me, stats, result;
  const fb = { text: '', t: 0, kind: 'good' };
  const rateFx = { dir: 0, t: 0 }; // flashes ▲/▼ next to the rate when it changes
  const splashes = [];
  const marks = Array.from({ length: 170 }, () => ({ x: (Math.random() - 0.5) * 34, z: Math.random() * 60 }));

  const cfg = () => MODE;
  const fmt = (s) => s.toFixed(2) + ' s';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
  const BEST_KEY = 'k2-best-climb';
  const best = () => parseFloat(store.get(BEST_KEY)) || null;

  // Speed one stroke adds. Simulated so that perfect sync (reaching 180 spm about
  // 150 m in) beats the rival by ~14 %, two-thirds perfect still wins, and only
  // ever hitting "good" (which tops out around 150 spm) loses.
  function impulse() {
    const L = cfg();
    const T = 60 / L.spm;
    const v = DIST / (L.rival * 0.86 - 1.5);
    return ((v * T * DRAG) / 2) * 0.5;
  }

  function reset() {
    t = 0;
    boat = { x: 0, v: 0, wobble: 0 };
    crew = { catches: [], next: START_DELAY, side: 'L', n: 0, rate: cfg().spm, peak: cfg().spm };
    rateFx.t = 0;
    me = { a: 0, target: 0 };
    stats = { perfect: 0, good: 0, off: 0, miss: 0, combo: 0, bestCombo: 0 };
    result = null;
    fb.t = 0;
    splashes.length = 0;
  }

  function rivalPos(time) {
    const T = cfg().rival;
    const tau = 1.4;
    const vmax = DIST / (T - tau * (1 - Math.exp(-T / tau)));
    return vmax * (time - tau * (1 - Math.exp(-time / tau)));
  }

  function setStatus(text) { statusEl.textContent = text; }

  function showIntro() {
    if (state === 'race' || state === 'countdown') return;
    reset();
    state = 'idle';
    const b = best();
    setStatus(b ? `Your best: ${fmt(b)}.` : '');
    render();
  }

  function start() {
    reset();
    state = 'countdown';
    countdown = 3;
    canvas.focus({ preventScroll: true });
    setStatus('Get ready. Watch the paddler in front of you.');
    ensureLoop();
  }

  function feedback(text, kind) {
    fb.text = text;
    fb.kind = kind;
    fb.t = 0.9;
  }

  /* --------------------------- crewmate rhythm --------------------------- */

  function interval() {
    const T = 60 / crew.rate;
    return boat.x > DIST - 45 ? T * 0.94 : T; // final push
  }

  // Raise or lower the rate, then re-space the strokes after the one coming up
  // (that one stays put, so the stroke you're aiming for never jumps).
  function adjustRate(delta) {
    const L = cfg();
    const before = crew.rate;
    crew.rate = clamp(crew.rate + delta, L.spm, L.max);
    crew.peak = Math.max(crew.peak, crew.rate);
    if (crew.rate === before) return;
    rateFx.dir = Math.sign(crew.rate - before);
    rateFx.t = 0.7;
    const upcoming = crew.catches.filter((c) => c.t > t);
    if (upcoming.length < 2) return;
    const keep = upcoming[0];
    crew.catches = crew.catches.filter((c) => c.t <= keep.t);
    crew.side = keep.side === 'L' ? 'R' : 'L';
    crew.next = keep.t + interval();
  }

  function scheduleCrew() {
    while (crew.next < t + 2.2) {
      crew.catches.push({ t: crew.next, side: crew.side, applied: false, judged: false });
      crew.side = crew.side === 'L' ? 'R' : 'L';
      crew.n++;
      crew.next += interval();
    }
  }

  // The crewmate's paddle angle (positive = right blade down), built around
  // each catch time so the blade hits the water exactly when the stroke counts:
  //   catch   blade tip touches the water            (u = 0)
  //   plunge  blade drives in to full depth          (u 0 → 0.14)
  //   pull    blade stays buried                      (u 0.14 → 0.55)
  //   swing   lift out and swing across, speeding up  (u 0.55 → 1)
  //           so the other blade lands on the next catch
  function crewAngle() {
    if (state !== 'race') return { a: 0 };
    const sign = (s) => (s === 'L' ? -1 : 1);
    let c0 = null, c1 = null;
    for (const c of crew.catches) {
      if (c.t <= t) c0 = c;
      else { c1 = c; break; }
    }
    if (!c0 && !c1) return { a: 0 }; // the first frame of the race, before any strokes are scheduled
    if (!c0) {
      // Wind-up from the start position, landing on the first catch.
      const p = clamp((t - (c1.t - 0.3)) / 0.3, 0, 1);
      return { a: sign(c1.side) * WATER_A * p * p };
    }
    const s0 = sign(c0.side);
    const T = c1 ? c1.t - c0.t : 60 / crew.rate;
    const u = (t - c0.t) / T;
    if (u < 0.14) {
      const q = u / 0.14;
      return { a: s0 * (WATER_A + (ARM - WATER_A) * (1 - (1 - q) * (1 - q))) };
    }
    if (u < 0.55 || !c1) return { a: s0 * ARM };
    const p = (u - 0.55) / 0.45;
    return { a: s0 * ARM + (sign(c1.side) * WATER_A - s0 * ARM) * p * p };
  }

  /* ------------------------------ your stroke ------------------------------ */

  function press(side) {
    if (state === 'idle') return start();
    if (state !== 'race') return;

    me.target = side === 'L' ? -0.5 : 0.5;
    splashAt(side === 'L' ? W * 0.06 : W * 0.94, H * 0.97, side === 'L' ? -1 : 1, 10, 1.4);

    let hit = null;
    let gap = Infinity;
    for (const c of crew.catches) {
      if (c.judged) continue;
      const d = Math.abs(t - c.t);
      if (d < gap) { gap = d; hit = c; }
    }

    const I = impulse();
    if (!hit || gap > WINDOW) {
      boat.v *= 0.96;
      boat.wobble = 1;
      stats.off++;
      stats.combo = 0;
      adjustRate(RATE.off);
      return feedback('off rhythm', 'bad');
    }
    hit.judged = true;
    if (hit.side !== side) {
      boat.v = Math.max(0, boat.v - I * 0.3);
      boat.wobble = 1;
      stats.miss++;
      stats.combo = 0;
      adjustRate(RATE.miss);
      return feedback('wrong side!', 'bad');
    }

    const early = t < hit.t;
    let q;
    if (gap <= PERFECT) {
      q = 1;
      stats.perfect++;
      stats.combo++;
      feedback(stats.combo >= 5 ? `perfect ×${stats.combo}` : 'perfect', 'perfect');
      adjustRate(RATE.perfect);
    } else if (gap <= GOOD) {
      q = 0.7;
      stats.good++;
      stats.combo++;
      feedback(early ? 'good, a bit early' : 'good, a bit late', 'good');
      adjustRate(RATE.good);
    } else {
      q = 0.3;
      stats.off++;
      stats.combo = 0;
      feedback(early ? 'early' : 'late', 'bad');
      adjustRate(RATE.off);
    }
    stats.bestCombo = Math.max(stats.bestCombo, stats.combo);
    boat.v += I * q;
  }

  function sync() {
    const n = stats.perfect + stats.good + stats.off + stats.miss;
    if (!n) return 100;
    return Math.round((100 * (stats.perfect + stats.good * 0.7 + stats.off * 0.3)) / n);
  }

  function finish(time) {
    state = 'done';
    doneAt = t;
    if (time == null) {
      result = { dnf: true };
      return setStatus('Did not finish. Your crewmate is not impressed. Press space to try again.');
    }
    const rivalT = cfg().rival;
    const prev = best();
    const newBest = !prev || time < prev;
    if (newBest) store.set(BEST_KEY, time.toFixed(2));
    const diff = Math.abs(time - rivalT).toFixed(2);
    result = { time, win: time < rivalT, diff, newBest, best: newBest ? time : prev, sync: sync(), peak: Math.round(crew.peak) };
    setStatus(
      `${fmt(time)} with ${result.sync} % sync, peaking at ${result.peak} spm. ` +
      (result.win ? `You beat the rival boat by ${diff} s!` : `The rival boat won by ${diff} s.`) +
      (newBest ? ' New personal best!' : ` Your best: ${fmt(prev)}.`)
    );
  }

  /* ------------------------------ update ------------------------------ */

  function update(dt) {
    frameT += dt;
    fb.t = Math.max(0, fb.t - dt);
    rateFx.t = Math.max(0, rateFx.t - dt);
    boat.wobble = Math.max(0, boat.wobble - dt * 2);
    me.a += (me.target - me.a) * Math.min(1, dt * 14);
    me.target *= Math.pow(0.25, dt); // your paddle drifts back to centre between strokes

    for (let i = splashes.length - 1; i >= 0; i--) {
      const p = splashes[i];
      p.life -= dt;
      if (p.life <= 0) { splashes.splice(i, 1); continue; }
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    if (state === 'countdown') {
      countdown -= dt;
      if (countdown <= 0) {
        state = 'race';
        t = 0;
        setStatus('Go! Press the moment their blade hits the water.');
      }
      return;
    }
    if (state === 'idle') return;

    t += dt;

    if (state === 'race') {
      scheduleCrew();
      const I = impulse();
      for (const c of crew.catches) {
        if (!c.applied && t >= c.t) {
          c.applied = true;
          boat.v += I;
          crewSplash(c.side);
        }
        if (!c.judged && t > c.t + WINDOW) {
          c.judged = true;
          stats.miss++;
          stats.combo = 0;
          feedback('missed a stroke', 'bad');
          adjustRate(RATE.miss);
        }
      }
      crew.catches = crew.catches.filter((c) => c.t > t - 1.5);

      boat.v -= boat.v * DRAG * dt;
      const before = boat.x;
      boat.x += boat.v * dt;
      if (boat.x >= DIST) {
        const over = (boat.x - DIST) / (boat.x - before || 1);
        finish(t - dt * over);
      } else if (t > cfg().rival + 30) {
        finish(null);
      }
    } else if (state === 'done') {
      boat.v -= boat.v * 1.4 * dt;
      boat.x += boat.v * dt;
    }
  }

  /* ------------------------------ drawing ------------------------------ */

  // Project a point x metres to the side, `down` metres below eye level, z metres ahead.
  const px = (x, z) => cx + (x * F) / z;
  const py = (down, z) => horizon + (down * F) / z;

  function splashAt(x, y, dir, n, power = 1) {
    for (let i = 0; i < n; i++) {
      splashes.push({
        x, y,
        vx: dir * (20 + Math.random() * 110) * power,
        vy: -(90 + Math.random() * 220) * power,
        life: 0.35 + Math.random() * 0.35,
        r: 1 + Math.random() * 2 * power,
      });
    }
  }

  // Splash right where the blade tip enters the water at the catch.
  function crewSplash(side) {
    const s = F / CREW_Z;
    const dir = side === 'L' ? -1 : 1;
    const hx = cx - dir * WATER_A * 0.12 * s * 0.6; // same twist as drawCrewmate
    splashAt(hx + dir * Math.cos(WATER_A) * TIP * s, py(EYE, BLADE_Z), dir, 18, 1.15);
  }

  function text(str, x, y, { size = 12, weight = 500, color = '#8e9b93', align = 'left', alpha = 1 } = {}) {
    ctx.globalAlpha = alpha;
    ctx.font = `${weight} ${size}px ${MONO}`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(str, x, y, Math.max(40, W - 24));
    ctx.globalAlpha = 1;
  }

  function drawScenery() {
    // Sky and far shore.
    let g = ctx.createLinearGradient(0, 0, 0, horizon);
    g.addColorStop(0, '#0b2236');
    g.addColorStop(0.6, '#2b4a66');
    g.addColorStop(1, '#d8956b');
    ctx.fillStyle = g;
    ctx.fillRect(-60, -60, W + 120, horizon + 60);

    ctx.fillStyle = '#0a1c26';
    ctx.beginPath();
    ctx.moveTo(-60, horizon + 1);
    for (let x = -60; x <= W + 60; x += 10) {
      ctx.lineTo(x, horizon - 6 - Math.abs(Math.sin(x * 0.006 + 1)) * H * 0.05 - Math.sin(x * 0.021) * 3);
    }
    ctx.lineTo(W + 60, horizon + 1);
    ctx.closePath();
    ctx.fill();

    // Water.
    g = ctx.createLinearGradient(0, horizon, 0, H);
    g.addColorStop(0, '#47667c');
    g.addColorStop(0.25, '#1a3f55');
    g.addColorStop(1, '#071a28');
    ctx.fillStyle = g;
    ctx.fillRect(-60, horizon, W + 120, H - horizon + 60);

    // Ripple marks flowing toward you.
    for (const m of marks) {
      const z = ((((m.z - boat.x) % 60) + 60) % 60) + 1.3;
      const len = Math.min(60, (0.7 * F) / z);
      ctx.fillStyle = `rgba(190, 225, 240, ${Math.min(0.22, 2.2 / z)})`;
      ctx.fillRect(px(m.x, z) - len / 2, py(EYE, z), len, Math.max(1, (0.025 * F) / z));
    }
  }

  function drawCourse() {
    // Lane buoys every 5 m (orange every 25 m), drawn far to near.
    const lines = [-LANE * 1.5, -LANE / 2, LANE / 2, LANE * 1.5];
    const first = Math.ceil((boat.x + 1.3) / 5) * 5;
    for (let m = first + 140; m >= first; m -= 5) {
      if (m > DIST + 40) continue;
      const z = m - boat.x;
      const major = m % 25 === 0;
      const r = Math.max(1, ((major ? 0.16 : 0.11) * F) / z);
      ctx.fillStyle = major ? '#ff8a4c' : '#e7eef2';
      for (const x of lines) {
        ctx.beginPath();
        ctx.arc(px(x, z), py(EYE - 0.05, z), r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Distance boards and the finish gantry.
    for (let m = 50; m <= DIST; m += 50) {
      const z = m - boat.x;
      if (z < 1.3 || z > 160) continue;
      const k = F / z;
      if (m === DIST) {
        const lx = px(-LANE * 1.6, z), rx = px(LANE * 1.6, z);
        const top = py(EYE - 3.2, z), bottom = py(EYE, z);
        ctx.fillStyle = '#0c1a24';
        ctx.fillRect(lx - 0.08 * k, top, 0.16 * k, bottom - top);
        ctx.fillRect(rx - 0.08 * k, top, 0.16 * k, bottom - top);
        const band = 0.5 * k;
        const cells = 16;
        for (let i = 0; i < cells; i++) {
          ctx.fillStyle = i % 2 ? '#e7eef2' : '#ff5a3c';
          ctx.fillRect(lx + ((rx - lx) * i) / cells, top, (rx - lx) / cells + 0.5, band);
        }
        ctx.fillStyle = 'rgba(255, 90, 60, 0.7)';
        ctx.fillRect(lx, bottom - Math.max(1, 0.02 * k), rx - lx, Math.max(1.5, 0.04 * k));
        if (z < 60) text('FINISH', cx, top + band * 0.72, { size: Math.min(28, band * 0.7), weight: 800, color: '#0c1a24', align: 'center' });
      } else {
        const x = px(LANE * 0.85, z);
        const top = py(EYE - 1.6, z);
        ctx.fillStyle = '#0c1a24';
        ctx.fillRect(x - 0.03 * k, top, 0.06 * k, py(EYE, z) - top);
        ctx.fillStyle = '#e7eef2';
        ctx.fillRect(x - 0.45 * k, top - 0.35 * k, 0.9 * k, 0.4 * k);
        if (k > 9) text(`${m}`, x, top - 0.08 * k, { size: Math.min(26, 0.3 * k), weight: 800, color: '#0c1a24', align: 'center' });
      }
    }
  }

  function drawPaddler(x, z, phase, jersey) {
    const k = F / z;
    const base = py(EYE - DECK, z);
    const sx = px(x, z);
    const a = Math.sin(phase) * ARM;
    const sh = base - 0.6 * k;
    ctx.strokeStyle = '#0c1a24';
    ctx.lineWidth = Math.max(1, 0.035 * k);
    ctx.beginPath();
    ctx.moveTo(sx - Math.cos(a) * 1.05 * k, sh + 0.1 * k - Math.sin(a) * 1.05 * k);
    ctx.lineTo(sx + Math.cos(a) * 1.05 * k, sh + 0.1 * k + Math.sin(a) * 1.05 * k);
    ctx.stroke();
    ctx.fillStyle = jersey;
    ctx.fillRect(sx - 0.2 * k, sh, 0.4 * k, base - sh);
    ctx.fillStyle = '#1b1410';
    ctx.beginPath();
    ctx.arc(sx, sh - 0.14 * k, 0.11 * k, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawRival() {
    const rx = rivalPos(t);
    const z = rx - boat.x;
    if (state === 'idle') return;
    if (z < 1.6) {
      if (z > -60 && state !== 'countdown') {
        text(`rival ${Math.abs(z).toFixed(1)} m behind`, 14, horizon + 18, { size: 11, color: '#7cc283' });
      }
      return;
    }
    if (z > 150) return;
    const k = F / z;
    // Hull.
    ctx.fillStyle = '#c9d6de';
    ctx.beginPath();
    const zs = [z - 3, z - 1.5, z, z + 1.5, z + 3];
    const ws = [0, 0.2, 0.25, 0.2, 0];
    zs.forEach((zz, i) => ctx.lineTo(px(RIVAL_X - ws[i], Math.max(1.2, zz)), py(EYE - 0.1, Math.max(1.2, zz))));
    for (let i = zs.length - 1; i >= 0; i--) ctx.lineTo(px(RIVAL_X + ws[i], Math.max(1.2, zs[i])), py(EYE - 0.1, Math.max(1.2, zs[i])));
    ctx.closePath();
    ctx.fill();
    const phase = t * ((Math.PI * 120) / 60); // rival crew holds a steady 120 spm
    drawPaddler(RIVAL_X, z + 0.9, phase, '#8a9590');
    drawPaddler(RIVAL_X, Math.max(1.4, z - 0.7), phase, '#8a9590');
    if (k < 30) text('rival', px(RIVAL_X, z), py(EYE - 1.25, z), { size: 11, align: 'center', color: '#c5d0c8' });
  }

  function drawOwnBoat() {
    // Deck from just in front of you to the bow.
    const near = 0.45;
    const width = (z) => 0.26 * (1 - Math.pow((z - near) / (BOW - near), 1.8));
    const pts = [];
    for (let z = near; z <= BOW + 0.001; z += 0.25) pts.push(z);
    ctx.fillStyle = '#48554c'; // Dark Green 6020
    ctx.beginPath();
    pts.forEach((z) => ctx.lineTo(px(-width(z), z), py(EYE - DECK, z)));
    for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(px(width(pts[i]), pts[i]), py(EYE - DECK, pts[i]));
    ctx.closePath();
    ctx.fill();

    // Twin pinstripes along the deck edges, like the hull's side stripe.
    for (const [inset, color] of [[0.012, '#64ac6b'], [0.035, '#348860']]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        pts.forEach((z, i) => {
          const w = Math.max(0, width(z) - inset);
          const x = px(dir * w, z), y = py(EYE - DECK, z);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.stroke();
      }
    }

    // Your crewmate's black cockpit.
    ctx.fillStyle = '#181818';
    ctx.beginPath();
    const ck = [1.45, 1.8, 2.3, 2.75];
    ck.forEach((z, i) => ctx.lineTo(px(-width(z) * (i === 0 || i === 3 ? 0.55 : 0.85), z), py(EYE - DECK, z)));
    for (let i = ck.length - 1; i >= 0; i--) ctx.lineTo(px(width(ck[i]) * (i === 0 || i === 3 ? 0.55 : 0.85), ck[i]), py(EYE - DECK, ck[i]));
    ctx.closePath();
    ctx.fill();

    // The bow deck's Green POR stripe, running from their cockpit to the bow tip.
    const stripeFrom = 2.75, stripeTo = BOW - 0.15;
    ctx.fillStyle = '#348860';
    ctx.beginPath();
    ctx.moveTo(px(-0.035, stripeFrom), py(EYE - DECK, stripeFrom));
    ctx.lineTo(px(0, stripeTo), py(EYE - DECK, stripeTo));
    ctx.lineTo(px(0.035, stripeFrom), py(EYE - DECK, stripeFrom));
    ctx.closePath();
    ctx.fill();
  }

  // The Tysvær Kano & Kajakklubb racing singlet, seen from behind: white at the
  // shoulders fading through royal blue to navy, blue side panels, black club print.
  function drawClubSinglet(s, a, twist, hip, shoulderY) {
    // A point on the back: u from -1 (left side) to 1 (right side),
    // v from 0 (hips) to 1 (shoulders). Follows the torso's twist and tilt.
    const T = (u, v) => [
      cx + twist * v + u * (0.17 + 0.06 * v) * s,
      hip - v * (hip - shoulderY) + u * a * 0.1 * s * v,
    ];

    const back = new Path2D();
    back.moveTo(...T(-1, 0));
    back.lineTo(...T(-1, 0.62));                                // armhole
    back.quadraticCurveTo(...T(-1, 0.9), ...T(-0.6, 0.97));
    back.lineTo(...T(-0.36, 1.0));                              // left strap
    back.quadraticCurveTo(...T(0, 0.82), ...T(0.36, 1.0));      // back neckline
    back.lineTo(...T(0.6, 0.97));                               // right strap
    back.quadraticCurveTo(...T(1, 0.9), ...T(1, 0.62));
    back.lineTo(...T(1, 0));
    back.closePath();

    const top = shoulderY, bottom = hip;
    const fade = ctx.createLinearGradient(0, top, 0, bottom);
    fade.addColorStop(0, '#f4f6fa');
    fade.addColorStop(0.42, '#eef2f8');
    fade.addColorStop(0.58, '#aabde4');
    fade.addColorStop(0.72, '#2a5cc0');
    fade.addColorStop(0.86, '#173f8e');
    fade.addColorStop(1, '#0d1d45');
    ctx.fillStyle = fade;
    ctx.fill(back);

    ctx.save();
    ctx.clip(back);

    // Blue mesh side panels below the armholes.
    ctx.fillStyle = '#1d4ea8';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(...T(side, 0));
      ctx.lineTo(...T(side, 0.64));
      ctx.lineTo(...T(side * 0.8, 0.6));
      ctx.lineTo(...T(side * 0.84, 0));
      ctx.closePath();
      ctx.fill();
    }

    // Club logo: a double-bladed paddle drawn in outline down the left of the back.
    const ink = '#111418';
    const lw = Math.max(1, 0.012 * s);
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    const [tx, ty] = T(-0.5, 0.9);
    const [bx, by] = T(-0.62, 0.3);
    ctx.beginPath();
    ctx.moveTo(tx + 0.01 * s, ty + 0.06 * s);
    ctx.lineTo(bx + 0.01 * s, by - 0.06 * s);
    ctx.stroke();
    for (const [x, y, dir] of [[tx, ty, -1], [bx, by, 1]]) {
      ctx.beginPath();
      ctx.ellipse(x + 0.004 * s, y + dir * 0.005 * s, 0.028 * s, 0.065 * s, -0.25, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Club name, each line shrunk if needed so it always fits across the back.
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    const FONT = 'ui-sans-serif, system-ui, "Arial Black", Helvetica, sans-serif';
    const line = (str, u, v, size, weight) => {
      const room = 2 * (0.17 + 0.06 * v) * s * 0.84;
      ctx.font = `${weight} ${size}px ${FONT}`;
      const fit = Math.min(size, (size * room) / ctx.measureText(str).width);
      if (fit < 6) return;
      ctx.font = `${weight} ${Math.floor(fit)}px ${FONT}`;
      ctx.fillText(str, ...T(u, v));
    };
    line('TYSVÆR', 0.1, 0.6, 0.085 * s, 900);
    line('KANO &', 0.12, 0.49, 0.042 * s, 800);
    line('KAJAKKLUBB', 0.08, 0.4, 0.042 * s, 800);
    ctx.restore();
  }

  function drawCrewmate() {
    const s = F / CREW_Z;
    const { a } = state === 'race' ? crewAngle() : { a: Math.sin(frameT * 1.2) * 0.04 };
    const hip = py(EYE - DECK, CREW_Z);
    const twist = -a * 0.12 * s;
    const shoulderY = hip - SHOULDER * s;
    const hx = cx + twist * 0.6;
    const hy = shoulderY + HANDS * s;
    const half = SHAFT * s;
    const ex = Math.cos(a) * half;
    const ey = Math.sin(a) * half;

    // Paddle, clipped at the waterline so the low blade looks submerged.
    ctx.save();
    ctx.beginPath();
    ctx.rect(-60, -60, W + 120, py(EYE, BLADE_Z) + 60);
    ctx.clip();
    ctx.strokeStyle = '#11161b';
    ctx.lineWidth = Math.max(2, 0.035 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - ex, hy - ey);
    ctx.lineTo(hx + ex, hy + ey);
    ctx.stroke();
    ctx.fillStyle = '#11161b';
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.translate(hx + ex * dir, hy + ey * dir);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(dir * BLADE_OFF * s, 0, BLADE_LEN * s, 0.075 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Arms reaching forward to the shaft.
    ctx.strokeStyle = '#c99a7a';
    ctx.lineWidth = Math.max(3, 0.08 * s);
    ctx.lineCap = 'round';
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + twist + dir * 0.2 * s, shoulderY + 0.05 * s + dir * a * 0.08 * s);
      ctx.lineTo(hx + ex * 0.33 * dir, hy + ey * 0.33 * dir);
      ctx.stroke();
    }

    // Bare shoulders (the club singlet is sleeveless). Twists and tilts with the stroke.
    ctx.fillStyle = '#c99a7a';
    ctx.beginPath();
    ctx.moveTo(cx - 0.17 * s, hip);
    ctx.lineTo(cx + twist - 0.23 * s, shoulderY + 0.05 * s - a * 0.1 * s);
    ctx.quadraticCurveTo(cx + twist, shoulderY - 0.05 * s, cx + twist + 0.23 * s, shoulderY + 0.05 * s + a * 0.1 * s);
    ctx.lineTo(cx + 0.17 * s, hip);
    ctx.closePath();
    ctx.fill();

    drawClubSinglet(s, a, twist, hip, shoulderY);

    // Neck and head.
    ctx.fillStyle = '#b5876a';
    ctx.fillRect(cx + twist - 0.045 * s, shoulderY - 0.1 * s, 0.09 * s, 0.1 * s);
    ctx.fillStyle = '#1b1410';
    ctx.beginPath();
    ctx.ellipse(cx + twist * 1.1, shoulderY - 0.19 * s, 0.1 * s, 0.115 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawOwnPaddle() {
    // Your hands and paddle at the bottom of the screen.
    const a = me.a;
    const hx = cx;
    const hy = H * 1.06;
    const half = W * 0.62;
    const ex = Math.cos(a) * half;
    const ey = Math.sin(a) * half;
    ctx.strokeStyle = '#0d1115';
    ctx.lineWidth = Math.max(6, H * 0.03);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - ex, hy - ey);
    ctx.lineTo(hx + ex, hy + ey);
    ctx.stroke();
    for (const dir of [-1, 1]) {
      const gx = hx + ex * 0.32 * dir;
      const gy = hy + ey * 0.32 * dir;
      ctx.fillStyle = '#1e2a33';
      ctx.beginPath();
      ctx.ellipse(gx, gy + H * 0.02, H * 0.05, H * 0.035, a, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c99a7a';
      ctx.beginPath();
      ctx.ellipse(gx, gy, H * 0.042, H * 0.03, a, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // The beat guide sits in the sky just above your crewmate's head; feedback goes above it.
  const guideY = () => horizon - 22;

  function drawGuide() {
    if (!cfg().guide || state !== 'race') return;
    const span = 1.6;
    const gw = Math.min(300, W * 0.5);
    const gx = cx;
    const gy = guideY();
    ctx.fillStyle = 'rgba(12, 15, 13, 0.45)';
    ctx.fillRect(gx - gw / 2 - 8, gy - 13, gw + 16, 26);
    ctx.fillStyle = 'rgba(231, 238, 242, 0.85)';
    ctx.fillRect(gx - 1, gy - 11, 2, 22);
    for (const c of crew.catches) {
      const dx = ((c.t - t) / span) * gw;
      if (dx > gw / 2 || dx < -gw / 2) continue;
      const alpha = c.judged ? 0.25 : 1;
      text(c.side === 'L' ? '◀' : '▶', gx + dx, gy + 5, {
        size: 14, weight: 700, align: 'center', alpha,
        color: c.side === 'L' ? '#7cc283' : '#e7eef2',
      });
    }
  }

  function drawHud() {
    const shownT = state === 'done' && result && !result.dnf ? result.time : state === 'race' || state === 'done' ? t : 0;
    const big = Math.round(clamp(W / 30, 18, 28));
    text(fmt(shownT), 16, 14 + big, { size: big, weight: 700, color: '#e7eef2' });
    text(`${Math.min(DIST, boat.x).toFixed(0)} / ${DIST} m · ${boat.v.toFixed(1)} m/s · ${sync()} % sync`,
      16, 22 + big + 14, { size: 12, color: '#c5d0c8' });

    // Stroke rate, top right: the number, a ▲/▼ when it changes, and a bar
    // from the starting rate to the peak your crewmate can reach.
    const L = cfg();
    const rx = W - 16;
    const rate = Math.round(crew.rate);
    text(`${rate}`, rx - 34, 14 + big, { size: big, weight: 700, color: '#e7eef2', align: 'right' });
    text('spm', rx, 14 + big, { size: 12, color: '#c5d0c8', align: 'right' });
    if (rateFx.t > 0) {
      text(rateFx.dir > 0 ? '▲' : '▼', rx - 40 - ctx.measureText(`${rate}`).width - 14, 12 + big, {
        size: 13, weight: 700, align: 'center', alpha: Math.min(1, rateFx.t * 2.5),
        color: rateFx.dir > 0 ? '#7cc283' : '#f0b45a',
      });
    }
    const bw = Math.min(140, W * 0.22);
    const fill = (crew.rate - L.spm) / (L.max - L.spm);
    ctx.fillStyle = 'rgba(231, 238, 242, 0.15)';
    ctx.fillRect(rx - bw, 22 + big + 6, bw, 4);
    ctx.fillStyle = '#64ac6b';
    ctx.fillRect(rx - bw, 22 + big + 6, bw * clamp(fill, 0, 1), 4);
    if (W > 520) text(`stroke rate ${L.spm}–${L.max}`, rx, 22 + big + 24, { size: 11, align: 'right' });

    if (fb.t > 0 && state === 'race') {
      const colors = { perfect: '#7cc283', good: '#e7eef2', bad: '#f0b45a' };
      text(fb.text, cx, guideY() - 24, {
        size: Math.round(clamp(W / 40, 14, 20)), weight: 800, align: 'center',
        color: colors[fb.kind], alpha: Math.min(1, fb.t * 2.5),
      });
    }

    // Progress: you and the rival.
    const bx0 = 16, bx1 = W - 16, by = H - 8;
    ctx.fillStyle = 'rgba(231, 238, 242, 0.18)';
    ctx.fillRect(bx0, by - 1, bx1 - bx0, 2);
    const dot = (m, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(bx0 + (bx1 - bx0) * clamp(m / DIST, 0, 1), by, 4, 0, Math.PI * 2);
      ctx.fill();
    };
    if (state !== 'idle') dot(rivalPos(t), '#8a9590');
    dot(boat.x, '#64ac6b');
  }

  function drawOverlay() {
    const mid = H / 2;
    if (state === 'idle' || state === 'done') {
      ctx.fillStyle = 'rgba(12, 15, 13, 0.62)';
      ctx.fillRect(0, 0, W, H);
    }
    if (state === 'idle') {
      const b = best();
      text(`K2 · ${DIST} m`, cx, mid - 22, { size: Math.min(34, W / 14), weight: 800, color: '#e7eef2', align: 'center' });
      text('press ← or → the moment their blade hits the water', cx, mid + 8, { size: 13, color: '#c5d0c8', align: 'center' });
      text('press space or tap to start', cx, mid + 32, { size: 13, color: '#7cc283', align: 'center' });
      if (b) text(`your best ${fmt(b)}`, cx, mid + 54, { size: 12, align: 'center' });
    } else if (state === 'countdown') {
      text(String(Math.ceil(countdown)), cx, horizon - 10, { size: Math.min(64, W / 8), weight: 800, color: '#e7eef2', align: 'center', alpha: 0.95 });
    } else if (state === 'race' && t < 0.6) {
      text('GO!', cx, horizon - 10, { size: Math.min(64, W / 8), weight: 800, color: '#7cc283', align: 'center', alpha: 1 - t / 0.6 });
    } else if (state === 'done' && result) {
      if (result.dnf) {
        text('DNF', cx, mid - 10, { size: Math.min(44, W / 10), weight: 800, color: '#e7eef2', align: 'center' });
      } else {
        text(fmt(result.time), cx, mid - 26, { size: Math.min(44, W / 10), weight: 800, color: '#e7eef2', align: 'center' });
        text(result.win ? `you beat the rival boat by ${result.diff} s 🏆` : `the rival boat won by ${result.diff} s`,
          cx, mid + 4, { size: 14, weight: 700, color: result.win ? '#7cc283' : '#f0b45a', align: 'center' });
        text(`${result.sync} % sync · peak ${result.peak} spm · best streak ${stats.bestCombo}` +
          (result.newBest ? ' · new personal best!' : ''), cx, mid + 26, { size: 12, color: '#c5d0c8', align: 'center' });
      }
      text('space or tap to race again', cx, mid + 52, { size: 12, color: '#7cc283', align: 'center' });
    }
  }

  function render() {
    if (!W) return;
    // The whole view rolls a little with the rhythm, and more when you wobble.
    const roll = boat.wobble * Math.sin(frameT * 17) * 0.045 +
      (state === 'race' ? crewAngle().a * 0.012 : Math.sin(frameT * 0.9) * 0.004);
    ctx.save();
    ctx.translate(cx, H);
    ctx.rotate(roll);
    ctx.translate(-cx, -H);
    drawScenery();
    drawCourse();
    drawRival();
    drawOwnBoat();
    drawCrewmate();
    ctx.fillStyle = '#f2fbff';
    for (const p of splashes) {
      ctx.globalAlpha = Math.min(1, p.life * 2.5);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    drawOwnPaddle();
    ctx.restore();

    drawGuide();
    drawHud();
    drawOverlay();
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx = W / 2;
    horizon = H * 0.36;
    F = Math.min(W * 0.9, H * 1.15);
    render();
  }

  /* ------------------------------ loop ------------------------------ */

  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    const active = state === 'race' || state === 'countdown';
    if ((inView || active) && !document.hidden) requestAnimationFrame(loop);
    else running = false;
  }

  function ensureLoop() {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(loop);
  }

  /* ------------------------------ input ------------------------------ */

  canvas.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') {
      e.preventDefault();
      if (!e.repeat) press('L');
    } else if (k === 'arrowright' || k === 'd') {
      e.preventDefault();
      if (!e.repeat) press('R');
    } else if (k === ' ' || k === 'enter') {
      e.preventDefault();
      if (state === 'idle' || state === 'done') start();
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    if (state === 'idle') return start();
    if (state === 'done') {
      if (t - doneAt > 1.2) start();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    press(e.clientX - rect.left < rect.width / 2 ? 'L' : 'R');
  });

  padBtns.forEach((b) => b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (state === 'done' && t - doneAt <= 1.2) return;
    if (state === 'done') return start();
    press(b.dataset.stroke);
  }));

  startBtn.addEventListener('click', start);

  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    if (inView) ensureLoop();
  }).observe(canvas);

  // The loop pauses while the tab is hidden; pick up again when it's back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (inView || state === 'race' || state === 'countdown')) ensureLoop();
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 100);
  });

  reset();
  resize();
  showIntro();
})();
