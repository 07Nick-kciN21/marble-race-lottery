/* 彈珠賽跑抽籤 — 介面、繪圖與流程控制 */
(function () {
  'use strict';

  const E = window.MarbleEngine;
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const el = {
    names: $('names'), nameCount: $('nameCount'), winners: $('winners'), mode: $('mode'),
    seed: $('seed'), size: $('size'), sizeVal: $('sizeVal'), btnSizeAuto: $('btnSizeAuto'), btnStart: $('btnStart'), btnNewTrack: $('btnNewTrack'),
    btnSample: $('btnSample'), btnShuffle: $('btnShuffle'), btnClear: $('btnClear'), btnShare: $('btnShare'),
    leaderboard: $('leaderboard'), raceTime: $('raceTime'), btnCam: $('btnCam'),
    countdown: $('countdown'), seedInfo: $('seedInfo'), modal: $('modal'),
    modalSub: $('modalSub'), winnerList: $('winnerList'), btnCopy: $('btnCopy'),
    btnRemove: $('btnRemove'), btnClose: $('btnClose'), confetti: $('confetti'),
    toast: $('toast'), speedGroup: $('speedGroup')
  };

  const SAMPLE = ['王小明', '陳怡君', '林志豪', '張雅婷', '李家豪', '黃詩涵',
    '吳俊傑', '劉佳穎', '蔡宗翰', '楊淑芬', '許哲維', '鄭宜蓁'];
  const STORE_KEY = 'marble-race-lottery:v1';
  const CAM_ORDER = ['leader', 'last', 'free'];
  const CAM_LABEL = { leader: '鏡頭：領先者', last: '鏡頭：最後一名', free: '鏡頭：自由捲動' };

  let race = null;
  let autoSeed = E.randomSeed();
  let shuffleCount = 0;
  let sizeAuto = true;
  let speed = 1, camMode = 'leader', camY = 0, freeY = 0;
  let acc = 0, lastT = 0, boardT = 0, goUntil = 0;
  let result = null, rebuildTimer = 0, dpr = 1;
  let view = { scale: 1, ox: 0, viewH: 0, map: null };

  // ---------- 工具 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.toast.classList.remove('show'), 2000);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('已複製到剪貼簿'); }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('已複製到剪貼簿'); } catch (_) { toast('複製失敗，請手動複製'); }
      ta.remove();
    }
  }

  // ---------- 設定 ----------
  // 「王小明*10」→ { name: '王小明', count: 10 }
  function parseEntries() {
    const out = [];
    for (const raw of el.names.value.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(/^(.*?)\s*[*＊×]\s*(\d+)$/);
      const name = (m ? m[1] : line).trim();
      if (!name) continue;
      const count = m ? Math.max(1, Math.min(E.MAX_BALLS, parseInt(m[2], 10) || 1)) : 1;
      out.push({ name, count });
      if (out.length >= 200) break;
    }
    return out;
  }
  const totalBalls = (entries) => {
    const t = entries.reduce((s, e) => s + e.count, 0);
    return t <= E.MAX_BALLS ? t : entries.reduce((s, e) => s + Math.max(1, Math.floor(e.count * E.MAX_BALLS / t)), 0);
  };
  const entryLine = (e) => e.count > 1 ? `${e.name}*${e.count}` : e.name;
  function readSettings() {
    const entries = parseEntries();
    let w = parseInt(el.winners.value, 10);
    if (!Number.isFinite(w) || w < 1) w = 1;
    w = Math.min(w, Math.max(1, entries.length - 1));
    return { entries, winners: w, mode: el.mode.value, seed: el.seed.value.trim() || autoSeed, radius: sizeAuto ? 0 : parseFloat(el.size.value) };
  }
  function updateCount(entries) {
    const balls = totalBalls(entries);
    el.nameCount.textContent = `${entries.length} 人・${balls} 顆`;
    el.nameCount.title = entries.reduce((s, e) => s + e.count, 0) > E.MAX_BALLS ? `總球數上限 ${E.MAX_BALLS} 顆，已依比例縮減` : '';
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        names: el.names.value, winners: el.winners.value, mode: el.mode.value, seed: el.seed.value,
        size: sizeAuto ? 'auto' : el.size.value
      }));
    } catch (e) { /* 無法儲存時忽略 */ }
  }
  function load() {
    const p = new URLSearchParams(location.search);
    if (p.has('names')) {
      el.names.value = p.get('names').split(/[\n,，]/).map(s => s.trim()).filter(Boolean).join('\n');
      if (p.has('winners')) el.winners.value = p.get('winners');
      if (p.get('mode') === 'last') el.mode.value = 'last';
      if (p.has('seed')) el.seed.value = p.get('seed');
      shuffleCount = Math.max(0, parseInt(p.get('shuffle'), 10) || 0);
      setSize(p.get('size'));
      return;
    }
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (s) {
        el.names.value = s.names || '';
        el.winners.value = s.winners || 1;
        el.mode.value = s.mode === 'last' ? 'last' : 'first';
        el.seed.value = s.seed || '';
        setSize(s.size);
        return;
      }
    } catch (e) { /* ignore */ }
    el.names.value = SAMPLE.join('\n');
  }

  // ---------- 球的大小 ----------
  function setSize(v) {
    const n = parseFloat(v);
    sizeAuto = !(n > 0);
    if (!sizeAuto) el.size.value = Math.max(E.MIN_RADIUS, Math.min(E.MAX_RADIUS, n));
    updateSizeUI();
  }
  function updateSizeUI() {
    if (sizeAuto) {
      const r = E.autoRadius(totalBalls(parseEntries()));
      el.size.value = r;
      el.sizeVal.textContent = `自動（${r}）`;
    } else {
      const want = parseFloat(el.size.value);
      const max = E.maxRadiusFor(totalBalls(parseEntries()));
      el.sizeVal.textContent = want > max ? `${want}（球太多，實際 ${max}）` : String(want);
    }
    el.btnSizeAuto.classList.toggle('on', sizeAuto);
  }

  // ---------- 建立 / 開始 ----------
  function build() {
    clearTimeout(rebuildTimer); rebuildTimer = 0;
    const s = readSettings();
    updateCount(s.entries);
    result = null; acc = 0; camY = 0; freeY = 0;
    if (s.entries.length < 2) {
      race = null;
      el.seedInfo.textContent = '請輸入至少 2 位參賽者';
      renderBoard();
      updateStartLabel();
      return false;
    }
    race = new E.Race({ entries: s.entries, seed: s.seed, shuffleCount, radius: s.radius });
    race.config = s;
    updateSizeUI();
    el.seedInfo.textContent = `種子 ${s.seed}` + (shuffleCount ? ` ・ 分布 #${shuffleCount}` : '') + ` ・ 球徑 ${race.radius}` +
      ` ・ ${s.entries.length} 人 ${race.marbles.length} 顆球 ・ 抽 ${s.winners} 位`;
    renderBoard();
    updateStartLabel();
    return true;
  }
  function scheduleRebuild() {
    save();
    updateCount(parseEntries());
    if (race && (race.state === 'countdown' || race.state === 'running')) return;
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(build, 350);
  }
  function start() {
    if (rebuildTimer || !race || race.state !== 'ready') build();
    if (!race) { toast('請輸入至少 2 位參賽者'); return; }
    closeModal();
    if (camMode === 'free') setCam('leader');
    race.start();
    updateStartLabel();
  }
  function updateStartLabel() {
    const st = race ? race.state : 'ready';
    el.btnStart.textContent = st === 'ready' ? '開始比賽' : st === 'finished' ? '再比一次' : '重新比賽';
  }

  // ---------- 結果 ----------
  function checkProgress() {
    if (!race || result || !race.gateOpen) return;
    const { winners: W, mode } = race.config;
    // 依「人」判定：每人取第一顆（最先模式）或最後一顆（最後模式）抵達的球
    const pick = (balls, limit) => {
      const seen = new Set(), out = [];
      for (const m of balls) {
        if (seen.has(m.id)) continue;
        seen.add(m.id); out.push(m);
        if (out.length >= limit) break;
      }
      return out;
    };
    let winners = null;
    if (mode === 'first') {
      const got = pick(race.finishOrder, W);
      if (got.length >= W) winners = got;
    } else {
      const activeIds = new Set();
      for (const m of race.active) { activeIds.add(m.id); if (activeIds.size > W) break; }
      const rest = activeIds.size <= W ? pick(race.active.slice().sort((a, b) => a.y - b.y), Infinity) : [];
      if (activeIds.size <= W) {
        const ids = new Set(rest.map(m => m.id));
        const fill = pick(race.finishOrder.slice().reverse().filter(m => !ids.has(m.id)), W - rest.length);
        winners = rest.concat(fill);
      }
    }
    if (winners) {
      result = { winners, seed: race.seed, mode, total: race.entries.length, shuffle: race.shuffleCount };
      setTimeout(showResult, 700);
    }
  }
  function showResult() {
    if (!result) return;
    const r = result;
    el.modalSub.textContent = (r.mode === 'first' ? `最先抵達終點的 ${r.winners.length} 位` : `最後抵達終點的 ${r.winners.length} 位`)
      + `（共 ${r.total} 人・種子 ${r.seed}${r.shuffle ? '・分布 #' + r.shuffle : ''}）`;
    el.winnerList.innerHTML = r.winners.map((m, i) =>
      `<li><span class="pos">#${i + 1}</span><span class="dot" style="background:${m.color}"></span>` +
      `<span class="nm">${esc(m.name)}${ballBadge(m.id)}</span><span class="tm">${m.finished ? m.time.toFixed(2) + ' s' : '比賽中'}</span></li>`
    ).join('');
    el.modal.classList.remove('hidden');
    el.btnClose.focus();
    confetti();
  }
  function closeModal() { el.modal.classList.add('hidden'); }
  function resultText() {
    const r = result;
    const head = `彈珠賽跑抽籤結果（${r.mode === 'first' ? '最先抵達' : '最後抵達'}・共 ${r.total} 人・種子 ${r.seed}${r.shuffle ? '・分布 #' + r.shuffle : ''}）`;
    return head + '\n' + r.winners.map((m, i) => `${i + 1}. ${m.name}`).join('\n');
  }
  function removeWinners() {
    if (!result) return;
    const ids = new Set(result.winners.map(m => m.id));
    el.names.value = race.entries.filter((_, i) => !ids.has(i)).map(entryLine).join('\n');
    autoSeed = E.randomSeed();
    shuffleCount = 0;
    save(); closeModal(); build();
    toast(`已移除 ${ids.size} 位中獎者`);
  }

  function confetti() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const colors = ['#f472b6', '#22d3ee', '#fbbf24', '#a855f7', '#34d399', '#f87171'];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 150; i++) {
      const s = document.createElement('span');
      s.className = 'cf';
      s.style.left = Math.random() * 100 + 'vw';
      s.style.background = colors[i % colors.length];
      s.style.animationDuration = 2.4 + Math.random() * 2.2 + 's';
      s.style.animationDelay = Math.random() * 0.6 + 's';
      s.style.setProperty('--dx', (Math.random() - 0.5) * 300 + 'px');
      s.style.setProperty('--rot', (Math.random() * 1440 - 720) + 'deg');
      frag.appendChild(s);
    }
    el.confetti.appendChild(frag);
    setTimeout(() => { el.confetti.innerHTML = ''; }, 5500);
  }

  // ---------- 排行榜 ----------
  function renderBoard() {
    if (!race) { el.leaderboard.innerHTML = ''; el.raceTime.textContent = '0.00 s'; return; }
    const winIds = result ? new Set(result.winners.map(m => m.id)) : null;
    const fy = race.track.finishY, sy = race.track.gateY;
    // 每人以最前面的一顆球排名
    const seen = new Set(), rows = [];
    for (const m of race.ranking()) { if (!seen.has(m.id)) { seen.add(m.id); rows.push(m); } }
    const done = new Map();
    for (const m of race.finishOrder) done.set(m.id, (done.get(m.id) || 0) + 1);
    el.leaderboard.innerHTML = rows.map((m, i) => {
      const pct = Math.max(0, Math.min(99, Math.round((m.y - sy) / (fy - sy) * 100)));
      const cls = (m.finished ? 'done' : '') + (winIds && winIds.has(m.id) ? ' win' : '');
      const cnt = race.entries[m.id].count;
      const badge = cnt > 1 ? `<span class="cnt">${done.get(m.id) || 0}/${cnt}</span>` : '';
      return `<li class="${cls}"><span class="pos">${i + 1}</span><span class="dot" style="background:${m.color}"></span>` +
        `<span class="nm">${esc(m.name)}${badge}</span><span class="tm">${m.finished ? m.time.toFixed(2) + ' s' : (race.gateOpen ? pct + '%' : '')}</span></li>`;
    }).join('');
    el.raceTime.textContent = race.time.toFixed(2) + ' s';
  }

  function ballBadge(id) {
    const c = race && race.entries[id] ? race.entries[id].count : 1;
    return c > 1 ? `<span class="cnt">×${c}</span>` : '';
  }

  // ---------- 鏡頭 ----------
  function setCam(mode) {
    camMode = mode;
    el.btnCam.textContent = CAM_LABEL[mode];
    if (mode === 'free') freeY = camY;
  }

  // ---------- 繪圖 ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  function render(dt) {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) resize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, cw, ch);
    if (!race) {
      ctx.fillStyle = '#94a0c8';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('請在名單中輸入至少 2 位參賽者', cw / 2, ch / 2);
      ctx.textAlign = 'left';
      return;
    }

    const T = race.track, W = T.width;
    const mapW = cw < 560 ? 30 : 50;
    const avail = cw - mapW - 30;
    const scale = Math.max(0.3, Math.min(avail / W, ch / 520));
    const ox = Math.max(8, (avail - W * scale) / 2 + 8);
    const viewH = ch / scale;
    const maxCam = Math.max(0, T.height - viewH);
    view.scale = scale; view.ox = ox; view.viewH = viewH;

    // 鏡頭目標
    let target;
    if (camMode === 'free') target = freeY;
    else if (race.state === 'ready' || race.state === 'countdown') target = 0;
    else if (race.active.length === 0) target = T.finishY - viewH * 0.55;
    else {
      let lead = -Infinity, last = Infinity;
      for (const m of race.active) { if (m.y > lead) lead = m.y; if (m.y < last) last = m.y; }
      target = camMode === 'leader' ? lead - viewH * 0.6 : last - viewH * 0.45;
    }
    target = Math.max(0, Math.min(maxCam, target));
    if (camMode === 'free') freeY = target;
    camY += (target - camY) * Math.min(1, dt * (camMode === 'free' ? 14 : 5));

    const top = camY - 40, bot = camY + viewH + 40;
    const inView = (y0, y1) => y1 >= top && y0 <= bot;

    ctx.save();
    ctx.translate(ox, -camY * scale);
    ctx.scale(scale, scale);

    // 賽道底色與區段
    ctx.fillStyle = '#121a33';
    ctx.fillRect(0, 0, W, T.height);
    T.sections.forEach((s, i) => {
      if (!inView(s.y0, s.y1)) return;
      if (i % 2) { ctx.fillStyle = 'rgba(255,255,255,0.025)'; ctx.fillRect(0, s.y0, W, s.y1 - s.y0); }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.font = 'bold 26px "Noto Sans TC", sans-serif';
      ctx.fillText(s.label, 16, s.y0 + 34);
    });

    // 牆
    ctx.strokeStyle = '#3b4a7a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, top); ctx.lineTo(0, bot);
    ctx.moveTo(W, top); ctx.lineTo(W, bot);
    ctx.stroke();

    // 終點線
    if (inView(T.finishY - 60, T.height)) {
      const sz = 12;
      for (let x = 0, k = 0; x < W; x += sz, k++) {
        for (let row = 0; row < 2; row++) {
          ctx.fillStyle = (k + row) % 2 ? '#f8fafc' : '#0f172a';
          ctx.fillRect(x, T.finishY - sz * 2 + row * sz, sz, sz);
        }
      }
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🏁 FINISH', W / 2, T.finishY - 34);
      ctx.textAlign = 'left';
    }

    // 障礙可以穿過邊界：只畫出牆內的部分
    ctx.save();
    ctx.beginPath(); ctx.rect(0, top, W, bot - top); ctx.clip();

    // 線段障礙
    ctx.lineCap = 'round';
    for (const s of T.segs) {
      if (s.gate && race.gateOpen) continue;
      if (!inView(Math.min(s.y1, s.y2), Math.max(s.y1, s.y2))) continue;
      ctx.strokeStyle = s.gate ? '#fbbf24' : '#7c8fd6';
      ctx.lineWidth = s.t * 2;
      if (s.gate) ctx.setLineDash([16, 10]);
      ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
      ctx.setLineDash([]);
    }

    // 風車
    for (const s of T.spinners) {
      if (!inView(s.cy - s.L, s.cy + s.L)) continue;
      ctx.strokeStyle = 'rgba(34,211,238,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(s.cx, s.cy, s.L, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = s.t * 2;
      ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
    }

    // 重力波：向外擴散的漣漪
    const tm = race.simTime;
    for (const g of T.waves) {
      if (!inView(g.y - g.R, g.y + g.R)) continue;
      const bg = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.R);
      bg.addColorStop(0, 'rgba(168,85,247,0.22)');
      bg.addColorStop(1, 'rgba(168,85,247,0)');
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.arc(g.x, g.y, g.R, 0, Math.PI * 2); ctx.fill();
      const lambda = Math.PI * 2 / g.k;
      let d0 = ((g.w * tm + g.phase - Math.PI / 2) / g.k) % lambda;
      if (d0 < 0) d0 += lambda;
      ctx.lineWidth = 2;
      for (let d = d0; d < g.R; d += lambda) {
        ctx.strokeStyle = `rgba(192,132,252,${(0.75 * (1 - d / g.R)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(g.x, g.y, d, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = '#c084fc';
      ctx.beginPath(); ctx.arc(g.x, g.y, 3, 0, Math.PI * 2); ctx.fill();
    }

    // 傳送門
    T.portals.forEach((p, i) => {
      const flash = race.steps - p.used < 12;
      if (inView(p.iy - p.R, p.iy + p.R)) drawPortal(p.ix, p.iy, p.R, '#fb923c', tm, false, i + 1, false);
      if (inView(p.oy - p.R, p.oy + p.R)) drawPortal(p.ox, p.oy, p.R, '#38bdf8', -tm, true, i + 1, flash);
    });

    // 釘子 / 彈跳器
    for (const p of T.pegs) {
      if (!inView(p.y - p.r, p.y + p.r)) continue;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      if (p.bumper) {
        const flash = race.steps - p.hit < 8;
        ctx.fillStyle = flash ? '#fde047' : '#be185d';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = flash ? '#fff' : '#f472b6';
        ctx.stroke();
      } else {
        ctx.fillStyle = p.hub ? '#0e7490' : p.wall ? '#6d7fc9' : '#a5b4fc';
        ctx.fill();
      }
    }

    ctx.restore();
    ctx.strokeStyle = '#3b4a7a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, top); ctx.lineTo(0, bot);
    ctx.moveTo(W, top); ctx.lineTo(W, bot);
    ctx.stroke();

    // 已完賽彈珠排在終點下方
    const cell = race.radius * 2 + 4;
    const perRow = Math.floor((W - 20) / cell);
    const trayY0 = T.finishY + 30;
    const firstRow = Math.max(0, Math.floor((top - trayY0) / cell));
    const lastRow = Math.floor((bot - trayY0) / cell);
    const fo = race.finishOrder;
    for (let i = firstRow * perRow; i < fo.length && i < (lastRow + 1) * perRow; i++) {
      drawMarble(fo[i], 10 + cell / 2 + (i % perRow) * cell, trayY0 + Math.floor(i / perRow) * cell);
    }

    // 比賽中彈珠
    const labelAll = race.marbles.length <= 30;
    // 每人最前面的一顆，取前三名標名字
    const lead = new Map();
    for (const m of race.active) { const b = lead.get(m.id); if (!b || m.y > b.y) lead.set(m.id, m); }
    const top3 = new Set(Array.from(lead.values()).sort((a, b) => b.y - a.y).slice(0, 3));
    for (const m of race.active) if (m.y > top - 20 && m.y < bot + 20) drawMarble(m, m.x, m.y);
    ctx.font = 'bold 10px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    for (const m of race.active) {
      if (!(labelAll || top3.has(m)) || !inView(m.y - 30, m.y + 20)) continue;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(5,8,20,0.85)';
      ctx.strokeText(m.name, m.x, m.y - m.r - 5);
      ctx.fillStyle = '#fff';
      ctx.fillText(m.name, m.x, m.y - m.r - 5);
    }
    ctx.textAlign = 'left';
    ctx.restore();

    drawMinimap(cw, ch, mapW);
  }

  function drawPortal(x, y, R, color, t, isExit, num, flash) {
    ctx.save();
    ctx.translate(x, y);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    g.addColorStop(0, isExit ? 'rgba(56,189,248,0.05)' : 'rgba(0,0,0,0.9)');
    g.addColorStop(0.7, isExit ? 'rgba(56,189,248,0.25)' : 'rgba(251,146,60,0.35)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
    ctx.rotate(t * 3);
    ctx.strokeStyle = flash ? '#ffffff' : color;
    ctx.lineWidth = flash ? 4 : 2.5;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(0, 0, R - 2 - k * 4, k * 2.1, k * 2.1 + Math.PI * 1.2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = color;
    ctx.font = 'bold 11px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    const W = race.track.width;
    ctx.fillText(isExit ? `出口 ${num}` : `入口 ${num} ↑`, Math.max(26, Math.min(W - 26, x)), y + R + 13);
    ctx.textAlign = 'left';
  }

  // 預先畫好每種顏色的彈珠小圖，重複貼上（數千顆球時效能差很多）
  const sprites = new Map();
  let spriteRes = 0;
  function spriteFor(m) {
    const res = Math.max(4, Math.ceil(m.r * view.scale * dpr * 2) + 2);
    if (res !== spriteRes) { sprites.clear(); spriteRes = res; }
    let c = sprites.get(m.color);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = res;
      const g2 = c.getContext('2d');
      const R = res / 2 - 1;
      const g = g2.createRadialGradient(res / 2 - R * 0.35, res / 2 - R * 0.4, R * 0.1, res / 2, res / 2, R);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.28, m.color);
      g.addColorStop(1, m.dark);
      g2.fillStyle = g;
      g2.beginPath(); g2.arc(res / 2, res / 2, R, 0, Math.PI * 2); g2.fill();
      sprites.set(m.color, c);
    }
    return c;
  }
  function drawMarble(m, x, y) {
    const img = spriteFor(m);
    const k = m.r * (spriteRes / (spriteRes - 2));
    ctx.drawImage(img, x - k, y - k, k * 2, k * 2);
  }

  function drawMinimap(cw, ch, mapW) {
    const T = race.track, W = T.width;
    let ms = (ch - 20) / T.height;
    if (W * ms > mapW) ms = mapW / W;
    const mw = W * ms, mh = T.height * ms, mx = cw - mw - 10, my = 10;
    view.map = { x: mx, y: my, w: mw, h: mh, s: ms };

    ctx.fillStyle = 'rgba(13,20,43,0.9)';
    ctx.fillRect(mx - 3, my - 3, mw + 6, mh + 6);
    ctx.save();
    ctx.translate(mx, my);
    ctx.scale(ms, ms);
    ctx.beginPath(); ctx.rect(0, 0, W, T.height); ctx.clip();
    ctx.strokeStyle = '#4b5b94';
    ctx.lineWidth = 2 / ms * 0.5;
    ctx.beginPath();
    for (const s of T.segs) { if (s.gate && race.gateOpen) continue; ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); }
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(0, T.finishY - 4 / ms, W, 3 / ms);
    for (const g of T.waves) {
      ctx.fillStyle = 'rgba(192,132,252,0.35)';
      ctx.beginPath(); ctx.arc(g.x, g.y, g.R, 0, Math.PI * 2); ctx.fill();
    }
    for (const p of T.portals) {
      ctx.fillStyle = '#fb923c'; ctx.beginPath(); ctx.arc(p.ix, p.iy, 2.5 / ms, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(p.ox, p.oy, 2.5 / ms, 0, Math.PI * 2); ctx.fill();
    }
    for (const m of race.active) {
      ctx.fillStyle = m.color;
      ctx.fillRect(m.x - 1.4 / ms, m.y - 1.4 / ms, 2.8 / ms, 2.8 / ms);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1.5 / ms;
    ctx.strokeRect(0, camY, W, view.viewH);
    ctx.restore();
  }

  // ---------- 主迴圈 ----------
  function frame(t) {
    const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
    lastT = t;
    if (race) {
      const prev = race.state;
      acc += dt * speed;
      let n = 0;
      // 每幀最多花約 22ms 計算物理；球很多時會自動放慢，避免畫面卡住
      const budget = performance.now() + 22;
      while (acc >= E.STEP && n < 16) {
        race.step(); acc -= E.STEP; n++;
        if (performance.now() > budget) { acc = Math.min(acc, E.STEP); break; }
      }
      if (n >= 16) acc = 0;
      if (prev === 'countdown' && race.state === 'running') goUntil = t + 700;
      if (prev !== race.state) updateStartLabel();
      checkProgress();

      if (race.state === 'countdown') {
        el.countdown.classList.remove('hidden');
        const txt = String(Math.ceil(race.countdown / 60));
        if (el.countdown.textContent !== txt) {
          el.countdown.textContent = txt;
          el.countdown.style.animation = 'none'; void el.countdown.offsetWidth; el.countdown.style.animation = '';
        }
      } else if (t < goUntil) {
        if (el.countdown.textContent !== 'GO!') el.countdown.textContent = 'GO!';
        el.countdown.classList.remove('hidden');
      } else {
        el.countdown.classList.add('hidden');
      }

      if (t - boardT > 150) { boardT = t; renderBoard(); }
    }
    render(dt);
    requestAnimationFrame(frame);
  }

  // ---------- 事件 ----------
  el.names.addEventListener('input', scheduleRebuild);
  el.winners.addEventListener('input', scheduleRebuild);
  el.mode.addEventListener('change', scheduleRebuild);
  el.seed.addEventListener('input', () => { shuffleCount = 0; scheduleRebuild(); });
  el.size.addEventListener('input', () => {
    sizeAuto = false;
    updateSizeUI();
    if (race && (race.state === 'countdown' || race.state === 'running')) { save(); toast('新的球大小會在下一場生效'); return; }
    save(); build();
  });
  el.btnSizeAuto.addEventListener('click', () => {
    sizeAuto = true; updateSizeUI(); save();
    if (!race || race.state === 'ready' || race.state === 'finished') build();
  });
  el.btnStart.addEventListener('click', start);
  el.btnNewTrack.addEventListener('click', () => {
    if (el.seed.value.trim()) { el.seed.value = ''; save(); }
    autoSeed = E.randomSeed();
    shuffleCount = 0;
    build();
  });
  el.btnShuffle.addEventListener('click', () => {
    shuffleCount++;
    closeModal();
    if (build()) toast(`已重新隨機分布起跑位置（#${shuffleCount}）`);
  });
  el.btnSample.addEventListener('click', () => { el.names.value = SAMPLE.join('\n'); save(); build(); });
  el.btnClear.addEventListener('click', () => { el.names.value = ''; save(); build(); el.names.focus(); });
  el.btnShare.addEventListener('click', () => {
    const s = readSettings();
    const url = new URL(location.href.split('?')[0]);
    url.searchParams.set('names', s.entries.map(entryLine).join(','));
    url.searchParams.set('winners', s.winners);
    url.searchParams.set('mode', s.mode);
    url.searchParams.set('seed', s.seed);
    if (shuffleCount) url.searchParams.set('shuffle', shuffleCount);
    if (!sizeAuto) url.searchParams.set('size', el.size.value);
    copyText(url.toString());
  });
  el.btnCam.addEventListener('click', () => setCam(CAM_ORDER[(CAM_ORDER.indexOf(camMode) + 1) % CAM_ORDER.length]));
  el.speedGroup.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-speed]');
    if (!b) return;
    speed = parseFloat(b.dataset.speed);
    el.speedGroup.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  });
  el.btnClose.addEventListener('click', closeModal);
  el.btnCopy.addEventListener('click', () => result && copyText(resultText()));
  el.btnRemove.addEventListener('click', removeWinners);
  el.modal.addEventListener('click', (e) => { if (e.target === el.modal) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
    const tag = (e.target.tagName || '').toLowerCase();
    if (e.code === 'Space' && !['textarea', 'input', 'select', 'button'].includes(tag)) { e.preventDefault(); start(); }
  });

  // 拖曳 / 滾輪 / 點擊小地圖
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!race) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const mp = view.map;
    if (mp && px >= mp.x - 4 && px <= mp.x + mp.w + 4 && py >= mp.y && py <= mp.y + mp.h) {
      setCam('free');
      freeY = (py - mp.y) / mp.s - view.viewH / 2;
      return;
    }
    drag = { y: e.clientY, cam: camY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (Math.abs(e.clientY - drag.y) > 4 && camMode !== 'free') setCam('free');
    if (camMode === 'free') freeY = drag.cam - (e.clientY - drag.y) / view.scale;
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    if (!race) return;
    e.preventDefault();
    if (camMode !== 'free') setCam('free');
    freeY += e.deltaY / view.scale;
  }, { passive: false });
  window.addEventListener('resize', resize);

  // ---------- 啟動 ----------
  load();
  resize();
  build();
  requestAnimationFrame(frame);
})();
