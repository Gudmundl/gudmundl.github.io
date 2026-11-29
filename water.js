// Top-down ocean for the hero: a WebGL shader for the open water, a ripple
// simulation the cursor disturbs, and foam particles that ride the waves.

(() => {
  const glCanvas = document.getElementById('ocean');
  const fxCanvas = document.getElementById('foam');
  if (!glCanvas || !fxCanvas) return;

  const hero = glCanvas.parentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gl = glCanvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return hero.classList.add('no-webgl');
  const fx = fxCanvas.getContext('2d');

  /* ------------------------------ shader ------------------------------ */

  const VERT = `
    attribute vec2 aPos;
    void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
  `;

  const FRAG = `
    precision highp float;
    uniform vec2 uRes;        // drawing-buffer size in device pixels
    uniform vec2 uCss;        // canvas size in CSS pixels
    uniform float uTime;
    uniform sampler2D uRipple; // r,g = ripple slope, b = ripple height (0.5 = flat)

    float hash(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    vec2 grad(vec2 p) {
      float a = hash(p) * 6.2831853;
      return vec2(cos(a), sin(a));
    }

    // Gradient noise with analytic derivatives: returns (value, d/dx, d/dy).
    vec3 noised(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
      vec2 ga = grad(i);
      vec2 gb = grad(i + vec2(1.0, 0.0));
      vec2 gc = grad(i + vec2(0.0, 1.0));
      vec2 gd = grad(i + vec2(1.0, 1.0));
      float va = dot(ga, f);
      float vb = dot(gb, f - vec2(1.0, 0.0));
      float vc = dot(gc, f - vec2(0.0, 1.0));
      float vd = dot(gd, f - vec2(1.0, 1.0));
      float k = va - vb - vc + vd;
      return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
                  ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
                  + du * (u.yx * k + vec2(vb, vc) - va));
    }

    // A travelling swell: height and its slope.
    vec3 swell(vec2 p, vec2 d, float k, float a, float w) {
      float ph = dot(p, d) * k - uTime * w;
      return vec3(a * sin(ph), a * k * cos(ph) * d);
    }

    vec3 waves(vec2 p) {
      vec3 h = swell(p, normalize(vec2(1.0, 0.38)), 1.7, 0.10, 1.05)
             + swell(p, normalize(vec2(0.55, 1.0)), 2.9, 0.045, 1.45)
             + swell(p, normalize(vec2(-0.45, 1.0)), 4.3, 0.025, 1.85);
      // Wind waves: noise stretched so crests run across the wind, each octave
      // turned a little and drifting downwind at its own speed.
      float amp = 0.22;
      float freq = 1.3;
      for (int i = 0; i < 5; i++) {
        float fi = float(i);
        float an = 0.35 + sin(fi * 2.7) * 0.45;
        mat2 R = mat2(cos(an), sin(an), -sin(an), cos(an));
        vec2 st = vec2(0.55, 1.35) * freq;
        vec2 q = (R * p) * st + vec2(0.0, -0.5 - 0.22 * fi) * uTime + fi * 17.31;
        vec3 n = noised(q);
        h.x += amp * n.x;
        h.yz += amp * ((n.yz * st) * R);
        amp *= 0.5;
        freq *= 2.05;
      }
      return h;
    }

    void main() {
      // Work in CSS pixels with y pointing down, like the page.
      vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
      vec2 uv = frag / uRes;
      vec2 css = uv * uCss;
      vec2 p = css / 170.0;

      vec3 h = waves(p);
      vec4 rip = texture2D(uRipple, uv);
      vec2 rSlope = (rip.rg - 0.5) * 2.0;
      float rH = (rip.b - 0.5) * 2.0;

      vec2 slope = h.yz * 0.42 + rSlope;
      vec3 N = normalize(vec3(-slope, 1.0));

      // Camera straight above the middle; sun high up beyond the top-right edge.
      vec3 P = vec3(css, 0.0);
      vec3 V = normalize(vec3(uCss * 0.5, 1500.0) - P);
      vec3 L = normalize(vec3(uCss.x * 0.82, -uCss.y * 0.3, 950.0) - P);
      vec3 Hv = normalize(V + L);

      float ndv = max(dot(N, V), 0.0);
      float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
      vec3 R = reflect(-V, N);

      // Deep water, nudged a little toward green to sit with the kayak's colours.
      vec3 deep = vec3(0.012, 0.080, 0.105);
      vec3 body = vec3(0.035, 0.240, 0.265);
      float lift = clamp(h.x * 1.6 + 0.15, 0.0, 1.0);
      vec3 col = mix(deep, body, lift * lift);

      // Light scattering through the thin tops of waves facing the sun.
      col += body * 0.55 * pow(max(dot(N, L), 0.0), 8.0);

      // Sky reflection, stronger on steep slopes.
      vec3 sky = mix(vec3(0.24, 0.42, 0.55), vec3(0.70, 0.82, 0.90), clamp(R.z, 0.0, 1.0));
      col = mix(col, sky, clamp(fres * 3.0, 0.0, 0.6));

      // Sun glitter: tiny sharp sparkles plus a soft sheen toward the sun.
      float nh = max(dot(N, Hv), 0.0);
      col += vec3(1.0, 0.94, 0.84) * (pow(nh, 2600.0) * 5.0 + pow(nh, 220.0) * 0.22);

      // Cursor ripples: lit on the side facing the light, shaded on the other,
      // with a little whitewater where they're tallest.
      col += vec3(0.45, 0.68, 0.78) * dot(rSlope, vec2(0.55, 0.83)) * 0.22;
      col += vec3(0.75, 0.88, 0.93) * smoothstep(0.55, 1.0, abs(rH)) * 0.3;

      // Soft vignette.
      vec2 vq = uv - 0.5;
      col *= 1.0 - dot(vq, vq) * 0.55;

      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('water shader:', gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  const prog = gl.createProgram();
  if (!vs || !fs) return hero.classList.add('no-webgl');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return hero.classList.add('no-webgl');
  gl.useProgram(prog);

  // One triangle that covers the whole screen.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, 'uRes');
  const uCss = gl.getUniformLocation(prog, 'uCss');
  const uTime = gl.getUniformLocation(prog, 'uTime');
  gl.uniform1i(gl.getUniformLocation(prog, 'uRipple'), 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  let lost = false;
  glCanvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    hero.classList.add('no-webgl');
  });

  /* --------------------------- ripple simulation --------------------------- */
  // Classic two-buffer wave equation on a grid of ~6 px cells. The slope and
  // height are packed into a small texture the shader reads every frame.

  const CELL = 6;
  const DAMP = 0.986;
  const SLOPE_GAIN = 1.6;
  let W = 0, H = 0, cols = 0, rows = 0, cw = 1, ch = 1;
  let cur = new Float32Array(0), prev = new Float32Array(0), pixels = new Uint8ClampedArray(0);
  let quietSince = 0;

  // Wave equation with a 9-point (isotropic) Laplacian so rings stay round:
  // next = 2·cur − prev + ½·∇²cur, where ∇² = (4·edges + corners − 20·cur) / 6.
  function stepSim() {
    const w = cols;
    for (let y = 1; y < rows - 1; y++) {
      let i = y * w + 1;
      for (let x = 1; x < w - 1; x++, i++) {
        const edges = cur[i - 1] + cur[i + 1] + cur[i - w] + cur[i + w];
        const corners = cur[i - w - 1] + cur[i - w + 1] + cur[i + w - 1] + cur[i + w + 1];
        prev[i] = ((4 * edges + corners) / 12 + cur[i] / 3 - prev[i]) * DAMP;
      }
    }
    const t = prev;
    prev = cur;
    cur = t;
  }

  function upload() {
    const w = cols;
    let energy = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const l = cur[x > 0 ? i - 1 : i];
        const r = cur[x < w - 1 ? i + 1 : i];
        const u = cur[y > 0 ? i - w : i];
        const d = cur[y < rows - 1 ? i + w : i];
        const h = cur[i];
        energy += h < 0 ? -h : h;
        const o = i * 4;
        pixels[o] = 128 + (r - l) * SLOPE_GAIN * 127;
        pixels[o + 1] = 128 + (d - u) * SLOPE_GAIN * 127;
        pixels[o + 2] = 128 + h * 127;
        pixels[o + 3] = 255;
      }
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return energy / (cols * rows);
  }

  // Zero-mean "Mexican hat" impulse: a dip with a raised rim. It sends out
  // clean rings without leaving a lingering hole in the water.
  function disturb(px, py, sigma, strength) {
    const cx = px / cw;
    const cy = py / ch;
    const reach = sigma * 3.5;
    const x0 = Math.max(1, Math.floor(cx - reach));
    const x1 = Math.min(cols - 2, Math.ceil(cx + reach));
    const y0 = Math.max(1, Math.floor(cy - reach));
    const y1 = Math.min(rows - 2, Math.ceil(cy + reach));
    const s2 = 2 * sigma * sigma;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        cur[y * cols + x] -= strength * (1 - d2 / s2) * Math.exp(-d2 / s2);
      }
    }
    quietSince = 0;
  }

  // Slope and height of the ripple field at a point (for the particles).
  let sGX = 0, sGY = 0, sH = 0;
  function sample(x, y) {
    const gx = Math.min(cols - 2, Math.max(1, (x / cw) | 0));
    const gy = Math.min(rows - 2, Math.max(1, (y / ch) | 0));
    const i = gy * cols + gx;
    sGX = cur[i + 1] - cur[i - 1];
    sGY = cur[i + cols] - cur[i - cols];
    sH = cur[i];
  }

  /* ------------------------------ particles ------------------------------ */
  // Spray: short-lived foam thrown up along the cursor's path.
  // Drift: floating foam everywhere that bobs as ripples pass under it.

  const MAX_SPRAY = 1600;
  const PUSH = 260;           // px/s of drift per unit of ripple slope
  const WIND_X = 10, WIND_Y = 3;
  const spray = [];
  let drift = [];

  function seedDrift() {
    const n = Math.round((W * H) / 6500);
    drift = Array.from({ length: n }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      s: 0.8 + Math.random() * 1.1,
      a: 0.06 + Math.random() * 0.12,
      h: 0,
    }));
  }

  function spawn(x, y, n, minSpeed, maxSpeed, vx = 0, vy = 0) {
    for (let k = 0; k < n; k++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const life = 0.6 + Math.random() * 0.9;
      spray.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y + (Math.random() - 0.5) * 6,
        vx: Math.cos(ang) * sp + vx * 0.2,
        vy: Math.sin(ang) * sp + vy * 0.2,
        life,
        max: life,
        s: 1 + Math.random() * 1.6,
        h: 0,
      });
    }
    if (spray.length > MAX_SPRAY) spray.splice(0, spray.length - MAX_SPRAY);
  }

  function updateParticles(dt) {
    const fric = Math.pow(0.06, dt);
    for (const f of drift) {
      sample(f.x, f.y);
      f.x += (WIND_X - sGX * PUSH) * dt;
      f.y += (WIND_Y - sGY * PUSH) * dt;
      f.h = sH;
      if (f.x > W + 4) f.x -= W + 8;
      else if (f.x < -4) f.x += W + 8;
      if (f.y > H + 4) f.y -= H + 8;
      else if (f.y < -4) f.y += H + 8;
    }
    for (let i = spray.length - 1; i >= 0; i--) {
      const p = spray[i];
      p.life -= dt;
      if (p.life <= 0) {
        spray[i] = spray[spray.length - 1];
        spray.pop();
        continue;
      }
      sample(p.x, p.y);
      p.vx = p.vx * fric - sGX * PUSH * 4 * dt;
      p.vy = p.vy * fric - sGY * PUSH * 4 * dt;
      p.x += (p.vx + WIND_X) * dt;
      p.y += (p.vy + WIND_Y) * dt;
      p.h = sH;
    }
  }

  function drawParticles() {
    fx.clearRect(0, 0, W, H);
    fx.globalCompositeOperation = 'lighter';
    fx.fillStyle = '#e6f5fa';
    for (const f of drift) {
      // Floating foam catches the light on ripple crests (negative height = crest here).
      fx.globalAlpha = Math.min(1, f.a + Math.max(0, -f.h) * 0.9);
      fx.fillRect(f.x, f.y, f.s * 1.9, f.s * 0.9);
    }
    for (const p of spray) {
      const k = p.life / p.max;
      fx.globalAlpha = Math.min(1, k * k * 0.85 + Math.max(0, -p.h) * 0.4);
      fx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
    }
    fx.globalAlpha = 1;
    fx.globalCompositeOperation = 'source-over';
  }

  /* ------------------------------ kayak ------------------------------ */
  // The kayak seen from above in its real colours, with a paddler. Paddle
  // catches and the bow push on the ripple field, so the wake and stroke
  // puddles are real waves that mix with the cursor's.

  const HULL = '#48554c';       // Dark Green 6020
  const POR = '#348860';        // Green POR 6029
  const LIME = '#64ac6b';       // Light Green 6018
  const STROKE_TIME = 0.8;      // seconds per stroke
  const PULL = 0.62;            // share of a stroke the blade is in the water
  const CATCH_A = (45 * Math.PI) / 180;
  const EXIT_A = (120 * Math.PI) / 180;
  const RECOVER_A = (135 * Math.PI) / 180;
  // Along the hull, as a share of its length from the middle (+ toward the bow).
  // The cockpit runs from -0.09 to +0.14 once the hull is mirrored.
  const SEAT_X = -0.035;        // paddler's shoulders
  const HANDS_X = 0.03;         // hands on the shaft, out in front

  const kayak = { x: 0, y: 0, len: 0, half: 0, yaw: 0, side: 1, t: 0, ready: false };

  const ease = (u) => u * u * (3 - 2 * u);

  function sizeKayak() {
    kayak.len = Math.max(220, Math.min(560, W * 0.36));
    kayak.half = kayak.len / 30;  // hull half-width: a sprint K1 is about 15 times longer than wide
    kayak.body = kayak.len / 24;  // size unit for the paddler and paddle, independent of the hull
    kayak.baseY = H * (W > 720 ? 0.76 : 0.85);
    if (!kayak.ready) {
      kayak.x = W * 0.62;
      kayak.ready = true;
    }
    kayak.y = kayak.baseY;
  }

  // Direction (radians, in the kayak's frame) of the shaft end that is working
  // this stroke, and whether that blade is under water.
  function paddlePose() {
    const p = kayak.t / STROKE_TIME;
    const s = kayak.side;
    if (p < PULL) return { theta: s * (CATCH_A + (EXIT_A - CATCH_A) * ease(p / PULL)), wet: true };
    const q = (p - PULL) / (1 - PULL);
    return { theta: s * (EXIT_A + (RECOVER_A - EXIT_A) * ease(q)), wet: false };
  }

  function toWorld(lx, ly) {
    const c = Math.cos(kayak.yaw), s = Math.sin(kayak.yaw);
    return [kayak.x + lx * c - ly * s, kayak.y + lx * s + ly * c];
  }

  function bladeTip(theta) {
    const L = kayak.len;
    const r = L * 0.25; // hands to blade tip
    return toWorld(L * HANDS_X + Math.cos(theta) * r, Math.sin(theta) * r);
  }

  function updateKayak(dt) {
    const L = kayak.len;
    const before = kayak.t / STROKE_TIME;
    kayak.t += dt;

    // Surge a little on each pull.
    const p = kayak.t / STROKE_TIME;
    const speed = L * 0.26 * (1 + 0.22 * Math.sin(Math.PI * Math.min(1, p / PULL)));
    kayak.x += speed * dt * Math.cos(kayak.yaw);
    kayak.y = kayak.baseY + Math.sin(time * 0.21) * H * 0.012;
    kayak.yaw = kayak.side * 0.022 * Math.sin(Math.PI * Math.min(1, p / PULL)) + Math.sin(time * 0.17) * 0.02;
    if (kayak.x - L / 2 > W + 60) kayak.x = -L / 2 - 60;

    // Blade leaves the water.
    if (before < PULL && p >= PULL) {
      const [ex, ey] = bladeTip(kayak.side * EXIT_A);
      disturb(ex, ey, 0.9, 0.7);
      spawn(ex, ey, 4, 20, 70);
    }

    // Next stroke on the other side: the catch.
    if (kayak.t >= STROKE_TIME) {
      kayak.t -= STROKE_TIME;
      kayak.side = -kayak.side;
      const [cx, cy] = bladeTip(kayak.side * CATCH_A);
      disturb(cx, cy, 1.1, 1.5);
      spawn(cx, cy, 10, 30, 120);
    }

    // The buried blade stirs the water as it moves back.
    const pose = paddlePose();
    if (pose.wet) {
      const [bx, by] = bladeTip(pose.theta);
      disturb(bx, by, 0.8, 0.12);
    }

    // Bow wave.
    const [fx0, fy0] = toWorld(L / 2, 0);
    disturb(fx0, fy0, 0.8, 0.16);
    if (Math.random() < 0.25) spawn(fx0, fy0, 1, 10, 40);
  }

  function hullPath(ctx, L, h) {
    const s = -L / 2, b = L / 2, m = -L * 0.03;
    ctx.beginPath();
    ctx.moveTo(s, 0);
    // Nearly straight sides from each tip to the widest point, like the design drawing.
    ctx.quadraticCurveTo((s + m) / 2, -h * 0.68, m, -h);
    ctx.quadraticCurveTo((m + b) / 2, -h * 0.66, b, 0);
    ctx.quadraticCurveTo((m + b) / 2, h * 0.66, m, h);
    ctx.quadraticCurveTo((s + m) / 2, h * 0.68, s, 0);
    ctx.closePath();
  }

  function drawKayak() {
    const L = kayak.len;
    const h = kayak.half;
    const c = fx;
    c.save();
    c.translate(kayak.x, kayak.y);
    c.rotate(kayak.yaw);

    // The hull and its markings are drawn stern-to-the-right like the design
    // drawing (rudder fin under the right end), then mirrored so the bow, with
    // its long Green POR stripe, leads in the direction of travel.
    c.save();
    c.scale(-1, 1);

    // Hull with a soft shadow on the water.
    c.shadowColor = 'rgba(0, 0, 0, 0.45)';
    c.shadowBlur = h * 1.6;
    c.shadowOffsetY = h * 0.5;
    const g = c.createLinearGradient(0, -h, 0, h);
    g.addColorStop(0, '#3a463e');
    g.addColorStop(0.45, '#56645a');
    g.addColorStop(0.55, HULL);
    g.addColorStop(1, '#333e37');
    c.fillStyle = g;
    hullPath(c, L, h);
    c.fill();
    c.shadowColor = 'transparent';

    // Green POR stripe along the front deck, tapering to the bow.
    c.fillStyle = POR;
    c.beginPath();
    c.moveTo(-L * 0.47, 0);
    c.lineTo(-L * 0.135, -h * 0.13);
    c.lineTo(-L * 0.135, h * 0.13);
    c.closePath();
    c.fill();
    c.strokeStyle = LIME;
    c.lineWidth = Math.max(0.6, h * 0.05);
    c.beginPath();
    c.moveTo(-L * 0.44, 0);
    c.lineTo(-L * 0.14, 0);
    c.stroke();

    // Black cockpit area: pointed toward the bow, rounded behind the paddler.
    const cg = c.createLinearGradient(0, -h, 0, h);
    cg.addColorStop(0, '#2e2e2e');
    cg.addColorStop(0.5, '#1c1c1c');
    cg.addColorStop(1, '#121212');
    c.fillStyle = cg;
    c.beginPath();
    c.moveTo(-L * 0.14, 0);
    c.quadraticCurveTo(-L * 0.07, -h * 0.96, 0, -h * 0.92);
    c.lineTo(L * 0.06, -h * 0.84);
    c.quadraticCurveTo(L * 0.09, -h * 0.6, L * 0.09, 0);
    c.quadraticCurveTo(L * 0.09, h * 0.6, L * 0.06, h * 0.84);
    c.lineTo(0, h * 0.92);
    c.quadraticCurveTo(-L * 0.07, h * 0.96, -L * 0.14, 0);
    c.closePath();
    c.fill();

    // White speed marks on the cockpit cover.
    for (const dir of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const y = dir * h * (0.36 + i * 0.12);
        const sg = c.createLinearGradient(-L * 0.1, 0, -L * 0.03, 0);
        sg.addColorStop(0, 'rgba(255, 255, 255, 0)');
        sg.addColorStop(1, 'rgba(255, 255, 255, 0.85)');
        c.strokeStyle = sg;
        c.lineWidth = Math.max(0.5, h * 0.045);
        c.beginPath();
        c.moveTo(-L * 0.1, y);
        c.lineTo(-L * 0.03, y);
        c.stroke();
      }
    }

    // Small black arrow on the rear deck, pointing forward, and the stern mount.
    c.fillStyle = '#141414';
    c.beginPath();
    c.moveTo(L * 0.14, 0);
    c.lineTo(L * 0.19, -h * 0.16);
    c.lineTo(L * 0.175, 0);
    c.lineTo(L * 0.19, h * 0.16);
    c.closePath();
    c.fill();
    c.beginPath();
    c.ellipse(L * 0.41, 0, h * 0.2, h * 0.14, 0, 0, Math.PI * 2);
    c.fill();

    c.restore();

    // Paddle (facing the direction of travel, so not mirrored).
    const b = kayak.body;
    const pose = paddlePose();
    const hx = HANDS_X * L;
    const r = L * 0.205;
    const dx = Math.cos(pose.theta), dy = Math.sin(pose.theta);
    const ends = [
      { x: hx + dx * r, y: dy * r, wet: pose.wet },
      { x: hx - dx * r, y: -dy * r, wet: false },
    ];
    c.strokeStyle = '#0d0d0d';
    c.lineWidth = Math.max(1.2, b * 0.14);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(ends[1].x, ends[1].y);
    c.lineTo(ends[0].x, ends[0].y);
    c.stroke();
    for (const [i, e] of ends.entries()) {
      const dir = i === 0 ? 1 : -1;
      c.save();
      c.translate(e.x + dx * dir * L * 0.035, e.y + dy * dir * L * 0.035);
      c.rotate(pose.theta);
      c.globalAlpha = e.wet ? 0.35 : 1;
      c.fillStyle = '#0d0d0d';
      c.beginPath();
      c.ellipse(0, 0, L * (e.wet ? 0.04 : 0.048), b * (e.wet ? 0.3 : 0.4), 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // Paddler: arms to the shaft, shoulders twisting with the stroke, head.
    const twist = (pose.theta - kayak.side * Math.PI / 2) * 0.35;
    const sx = SEAT_X * L; // shoulders, at the back of the cockpit opening
    c.strokeStyle = '#c99a7a';
    c.lineWidth = Math.max(1.5, b * 0.24);
    for (const dir of [-1, 1]) {
      const shx = sx + Math.sin(twist) * b * 0.95 * -dir;
      const shy = dir * Math.cos(twist) * b * 0.95;
      c.beginPath();
      c.moveTo(shx, shy);
      c.lineTo(hx + dx * r * 0.3 * (dir === Math.sign(dy || 1) ? 1 : -1), dy * r * 0.3 * (dir === Math.sign(dy || 1) ? 1 : -1));
      c.stroke();
    }
    c.save();
    c.translate(sx, 0);
    c.rotate(twist);
    // Shoulders in the club singlet (sleeveless, so skin at the outer edges):
    // white across the top, fading toward the blue lower back behind.
    c.fillStyle = '#c99a7a';
    c.beginPath();
    c.ellipse(0, 0, b * 0.42, b * 1.08, 0, 0, Math.PI * 2);
    c.fill();
    const singlet = c.createLinearGradient(-b * 0.45, 0, b * 0.3, 0);
    singlet.addColorStop(0, '#2a5cc0');
    singlet.addColorStop(0.35, '#aabde4');
    singlet.addColorStop(0.7, '#f4f6fa');
    c.fillStyle = singlet;
    c.beginPath();
    c.ellipse(-b * 0.03, 0, b * 0.4, b * 0.8, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
    c.fillStyle = '#2a1f18';
    c.beginPath();
    c.arc(sx + b * 0.06, 0, b * 0.4, 0, Math.PI * 2);
    c.fill();

    c.restore();
  }

  /* ------------------------------ loop ------------------------------ */

  let time = 8;
  let last = 0;
  let acc = 0;
  let running = false;
  let inView = true;
  let nextDrop = 1.2;

  function render() {
    gl.uniform2f(uRes, glCanvas.width, glCanvas.height);
    gl.uniform2f(uCss, W, H);
    gl.uniform1f(uTime, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;

    // Occasional small ripple so the water looks alive before anyone touches it.
    nextDrop -= dt;
    if (nextDrop <= 0) {
      const x = W * (0.45 + Math.random() * 0.5);
      const y = H * (0.15 + Math.random() * 0.75);
      disturb(x, y, 1.0, 1.0);
      spawn(x, y, 5, 20, 70);
      nextDrop = 1.8 + Math.random() * 3;
    }

    // Fixed 60 Hz simulation steps; skip entirely once the water has calmed down.
    quietSince += dt;
    if (quietSince < 8) {
      acc += dt;
      let n = 0;
      while (acc >= 1 / 60 && n < 3) { stepSim(); acc -= 1 / 60; n++; }
      if (n === 3) acc = 0;
      upload();
    }

    updateKayak(dt);
    updateParticles(dt);
    render();
    drawParticles();
    drawKayak();

    if (inView && !document.hidden && !lost) requestAnimationFrame(frame);
    else running = false;
  }

  function start() {
    if (running || reduceMotion || lost || !W) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }

  function resize() {
    W = hero.clientWidth;
    H = hero.clientHeight;
    if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1;
    // Cap the shader's pixel count so big or high-DPI screens stay smooth.
    const scale = Math.min(dpr, 1.5, Math.sqrt(2.4e6 / (W * H)));
    glCanvas.width = Math.round(W * scale);
    glCanvas.height = Math.round(H * scale);
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);

    const fdpr = Math.min(dpr, 2);
    fxCanvas.width = Math.round(W * fdpr);
    fxCanvas.height = Math.round(H * fdpr);
    fx.setTransform(fdpr, 0, 0, fdpr, 0, 0);

    cols = Math.max(16, Math.round(W / CELL));
    rows = Math.max(16, Math.round(H / CELL));
    cw = W / cols;
    ch = H / rows;
    cur = new Float32Array(cols * rows);
    prev = new Float32Array(cols * rows);
    pixels = new Uint8ClampedArray(cols * rows * 4);
    upload();
    seedDrift();
    sizeKayak();

    if (reduceMotion) {
      render();
      drawParticles();
      drawKayak();
    } else {
      start();
    }
  }

  /* ------------------------------ input ------------------------------ */

  if (!reduceMotion) {
    let lastPt = null;

    hero.addEventListener('pointermove', (e) => {
      const rect = hero.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const now = performance.now();
      if (lastPt && now - lastPt.t < 120) {
        const dx = x - lastPt.x;
        const dy = y - lastPt.y;
        const dist = Math.hypot(dx, dy);
        const secs = Math.max(0.004, (now - lastPt.t) / 1000);
        const speed = dist / secs;
        const steps = Math.min(24, Math.max(1, Math.ceil(dist / (cw * 1.5))));
        // Sharp, small impulses break up into several thin rings, like real ripples.
        const strength = Math.min(1.1, 0.3 + speed * 0.0009);
        for (let s = 1; s <= steps; s++) {
          const px = lastPt.x + (dx * s) / steps;
          const py = lastPt.y + (dy * s) / steps;
          disturb(px, py, 0.9, strength);
          if (Math.random() < 0.35 + strength) spawn(px, py, 1 + ((speed / 600) | 0), 30, 90 + speed * 0.08, dx / secs, dy / secs);
        }
      }
      lastPt = { x, y, t: now };
      start();
    });

    hero.addEventListener('pointerleave', () => { lastPt = null; });

    hero.addEventListener('pointerdown', (e) => {
      if (e.target.closest('a, button')) return;
      const rect = hero.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      disturb(x, y, 1.5, 3.2);
      spawn(x, y, 46, 70, 330);
      start();
    });

    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) start();
    }).observe(hero);

    document.addEventListener('visibilitychange', () => { if (!document.hidden) start(); });
  }

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 120);
  });
  resize();
})();
