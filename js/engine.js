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
  // 碰撞彈性（恢復係數，0 = 完全不彈、1 = 完全彈回）— 要調整彈跳感就改這裡
  const BOUNCE = {
    marble: 0.45,   // 彈珠互撞
    wall: 0.3,      // 左右牆
    ramp: 0.3,      // 坡道、壁架、漏斗
    peg: 0.38,      // 釘子
    spinner: 0.38,  // 風車葉片
    bumper: 0.75,   // 彈跳器
    bumperKick: 190 // 彈跳器最少彈出速度
  };
  const E_MARBLE = BOUNCE.marble;
  const CELL = 40;            // 障礙物空間網格大小
  const PAD = 20;
  const GRID_X0 = -80;        // 網格涵蓋牆外一段距離（障礙可穿過邊界）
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
    bumper: '彈跳區', funnel: '漏斗', finalFunnel: '終點漏斗', start: '起跑區', ledges: '壁架區'
  };
  const MAX_BALLS = 5000;
  const MIN_RADIUS = 1.5;
  const MAX_RADIUS = 14;
  // 球很多時限制大小，避免起跑區過高、賽道塞死
  function maxRadiusFor(n) {
    const cell = Math.sqrt((WIDTH - 24) * 1500 / Math.max(1, n));
    return Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, Math.floor((cell - 4) / 2 * 2) / 2));
  }
  function autoRadius(n) {
    const a = n > 2500 ? 1.5 : n > 1200 ? 1.8 : n > 600 ? 2 : n > 300 ? 2.3 : n > 150 ? 2.7 : n > 60 ? 3.3 : 4;
    return Math.min(a, maxRadiusFor(n));
  }

  function buildTrack(rng, radius, count) {
    const W = WIDTH, r = radius;
    const segs = [], pegs = [], spinners = [], sections = [];
    const seg = (x1, y1, x2, y2, extra) =>
      segs.push(Object.assign({ x1, y1, x2, y2, t: 3, e: BOUNCE.ramp }, extra));
    const peg = (x, y, pr, extra) =>
      pegs.push(Object.assign({ x, y, r: pr, e: BOUNCE.peg, hit: -99 }, extra));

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

    // 圓形障礙擺放規則：與牆、與其他圓的縫隙不能「小於一顆球」，
    // 否則球會卡住。障礙可以嵌入牆內（圓心在牆外或牆上）＝穿過邊界。
    const CLR = 2 * r + 6;
    function circleOk(x, y, pr) {
      if (x <= -pr + 2 || x >= W + pr - 2) return false;      // 完全在牆外看不到
      if (x > 0 && x - pr < CLR) return false;                // 左牆縫太窄
      if (x < W && (W - x) - pr < CLR) return false;          // 右牆縫太窄
      for (const p of pegs) {
        if (Math.abs(p.y - y) > p.r + pr + CLR) continue;
        if (Math.hypot(p.x - x, p.y - y) - p.r - pr < CLR) return false;
      }
      return true;
    }
    const wallX = (side, br) => side ? W + rng() * br * 0.6 : -rng() * br * 0.6;

    function pegField(y0) {
      const rowsN = 6 + Math.floor(rng() * 4);
      const sx = 2 * r + 26, sy = 2 * r + 18, pr = 5;
      let y = y0 + 20;
      for (let i = 0; i < rowsN; i++) {
        // 嵌在牆上的半圓突起
        for (const side of [0, 1]) {
          if (rng() < 0.45) {
            const br = 8 + rng() * 10;
            const x = wallX(side, br);
            if (circleOk(x, y, br)) peg(x, y, br, { wall: true });
          }
        }
        const off = (i % 2) ? sx / 2 : 0;
        for (let x = off - sx; x < W + sx; x += sx) {
          const px = x + (rng() - 0.5) * 6, py = y + (rng() - 0.5) * 4;
          if (circleOk(px, py, pr)) peg(px, py, pr);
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
        const out = 10 + rng() * 30; // 從牆外延伸進來
        if (dir === 1) seg(-out, y, W - gap, y + drop);
        else seg(W + out, y, gap, y + drop);
        y += drop + 2 * r + 26;
        dir = -dir;
      }
      return y + 10;
    }

    // dir：1 = 順時針（上方葉片往右）、-1 = 逆時針、省略 = 隨機
    function addSpinner(cx, cy, L, dir) {
      const sign = dir ? Math.sign(dir) : (rng() < 0.5 ? -1 : 1);
      const omega = (1.4 + rng() * 1.8) * sign;
      spinners.push({ cx, cy, L, angle: rng() * Math.PI, omega, t: 5, e: BOUNCE.spinner, x1: 0, y1: 0, x2: 0, y2: 0 });
      peg(cx, cy, 7, { hub: true });
    }

    function spinnerField(y0) {
      const rowsN = 2 + Math.floor(rng() * 2);
      let y = y0 + 10;
      for (let k = 0; k < rowsN; k++) {
        if (k % 2 === 0) {
          const slot = W / 3;
          const L = Math.min(slot / 2 - (2 * r + 14), 120);
          y += L + 10;
          for (let j = 0; j < 3; j++) addSpinner(slot * (j + 0.5), y, L);
          y += L + 2 * r + 16;
        } else {
          // 兩側風車的轉軸在牆上或牆外，葉片會掃過邊界
          const Le = 95 + rng() * 20;
          const Lm = Math.min(110, W / 2 - Le - (2 * r + 14) - 10);
          const L = Math.max(Le, Lm);
          y += L + 10;
          addSpinner(-rng() * Le * 0.3, y, Le);
          addSpinner(W + rng() * Le * 0.3, y, Le);
          addSpinner(W / 2, y, Lm);
          y += L + 2 * r + 16;
        }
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
          for (let tries = 0; tries < 6; tries++) {
            const br = 16 + rng() * 8;
            const bx = slot * (j + 0.5) + (rng() - 0.5) * 20, by = y + (rng() - 0.5) * 16;
            if (circleOk(bx, by, br)) { peg(bx, by, br, { e: BOUNCE.bumper, bumper: true }); break; }
          }
        }
        // 半嵌在牆裡的彈跳器
        if (cnt === 3) {
          for (const side of [0, 1]) {
            if (rng() < 0.75) {
              const br = 16 + rng() * 10;
              const bx = wallX(side, br), by = y + (rng() - 0.5) * 20;
              if (circleOk(bx, by, br)) peg(bx, by, br, { e: BOUNCE.bumper, bumper: true });
            }
          }
        }
        y += 80;
      }
      return y + 10;
    }

    // 壁架區：從牆外伸進來的斜板，左右交錯，中間永遠留一條通道
    function ledges(y0) {
      const n = 4 + Math.floor(rng() * 3);
      const maxSum = W - (2 * r + 40);
      let side = rng() < 0.5 ? 0 : 1, prev = 0, y = y0 + 20;
      for (let i = 0; i < n; i++) {
        const len = Math.min(110 + rng() * (maxSum / 2 - 50), maxSum - prev);
        const out = 20 + rng() * 30;
        const d = (len + out) * (0.18 + rng() * 0.15); // 坡度約 10°–18°
        if (side === 0) seg(-out, y, len, y + d);
        else seg(W + out, y, W - len, y + d);
        prev = len;
        side = rng() < 0.75 ? 1 - side : side;
        y += d + 2 * r + 40 + rng() * 30;
      }
      return y + 10;
    }

    function funnel(y0) {
      const g = Math.max(8 * r + 10, 90);
      const h = 240;
      seg(0, y0, W / 2 - g / 2, y0 + h, { oneSided: true });
      seg(W, y0, W / 2 + g / 2, y0 + h, { oneSided: true });
      peg(W / 2 + (rng() - 0.5) * 10, y0 + h + 50, 8);
      return y0 + h + 90;
    }

    // 最底部的漏斗：固定放一個大型旋轉風車，轉軸在出口上方，
    // 葉片會穿過漏斗壁並掃過出口，增加通過難度
    function finalFunnel(y0) {
      const g = Math.max(8 * r + 10, 90);
      const h = 260;
      seg(0, y0, W / 2 - g / 2, y0 + h, { oneSided: true });
      seg(W, y0, W / 2 + g / 2, y0 + h, { oneSided: true });
      const L = 120 + rng() * 50;
      // 轉向與最後一個斜坡相反：斜坡往右下（球往右滾）→ 風車逆時針，上方葉片往左迎向來球
      let dir = 0;
      for (let i = segs.length - 3; i >= 0; i--) {
        const sg = segs[i];
        if (sg.gate || sg.oneSided || sg.y1 === sg.y2) continue;
        const downhill = sg.y2 > sg.y1 ? Math.sign(sg.x2 - sg.x1) : Math.sign(sg.x1 - sg.x2);
        dir = -downhill;
        break;
      }
      addSpinner(W / 2, y0 + h - 45, L, dir);
      return y0 + h + Math.max(90, L - 20);
    }

    const builders = { pegs: pegField, zigzag, spinner: spinnerField, bumper: bumperField, funnel, finalFunnel, ledges };
    let y = gateY + 30;
    const add = (type) => {
      const y0 = y;
      y = builders[type](y);
      sections.push({ type, label: LABELS[type], y0, y1: y });
    };

    add('pegs');
    const pool = shuffle(['zigzag', 'spinner', 'bumper', 'pegs', 'ledges', 'spinner', 'ledges'], rng)
      .slice(0, 4 + Math.floor(rng() * 2));
    pool.forEach((t, i) => { add(t); if (i % 2 === 1 && i < pool.length - 1) add('funnel'); });
    add('finalFunnel');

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
    const segClear = (px, py, d) => segs.every(sg => {
      if (sg.gate) return true;
      closest(px, py, sg.x1, sg.y1, sg.x2, sg.y2);
      return Math.hypot(px - qx, py - qy) >= d;
    });
    for (let i = 0; i < waveCount; i++) {
      const R = 70 + rng() * 50;
      let x = 0, y = 0;
      for (let tries = 0; tries < 60; tries++) {
        x = rng() * W;               // 力場可以越過邊界
        y = gateY + 160 + rng() * (finishY - gateY - 360);
        if (segClear(x, y, R * 0.6)) break; // 中心避開坡道，避免把滾動中的球擋住
      }
      waves.push({
        x, y, R,
        A: 1200 + rng() * 700,
        w: Math.PI * 2 * (0.5 + rng() * 0.5),
        k: Math.PI * 2 / 55,
        phase: rng() * Math.PI * 2
      });
    }

    // 傳送門：一律從下方（入口）傳送到上方（出口）
    const portals = [];
    const pairCount = 2 + (finishY - gateY > 3600 ? 1 : 0);
    const PR = 22;
    // 從 (x, y) 往正上方看 len 距離，是否被線段擋住（onlyOneSided：只看漏斗壁）
    function rayBlocked(x, y, len, onlyOneSided) {
      for (const sg of segs) {
        if (sg.gate || (onlyOneSided && !sg.oneSided)) continue;
        const lo = Math.min(sg.x1, sg.x2) - sg.t, hi = Math.max(sg.x1, sg.x2) + sg.t;
        if (x < lo || x > hi) continue;
        const u = sg.x2 === sg.x1 ? 0 : Math.max(0, Math.min(1, (x - sg.x1) / (sg.x2 - sg.x1)));
        const sy = sg.y1 + (sg.y2 - sg.y1) * u;
        if (sy < y && sy > y - len) return true;
      }
      return false;
    }
    // 入口要「看得到天空」：正上方一段距離內沒有斜坡、壁架，也不在任何漏斗壁的下方
    function entryReachable(x, y, sky) {
      for (const dx of [-PR * 0.7, 0, PR * 0.7]) {
        const rx = Math.max(r + 1, Math.min(W - r - 1, x + dx));
        if (rayBlocked(rx, y, sky, false)) return false;
        if (rayBlocked(rx, y, 2000, true)) return false;
      }
      return true;
    }

    for (let i = 0; i < pairCount; i++) {
      for (let tries = 0; tries < 1600; tries++) {
        const sky = tries < 800 ? 350 : 180; // 先嚴格，放不下再放寬（仍不在斜坡正下方）
        const iy = gateY + 700 + rng() * (finishY - gateY - 820);
        const ix = 6 + rng() * (W - 12);
        const oy = iy - (300 + rng() * 700);
        const ox = PR + rng() * (W - 2 * PR);
        if (oy < gateY + 80) continue;
        if (!isClear(ix, iy, PR + 2 * r + 4) || !isClear(ox, oy, PR + 2 * r + 6)) continue;
        if (!entryReachable(ix, iy, sky)) continue;
        if (rayBlocked(ox, oy, 2000, true)) continue; // 出口不能在漏斗壁下方的死角
        if (portals.some(p => Math.hypot(p.ix - ix, p.iy - iy) < 80 || Math.hypot(p.ox - ox, p.oy - oy) < 80 ||
            Math.hypot(p.ix - ox, p.iy - oy) < 60 || Math.hypot(p.ox - ix, p.oy - iy) < 60)) continue;
        portals.push({ ix, iy, ox, oy, R: PR, used: -99 });
        break;
      }
    }

    // 終點下方要放得下所有完賽的球
    const trayRows = Math.ceil(count / Math.floor((W - 20) / cell));
    const height = finishY + Math.max(160, 60 + trayRows * cell + 40);
    return { width: W, segs, pegs, spinners, waves, portals, sections, spawn, gateY, finishY, height };
  }

  function updateSpinner(s) {
    const c = Math.cos(s.angle) * s.L, d = Math.sin(s.angle) * s.L;
    s.x1 = s.cx - c; s.y1 = s.cy - d; s.x2 = s.cx + c; s.y2 = s.cy + d;
  }

  // 二維網格：每格只存放可能碰到的障礙物
  function buildGrid(track) {
    const cols = Math.ceil((track.width - 2 * GRID_X0) / CELL) + 1;
    const rows = Math.ceil(track.height / CELL) + 1;
    const cells = new Array(cols * rows);
    for (let i = 0; i < cells.length; i++) cells[i] = { segs: [], pegs: [], spins: [] };
    const cx = (x) => Math.max(0, Math.min(cols - 1, Math.floor((x - GRID_X0) / CELL)));
    const cy = (y) => Math.max(0, Math.min(rows - 1, Math.floor(y / CELL)));
    const add = (key, obj, x0, y0, x1, y1) => {
      const a = cx(x0 - PAD), b = cx(x1 + PAD), c = cy(y0 - PAD), d = cy(y1 + PAD);
      for (let r = c; r <= d; r++) for (let q = a; q <= b; q++) cells[r * cols + q][key].push(obj);
    };
    track.segs.forEach(s => add('segs', s, Math.min(s.x1, s.x2) - s.t, Math.min(s.y1, s.y2) - s.t, Math.max(s.x1, s.x2) + s.t, Math.max(s.y1, s.y2) + s.t));
    track.pegs.forEach(p => add('pegs', p, p.x - p.r, p.y - p.r, p.x + p.r, p.y + p.r));
    track.spinners.forEach(s => add('spins', s, s.cx - s.L - s.t, s.cy - s.L - s.t, s.cx + s.L + s.t, s.cy + s.L + s.t));
    return { cells, cols, rows, at: (x, y) => cells[cy(y) * cols + cx(x)] };
  }

  // 彈珠互撞用的雜湊網格
  const HASH_SIZE = 1 << 16, HASH_MASK = HASH_SIZE - 1;
  const hashHead = new Int32Array(HASH_SIZE).fill(-1);
  let hashNext = new Int32Array(1024), hashCX = new Int32Array(1024), hashCY = new Int32Array(1024);
  const NB_X = [0, 1, -1, 0, 1], NB_Y = [0, 0, 1, 1, 1];
  const hashOf = (x, y) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) & HASH_MASK;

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
      this.maxRadius = maxRadiusFor(n);
      this.radius = radius > 0 ? Math.max(MIN_RADIUS, Math.min(this.maxRadius, +radius)) : this.autoRadius;
      this.track = buildTrack(makeRng('track:' + this.seed), this.radius, n);
      this.grid = buildGrid(this.track);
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
      // 按下開始前完全靜止：預覽等多久都不影響結果（可重現）
      if (this.state === 'finished' || this.state === 'ready') return;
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
      // 閘門打開前彈珠排在起跑格上不動（避免大量球互相擠壓、擠穿閘門）
      if (!this.gateOpen) return;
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
        if (m.x < r) { m.x = r; if (m.vx < 0) m.vx = -m.vx * BOUNCE.wall; }
        else if (m.x > W - r) { m.x = W - r; if (m.vx > 0) m.vx = -m.vx * BOUNCE.wall; }
        if (m.y < r) { m.y = r; if (m.vy < 0) m.vy = 0; }

        const b = this.grid.at(m.x, m.y);

        for (const s of b.segs) {
          if (s.gate && this.gateOpen) continue;
          // 單向牆（漏斗壁）：球若被擠到牆下方，推回上方
          if (s.oneSided) {
            const u = (m.x - s.x1) / (s.x2 - s.x1);
            if (u > 0 && u < 1) {
              const ly = s.y1 + (s.y2 - s.y1) * u;
              if (m.y > ly && m.y - ly < r + s.t + 12) {
                const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len = Math.hypot(dx, dy);
                let nx = dy / len, ny = -dx / len;
                if (ny > 0) { nx = -nx; ny = -ny; }
                closest(m.x, m.y, s.x1, s.y1, s.x2, s.y2);
                m.x = qx + nx * (r + s.t); m.y = qy + ny * (r + s.t);
                const vn = m.vx * nx + m.vy * ny;
                if (vn < 0) { m.vx -= (1 + BOUNCE.ramp) * vn * nx; m.vy -= (1 + BOUNCE.ramp) * vn * ny; }
                continue;
              }
            }
          }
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
            if (h.out < BOUNCE.bumperKick) { m.vx += h.nx * (BOUNCE.bumperKick - h.out); m.vy += h.ny * (BOUNCE.bumperKick - h.out); }
            p.hit = this.steps;
          }
        }
        if (this.gateOpen) this.teleport(m);
      }

      // 彈珠互撞（雜湊網格，只檢查相鄰格）
      const n = act.length;
      if (hashNext.length < n) {
        const sz = Math.max(n, hashNext.length * 2);
        hashNext = new Int32Array(sz); hashCX = new Int32Array(sz); hashCY = new Int32Array(sz);
      }
      const cs = 2 * this.radius;
      for (let i = 0; i < n; i++) {
        const m = act[i];
        const gx = Math.floor(m.x / cs), gy = Math.floor(m.y / cs);
        hashCX[i] = gx; hashCY[i] = gy;
        const h = hashOf(gx, gy);
        hashNext[i] = hashHead[h]; hashHead[h] = i;
      }
      for (let i = 0; i < n; i++) {
        const a = act[i], gx = hashCX[i], gy = hashCY[i];
        // 半鄰域：同格 + 右、左下、下、右下，每對只檢查一次
        for (let q = 0; q < 5; q++) {
          const tx = gx + NB_X[q], ty = gy + NB_Y[q];
          for (let j = hashHead[hashOf(tx, ty)]; j !== -1; j = hashNext[j]) {
          if (hashCX[j] !== tx || hashCY[j] !== ty || (q === 0 && j <= i)) continue;
          const c = act[j];
          const min = a.r + c.r;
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
      }
      for (let i = 0; i < n; i++) hashHead[hashOf(hashCX[i], hashCY[i])] = -1;

      // 閘門打開前是硬性地板：球再怎麼被上方壓住也不會穿過去
      if (!this.gateOpen) {
        const lim = T.gateY - 4 - this.radius;
        for (const m of act) if (m.y > lim) { m.y = lim; if (m.vy > 0) m.vy = 0; }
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

  const api = { Race, WIDTH, STEP, MAX_BALLS, MIN_RADIUS, MAX_RADIUS, autoRadius, maxRadiusFor, randomSeed, makeRng };
  global.MarbleEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
