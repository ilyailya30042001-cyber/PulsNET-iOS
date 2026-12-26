'use strict';
// Живые обои стартовой страницы и «котик со снежинками». Рисуется на canvas, без внешних файлов.

/* ================= живые обои ================= */
const LiveWall = (() => {
  const wrap = document.getElementById('livewall');
  const cv = document.getElementById('livewall-canvas');
  const video = document.getElementById('livewall-video');
  const img = document.getElementById('livewall-img');
  const ctx = cv.getContext('2d');
  let mode = '', scene = null, raf = 0, last = 0, visible = false, W = 0, H = 0, fileUrl = null, fileKey = null;

  const rnd = (a, b) => a + Math.random() * (b - a);

  function fit() {
    const r = wrap.getBoundingClientRect();
    const k = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round(r.width * k)), h = Math.max(1, Math.round(r.height * k));
    if (w === cv.width && h === cv.height) return false;
    cv.width = w; cv.height = h; W = w; H = h;
    return true;
  }

  // ---------- сцены ----------
  const SCENES = {
    snow: {
      init() {
        this.f = Array.from({ length: Math.round(W * H / 9000) + 60 }, () => this.flake(true));
      },
      flake(any) {
        const z = Math.random();
        return { x: rnd(0, W), y: any ? rnd(0, H) : -10, z, r: 1 + z * 3.2 * (W / 1400 + .4), vy: 20 + z * 60, ph: rnd(0, 6.28), sw: rnd(8, 30) };
      },
      draw(t, dt) {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#0a1630'); g.addColorStop(.6, '#1b3358'); g.addColorStop(1, '#3a5a86');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        // сугробы
        ctx.fillStyle = '#dfe9f5';
        ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += W / 24) ctx.lineTo(x, H - H * .06 - Math.sin(x / W * 7 + 1) * H * .02 - Math.sin(x / W * 17) * H * .008);
        ctx.lineTo(W, H); ctx.fill();
        for (const p of this.f) {
          p.y += p.vy * dt * (H / 900); p.x += Math.sin(t * .8 + p.ph) * p.sw * dt * .6;
          if (p.y > H + 10) Object.assign(p, this.flake(false));
          ctx.globalAlpha = .35 + p.z * .65;
          ctx.fillStyle = '#fff';
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
      },
    },
    stars: {
      init() {
        this.s = Array.from({ length: Math.round(W * H / 4000) + 80 }, () => ({ x: rnd(0, W), y: rnd(0, H), r: rnd(.4, 1.6) * Math.max(1, W / 1600), ph: rnd(0, 6.28), sp: rnd(.6, 2.4),
          c: Math.random() < .12 ? (Math.random() < .5 ? '#ffd9a8' : '#a8c8ff') : '#ffffff' }));
        this.shoot = null; this.next = 2;
      },
      draw(t, dt) {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#02030b'); g.addColorStop(.7, '#0b1236'); g.addColorStop(1, '#22164a');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        for (const s of this.s) {
          ctx.globalAlpha = .45 + .55 * (.5 + .5 * Math.sin(t * s.sp + s.ph));
          ctx.fillStyle = s.c; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
        this.next -= dt;
        if (!this.shoot && this.next <= 0) {
          this.shoot = { x: rnd(W * .1, W * .9), y: rnd(0, H * .4), vx: rnd(-1, 1) < 0 ? -W * .7 : W * .7, vy: H * .35, life: 0 };
          this.next = rnd(3, 8);
        }
        const sh = this.shoot;
        if (sh) {
          sh.life += dt; sh.x += sh.vx * dt; sh.y += sh.vy * dt;
          const len = .08;
          const gr = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * len, sh.y - sh.vy * len);
          gr.addColorStop(0, `rgba(255,255,255,${Math.max(0, 1 - sh.life)})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.strokeStyle = gr; ctx.lineWidth = 2 * Math.max(1, W / 1600);
          ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(sh.x - sh.vx * len, sh.y - sh.vy * len); ctx.stroke();
          if (sh.life > 1) this.shoot = null;
        }
      },
    },
    aurora: {
      init() { SCENES.stars.init.call(this); this.s.length = Math.round(this.s.length / 2); },
      draw(t) {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#010612'); g.addColorStop(1, '#071a2c');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        for (const s of this.s) {
          ctx.globalAlpha = .3 + .4 * (.5 + .5 * Math.sin(t * s.sp + s.ph));
          ctx.fillStyle = '#fff'; ctx.fillRect(s.x, s.y, s.r, s.r);
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'lighter';
        const bands = [['80,255,160', .32, .9, 0], ['120,200,255', .42, .7, 2], ['190,110,255', .26, 1.1, 4]];
        const step = Math.max(3, W / 260);
        for (const [rgb, base, sp, ph] of bands) {
          for (let x = 0; x < W; x += step) {
            const u = x / W;
            const y = H * (base + .08 * Math.sin(u * 5 + t * .25 * sp + ph) + .04 * Math.sin(u * 13 - t * .4 * sp));
            const len = H * (.18 + .1 * Math.sin(u * 9 + t * .3 + ph));
            const a = .2 + .12 * Math.sin(u * 20 + t * sp + ph);
            const gr = ctx.createLinearGradient(0, y - len, 0, y + len * .2);
            gr.addColorStop(0, `rgba(${rgb},0)`); gr.addColorStop(.8, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
            ctx.fillStyle = gr; ctx.fillRect(x, y - len, step + 1, len * 1.2);
          }
        }
        ctx.globalCompositeOperation = 'source-over';
        // силуэт леса
        ctx.fillStyle = '#020a12';
        ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += W / 70) {
          const hgt = H * (.07 + .05 * Math.abs(Math.sin(x * 12.9898 / W * 40)));
          ctx.lineTo(x, H - H * .03); ctx.lineTo(x + W / 140, H - hgt); ctx.lineTo(x + W / 70, H - H * .03);
        }
        ctx.lineTo(W, H); ctx.fill();
      },
    },
    flow: {
      init() {
        this.b = [['#7c4dff', .8, .6], ['#2979ff', .5, .9], ['#ff4081', .7, .4], ['#00bfa5', .4, .7], ['#ffab40', .6, .5]]
          .map(([c, a, b], i) => ({ c, a, b, ph: i * 1.7 }));
      },
      draw(t) {
        ctx.fillStyle = '#0d0b1e'; ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'lighter';
        const R = Math.max(W, H) * .55;
        for (const b of this.b) {
          const x = W * (.5 + .38 * Math.sin(t * .11 * b.a + b.ph)), y = H * (.5 + .38 * Math.cos(t * .09 * b.b + b.ph * 1.3));
          const gr = ctx.createRadialGradient(x, y, 0, x, y, R);
          gr.addColorStop(0, b.c + '88'); gr.addColorStop(1, b.c + '00');
          ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
        }
        ctx.globalCompositeOperation = 'source-over';
      },
    },
  };

  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (now - last < 33) return; // ~30 кадров в секунду: стартовой хватает, видеокарта отдыхает
    const dt = Math.min(.1, (now - last) / 1000 || .03);
    last = now;
    if (fit() && scene) scene.init();
    if (scene) scene.draw(now / 1000, dt);
  }

  function run() {
    cancelAnimationFrame(raf); raf = 0;
    const live = visible && !document.hidden;
    if (mode === 'file') {
      if (live && fileUrl && !video.hidden) video.play().catch(() => {}); else video.pause();
      return;
    }
    if (live && scene) { last = 0; raf = requestAnimationFrame(loop); }
  }

  /** Включить обои [m] (snow, stars, aurora, flow, file); для file — {mime, data, key}. */
  function show(m, file) {
    if (m !== mode) {
      mode = m;
      scene = SCENES[m] ? Object.create(SCENES[m]) : null;
      if (scene) { fit(); scene.init(); }
    }
    if (m === 'file' && file && file.key !== fileKey) {
      if (fileUrl) URL.revokeObjectURL(fileUrl);
      fileUrl = URL.createObjectURL(new Blob([file.data], { type: file.mime }));
      fileKey = file.key;
      const isGif = file.mime === 'image/gif';
      video.hidden = isGif; img.hidden = !isGif;
      if (isGif) { img.src = fileUrl; video.removeAttribute('src'); } else { video.src = fileUrl; img.removeAttribute('src'); }
    }
    cv.hidden = m === 'file';
    if (m !== 'file') { video.hidden = true; img.hidden = true; video.pause(); }
    else if (fileKey) { video.hidden = img.src === fileUrl; img.hidden = !video.hidden; }
    wrap.hidden = false;
    visible = true;
    run();
  }

  function hide() {
    visible = false;
    wrap.hidden = true;
    run();
  }

  /** Забыть своё видео (сменили или убрали). */
  function dropFile() {
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = null; fileKey = null;
    video.removeAttribute('src'); img.removeAttribute('src');
    if (mode === 'file') mode = '';
  }

  document.addEventListener('visibilitychange', run);
  window.addEventListener('resize', () => { if (visible && scene && fit()) scene.init(); });
  return { show, hide, dropFile, get fileKey() { return fileKey; } };
})();

/* ================= котик ловит снежинки ================= */
const CatPlay = (() => {
  const cv = document.getElementById('catplay');
  const btn = document.getElementById('catbtn');
  const score = document.getElementById('catscore');
  const ctx = cv.getContext('2d');
  // cat.png: 16 кадров по 179×200, котик смотрит вправо.
  // 0–7 — прыжок (присел, толчок, полёт, приземление, встал), 8–15 — бег.
  const CW = 179, CH = 200, GROUND = 0.972, IDLE = 7, CROUCH = 0;
  // голова в каждом кадре: [x0, y0, x1, y1] в долях кадра
  const HEAD = [[0.542,0.535,0.877,0.835],[0.536,0.235,0.883,0.535],[0.564,0.075,0.927,0.375],[0.531,0,0.888,0.3],[0.587,0.28,0.95,0.58],[0.581,0.485,0.916,0.785],[0.564,0.575,0.883,0.875],[0.553,0.395,0.883,0.695],[0.57,0.49,0.916,0.79],[0.559,0.485,0.894,0.785],[0.559,0.47,0.916,0.77],[0.531,0.445,0.899,0.745],[0.542,0.445,0.911,0.745],[0.581,0.425,0.966,0.725],[0.592,0.53,0.983,0.83],[0.564,0.47,0.916,0.77]];
  // окрас: серую шерсть перекрашиваем по яркости (тёмный → средний → светлый),
  // цветное (зелёные глаза, розовый нос и уши) не трогаем
  const COATS = {
    smoke: { name: 'Полосатик' },
    ginger: { name: 'Рыжик', c: [[84, 40, 14], [226, 136, 58], [255, 244, 228]] },
    coal: { name: 'Уголёк', c: [[12, 12, 16], [58, 58, 68], [176, 176, 190]] },
    snow: { name: 'Снежок', c: [[92, 96, 110], [232, 234, 240], [255, 255, 255]] },
    pink: { name: 'Зефирка', c: [[104, 40, 62], [240, 160, 188], [255, 240, 246]] },
  };
  let on = false, leaving = false, visible = false, raf = 0, last = 0, W = 0, H = 0, k = 1, DW = 100, DH = 112;
  let coatId = 'smoke', sheet = null;
  let flakes = [], fx = [], spawn = 0;
  const cat = { x: -9999, y: 0, vx: 0, face: 1, anim: 0, jump: null, wander: 0, wanderX: 0 };
  let caught = Number(localStorage.getItem('catCaught') || 0);
  const img = new Image();
  img.onload = () => buildSheet();
  img.src = 'cat.png';

  const rnd = (a, b) => a + Math.random() * (b - a);

  function recolor(data, c) {
    const T0 = 0.25, T1 = 0.62, T2 = 0.93;
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx && (mx - mn) / mx > 0.22) continue;
      const L = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
      let o;
      if (L <= T0) o = c[0].map(v => v * L / T0);
      else if (L <= T1) { const t = (L - T0) / (T1 - T0); o = c[0].map((v, j) => v + (c[1][j] - v) * t); }
      else if (L <= T2) { const t = (L - T1) / (T2 - T1); o = c[1].map((v, j) => v + (c[2][j] - v) * t); }
      else o = c[2];
      data[i] = o[0]; data[i + 1] = o[1]; data[i + 2] = o[2];
    }
  }

  function buildSheet() {
    if (!img.complete || !img.naturalWidth) return;
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const coat = COATS[coatId];
    if (coat.c) {
      const d = g.getImageData(0, 0, c.width, c.height);
      recolor(d.data, coat.c);
      g.putImageData(d, 0, 0);
    }
    sheet = c;
  }

  function setCoat(id) { coatId = COATS[id] ? id : 'smoke'; buildSheet(); }

  function fit() {
    const r = cv.getBoundingClientRect();
    k = window.devicePixelRatio || 1;
    const w = Math.round(r.width * k), h = Math.round(r.height * k);
    if (w !== cv.width || h !== cv.height) { cv.width = w; cv.height = h; }
    W = w; H = h;
    DW = Math.round(100 * k * Math.min(1.3, Math.max(.8, r.width / 1300)));
    DH = Math.round(DW * CH / CW);
  }

  // верх кадра, когда котик стоит на земле
  const ground = () => H - 6 * k - DH * GROUND;

  function frameIndex() {
    if (cat.jump) return Math.min(7, Math.floor(cat.jump.t / cat.jump.T * 8));
    if (Math.abs(cat.vx) > 25 * k) return 8 + (Math.floor(cat.anim) % 8);
    return IDLE;
  }
  function lift() {
    const j = cat.jump; if (!j) return 0;
    const u = (j.t / j.T - 0.12) / 0.74;
    return u > 0 && u < 1 ? j.h * 4 * u * (1 - u) : 0;
  }
  function headRect(fi = frameIndex()) {
    const h = HEAD[fi];
    const x0 = cat.face > 0 ? h[0] : 1 - h[2], x1 = cat.face > 0 ? h[2] : 1 - h[0];
    const pad = 4 * k, top = cat.y - lift();
    return { l: cat.x + x0 * DW - pad, r: cat.x + x1 * DW + pad, t: top + h[1] * DH - pad * 2, b: top + h[3] * DH };
  }
  // середина головы от левого края кадра, чтобы при развороте голова не прыгала
  const HEADMID = 0.73;

  function newFlake() {
    const r = Math.round(rnd(1.6, 2.6) * k);
    return { x: rnd(W * .04, W * .96), y: -20 * k, vy: rnd(45, 85) * k, r, ph: rnd(0, 6.28), sw: rnd(10, 26) * k, melt: 0 };
  }

  function drawFlake(f) {
    const p = f.r;
    ctx.globalAlpha = f.melt ? Math.max(0, 1 - f.melt * 2) : 1;
    ctx.fillStyle = '#ffffff';
    // пиксельная снежинка 5×5
    for (const [dx, dy] of [[0, -2], [0, -1], [0, 0], [0, 1], [0, 2], [-2, 0], [-1, 0], [1, 0], [2, 0], [-1, -1], [1, 1], [-1, 1], [1, -1]])
      ctx.fillRect(Math.round(f.x + dx * p), Math.round(f.y + dy * p), p, p);
    ctx.globalAlpha = 1;
  }

  function pickTarget(hx, catchY) {
    let best = null, bestT = Infinity;
    for (const f of flakes) {
      if (f.melt) continue;
      const tHit = (catchY - f.y) / f.vy;
      if (tHit < -0.05) continue;
      const reach = 330 * k * Math.max(tHit, 0) + 30 * k;
      if (Math.abs(f.x - hx) <= reach && tHit < bestT) { best = f; bestT = tHit; }
    }
    if (!best) for (const f of flakes) if (!f.melt && (!best || f.y > best.y)) best = f;
    return best;
  }

  function step(dt, t) {
    const g = ground();
    cat.y = g;
    const hr = headRect();
    const hx = (hr.l + hr.r) / 2, catchY = (hr.t + hr.b) / 2;
    let tx;
    const target = leaving ? null : pickTarget(hx, catchY);
    if (leaving) tx = cat.x + DW / 2 < W / 2 ? -DW * 3 : W + DW * 3;
    else if (target) tx = target.x;
    else { cat.wander -= dt; if (cat.wander <= 0) { cat.wanderX = rnd(W * .15, W * .85); cat.wander = rnd(2, 4); } tx = cat.wanderX; }
    const maxV = (leaving ? 380 : target ? 330 : 120) * k;
    const want = Math.max(-maxV, Math.min(maxV, (tx - hx) * 5));
    // в прыжке скорость не меняется
    if (!cat.jump) cat.vx += (want - cat.vx) * Math.min(1, dt * 8);
    if (!cat.jump && Math.abs(cat.vx) > 15 * k) {
      const face = cat.vx > 0 ? 1 : -1;
      if (face !== cat.face) { cat.x += (cat.face > 0 ? 1 : -1) * (2 * HEADMID - 1) * DW; cat.face = face; }
    }
    cat.x += cat.vx * (cat.jump && cat.jump.t < cat.jump.T * .12 ? .3 : 1) * dt;
    // прыжок за снежинкой, которая пролетит выше головы
    if (!cat.jump && target && Math.abs(target.x - hx) < 70 * k && Math.random() < dt * 6) {
      const T = .78, apex = cat.y + 0.15 * DH + 10 * k;
      const fy = target.y + target.vy * T * .45;
      const need = apex - fy;
      if (fy < catchY - 30 * k && need < 190 * k) cat.jump = { t: 0, T, h: Math.max(0, need) };
    }
    if (cat.jump) { cat.jump.t += dt; if (cat.jump.t >= cat.jump.T) cat.jump = null; }
    cat.anim += dt * Math.abs(cat.vx) / DW * 7;

    if (!leaving) {
      spawn -= dt;
      if (spawn <= 0) { flakes.push(newFlake()); spawn = rnd(.25, .6); }
    }
    for (const f of flakes) {
      if (f.melt) { f.melt += dt; continue; }
      f.y += f.vy * dt; f.x += Math.sin(t * 1.4 + f.ph) * f.sw * dt;
      if (f.x > hr.l && f.x < hr.r && f.y > hr.t && f.y < hr.b) {
        f.dead = true; caught++;
        localStorage.setItem('catCaught', String(caught));
        fx.push({ x: f.x, y: hr.t - 6 * k, life: 0, text: '+1' });
        for (let i = 0; i < 6; i++) fx.push({ x: f.x, y: f.y, vx: rnd(-90, 90) * k, vy: rnd(-160, -40) * k, life: 0, spark: true });
        renderScore();
      } else if (f.y >= H - 6 * k) f.melt = 0.001;
    }
    flakes = flakes.filter(f => !f.dead && f.melt < .5);
    for (const p of fx) {
      p.life += dt;
      if (p.spark) { p.vy += 400 * k * dt; p.x += p.vx * dt; p.y += p.vy * dt; } else p.y -= 40 * k * dt;
    }
    fx = fx.filter(p => p.life < (p.spark ? .5 : .9));
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const f of flakes) drawFlake(f);
    if (sheet) {
      const fi = frameIndex(), x = Math.round(cat.x), y = Math.round(cat.y - lift());
      ctx.save();
      if (cat.face < 0) { ctx.translate(x + DW, y); ctx.scale(-1, 1); } else ctx.translate(x, y);
      ctx.drawImage(sheet, fi * CW, 0, CW, CH, 0, 0, DW, DH);
      ctx.restore();
    }
    for (const p of fx) {
      if (p.spark) {
        ctx.globalAlpha = 1 - p.life * 2; ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(p.x), Math.round(p.y), 2 * k, 2 * k);
      } else {
        ctx.globalAlpha = 1 - p.life / .9;
        ctx.font = `700 ${Math.round(15 * k)}px ui-monospace, Consolas, monospace`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 3 * k; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = '#fff'; ctx.fillText(p.text, p.x, p.y);
      }
    }
    ctx.globalAlpha = 1;
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(.05, (now - last) / 1000 || .016);
    last = now;
    fit();
    step(dt, now / 1000);
    draw();
    // ушёл за край и снежинки растаяли — останавливаемся
    if (leaving && (cat.x < -DW * 1.5 || cat.x > W + DW * .5) && !flakes.length && !fx.length) stop();
  }

  function start() {
    if (raf || !visible || document.hidden) return;
    cv.hidden = false; last = 0;
    raf = requestAnimationFrame(loop);
  }
  function stop() {
    cancelAnimationFrame(raf); raf = 0;
    if (!on) { cv.hidden = true; flakes = []; fx = []; leaving = false; }
  }
  function pause() { cancelAnimationFrame(raf); raf = 0; cv.hidden = true; }

  function renderScore() {
    score.hidden = !(on && visible);
    score.textContent = '❄ ' + caught.toLocaleString('ru-RU');
    btn.classList.toggle('on', on);
    btn.title = on ? 'Убрать снегопад' : 'Снегопад';
  }

  function toggle() {
    on = !on;
    if (on) {
      leaving = false;
      fit();
      if (cat.x < -DW || cat.x > W) { // выбегает из-за края
        cat.face = Math.random() < .5 ? 1 : -1;
        cat.x = cat.face > 0 ? -DW : W; cat.y = ground(); cat.vx = 0; cat.jump = null;
      }
      start();
    } else leaving = true;
    renderScore();
  }

  /** Стартовая страница видна или нет (кнопку показываем только на ней). */
  function setVisible(v, showButton) {
    visible = v;
    btn.hidden = !(v && showButton);
    if (!showButton && on) { on = false; leaving = false; flakes = []; fx = []; cat.x = -9999; }
    if (v && (on || leaving)) start(); else pause();
    renderScore();
  }

  btn.innerHTML = typeof icon === 'function' ? icon('snow') : '❄';
  btn.addEventListener('click', toggle);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else if (visible && (on || leaving)) start(); });
  setCoat('smoke');
  return { toggle, setVisible, setCoat, COATS, get on() { return on; } };
})();
