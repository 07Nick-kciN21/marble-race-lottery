/* 彈珠賽跑抽籤 — 介面、繪圖與流程控制 */
(function () {
  'use strict';

  const E = window.MarbleEngine;
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const el = {
    names: $('names'), nameCount: $('nameCount'), winners: $('winners'), mode: $('mode'),
    seed: $('seed'), btnStart: $('btnStart'), btnNewTrack: $('btnNewTrack'),
    btnSample: $('btnSample'), btnClear: $('btnClear'), btnShare: $('btnShare'),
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
  function parseNames() {
    return el.names.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 200);
  }
  function readSettings() {
    const names = parseNames();
    let w = parseInt(el.winners.value, 10);
    if (!Number.isFinite(w) || w < 1) w = 1;
    w = Math.min(w, Math.max(1, names.length - 1));
    return { names, winners: w, mode: el.mode.value, seed: el.seed.value.trim() || autoSeed };
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        names: el.names.value, winners: el.winners.value, mode: el.mode.value, seed: el.seed.value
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
      return;
    }
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (s) {
        el.names.value = s.names || '';
        el.winners.value = s.winners || 1;
        el.mode.value = s.mode === 'last' ? 'last' : 'first';
        el.seed.value = s.seed || '';
        return;
      }
    } catch (e) { /* ignore */ }
    el.names.value = SAMPLE.join('\n');
  }

  // ---------- 建立 / 開始 ----------
  function build() {
    clearTimeout(rebuildTimer); rebuildTimer = 0;
    const s = readSettings();
    el.nameCount.textContent = s.names.length;
    result = null; acc = 0; camY = 0; freeY = 0;
    if (s.names.length < 2) {
      race = null;
      el.seedInfo.textContent = '請輸入至少 2 位參賽者';
      renderBoard();
      updateStartLabel();
      return false;
    }
    race = new E.Race({ names: s.names, seed: s.seed });
    race.config = s;
    el.seedInfo.textContent = `種子 ${s.seed} ・ ${s.names.length} 顆彈珠 ・ 抽 ${s.winners} 位`;
    renderBoard();
    updateStartLabel();
    return true;
  }
  function scheduleRebuild() {
    save();
    el.nameCount.textContent = parseNames().length;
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
    let winners = null;
    if (mode === 'first' && race.finishOrder.length >= W) {
      winners = race.finishOrder.slice(0, W);
    } else if (mode === 'last' && race.active.length <= W) {
      const rest = race.active.slice().sort((a, b) => a.y - b.y);
      const fill = race.finishOrder.slice().reverse().slice(0, W - rest.length);
      winners = rest.concat(fill);
    }
    if (winners) {
      result = { winners, seed: race.seed, mode, total: race.marbles.length };
      setTimeout(showResult, 700);
    }
  }
  function showResult() {
    if (!result) return;
    const r = result;
    el.modalSub.textContent = (r.mode === 'first' ? `最先抵達終點的 ${r.winners.length} 位` : `最後抵達終點的 ${r.winners.length} 位`)
      + `（共 ${r.total} 人・種子 ${r.seed}）`;
    el.winnerList.innerHTML = r.winners.map((m, i) =>
      `<li><span class="pos">#${i + 1}</span><span class="dot" style="background:${m.color}"></span>` +
      `<span class="nm">${esc(m.name)}</span><span class="tm">${m.finished ? m.time.toFixed(2) + ' s' : '比賽中'}</span></li>`
    ).join('');
    el.modal.classList.remove('hidden');
    el.btnClose.focus();
    confetti();
  }
  function closeModal() { el.modal.classList.add('hidden'); }
  function resultText() {
    const r = result;
    const head = `彈珠賽跑抽籤結果（${r.mode === 'first' ? '最先抵達' : '最後抵達'}・共 ${r.total} 人・種子 ${r.seed}）`;
    return head + '\n' + r.winners.map((m, i) => `${i + 1}. ${m.name}`).join('\n');
  }
  function removeWinners() {
    if (!result) return;
    const ids = new Set(result.winners.map(m => m.id));
    el.names.value = race.names.filter((_, i) => !ids.has(i)).join('\n');
    autoSeed = E.randomSeed();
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
    el.leaderboard.innerHTML = race.ranking().map((m, i) => {
      const pct = Math.max(0, Math.min(99, Math.round((m.y - sy) / (fy - sy) * 100)));
      const cls = (m.finished ? 'done' : '') + (winIds && winIds.has(m.id) ? ' win' : '');
      return `<li class="${cls}"><span class="pos">${i + 1}</span><span class="dot" style="background:${m.color}"></span>` +
        `<span class="nm">${esc(m.name)}</span><span class="tm">${m.finished ? m.time.toFixed(2) + ' s' : (race.gateOpen ? pct + '%' : '')}</span></li>`;
    }).join('');
    el.raceTime.textContent = race.time.toFixed(2) + ' s';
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
        ctx.fillStyle = p.hub ? '#0e7490' : '#a5b4fc';
        ctx.fill();
      }
    }

    // 已完賽彈珠排在終點下方
    const cell = race.radius * 2 + 4;
    const perRow = Math.floor((W - 20) / cell);
    for (const m of race.finishOrder) {
      const i = m.rank - 1;
      drawMarble(m, 10 + cell / 2 + (i % perRow) * cell, T.finishY + 30 + Math.floor(i / perRow) * cell);
    }

    // 比賽中彈珠
    const labelAll = race.marbles.length <= 30;
    const ranking = race.active.slice().sort((a, b) => b.y - a.y);
    const top3 = new Set(ranking.slice(0, 3));
    for (const m of race.active) if (inView(m.y - 20, m.y + 20)) drawMarble(m, m.x, m.y);
    ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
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

  function drawMarble(m, x, y) {
    const r = m.r;
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.28, m.color);
    g.addColorStop(1, m.dark);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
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
    ctx.strokeStyle = '#4b5b94';
    ctx.lineWidth = 2 / ms * 0.5;
    ctx.beginPath();
    for (const s of T.segs) { if (s.gate && race.gateOpen) continue; ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); }
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(0, T.finishY - 4 / ms, W, 3 / ms);
    for (const m of race.active) {
      ctx.fillStyle = m.color;
      ctx.beginPath(); ctx.arc(m.x, m.y, 2.2 / ms, 0, Math.PI * 2); ctx.fill();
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
      while (acc >= E.STEP && n < 16) { race.step(); acc -= E.STEP; n++; }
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
  el.seed.addEventListener('input', scheduleRebuild);
  el.btnStart.addEventListener('click', start);
  el.btnNewTrack.addEventListener('click', () => {
    if (el.seed.value.trim()) { el.seed.value = ''; save(); }
    autoSeed = E.randomSeed();
    build();
  });
  el.btnSample.addEventListener('click', () => { el.names.value = SAMPLE.join('\n'); save(); build(); });
  el.btnClear.addEventListener('click', () => { el.names.value = ''; save(); build(); el.names.focus(); });
  el.btnShare.addEventListener('click', () => {
    const s = readSettings();
    const url = new URL(location.href.split('?')[0]);
    url.searchParams.set('names', s.names.join(','));
    url.searchParams.set('winners', s.winners);
    url.searchParams.set('mode', s.mode);
    url.searchParams.set('seed', s.seed);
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
