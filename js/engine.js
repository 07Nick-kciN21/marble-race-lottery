/*!
 * 彈珠賽跑抽籤 — 物理引擎與賽道產生器
 * 不依賴 DOM，可在瀏覽器或 Node.js 中執行。
 * 使用固定時間步長 + 種子亂數，相同「名單 + 種子」可重現相同結果。
 */
(function (global) {
  'use strict';

  const WIDTH = 640;          // 賽道寬度（世界座標）
  const GRAVITY = 900;        // 重力 px/s²
  const STEP = 1 / 60;        // 固定時間步長
  const SUBSTEPS = 10;        // 每步子步數（避免穿透）
  const MAX_SPEED = 1000;
  const FRICTION = 0.04;
  const E_MARBLE = 0.6;       // 彈珠互撞恢復係數
  const BUCKET = 80;          // 空間分桶高度
  const PAD = 40;
  const COUNTDOWN_STEPS = 180;
  const TIME_LIMIT_STEPS = 60 * 300; // 安全上限：5 分鐘

  // ---------- 亂數 ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function makeRng(s) { return mulberry32(hashString(String(s))); }
  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }
  function randomSeed() { return String(Math.floor(100000 + Math.random() * 900000)); }

  function colorFor(i) {
    const h = Math.round((i * 137.508) % 360);
    return { color: `hsl(${h} 80% 58%)`, dark: `hsl(${h} 70% 28%)` };
  }

  // ---------- 賽道產生 ----------
  const LABELS = {
    pegs: '釘板區', zigzag: '之字坡道', spinner: '旋轉風車',
    bumper: '彈跳區', funnel: '漏斗', start: '起跑區'
  };
  const MAX_BALLS = 600;
  const MIN_RADIUS = 2;
  const MAX_RADIUS = 14;
  function autoRadius(n) { return n > 300 ? 2.3 : n > 150 ? 2.7 : n > 60 ? 3.3 : 4; }

  function buildTrack(rng, radius, count) {
    const W = WIDTH, r = radius;
    const segs = [], pegs = [], spinners = [], sections = [];
    const seg = (x1, y1, x2, y2, extra) =>
      segs.push(Object.assign({ x1, y1, x2, y2, t: 3, e: 0.4 }, extra));
    const peg = (x, y, pr, extra) =>
      pegs.push(Object.assign({ x, y, r: pr, e: 0.5, hit: -99 }, extra));

    // 起跑區：彈珠排在閘門上方
    const cell = 2 * r + 4;
    const perRow = Math.floor((W - 24) / cell);
    const rows = Math.ceil(count / perRow);
    const gateY = 40 + rows * cell + 30;
    const spawn = [];
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / perRow), col = i % perRow;
      const inRow = Math.min(perRow, count - row * perRow);
      const x0 = (W - inRow * cell) / 2 + cell / 2;
      spawn.push({ x: x0 + col * cell + (rng() - 0.5) * 2, y: gateY - 4 - r - row * cell });
    }
    seg(0, gateY, W, gateY, { gate: true, t: 4 });
    sections.push({ type: 'start', label: LABELS.start, y0: 0, y1: gateY + 20 });

    function pegField(y0) {
      const rowsN = 6 + Math.floor(rng() * 4);
      const sx = 2 * r + 26, sy = 2 * r + 18, pr = 5;
      const minWall = 2 * r + pr + 8;
      let y = y0 + 20;
      for (let i = 0; i < rowsN; i++) {
        const off = (i % 2) ? sx / 2 : 0;
        for (let x = sx / 2 + off; x < W; x += sx) {
          if (x < minWall || x > W - minWall) continue;
          peg(x + (rng() - 0.5) * 6, y + (rng() - 0.5) * 4, pr);
        }
        y += sy;
      }
      return y + 20;
    }

    function zigzag(y0) {
      const n = 3 + Math.floor(rng() * 3);
      const gap = Math.max(4 * r + 20, 64);
      const drop = 70 + rng() * 40;
      let dir = rng() < 0.5 ? 1 : -1;
      let y = y0 + 10;
      for (let i = 0; i < n; i++) {
        if (dir === 1) seg(0, y, W - gap, y + drop);
        else seg(W, y, gap, y + drop);
        y += drop + 2 * r + 26;
        dir = -dir;
      }
      return y + 10;
    }

    function spinnerField(y0) {
      const rowsN = 2 + Math.floor(rng() * 2);
      let y = y0 + 10;
      for (let k = 0; k < rowsN; k++) {
        const cnt = (k % 2 === 0) ? 3 : 2;
        const slot = W / cnt;
        const L = Math.min(slot / 2 - (2 * r + 14), 120);
        y += L + 10;
        for (let j = 0; j < cnt; j++) {
          const cx = slot * (j + 0.5);
          const omega = (1.4 + rng() * 1.8) * (rng() < 0.5 ? -1 : 1);
          spinners.push({ cx, cy: y, L, angle: rng() * Math.PI, omega, t: 5, e: 0.5, x1: 0, y1: 0, x2: 0, y2: 0 });
          peg(cx, y, 7, { hub: true });
        }
        y += L + 2 * r + 16;
      }
      return y + 10;
    }

    function bumperField(y0) {
      const rowsN = 3 + Math.floor(rng() * 2);
      let y = y0 + 40;
      for (let k = 0; k < rowsN; k++) {
        const cnt = (k % 2 === 0) ? 4 : 3;
        const slot = W / cnt;
        for (let j = 0; j < cnt; j++) {
          const br = 16 + rng() * 8;
          peg(slot * (j + 0.5) + (rng() - 0.5) * 20, y + (rng() - 0.5) * 16, br, { e: 0.95, bumper: true });
        }
        y += 80;
      }
      return y + 10;
    }

    function funnel(y0) {
      const g = Math.max(8 * r + 10, 90);
      const h = 240;
      seg(0, y0, W / 2 - g / 2, y0 + h);
      seg(W, y0, W / 2 + g / 2, y0 + h);
      peg(W / 2 + (rng() - 0.5) * 10, y0 + h + 50, 8);
      return y0 + h + 90;
    }

    const builders = { pegs: pegField, zigzag, spinner: spinnerField, bumper: bumperField, funnel };
    let y = gateY + 30;
    const add = (type) => {
      const y0 = y;
      y = builders[type](y);
      sections.push({ type, label: LABELS[type], y0, y1: y });
    };

    add('pegs');
    const pool = shuffle(['zigzag', 'spinner', 'bumper', 'pegs', 'zigzag', 'spinner'], rng)
      .slice(0, 4 + Math.floor(rng() * 2));
    pool.forEach((t, i) => { add(t); if (i % 2 === 1) add('funnel'); });
    if (sections[sections.length - 1].type !== 'funnel') add('funnel');

    const finishY = y + 50;
    spinners.forEach(updateSpinner);

    // 檢查某點周圍是否沒有障礙物
    function isClear(px, py, clr) {
      for (const s of segs) {
        if (s.gate) continue;
        closest(px, py, s.x1, s.y1, s.x2, s.y2);
        if (Math.hypot(px - qx, py - qy) < clr + s.t) return false;
      }
      for (const p of pegs) if (Math.hypot(px - p.x, py - p.y) < clr + p.r) return false;
      for (const s of spinners) if (Math.hypot(px - s.cx, py - s.cy) < clr + s.L) return false;
      return true;
    }

    // 重力波：隨機位置、向外擴散的脈動力場
    const waves = [];
    const waveCount = 2 + Math.floor((finishY - gateY) / 1400);
    for (let i = 0; i < waveCount; i++) {
      const R = 70 + rng() * 50;
      waves.push({
        x: 70 + rng() * (W - 140),
        y: gateY + 160 + rng() * (finishY - gateY - 360),
        R,
        A: 1500 + rng() * 900,
        w: Math.PI * 2 * (0.5 + rng() * 0.5),
        k: Math.PI * 2 / 55,
        phase: rng() * Math.PI * 2
      });
    }

    // 傳送門：一律從下方（入口）傳送到上方（出口）
    const portals = [];
    const pairCount = 2 + (finishY - gateY > 3600 ? 1 : 0);
    const PR = 22;
    for (let i = 0; i < pairCount; i++) {
      for (let tries = 0; tries < 400; tries++) {
        const iy = gateY + 700 + rng() * (finishY - gateY - 820);
        const ix = 40 + rng() * (W - 80);
        const oy = iy - (300 + rng() * 700);
        const ox = 40 + rng() * (W - 80);
        if (oy < gateY + 80) continue;
        if (!isClear(ix, iy, PR + 2 * r + 4) || !isClear(ox, oy, PR + 2 * r + 6)) continue;
        if (portals.some(p => Math.hypot(p.ix - ix, p.iy - iy) < 80 || Math.hypot(p.ox - ox, p.oy - oy) < 80 ||
            Math.hypot(p.ix - ox, p.iy - oy) < 60 || Math.hypot(p.ox - ix, p.oy - iy) < 60)) continue;
        portals.push({ ix, iy, ox, oy, R: PR, used: -99 });
        break;
      }
    }

    return { width: W, segs, pegs, spinners, waves, portals, sections, spawn, gateY, finishY, height: finishY + 160 };
  }

  function updateSpinner(s) {
    const c = Math.cos(s.angle) * s.L, d = Math.sin(s.angle) * s.L;
    s.x1 = s.cx - c; s.y1 = s.cy - d; s.x2 = s.cx + c; s.y2 = s.cy + d;
  }

  function buildBuckets(track) {
    const nb = Math.ceil(track.height / BUCKET) + 1;
    const buckets = [];
    for (let i = 0; i < nb; i++) buckets.push({ segs: [], pegs: [], spins: [] });
    const add = (key, obj, ymin, ymax) => {
      const a = Math.max(0, Math.floor((ymin - PAD) / BUCKET));
      const b = Math.min(nb - 1, Math.floor((ymax + PAD) / BUCKET));
      for (let i = a; i <= b; i++) buckets[i][key].push(obj);
    };
    track.segs.forEach(s => add('segs', s, Math.min(s.y1, s.y2), Math.max(s.y1, s.y2)));
    track.pegs.forEach(p => add('pegs', p, p.y - p.r, p.y + p.r));
    track.spinners.forEach(s => add('spins', s, s.cy - s.L, s.cy + s.L));
    return buckets;
  }

  // ---------- 碰撞 ----------
  let qx = 0, qy = 0;
  function closest(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    qx = x1 + dx * t; qy = y1 + dy * t;
  }

  // 回傳碰撞後法向速度（無碰撞則 -1）
  function resolve(m, nx, ny, pen, e, svx, svy) {
    m.x += nx * pen; m.y += ny * pen;
    let rvx = m.vx - svx, rvy = m.vy - svy;
    const vn = rvx * nx + rvy * ny;
    if (vn >= 0) return -1;
    const jn = -(1 + e) * vn;
    rvx += jn * nx; rvy += jn * ny;
    const tx = -ny, ty = nx;
    const vt = rvx * tx + rvy * ty;
    const f = Math.min(Math.abs(vt), FRICTION * jn) * Math.sign(vt);
    rvx -= f * tx; rvy -= f * ty;
    m.vx = rvx + svx; m.vy = rvy + svy;
    return -e * vn;
  }

  function hitCircle(m, cx, cy, cr, e) {
    const dx = m.x - cx, dy = m.y - cy;
    const min = m.r + cr;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min || d2 < 1e-9) return null;
    const d = Math.sqrt(d2);
    const nx = dx / d, ny = dy / d;
    return { nx, ny, out: resolve(m, nx, ny, min - d, e, 0, 0) };
  }

  // ---------- 比賽 ----------
  class Race {
    // entries: [{ name, count }]，count 為該參賽者的彈珠數（權重）
    // shuffleCount: 「隨機分布」次數，會改變起跑位置但仍可重現
    constructor({ entries, names, seed, shuffleCount = 0, radius = 0 }) {
      if (!entries) entries = names.map(name => ({ name, count: 1 }));
      this.seed = String(seed);
      this.shuffleCount = shuffleCount | 0;
      this.entries = entries.map(e => ({ name: e.name, count: Math.max(1, e.count | 0) }));
      this.names = this.entries.map(e => e.name);
      // 總數超過上限時按比例縮減，維持各人機率比例
      const total = this.entries.reduce((s, e) => s + e.count, 0);
      if (total > MAX_BALLS) {
        const k = MAX_BALLS / total;
        this.entries.forEach(e => { e.count = Math.max(1, Math.floor(e.count * k)); });
      }
      const balls = [];
      this.entries.forEach((e, idx) => { for (let k = 0; k < e.count; k++) balls.push(idx); });
      const n = balls.length;
      // 彈珠尺寸：有指定就用指定值，否則依球數自動決定
      this.autoRadius = autoRadius(n);
      this.radius = radius > 0 ? Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, +radius)) : this.autoRadius;
      this.track = buildTrack(makeRng('track:' + this.seed), this.radius, n);
      this.buckets = buildBuckets(this.track);
      this.rng = makeRng('sim:' + this.seed);
      this.simTime = 0;

      const orderKey = 'order:' + this.seed + (this.shuffleCount ? ':' + this.shuffleCount : '');
      const order = shuffle(balls, makeRng(orderKey));
      this.marbles = order.map((idx, k) => {
        const p = this.track.spawn[k];
        const c = colorFor(idx);
        return {
          id: idx, name: this.entries[idx].name, color: c.color, dark: c.dark,
          x: p.x, y: p.y, vx: 0, vy: 0, r: this.radius,
          finished: false, rank: 0, time: 0, portals: 0,
          chkX: p.x, chkY: p.y, chkT: 0, bestY: p.y, bestT: 0
        };
      });
      this.active = this.marbles.slice();
      this.finishOrder = [];
      this.state = 'ready';        // ready → countdown → running → finished
      this.gateOpen = false;
      this.steps = 0;
      this.startStep = 0;
      this.countdown = 0;
    }

    get time() { return this.state === 'running' || this.state === 'finished'
      ? (this.steps - this.startStep) * STEP : 0; }

    start() {
      if (this.state !== 'ready') return;
      this.state = 'countdown';
      this.countdown = COUNTDOWN_STEPS;
    }

    step() {
      if (this.state === 'finished') return;
      if (this.state === 'countdown' && --this.countdown <= 0) {
        this.state = 'running';
        this.gateOpen = true;
        this.startStep = this.steps;
      }
      for (let s = 0; s < SUBSTEPS; s++) this.substep(STEP / SUBSTEPS);
      this.steps++;
      if (this.state === 'running') {
        this.unstick();
        if (this.steps - this.startStep > TIME_LIMIT_STEPS) this.forceFinish();
        if (this.active.length === 0) this.state = 'finished';
      }
    }

    substep(dt) {
      const T = this.track, W = T.width;
      for (const s of T.spinners) { s.angle += s.omega * dt; updateSpinner(s); }

      const act = this.active;
      this.simTime += dt;
      const t = this.simTime;
      for (const m of act) {
        m.vy += GRAVITY * dt;
        for (const g of T.waves) {
          const dx = m.x - g.x, dy = m.y - g.y, d2 = dx * dx + dy * dy;
          if (d2 < g.R * g.R && d2 > 1) {
            const d = Math.sqrt(d2);
            const f = g.A * Math.sin(g.w * t - g.k * d + g.phase) * (1 - d / g.R) * dt / d;
            m.vx += dx * f; m.vy += dy * f;
          }
        }
        const sp = m.vx * m.vx + m.vy * m.vy;
        if (sp > MAX_SPEED * MAX_SPEED) {
          const k = MAX_SPEED / Math.sqrt(sp); m.vx *= k; m.vy *= k;
        }
        m.x += m.vx * dt; m.y += m.vy * dt;
      }

      for (const m of act) {
        const r = m.r;
        if (m.x < r) { m.x = r; if (m.vx < 0) m.vx = -m.vx * 0.4; }
        else if (m.x > W - r) { m.x = W - r; if (m.vx > 0) m.vx = -m.vx * 0.4; }
        if (m.y < r) { m.y = r; if (m.vy < 0) m.vy = 0; }

        const bi = Math.max(0, Math.min(this.buckets.length - 1, Math.floor(m.y / BUCKET)));
        const b = this.buckets[bi];

        for (const s of b.segs) {
          if (s.gate && this.gateOpen) continue;
          closest(m.x, m.y, s.x1, s.y1, s.x2, s.y2);
          const dx = m.x - qx, dy = m.y - qy, min = r + s.t;
          const d2 = dx * dx + dy * dy;
          if (d2 < min * min && d2 > 1e-9) {
            const d = Math.sqrt(d2);
            resolve(m, dx / d, dy / d, min - d, s.e, 0, 0);
          }
        }
        for (const s of b.spins) {
          closest(m.x, m.y, s.x1, s.y1, s.x2, s.y2);
          const dx = m.x - qx, dy = m.y - qy, min = r + s.t;
          const d2 = dx * dx + dy * dy;
          if (d2 < min * min && d2 > 1e-9) {
            const d = Math.sqrt(d2);
            const svx = -s.omega * (qy - s.cy), svy = s.omega * (qx - s.cx);
            resolve(m, dx / d, dy / d, min - d, s.e, svx, svy);
          }
        }
        for (const p of b.pegs) {
          const h = hitCircle(m, p.x, p.y, p.r, p.e);
          if (h && p.bumper && h.out >= 0) {
            if (h.out < 260) { m.vx += h.nx * (260 - h.out); m.vy += h.ny * (260 - h.out); }
            p.hit = this.steps;
          }
        }
        if (this.gateOpen) this.teleport(m);
      }

      // 彈珠互撞（依 y 排序後掃描）
      act.sort((a, b) => a.y - b.y);
      for (let i = 0; i < act.length; i++) {
        const a = act[i];
        for (let j = i + 1; j < act.length; j++) {
          const c = act[j];
          const min = a.r + c.r;
          if (c.y - a.y > min) break;
          const dx = c.x - a.x, dy = c.y - a.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= min * min || d2 < 1e-9) continue;
          const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
          const pen = (min - d) / 2;
          a.x -= nx * pen; a.y -= ny * pen; c.x += nx * pen; c.y += ny * pen;
          const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
          if (rv < 0) {
            const jn = -(1 + E_MARBLE) * rv / 2;
            a.vx -= jn * nx; a.vy -= jn * ny; c.vx += jn * nx; c.vy += jn * ny;
          }
        }
      }

      // 終點判定
      if (this.state === 'running') {
        for (let i = act.length - 1; i >= 0; i--) {
          const m = act[i];
          if (m.y > T.finishY) {
            m.finished = true;
            m.time = (this.steps - this.startStep) * STEP;
            this.finishOrder.push(m);
            m.rank = this.finishOrder.length;
            act.splice(i, 1);
          }
        }
      }
    }

    // 傳送門：每顆彈珠每個傳送門只會被傳送一次，避免無限循環
    teleport(m) {
      const P = this.track.portals;
      for (let i = 0; i < P.length; i++) {
        if (m.portals & (1 << i)) continue;
        const p = P[i];
        const dx = m.x - p.ix, dy = m.y - p.iy;
        if (dx * dx + dy * dy < p.R * p.R) {
          m.portals |= (1 << i);
          m.x = p.ox + (this.rng() - 0.5) * p.R;
          m.y = p.oy + (this.rng() - 0.5) * p.R * 0.5;
          m.vx *= 0.4; m.vy = 0;
          m.bestY = m.y; m.bestT = 0; m.chkX = m.x; m.chkY = m.y;
          p.used = this.steps;
          return;
        }
      }
    }

    // 卡住偵測：原地不動或長時間沒有前進就輕推一下
    unstick() {
      for (const m of this.active) {
        m.chkT += STEP;
        if (m.chkT >= 1.2) {
          if (Math.hypot(m.x - m.chkX, m.y - m.chkY) < 8) this.nudge(m, 1);
          m.chkX = m.x; m.chkY = m.y; m.chkT = 0;
        }
        if (m.y > m.bestY + 5) { m.bestY = m.y; m.bestT = 0; }
        else if ((m.bestT += STEP) > 6) { this.nudge(m, 1.6); m.bestT = 0; }
      }
    }
    nudge(m, k) {
      m.vx += (this.rng() - 0.5) * 500 * k;
      m.vy -= (150 + this.rng() * 200) * k;
    }

    forceFinish() {
      this.active.sort((a, b) => b.y - a.y).forEach(m => {
        m.finished = true; m.time = this.time;
        this.finishOrder.push(m); m.rank = this.finishOrder.length;
      });
      this.active = [];
    }

    // 目前排名：已完賽依序，其餘依前進距離
    ranking() {
      return this.finishOrder.concat(this.active.slice().sort((a, b) => b.y - a.y));
    }
  }

  const api = { Race, WIDTH, STEP, MAX_BALLS, MIN_RADIUS, MAX_RADIUS, autoRadius, randomSeed, makeRng };
  global.MarbleEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
