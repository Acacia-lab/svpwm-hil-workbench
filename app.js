/* app.js — Bộ điều khiển Dao động ký HIL & Mô phỏng Thời gian thực */
(() => {
  'use strict';

  const C = window.SvpwmCore;
  if (!C) {
    console.error('Không tìm thấy mô-đun SvpwmCore');
    return;
  }

  const SCOPE = {
    bg: '#0B1117',
    grid: '#1B2632',
    axis: '#334155',
    text: '#94A3B8',
    textHi: '#E2E8F0',
    sv: '#38BDF8',
    sp: '#F87171',
    grn: '#34D399',
    amb: '#F59E0B',
    purp: '#A78BFA',
    lim: '#EF4444'
  };

  const state = {
    activeTab: 0,
    plant: { ...C.PLANT_DEFAULTS },

    // Tab 0: Vector không gian & 7 đoạn
    t1MagV: 160.0,
    t1AngDeg: 25.0,
    t1SpeedDegPerSec: 30,
    t1Sweep: false,
    t1Drag: false,
    t1ActiveSeg: 1,
    t1SegBounds: [],

    // Tab 1: Sóng mang & Thứ tự không
    t2Scheme: 'svpwm',
    t2Ma: 1.15,
    t2CursorFrac: null,

    // Tab 2: Dòng điện đóng cắt & FFT
    t3Ma: 1.15,
    t3Scale: 'pct',
    t3HoverH: null,
    t3Dirty: true,
    t3Sim: null,

    // Tab 3: FOC vòng kín & Nhiệt
    t4RpmRef: 3850,
    t4Tl2: 8.0,
    t4FcHz: 500,
    t4Ch2: 'torque',
    t4ThFsw: 20,
    t4PoutKw: 2.0,
    t4CursorFrac: null,
    t4Dirty: true,
    t4Foc: null
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  function fmt(val, d = 2) {
    return Number(val).toFixed(d).replace('.', ',');
  }

  function setupCanvas(cv) {
    if (!cv) return null;
    if (!cv.dataset.lw) {
      cv.dataset.lw = String(cv.getAttribute('width') || 560);
      cv.dataset.lh = String(cv.getAttribute('height') || 400);
    }
    const lw = Number(cv.dataset.lw);
    const lh = Number(cv.dataset.lh);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const tw = Math.round(lw * dpr);
    const th = Math.round(lh * dpr);
    if (cv.width !== tw || cv.height !== th) {
      cv.width = tw;
      cv.height = th;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: lw, h: lh };
  }

  function clearScope(ctx, w, h) {
    ctx.fillStyle = SCOPE.bg;
    ctx.fillRect(0, 0, w, h);
  }

  function drawGrid(ctx, x, y, w, h, nx = 8, ny = 6) {
    ctx.save();
    ctx.strokeStyle = SCOPE.grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= nx; i++) {
      const gx = Math.round(x + (i / nx) * w) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, y);
      ctx.lineTo(gx, y + h);
      ctx.stroke();
    }
    for (let j = 0; j <= ny; j++) {
      const gy = Math.round(y + (j / ny) * h) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x + w, gy);
      ctx.stroke();
    }
    ctx.strokeStyle = SCOPE.axis;
    ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
    ctx.restore();
  }

  function drawArrow(ctx, x1, y1, x2, y2, col, width = 2.2, head = 9) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (Math.hypot(dx, dy) < 2) return;
    const a = Math.atan2(dy, dx);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(a) * head * 0.65, y2 - Math.sin(a) * head * 0.65);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(a - 0.38), y2 - head * Math.sin(a - 0.38));
    ctx.lineTo(x2 - head * Math.cos(a + 0.38), y2 - head * Math.sin(a + 0.38));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function updateTopSpec() {
    const p = state.plant;
    const fc = state.t4FcHz;
    const spec = $('#topPlantSpec');
    if (spec) {
      spec.textContent =
        `SPMSM 2p=4 · V_DC ${fmt(p.Vdc, 0)} V · R_s ${fmt(p.Rs, 2)} Ω · L_s ${fmt(p.Ls * 1000, 1)} mH · f_sw ${fmt(p.fsw / 1000, 0)} kHz · f_c ${fc} Hz`;
    }
  }

  // =========================================================================
  // TAB 0: VECTOR KHÔNG GIAN & GIẢN ĐỒ LOGIC 7 ĐOẠN
  // =========================================================================
  function renderTab0(dt) {
    if (state.t1Sweep) {
      state.t1AngDeg = (state.t1AngDeg + dt * state.t1SpeedDegPerSec) % 360;
      $('#sl1Ang').value = state.t1AngDeg.toFixed(1);
    }

    const Vdc = state.plant.Vdc;
    const TsUs = 1e6 / state.plant.fsw;
    const vLinMax = Vdc / C.SQRT3;
    const vHexMax = (2 / 3) * Vdc;

    const rad = (state.t1AngDeg * Math.PI) / 180;
    const vAlpha = state.t1MagV * Math.cos(rad);
    const vBeta = state.t1MagV * Math.sin(rad);
    const res = C.computeSVPWM(vAlpha, vBeta, Vdc, TsUs);

    $('#lbl1Mag').textContent = `${fmt(state.t1MagV, 2)} V (${fmt(state.t1MagV / vLinMax, 3)} pu)`;
    $('#lbl1Ang').textContent = `${fmt(state.t1AngDeg, 1)}°`;
    $('#lbl1Speed').textContent = `${state.t1SpeedDegPerSec}°/s`;
    $('#meta1Hex').textContent =
      `Sector ${res.sector} · V_DC/√3 = ${fmt(vLinMax, 2)} V` +
      (res.overmodulated ? ' · [QUÁ ĐIỀU CHẾ]' : '');
    $('#meta1Seq').textContent = res.seq.map((s) => s.label).join(' → ');

    $('#td1Sec').textContent = `S${res.sector} / N=${res.N} (${res.A},${res.B},${res.C})`;
    $('#td1Vab').textContent = `${fmt(vAlpha, 2)} / ${fmt(vBeta, 2)}`;
    $('#td1U123').textContent = `${fmt(res.u1, 1)} / ${fmt(res.u2, 1)} / ${fmt(res.u3, 1)}`;
    $('#td1XYZ').textContent = `${fmt(res.X, 2)} / ${fmt(res.Y, 2)} / ${fmt(res.Z, 2)}`;
    const p1 = (res.T1 / TsUs) * 100;
    const p2 = (res.T2 / TsUs) * 100;
    const p0 = (res.T0 / TsUs) * 100;
    $('#td1T120').textContent =
      `${fmt(res.T1, 2)} / ${fmt(res.T2, 2)} / ${fmt(res.T0, 2)} (${fmt(p1, 1)}% / ${fmt(p2, 1)}% / ${fmt(p0, 1)}%)`;
    $('#td1Duty').textContent = `${fmt(res.da * 100, 2)} / ${fmt(res.db * 100, 2)} / ${fmt(res.dc * 100, 2)}`;
    $('#td1Vrec').textContent = `${fmt(res.vaRec, 2)} / ${fmt(res.vbRec, 2)}`;
    $('#td1VabAvg').textContent = `${fmt(res.vabRec, 2)} V`;
    $('#td1Err').textContent = res.errMag.toExponential(2);

    // 1. Lục giác vector không gian (560x420)
    const hBox = setupCanvas($('#cv1Hex'));
    if (hBox) {
      const { ctx, w, h } = hBox;
      clearScope(ctx, w, h);

      const cx = w / 2;
      const cy = h / 2 + 6;
      const R = 146;
      const rSvMax = R * C.HALF_SQRT3;
      const rSpMax = R * 0.75;

      ctx.strokeStyle = SCOPE.grid;
      ctx.lineWidth = 1;
      [0.25, 0.5, 0.75, 1.0].forEach((f) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
        ctx.stroke();
      });

      ctx.strokeStyle = SCOPE.axis;
      ctx.beginPath();
      ctx.moveTo(cx - R - 30, cy);
      ctx.lineTo(cx + R + 30, cy);
      ctx.moveTo(cx, cy - R - 24);
      ctx.lineTo(cx, cy + R + 24);
      ctx.stroke();

      ctx.fillStyle = SCOPE.text;
      ctx.font = '11px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('+α', w - 12, cy - 10);
      ctx.textAlign = 'left';
      ctx.fillText('+β', cx + 8, 18);

      const a0 = (-(res.sector - 1) * 60 * Math.PI) / 180;
      const a1 = (-res.sector * 60 * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a0, a1, true);
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (-i * 60 * Math.PI) / 180;
        const vx = cx + Math.cos(a) * R;
        const vy = cy + Math.sin(a) * R;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      for (let i = 0; i < 6; i++) {
        const a = (-i * 60 * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.strokeStyle = '#263445';
        ctx.lineWidth = 1;
        ctx.stroke();

        const am = (-((i + 0.5) * 60) * Math.PI) / 180;
        ctx.fillStyle = (i + 1 === res.sector) ? SCOPE.sv : '#475569';
        ctx.font = '700 11px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`S${i + 1}`, cx + Math.cos(am) * (R * 0.46), cy + Math.sin(am) * (R * 0.46));
      }

      ctx.beginPath();
      ctx.arc(cx, cy, rSvMax, 0, Math.PI * 2);
      ctx.strokeStyle = SCOPE.sv;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, rSpMax, 0, Math.PI * 2);
      ctx.strokeStyle = SCOPE.sp;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      for (let id = 1; id <= 6; id++) {
        const bv = C.BASE_VECTORS[id];
        const a = (-bv.angleDeg * Math.PI) / 180;
        const px = cx + Math.cos(a) * (R + 22);
        const py = cy + Math.sin(a) * (R + 22);
        const active = (id === res.vFirst || id === res.vSecond);
        ctx.fillStyle = active ? SCOPE.textHi : SCOPE.text;
        ctx.font = active ? '700 11px Consolas, monospace' : '11px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${bv.name}(${bv.pole})`, px, py);
      }

      const bv1 = C.BASE_VECTORS[res.vFirst];
      const bv2 = C.BASE_VECTORS[res.vSecond];
      const rad1 = (-bv1.angleDeg * Math.PI) / 180;
      const rad2 = (-bv2.angleDeg * Math.PI) / 180;
      const p1x = cx + Math.cos(rad1) * ((res.T1 / TsUs) * R);
      const p1y = cy + Math.sin(rad1) * ((res.T1 / TsUs) * R);
      const p2x = cx + Math.cos(rad2) * ((res.T2 / TsUs) * R);
      const p2y = cy + Math.sin(rad2) * ((res.T2 / TsUs) * R);
      // Reconstructed endpoint (lies cleanly on hexagon edge when overmodulated)
      const recX = cx + (res.vaRec / vHexMax) * R;
      const recY = cy - (res.vbRec / vHexMax) * R;
      // Commanded endpoint
      const cmdX = cx + Math.cos(-rad) * ((state.t1MagV / vHexMax) * R);
      const cmdY = cy + Math.sin(-rad) * ((state.t1MagV / vHexMax) * R);

      // Parallelogram always closes onto reconstructed (vaRec, vbRec)
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p1x, p1y);
      ctx.lineTo(recX, recY);
      ctx.lineTo(p2x, p2y);
      ctx.stroke();
      ctx.restore();

      drawArrow(ctx, cx, cy, p1x, p1y, SCOPE.grn, 2.2, 8);
      drawArrow(ctx, cx, cy, p2x, p2y, SCOPE.sv, 2.2, 8);

      if (res.overmodulated) {
        // Commanded V_ref as dashed amber arrow extending past boundary
        ctx.save();
        ctx.setLineDash([5, 3]);
        ctx.strokeStyle = SCOPE.amb;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cmdX, cmdY);
        ctx.stroke();
        ctx.restore();
        // Solid cyan-white reconstructed vector on hexagon boundary
        drawArrow(ctx, cx, cy, recX, recY, SCOPE.textHi, 2.6, 9);
      } else {
        drawArrow(ctx, cx, cy, cmdX, cmdY, SCOPE.amb, 2.8, 10);
      }

      ctx.beginPath();
      ctx.arc(cmdX, cmdY, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = SCOPE.bg;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = SCOPE.amb;
      ctx.stroke();

      ctx.font = '11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = SCOPE.sv;
      ctx.fillText(`-- Giới hạn SVPWM: ${fmt(vLinMax, 2)} V`, 14, 18);
      ctx.fillStyle = SCOPE.sp;
      ctx.fillText(`-- Giới hạn SPWM:  ${fmt(0.5 * Vdc, 2)} V`, 14, 34);
      ctx.fillStyle = SCOPE.amb;
      ctx.fillText(
        res.overmodulated
          ? `Vref = (${fmt(vAlpha, 1)}; ${fmt(vBeta, 1)}) V [Bão hòa biên]`
          : `Vref = (${fmt(vAlpha, 1)}; ${fmt(vBeta, 1)}) V`,
        14,
        h - 14
      );
    }

    // 2. Giản đồ xung kích 7 đoạn (560x340) + Đồng bộ 6 khóa bán dẫn S1-S6
    const lBox = setupCanvas($('#cv1Logic'));
    if (lBox) {
      const { ctx, w, h } = lBox;
      clearScope(ctx, w, h);

      const left = 56;
      const right = w - 18;
      const pw = right - left;

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`CHU KỲ TRÍCH MẪU Ts = ${fmt(TsUs, 1)} µs (7 ĐOẠN ĐỐI XỨNG)`, left, 18);

      let cx = left;
      const segY = 26;
      const segH = 26;
      state.t1SegBounds = [];
      const activeIdx = Math.max(0, Math.min(res.seq.length - 1, state.t1ActiveSeg));

      res.seq.forEach((seg, idx) => {
        const sw = (seg.dur / TsUs) * pw;
        state.t1SegBounds.push({ idx, x0: cx, x1: cx + sw, seg });
        const isZ = idx === 0 || idx === 3 || idx === 6;
        const is1 = idx === 1 || idx === 5;
        const isSel = idx === activeIdx;
        ctx.fillStyle = isSel
          ? 'rgba(245, 158, 11, 0.32)'
          : isZ ? '#1E293B' : is1 ? 'rgba(52, 211, 153, 0.22)' : 'rgba(56, 189, 248, 0.22)';
        ctx.fillRect(cx, segY, sw, segH);
        ctx.strokeStyle = isSel ? SCOPE.amb : '#334155';
        ctx.lineWidth = isSel ? 1.8 : 1;
        ctx.strokeRect(cx, segY, sw, segH);

        if (sw >= 22) {
          ctx.fillStyle = isSel ? SCOPE.amb : (isZ ? SCOPE.text : SCOPE.textHi);
          ctx.font = '700 10.5px Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(seg.label, cx + sw / 2, segY + segH / 2);
        }
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = isSel ? 'rgba(245, 158, 11, 0.45)' : '#1E293B';
        ctx.beginPath();
        ctx.moveTo(cx, segY + segH);
        ctx.lineTo(cx, h - 22);
        ctx.stroke();
        ctx.restore();

        cx += sw;
      });
      ctx.textBaseline = 'alphabetic';

      // Cập nhật bảng trạng thái cầu H 6 van S1-S6 theo đoạn được chọn
      const curSeg = res.seq[activeIdx];
      const curVec = C.BASE_VECTORS[curSeg.vec];
      const nextSeg = res.seq[(activeIdx + 1) % res.seq.length];
      const nextVec = C.BASE_VECTORS[nextSeg.vec];
      const hamming =
        Math.abs(curVec.bits[0] - nextVec.bits[0]) +
        Math.abs(curVec.bits[1] - nextVec.bits[1]) +
        Math.abs(curVec.bits[2] - nextVec.bits[2]);
      const setSw = (id, isOn) => {
        const el = $(id);
        if (!el) return;
        const lbl = id.replace('#sw', '');
        el.textContent = `${lbl}: ${isOn ? 'ON' : 'OFF'}`;
        el.className = `sw-chip ${isOn ? 'on' : 'off'}`;
      };
      const [sa, sb, sc] = curVec.bits;
      setSw('#swS1', sa === 1); setSw('#swS4', sa === 0);
      setSw('#swS3', sb === 1); setSw('#swS6', sb === 0);
      setSw('#swS5', sc === 1); setSw('#swS2', sc === 0);
      const bTitle = $('#bridgeSegTitle');
      if (bTitle) bTitle.textContent = `Đoạn ${activeIdx + 1}/7: ${curVec.name} (${sa},${sb},${sc}) · ${fmt(curSeg.dur, 2)} µs`;
      const bHam = $('#bridgeHamming');
      if (bHam) {
        bHam.textContent = activeIdx < 6
          ? `Chuyển sang ${nextVec.name}: ΔHamming = ${hamming} (${hamming === 1 ? 'đảo đúng 1 nhánh' : 'giữ nguyên'})`
          : `Cuối chu kỳ Ts → lặp đối xứng sang V0`;
      }

      const gates = [
        { name: 'Xung Sa', d: res.da, col: SCOPE.sv,  yTop: 64,  h: 38 },
        { name: 'Xung Sb', d: res.db, col: SCOPE.grn, yTop: 112, h: 38 },
        { name: 'Xung Sc', d: res.dc, col: SCOPE.sp,  yTop: 160, h: 38 }
      ];
      gates.forEach((g) => {
        ctx.fillStyle = g.col;
        ctx.font = '700 11px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(g.name, 8, g.yTop + 15);
        ctx.fillStyle = SCOPE.text;
        ctx.font = '10px Consolas, monospace';
        ctx.fillText(`${fmt(g.d * 100, 1)}%`, 8, g.yTop + 30);

        const yHi = g.yTop + 5;
        const yLo = g.yTop + g.h - 4;
        const onW = g.d * pw;
        const offSide = (pw - onW) / 2;

        ctx.strokeStyle = '#1B2632';
        ctx.lineWidth = 1;
        ctx.strokeRect(left, g.yTop, pw, g.h);

        ctx.strokeStyle = g.col;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(left, yLo);
        ctx.lineTo(left + offSide, yLo);
        ctx.lineTo(left + offSide, yHi);
        ctx.lineTo(left + offSide + onW, yHi);
        ctx.lineTo(left + offSide + onW, yLo);
        ctx.lineTo(right, yLo);
        ctx.stroke();
      });

      // Điện áp dây Vab(t)
      const vTop = 224;
      const vH = 90;
      const vMid = vTop + vH / 2;
      drawGrid(ctx, left, vTop, pw, vH, 8, 4);

      ctx.fillStyle = SCOPE.amb;
      ctx.font = '700 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('Vab(t)', 8, vMid - 4);
      ctx.fillStyle = SCOPE.text;
      ctx.font = '10px Consolas, monospace';
      ctx.fillText(`±${fmt(Vdc, 0)}V`, 8, vMid + 12);

      let tAccum = 0;
      ctx.strokeStyle = SCOPE.amb;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      res.seq.forEach((seg, idx) => {
        const bv = C.BASE_VECTORS[seg.vec];
        const vabInst = bv.bits[0] - bv.bits[1];
        const x0 = left + (tAccum / TsUs) * pw;
        const x1 = left + ((tAccum + seg.dur) / TsUs) * pw;
        const yy = vMid - vabInst * (vH * 0.38);
        if (idx === 0) ctx.moveTo(x0, yy);
        else ctx.lineTo(x0, yy);
        ctx.lineTo(x1, yy);
        tAccum += seg.dur;
      });
      ctx.stroke();

      const avgY = vMid - (res.vabRec / Vdc) * (vH * 0.38);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = SCOPE.textHi;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(left, avgY);
      ctx.lineTo(right, avgY);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`Trung bình <Vab> = ${fmt(res.vabRec, 2)} V`, right, vTop - 6);
      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      ctx.fillText('0', left, h - 8);
      ctx.fillText('Ts / 2', left + pw / 2, h - 8);
      ctx.fillText(`Ts (${fmt(TsUs, 0)} µs)`, right - 22, h - 8);
    }
  }

  function setupTab0Drag() {
    const cv = $('#cv1Hex');
    if (!cv) return;
    const setFromEvt = (e) => {
      const rect = cv.getBoundingClientRect();
      const lw = Number(cv.dataset.lw || 560);
      const lh = Number(cv.dataset.lh || 420);
      const x = ((e.clientX - rect.left) / rect.width) * lw;
      const y = ((e.clientY - rect.top) / rect.height) * lh;
      const cx = lw / 2;
      const cy = lh / 2 + 6;
      const R = 146;
      const vHexMax = (2 / 3) * state.plant.Vdc;
      const dx = x - cx;
      const dy = -(y - cy);
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (deg < 0) deg += 360;
      const mag = Math.max(20, Math.min(vHexMax, (Math.hypot(dx, dy) / R) * vHexMax));
      state.t1Sweep = false;
      $('#btn1Sweep').textContent = 'Tự động quét góc: TẮT';
      $('#btn1Sweep').classList.remove('active');
      state.t1AngDeg = deg;
      state.t1MagV = mag;
      $('#sl1Mag').value = mag.toFixed(2);
      $('#sl1Ang').value = deg.toFixed(1);
    };
    cv.addEventListener('pointerdown', (e) => {
      state.t1Drag = true;
      cv.setPointerCapture(e.pointerId);
      setFromEvt(e);
    });
    cv.addEventListener('pointermove', (e) => {
      if (state.t1Drag) setFromEvt(e);
    });
    cv.addEventListener('pointerup', (e) => {
      state.t1Drag = false;
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    });
  }

  // =========================================================================
  // TAB 1: SÓNG MANG & THÀNH PHẦN THỨ TỰ KHÔNG
  // =========================================================================
  function renderTab1() {
    const ma = state.t2Ma;
    const scheme = state.t2Scheme;
    const schemeNames = { spwm: 'SPWM', svpwm: 'SVPWM', thipwm: 'THIPWM', dpwm1: 'DPWM1' };
    $('#lbl2Ma').textContent = fmt(ma, 3);
    $('#lbl2TblMa').textContent = fmt(ma, 3);

    const N = 360;
    const samples = [];
    let peakActive = 0;
    for (let i = 0; i <= N; i++) {
      const th = (i / N) * Math.PI * 2;
      const wf = C.computeModulationWaveforms(th, ma);
      samples.push({ th, wf });
      peakActive = Math.max(peakActive, Math.abs(wf.vaSin + wf[scheme].vOff));
    }

    const activeClip = peakActive > 1.0005;
    $('#meta2Pole').textContent =
      `${schemeNames[scheme]} · m_a = ${fmt(ma, 3)} · Đỉnh = ${fmt(peakActive, 3)} pu` +
      (activeClip ? ' [BÃO HÒA]' : ' [TUYẾN TÍNH]');
    $('#meta2Locus').textContent =
      `Ngưỡng SPWM: 1,000 | Ngưỡng SVPWM: 1,155 (+15,47%)`;

    // 1. Điện áp cực van & thứ tự không (640x310)
    const pBox = setupCanvas($('#cv2Pole'));
    if (pBox) {
      const { ctx, w, h } = pBox;
      clearScope(ctx, w, h);
      const padL = 48, padR = 26, padT = 26, padB = 28;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const midY = padT + ph / 2;
      const yScale = ph * 0.36;

      drawGrid(ctx, padL, padT, pw, ph, 12, 4);

      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = SCOPE.lim;
      ctx.lineWidth = 1.4;
      [midY - yScale, midY + yScale].forEach((yy) => {
        ctx.beginPath();
        ctx.moveTo(padL, yy);
        ctx.lineTo(padL + pw, yy);
        ctx.stroke();
      });
      ctx.restore();

      ctx.fillStyle = SCOPE.lim;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('+1,00', padL - 5, midY - yScale + 3);
      ctx.fillText('-1,00', padL - 5, midY + yScale + 3);
      ctx.fillStyle = SCOPE.text;
      ctx.fillText('0,00', padL - 5, midY + 3);

      if (scheme !== 'spwm') {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        samples.forEach((s, i) => {
          const x = padL + (i / N) * pw;
          const y = midY - s.wf.vaSin * yScale;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      }

      const traces = [
        { k: 'vb', col: SCOPE.grn, lw: 1.5, dash: false },
        { k: 'vc', col: SCOPE.sp,  lw: 1.5, dash: false },
        { k: 'va', col: SCOPE.sv,  lw: 2.4, dash: false },
        { k: 'vOff', col: SCOPE.amb, lw: 1.8, dash: true }
      ];
      traces.forEach((tr) => {
        ctx.save();
        if (tr.dash) ctx.setLineDash([5, 3]);
        ctx.strokeStyle = tr.col;
        ctx.lineWidth = tr.lw;
        ctx.beginPath();
        samples.forEach((s, i) => {
          const x = padL + (i / N) * pw;
          const y = midY - s.wf[scheme][tr.k] * yScale;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      });

      ctx.textAlign = 'left';
      ctx.font = '10.5px Consolas, monospace';
      ctx.fillStyle = SCOPE.sv;  ctx.fillText('Pha A', padL + 8, 16);
      ctx.fillStyle = SCOPE.grn; ctx.fillText('Pha B', padL + 60, 16);
      ctx.fillStyle = SCOPE.sp;  ctx.fillText('Pha C', padL + 112, 16);
      ctx.fillStyle = SCOPE.amb; ctx.fillText('-- Thứ tự không v0', padL + 166, 16);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      [0, 90, 180, 270, 360].forEach((d) => {
        ctx.fillText(`${d}°`, padL + (d / 360) * pw, h - 10);
      });

      if (state.t2CursorFrac !== null) {
        const cx = padL + state.t2CursorFrac * pw;
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, padT);
        ctx.lineTo(cx, padT + ph);
        ctx.stroke();
      }
    }

    // 2. Quỹ đạo alpha-beta (460x310)
    const lBox = setupCanvas($('#cv2Locus'));
    if (lBox) {
      const { ctx, w, h } = lBox;
      clearScope(ctx, w, h);
      const cx = w / 2;
      const cy = h / 2 + 6;
      const R = 104;
      const scaleR = R / (4 / 3);

      ctx.strokeStyle = SCOPE.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - R - 20, cy); ctx.lineTo(cx + R + 20, cy);
      ctx.moveTo(cx, cy - R - 18); ctx.lineTo(cx, cy + R + 18);
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const hx = cx + Math.cos(a) * R;
        const hy = cy - Math.sin(a) * R;
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Vòng tròn giới hạn tuyến tính SPWM (1,00 pu) & SVPWM (2/√3 = 1,1547 pu)
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, 1.0 * scaleR, 0, Math.PI * 2);
      ctx.strokeStyle = SCOPE.sp;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, (2 / C.SQRT3) * scaleR, 0, Math.PI * 2);
      ctx.strokeStyle = SCOPE.sv;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      samples.forEach((s, i) => {
        const px = cx + s.wf.spwm.ab.alpha * scaleR;
        const py = cy - s.wf.spwm.ab.beta * scaleR;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = SCOPE.sp;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      samples.forEach((s, i) => {
        const px = cx + s.wf[scheme].ab.alpha * scaleR;
        const py = cy - s.wf[scheme].ab.beta * scaleR;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = SCOPE.sv;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = SCOPE.sp;
      ctx.fillText('-- Vòng tròn SPWM (1,000)', 12, 18);
      ctx.fillStyle = SCOPE.sv;
      ctx.fillText(`— Vòng tròn SVPWM (1,155) · ${schemeNames[scheme]}`, 12, 34);
    }

    // 3. Điện áp dây đầu ra v_ab(theta) (1120x220)
    const abBox = setupCanvas($('#cv2Line'));
    if (abBox) {
      const { ctx, w, h } = abBox;
      clearScope(ctx, w, h);
      const padL = 52, padR = 26, padT = 28, padB = 26;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const midY = padT + ph / 2;
      const yScale = ph / 4.4;

      drawGrid(ctx, padL, padT, pw, ph, 12, 4);

      ctx.fillStyle = SCOPE.text;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('+2,0', padL - 6, midY - 2.0 * yScale + 3);
      ctx.fillText('0,0', padL - 6, midY + 3);
      ctx.fillText('-2,0', padL - 6, midY + 2.0 * yScale + 3);

      ctx.textAlign = 'left';
      ctx.font = '10.5px Consolas, monospace';
      ctx.fillStyle = SCOPE.grn; ctx.fillText('-- Sin lý tưởng', padL, 17);
      ctx.fillStyle = SCOPE.sp;  ctx.fillText('SPWM v_ab', padL + 132, 17);
      ctx.fillStyle = SCOPE.sv;  ctx.fillText(`${schemeNames[scheme]} v_ab`, padL + 220, 17);

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = SCOPE.grn;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      samples.forEach((s, i) => {
        const x = padL + (i / N) * pw;
        const y = midY - s.wf.vabSin * yScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = SCOPE.sp;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      samples.forEach((s, i) => {
        const x = padL + (i / N) * pw;
        const y = midY - s.wf.spwm.vab * yScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.strokeStyle = SCOPE.sv;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      samples.forEach((s, i) => {
        const x = padL + (i / N) * pw;
        const y = midY - s.wf[scheme].vab * yScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      if (state.t2CursorFrac !== null) {
        const idx = Math.min(N, Math.max(0, Math.round(state.t2CursorFrac * N)));
        const s = samples[idx];
        const cx = padL + state.t2CursorFrac * pw;
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, padT);
        ctx.lineTo(cx, padT + ph);
        ctx.stroke();

        $('#meta2Cursor').textContent =
          `θ = ${idx}° | v0 = ${fmt(s.wf[scheme].vOff, 3)} pu | ` +
          `v_ab(${schemeNames[scheme]}) = ${fmt(s.wf[scheme].vab, 3)} pu so với SPWM = ${fmt(s.wf.spwm.vab, 3)} pu`;
      }
    }

    // 4. Bảng so sánh
    const rows = [
      { key: 'spwm',   name: 'SPWM (Sin chuẩn)',            law: '0',                        lim: '1,000',          sw: '1,00x (Đóng cắt liên tục)' },
      { key: 'svpwm',  name: 'SVPWM (7 đoạn đối xứng)',     law: '-0,5·(max + min)',         lim: '1,155 (+15,5%)', sw: '1,00x (Tối ưu gợn dòng)' },
      { key: 'thipwm', name: 'THIPWM (Bơm hài bậc 3)',      law: '(m_a/6)·sin(3θ)',          lim: '1,155 (+15,5%)', sw: '1,00x (Đóng cắt liên tục)' },
      { key: 'dpwm1',  name: 'DPWM1 (Hava kẹp pha 60°)',    law: 'sign(vmax)·1 − vmax',      lim: '1,155 (+15,5%)', sw: '0,67x (Giảm 33% tổn hao)' }
    ];
    const tb = $('#tb2Body');
    if (tb) {
      tb.innerHTML = rows.map((r) => {
        let pk = 0;
        let maxErr = 0;
        samples.forEach((s) => {
          pk = Math.max(pk, Math.abs(s.wf.vaSin + s.wf[r.key].vOff));
          maxErr = Math.max(maxErr, Math.abs(s.wf[r.key].vab - s.wf.vabSin));
        });
        const sat = pk > 1.0005;
        const cls = r.key === scheme ? ' class="row-sv"' : '';
        return `<tr${cls}>
          <td><strong>${r.name}</strong></td>
          <td>${r.law}</td>
          <td>${r.lim}</td>
          <td>${fmt(pk, 4)} pu</td>
          <td class="${sat ? 'tag-warn' : 'tag-ok'}">${sat ? `XÉN ĐỈNH (sai số=${fmt(maxErr, 3)})` : 'TUYẾN TÍNH (sai số 0,000)'}</td>
          <td>${r.sw}</td>
        </tr>`;
      }).join('');
    }
  }

  function bindTab1Cursors() {
    ['#cv2Pole', '#cv2Line'].forEach((sel) => {
      const cv = $(sel);
      if (!cv) return;
      cv.addEventListener('pointermove', (e) => {
        const rect = cv.getBoundingClientRect();
        const lw = Number(cv.dataset.lw || 640);
        const padL = sel === '#cv2Pole' ? 48 : 52;
        const padR = 26;
        const x = ((e.clientX - rect.left) / rect.width) * lw;
        const frac = Math.max(0, Math.min(1, (x - padL) / (lw - padL - padR)));
        state.t2CursorFrac = frac;
        if (state.activeTab === 1) renderTab1();
      });
      cv.addEventListener('pointerleave', () => {
        state.t2CursorFrac = null;
        $('#meta2Cursor').textContent = 'Di chuột lên đồ thị để đọc giá trị tức thời θe, v0, v_ab';
        if (state.activeTab === 1) renderTab1();
      });
    });
  }

  // =========================================================================
  // TAB 2: DÒNG ĐIỆN ĐÓNG CẮT & PHỔ HÀI FFT 2048 ĐIỂM
  // =========================================================================
  function ensureSwitchingSim() {
    if (!state.t3Dirty && state.t3Sim) return state.t3Sim;
    const p = state.plant;
    state.t3Sim = C.runSwitchingSim({
      ma: state.t3Ma,
      fsw: p.fsw,
      f1: p.f1,
      Vdc: p.Vdc,
      td: p.td,
      Rs: p.Rs,
      Ls: p.Ls,
      nCycles: 4
    });
    state.t3Dirty = false;
    return state.t3Sim;
  }

  function renderTab2() {
    const sim = ensureSwitchingSim();
    const p = state.plant;
    $('#lbl3Ma').textContent = fmt(state.t3Ma, 2);
    $('#lbl3Scale').textContent = state.t3Scale === 'pct' ? '% sóng cơ bản I1' : 'dBc (Logarit)';
    $('#meta3Time').textContent =
      `dt = 1 µs · t_d = ${fmt(p.td * 1e6, 1)} µs · f_sw = ${fmt(p.fsw / 1000, 0)} kHz · giải ODE ${fmt(sim.solveMs, 1)} ms`;

    // 1. Dòng điện pha & cửa sổ phóng to 2 ms (560x390)
    const tBox = setupCanvas($('#cv3Time'));
    if (tBox) {
      const { ctx, w, h } = tBox;
      clearScope(ctx, w, h);

      let iMax = 4.0;
      sim.spwm.iaWave.forEach((v) => { if (Math.abs(v) > iMax) iMax = Math.abs(v); });
      sim.svpwm.iaWave.forEach((v) => { if (Math.abs(v) > iMax) iMax = Math.abs(v); });
      iMax *= 1.18;

      const padL = 48, padR = 16;
      const pw = w - padL - padR;
      const topY = 26, topH = 178;
      const midTop = topY + topH / 2;
      drawGrid(ctx, padL, topY, pw, topH, 10, 4);

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('CHU KỲ 50 Hz: i_a(t) [0–20 ms]', padL, 16);
      ctx.fillStyle = SCOPE.sp; ctx.fillText('SPWM', w - 120, 16);
      ctx.fillStyle = SCOPE.sv; ctx.fillText('SVPWM', w - 64, 16);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`+${fmt(iMax, 1)}A`, padL - 5, topY + 10);
      ctx.fillText('0A', padL - 5, midTop + 3);
      ctx.fillText(`-${fmt(iMax, 1)}A`, padL - 5, topY + topH - 2);

      const zX0 = padL + (4 / 20) * pw;
      const zX1 = padL + (6 / 20) * pw;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
      ctx.fillRect(zX0, topY, zX1 - zX0, topH);

      const drawWave = (arr, col, lw) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i++) {
          const x = padL + (i / (arr.length - 1)) * pw;
          const y = midTop - (arr[i] / iMax) * (topH * 0.45);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawWave(sim.spwm.iaWave, SCOPE.sp, 1.8);
      drawWave(sim.svpwm.iaWave, SCOPE.sv, 2.0);

      const botY = 232, botH = 132;
      drawGrid(ctx, padL, botY, pw, botH, 8, 4);
      let zMin = Infinity, zMax = -Infinity;
      [sim.spwm.iaZoom, sim.svpwm.iaZoom].forEach((arr) => {
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] < zMin) zMin = arr[i];
          if (arr[i] > zMax) zMax = arr[i];
        }
      });
      const zPad = Math.max(0.5, (zMax - zMin) * 0.18);
      zMin -= zPad;
      zMax += zPad;

      ctx.fillStyle = SCOPE.amb;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('PHÓNG TO GỢN SÓNG ĐÓNG CẮT [4,0–6,0 ms]', padL, botY - 8);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`${fmt(zMax, 1)}A`, padL - 5, botY + 10);
      ctx.fillText(`${fmt(zMin, 1)}A`, padL - 5, botY + botH - 2);

      const drawZoom = (arr, col, lw) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i++) {
          const x = padL + (i / (arr.length - 1)) * pw;
          const y = botY + botH - ((arr[i] - zMin) / (zMax - zMin)) * botH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawZoom(sim.spwm.iaZoom, SCOPE.sp, 1.7);
      drawZoom(sim.svpwm.iaZoom, SCOPE.sv, 1.9);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      ctx.fillText('4,0 ms', padL, h - 8);
      ctx.fillText('5,0 ms', padL + pw / 2, h - 8);
      ctx.fillText('6,0 ms', padL + pw - 16, h - 8);
    }

    // 2. Phổ hài FFT H2..H40 (560x390)
    const fBox = setupCanvas($('#cv3Fft'));
    if (fBox) {
      const { ctx, w, h } = fBox;
      clearScope(ctx, w, h);
      const padL = 48, padR = 16, padT = 34, padB = 34;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      drawGrid(ctx, padL, padT, pw, ph, 8, 5);

      const isDb = state.t3Scale === 'db';
      let maxPct = 2.0;
      for (let k = 2; k <= 40; k++) {
        maxPct = Math.max(maxPct, sim.spwm.harms40[k], sim.svpwm.harms40[k]);
      }
      maxPct = Math.ceil(maxPct * 1.18 * 2) / 2;

      const yVal = (pct) => {
        if (!isDb) return Math.min(1, pct / maxPct);
        const db = 20 * Math.log10(Math.max(1e-4, pct / 100));
        return Math.max(0, Math.min(1, (db + 80) / 80));
      };

      ctx.fillStyle = SCOPE.text;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'right';
      if (isDb) {
        ctx.fillText('0 dBc', padL - 5, padT + 8);
        ctx.fillText('-40 dBc', padL - 5, padT + ph / 2 + 3);
        ctx.fillText('-80 dBc', padL - 5, padT + ph);
      } else {
        ctx.fillText(`${fmt(maxPct, 1)}%`, padL - 5, padT + 8);
        ctx.fillText(`${fmt(maxPct / 2, 1)}%`, padL - 5, padT + ph / 2 + 3);
        ctx.fillText('0,0%', padL - 5, padT + ph);
      }

      const nBins = 39;
      const slotW = pw / nBins;
      const bw = Math.max(2, slotW * 0.38);

      for (let hIdx = 2; hIdx <= 40; hIdx++) {
        const i = hIdx - 2;
        const x0 = padL + i * slotW + 1;
        const hSp = yVal(sim.spwm.harms40[hIdx]) * ph;
        const hSv = yVal(sim.svpwm.harms40[hIdx]) * ph;

        if (state.t3HoverH === hIdx) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(x0 - 1, padT, slotW, ph);
        }

        ctx.fillStyle = SCOPE.sp;
        ctx.fillRect(x0, padT + ph - hSp, bw, hSp);
        ctx.fillStyle = SCOPE.sv;
        ctx.fillRect(x0 + bw + 1, padT + ph - hSv, bw, hSv);

        if (hIdx === 2 || hIdx % 5 === 0) {
          ctx.fillStyle = SCOPE.text;
          ctx.font = '10px Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`H${hIdx}`, x0 + bw, h - 14);
        }
      }

      ctx.textAlign = 'left';
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.fillStyle = SCOPE.sp;
      ctx.fillText(`SPWM THD40 = ${fmt(sim.spwm.thd40, 2)}%`, padL, 18);
      ctx.fillStyle = SCOPE.sv;
      ctx.fillText(`SVPWM THD40 = ${fmt(sim.svpwm.thd40, 2)}%`, padL + 165, 18);

      if (state.t3HoverH !== null) {
        const hk = state.t3HoverH;
        $('#meta3Fft').textContent =
          `Bậc H${hk} (${hk * p.f1} Hz) · SPWM: ${fmt(sim.spwm.harms40[hk], 2)}% | SVPWM: ${fmt(sim.svpwm.harms40[hk], 2)}%`;
      } else {
        $('#meta3Fft').textContent = 'Di chuột lên cột phổ để đọc biên độ hài';
      }
    }

    const rows = [
      { name: 'SPWM (Sin chuẩn)',         cls: 'row-sp', tag: 'tag-sp',  d: sim.spwm },
      { name: 'SVPWM (7 đoạn đối xứng)',  cls: 'row-sv', tag: 'tag-sv',  d: sim.svpwm },
      { name: 'DPWM1 (Kẹp pha 60°)',      cls: '',       tag: 'tag-sic', d: sim.dpwm1 }
    ];
    const tb = $('#tb3Body');
    if (tb) {
      tb.innerHTML = rows.map((r) => `
        <tr class="${r.cls}">
          <td class="${r.tag}">${r.name}</td>
          <td>${fmt(r.d.i1, 2)} A</td>
          <td><strong>${fmt(r.d.thd40, 2)}%</strong></td>
          <td>${fmt(r.d.thdAll, 2)}%</td>
          <td>${fmt(r.d.rippleRms, 3)} A</td>
          <td>${fmt(r.d.harms40[5], 2)}%</td>
          <td>${fmt(r.d.harms40[7], 2)}%</td>
          <td>${fmt(r.d.harms40[11], 2)}%</td>
          <td>${fmt(r.d.harms40[13], 2)}%</td>
        </tr>
      `).join('');
    }
  }

  function bindTab2Hover() {
    const cv = $('#cv3Fft');
    if (!cv) return;
    cv.addEventListener('pointermove', (e) => {
      const rect = cv.getBoundingClientRect();
      const lw = Number(cv.dataset.lw || 560);
      const padL = 48, padR = 16;
      const x = ((e.clientX - rect.left) / rect.width) * lw;
      const frac = (x - padL) / (lw - padL - padR);
      if (frac >= 0 && frac <= 1) {
        state.t3HoverH = Math.min(40, Math.max(2, 2 + Math.floor(frac * 39)));
      } else {
        state.t3HoverH = null;
      }
      if (state.activeTab === 2) renderTab2();
    });
    cv.addEventListener('pointerleave', () => {
      state.t3HoverH = null;
      if (state.activeTab === 2) renderTab2();
    });
  }

  // =========================================================================
  // TAB 3: FOC VÒNG KÍN & TỔN HAO NHIỆT
  // =========================================================================
  function ensureFocSim() {
    if (!state.t4Dirty && state.t4Foc) return state.t4Foc;
    const p = state.plant;
    state.t4Foc = C.runClosedLoopFOC({
      Vdc: p.Vdc,
      Rs: p.Rs,
      Ls: p.Ls,
      psiF: p.psiF,
      p: p.p,
      J: p.J,
      B: p.B,
      fsw: p.fsw,
      fcHz: state.t4FcHz,
      rpmRef: state.t4RpmRef,
      TL1: 2.0,
      TL2: state.t4Tl2
    });
    state.t4Dirty = false;
    return state.t4Foc;
  }

  function renderTab3() {
    const foc = ensureFocSim();
    const tn = foc.tuning;
    const p = state.plant;
    const poutW = state.t4PoutKw * 1000.0;
    const lossNow = C.computeLossesAtFsw(state.t4ThFsw, poutW, p.Vdc);
    const sweep = C.computeLossSweep(poutW, p.Vdc);

    $('#lbl4Rpm').textContent = `${state.t4RpmRef} vòng/phút`;
    $('#lbl4Tl2').textContent = `${fmt(state.t4Tl2, 1)} N·m`;
    $('#lbl4Fc').textContent = `${state.t4FcHz} Hz`;
    $('#lbl4Ch2').textContent = state.t4Ch2 === 'torque' ? 'Mô-men Te / TL' : 'Áp |Vdq| & Vmax';
    $('#lbl4ThFsw').textContent = `${state.t4ThFsw} kHz`;
    $('#lbl4Pout').textContent = `${fmt(state.t4PoutKw, 2)} kW`;
    $('#hdr4Tl2').textContent = fmt(state.t4Tl2, 1);
    $('#hdr4Pout').textContent = fmt(state.t4PoutKw, 2);

    $('#meta4Foc').textContent =
      `K_p,dq = ${fmt(tn.KpDq, 2)} V/A · K_i,dq = ${fmt(tn.KiDq, 1)} V/(A·s) · Dự trữ pha = ${fmt(tn.PMdeg, 1)}°`;

    // 1. Đồ thị FOC vòng kín (640x430)
    const fBox = setupCanvas($('#cv4Foc'));
    if (fBox) {
      const { ctx, w, h } = fBox;
      clearScope(ctx, w, h);

      const padL = 52, padR = 20;
      const pw = w - padL - padR;
      const topY = 26, topH = 186;
      const botY = 248, botH = 152;
      const n = foc.svpwm.len;
      const tEnd = foc.params.tEnd;

      const maxRpm = Math.max(4200, state.t4RpmRef * 1.12);
      drawGrid(ctx, padL, topY, pw, topH, 10, 4);

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('KÊNH 1: TỐC ĐỘ RÔ-TO n(t) [VÒNG/PHÚT]', padL, 16);
      ctx.fillStyle = SCOPE.sp; ctx.fillText(`SPWM (${fmt(foc.spwm.endRpm, 0)})`, w - 210, 16);
      ctx.fillStyle = SCOPE.sv; ctx.fillText(`SVPWM (${fmt(foc.svpwm.endRpm, 0)})`, w - 105, 16);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(maxRpm)}`, padL - 5, topY + 10);
      ctx.fillText(`${Math.round(maxRpm / 2)}`, padL - 5, topY + topH / 2 + 3);
      ctx.fillText('0', padL - 5, topY + topH);

      const refY = topY + topH - (state.t4RpmRef / maxRpm) * topH;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#64748B';
      ctx.beginPath();
      ctx.moveTo(padL, refY);
      ctx.lineTo(padL + pw, refY);
      ctx.stroke();
      ctx.restore();

      const stepX = padL + (0.25 / tEnd) * pw;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = SCOPE.lim;
      ctx.beginPath();
      ctx.moveTo(stepX, topY);
      ctx.lineTo(stepX, topY + topH);
      ctx.moveTo(stepX, botY);
      ctx.lineTo(stepX, botY + botH);
      ctx.stroke();
      ctx.restore();

      const drawSeries = (tArr, yArr, yMin, yMax, boxY, boxH, col, lw) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, boxY, pw, boxH);
        ctx.clip();
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = padL + (tArr[i] / tEnd) * pw;
          const y = boxY + boxH - ((yArr[i] - yMin) / (yMax - yMin)) * boxH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      };
      drawSeries(foc.spwm.t, foc.spwm.rpm, 0, maxRpm, topY, topH, SCOPE.sp, 2.0);
      drawSeries(foc.svpwm.t, foc.svpwm.rpm, 0, maxRpm, topY, topH, SCOPE.sv, 2.2);

      // Cửa sổ phóng to quá độ 0,24..0,35 s
      const ix = padL + 58, iy = topY + 86, iw = 172, ih = 86;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(ix, iy, iw, ih);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.strokeRect(ix, iy, iw, ih);

      const zLo = Math.max(0, state.t4RpmRef - 350);
      const zHi = state.t4RpmRef + 60;
      const drawZoomTrace = (tArr, yArr, col) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < n; i++) {
          if (tArr[i] < 0.24 || tArr[i] > 0.35) continue;
          const x = ix + ((tArr[i] - 0.24) / 0.11) * iw;
          const y = iy + ih - Math.max(0, Math.min(1, (yArr[i] - zLo) / (zHi - zLo))) * ih;
          if (!started) { ctx.moveTo(x, y); started = true; }
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawZoomTrace(foc.spwm.t, foc.spwm.rpm, SCOPE.sp);
      drawZoomTrace(foc.svpwm.t, foc.svpwm.rpm, SCOPE.sv);
      ctx.fillStyle = SCOPE.text;
      ctx.font = '9.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('Phóng to 0,24–0,35s', ix + 5, iy + 11);

      // Kênh dưới: Mô-men hoặc Điện áp stator
      drawGrid(ctx, padL, botY, pw, botH, 10, 4);
      if (state.t4Ch2 === 'torque') {
        let peakTe = state.t4Tl2 * 1.4;
        for (let i = 0; i < n; i++) {
          if (foc.spwm.te[i] > peakTe) peakTe = foc.spwm.te[i];
          if (foc.svpwm.te[i] > peakTe) peakTe = foc.svpwm.te[i];
        }
        const tMax = Math.ceil(peakTe * 1.12);
        drawSeries(foc.spwm.t, foc.spwm.tl, 0, tMax, botY, botH, SCOPE.amb, 1.5);
        drawSeries(foc.spwm.t, foc.spwm.te, 0, tMax, botY, botH, SCOPE.sp, 1.7);
        drawSeries(foc.svpwm.t, foc.svpwm.te, 0, tMax, botY, botH, SCOPE.grn, 1.9);

        ctx.fillStyle = SCOPE.textHi;
        ctx.font = '700 10.5px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('KÊNH 2: MÔ-MEN Te(t) & TẢI TL(t) [N·m]', padL, botY - 8);
        ctx.fillStyle = SCOPE.text;
        ctx.textAlign = 'right';
        ctx.fillText(`${fmt(tMax, 0)}`, padL - 5, botY + 10);
        ctx.fillText('0', padL - 5, botY + botH);
      } else {
        let peakV = tn.VmaxSv * 1.25;
        for (let i = 0; i < n; i++) {
          if (foc.spwm.vmag[i] > peakV) peakV = foc.spwm.vmag[i];
          if (foc.svpwm.vmag[i] > peakV) peakV = foc.svpwm.vmag[i];
        }
        const vMaxPlot = Math.ceil((peakV * 1.12) / 20) * 20;
        const ySpLim = botY + botH - (tn.VmaxSp / vMaxPlot) * botH;
        const ySvLim = botY + botH - (tn.VmaxSv / vMaxPlot) * botH;
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = SCOPE.sp;
        ctx.beginPath(); ctx.moveTo(padL, ySpLim); ctx.lineTo(padL + pw, ySpLim); ctx.stroke();
        ctx.strokeStyle = SCOPE.sv;
        ctx.beginPath(); ctx.moveTo(padL, ySvLim); ctx.lineTo(padL + pw, ySvLim); ctx.stroke();
        ctx.restore();

        drawSeries(foc.spwm.t, foc.spwm.vmag, 0, vMaxPlot, botY, botH, SCOPE.sp, 1.8);
        drawSeries(foc.svpwm.t, foc.svpwm.vmag, 0, vMaxPlot, botY, botH, SCOPE.sv, 2.0);

        ctx.fillStyle = SCOPE.textHi;
        ctx.font = '700 10.5px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('KÊNH 2: BIÊN ĐỘ ÁP |V_dq(t)| & GIỚI HẠN Vmax [V]', padL, botY - 8);
        ctx.fillStyle = SCOPE.text;
        ctx.textAlign = 'right';
        ctx.fillText(`${Math.round(vMaxPlot)}V`, padL - 5, botY + 10);
        ctx.fillText('0V', padL - 5, botY + botH);
      }

      ctx.fillStyle = SCOPE.text;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'center';
      [0, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5].forEach((tv) => {
        ctx.fillText(`${fmt(tv, 2)}s`, padL + (tv / tEnd) * pw, h - 10);
      });

      if (state.t4CursorFrac !== null) {
        const idx = Math.min(n - 1, Math.max(0, Math.round(state.t4CursorFrac * (n - 1))));
        const cx = padL + state.t4CursorFrac * pw;
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, topY);
        ctx.lineTo(cx, botY + botH);
        ctx.stroke();

        ctx.fillStyle = '#0F172A';
        ctx.fillRect(padL + 4, topY + 6, 360, 18);
        ctx.fillStyle = SCOPE.textHi;
        ctx.font = '10.5px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `t=${fmt(foc.svpwm.t[idx], 3)}s | SPWM:${fmt(foc.spwm.rpm[idx], 0)} v/p | SVPWM:${fmt(foc.svpwm.rpm[idx], 0)} v/p`,
          padL + 8,
          topY + 18
        );
      }
    }

    // 2. Đồ thị quét tổn hao & nhiệt độ (460x430)
    const thBox = setupCanvas($('#cv4Thermal'));
    if (thBox) {
      const { ctx, w, h } = thBox;
      clearScope(ctx, w, h);

      const padL = 48, padR = 18;
      const pw = w - padL - padR;
      const topY = 34, topH = 178;
      const botY = 248, botH = 152;

      const maxP = Math.max(90, sweep[sweep.length - 1].igSp.P_tot * 1.12);
      drawGrid(ctx, padL, topY, pw, topH, 9, 4);
      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('TỔN HAO NGHỊCH LƯU P_tot(fsw) [W]', padL, 14);
      ctx.font = '10px Consolas, monospace';
      ctx.fillStyle = SCOPE.sp;  ctx.fillText('Si-IGBT SPWM', padL, 26);
      ctx.fillStyle = SCOPE.sv;  ctx.fillText('Si-IGBT SVPWM', padL + 96, 26);
      ctx.fillStyle = SCOPE.grn; ctx.fillText('SiC SVPWM', padL + 200, 26);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(maxP)}W`, padL - 5, topY + 10);
      ctx.fillText('0W', padL - 5, topY + topH);

      const drawSweep = (getter, boxY, boxH, minY, maxY, col, lw) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        sweep.forEach((pt, i) => {
          const x = padL + ((pt.fswKhz - 5) / 45) * pw;
          const y = boxY + boxH - ((getter(pt) - minY) / (maxY - minY)) * boxH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      drawSweep((pt) => pt.igSp.P_tot, topY, topH, 0, maxP, SCOPE.sp, 2.0);
      drawSweep((pt) => pt.igSv.P_tot, topY, topH, 0, maxP, SCOPE.sv, 2.0);
      drawSweep((pt) => pt.scSv.P_tot, topY, topH, 0, maxP, SCOPE.grn, 2.2);

      const selX = padL + ((state.t4ThFsw - 5) / 45) * pw;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = SCOPE.amb;
      ctx.beginPath();
      ctx.moveTo(selX, topY); ctx.lineTo(selX, topY + topH);
      ctx.moveTo(selX, botY); ctx.lineTo(selX, botY + botH);
      ctx.stroke();
      ctx.restore();

      const maxTj = Math.max(150, sweep[sweep.length - 1].igSp.Tj * 1.06);
      const minTj = 35;
      drawGrid(ctx, padL, botY, pw, botH, 9, 4);

      const y125 = botY + botH - ((125 - minTj) / (maxTj - minTj)) * botH;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = SCOPE.lim;
      ctx.beginPath();
      ctx.moveTo(padL, y125);
      ctx.lineTo(padL + pw, y125);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = SCOPE.lim;
      ctx.font = '700 10px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('GIỚI HẠN AN TOÀN 125 °C', padL + 6, y125 - 5);

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('NHIỆT ĐỘ TIẾP GIÁP Tj(fsw) [°C]', padL, botY - 8);
      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(maxTj)}°C`, padL - 5, botY + 10);
      ctx.fillText(`${minTj}°C`, padL - 5, botY + botH);

      drawSweep((pt) => pt.igSp.Tj, botY, botH, minTj, maxTj, SCOPE.sp, 2.0);
      drawSweep((pt) => pt.igSv.Tj, botY, botH, minTj, maxTj, SCOPE.sv, 2.0);
      drawSweep((pt) => pt.scSv.Tj, botY, botH, minTj, maxTj, SCOPE.grn, 2.2);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      [5, 10, 20, 30, 40, 50].forEach((fk) => {
        ctx.fillText(`${fk}k`, padL + ((fk - 5) / 45) * pw, h - 10);
      });
    }

    const rows = [
      {
        name: 'FOC + SPWM | IKW25N120H3 (Si-IGBT)',
        cls: 'row-sp',
        tag: 'tag-sp',
        focRes: foc.spwm,
        loss: lossNow.igSp
      },
      {
        name: 'FOC + SVPWM | IKW25N120H3 (Si-IGBT)',
        cls: 'row-sv',
        tag: 'tag-sv',
        focRes: foc.svpwm,
        loss: lossNow.igSv
      },
      {
        name: 'FOC + SVPWM | C3M0065090D (SiC-MOSFET)',
        cls: 'row-sic',
        tag: 'tag-sic',
        focRes: foc.svpwm,
        loss: lossNow.scSv
      }
    ];
    const tb = $('#tb4Body');
    if (tb) {
      tb.innerHTML = rows.map((r) => {
        const tjWarn = r.loss.Tj >= 125.0;
        const drWarn = Math.abs(r.focRes.droopPct) > 1.5;
        const noRec = Number.isNaN(r.focRes.recovery5RpmMs);
        const recTxt = noRec ? 'Không hồi phục' : `${fmt(r.focRes.recovery5RpmMs, 1)} ms`;
        return `<tr class="${r.cls}">
          <td class="${r.tag}">${r.name}</td>
          <td>${fmt(r.focRes.endRpm, 1)}</td>
          <td>${fmt(r.focRes.maxTransientDroopRpm, 1)}</td>
          <td class="${noRec ? 'tag-warn' : 'tag-ok'}">${recTxt}</td>
          <td class="${drWarn ? 'tag-warn' : 'tag-ok'}">${fmt(r.focRes.droopPct, 2)}%</td>
          <td>${fmt(r.loss.P_cond, 2)}</td>
          <td>${fmt(r.loss.P_sw + r.loss.P_dt, 2)}</td>
          <td><strong>${fmt(r.loss.P_tot, 2)}</strong></td>
          <td>${fmt(r.loss.eff, 2)}%</td>
          <td class="${tjWarn ? 'tag-warn' : 'tag-ok'}">${fmt(r.loss.Tj, 1)} °C</td>
        </tr>`;
      }).join('');
    }
  }

  function bindTab3Hover() {
    const cv = $('#cv4Foc');
    if (!cv) return;
    cv.addEventListener('pointermove', (e) => {
      const rect = cv.getBoundingClientRect();
      const lw = Number(cv.dataset.lw || 640);
      const padL = 52, padR = 20;
      const x = ((e.clientX - rect.left) / rect.width) * lw;
      state.t4CursorFrac = Math.max(0, Math.min(1, (x - padL) / (lw - padL - padR)));
      if (state.activeTab === 3) renderTab3();
    });
    cv.addEventListener('pointerleave', () => {
      state.t4CursorFrac = null;
      if (state.activeTab === 3) renderTab3();
    });
  }

  // =========================================================================
  // XUẤT DỮ LIỆU CSV
  // =========================================================================
  function downloadCsv(filename, lines) {
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportActiveCsv() {
    if (state.activeTab === 0) {
      const lines = ['goc_do,sector,N,T1_us,T2_us,T0_us,Ta_pct,Tb_pct,Tc_pct,sai_so_V'];
      const TsUs = 1e6 / state.plant.fsw;
      for (let d = 0; d < 360; d += 5) {
        const r = (d * Math.PI) / 180;
        const o = C.computeSVPWM(state.t1MagV * Math.cos(r), state.t1MagV * Math.sin(r), state.plant.Vdc, TsUs);
        lines.push(`${d},${o.sector},${o.N},${o.T1.toFixed(4)},${o.T2.toFixed(4)},${o.T0.toFixed(4)},${(o.da * 100).toFixed(2)},${(o.db * 100).toFixed(2)},${(o.dc * 100).toFixed(2)},${o.errMag.toExponential(3)}`);
      }
      downloadCsv('svpwm_quet_sector.csv', lines);
    } else if (state.activeTab === 1) {
      const lines = ['goc_theta_do,va_sin,v0_svpwm,v0_dpwm1,vab_spwm,vab_svpwm,vab_dpwm1'];
      for (let d = 0; d <= 360; d += 5) {
        const wf = C.computeModulationWaveforms((d * Math.PI) / 180, state.t2Ma);
        lines.push(`${d},${wf.vaSin.toFixed(4)},${wf.svpwm.vOff.toFixed(4)},${wf.dpwm1.vOff.toFixed(4)},${wf.spwm.vab.toFixed(4)},${wf.svpwm.vab.toFixed(4)},${wf.dpwm1.vab.toFixed(4)}`);
      }
      downloadCsv('dang_song_dieu_che.csv', lines);
    } else if (state.activeTab === 2) {
      const sim = ensureSwitchingSim();
      const lines = ['bac_hai,tan_so_Hz,SPWM_pct,SVPWM_pct,DPWM1_pct'];
      for (let h = 1; h <= 40; h++) {
        const sp = h === 1 ? 100 : sim.spwm.harms40[h];
        const sv = h === 1 ? 100 : sim.svpwm.harms40[h];
        const dp = h === 1 ? 100 : sim.dpwm1.harms40[h];
        lines.push(`${h},${h * state.plant.f1},${sp.toFixed(4)},${sv.toFixed(4)},${dp.toFixed(4)}`);
      }
      downloadCsv('pho_hai_fft_dong_cat.csv', lines);
    } else {
      const foc = ensureFocSim();
      const lines = ['thoi_gian_s,toc_do_spwm_rpm,toc_do_svpwm_rpm,momen_spwm_Nm,momen_svpwm_Nm,tai_TL_Nm'];
      for (let i = 0; i < foc.svpwm.len; i++) {
        lines.push(`${foc.svpwm.t[i].toFixed(4)},${foc.spwm.rpm[i].toFixed(2)},${foc.svpwm.rpm[i].toFixed(2)},${foc.spwm.te[i].toFixed(3)},${foc.svpwm.te[i].toFixed(3)},${foc.svpwm.tl[i].toFixed(2)}`);
      }
      downloadCsv('dap_ung_foc_nhay_tai.csv', lines);
    }
  }

  // =========================================================================
  // ĐIỀU HƯỚNG & GẮN SỰ KIỆN
  // =========================================================================
  function switchTab(idx) {
    state.activeTab = Math.max(0, Math.min(3, idx));
    $$('.tab-btn').forEach((b) => {
      const on = Number(b.dataset.tab) === state.activeTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $$('.stage-panel').forEach((p, i) => p.classList.toggle('active', i === state.activeTab));
    $$('.ctx-group').forEach((g) => g.classList.toggle('active', Number(g.dataset.ctx) === state.activeTab));

    if (state.activeTab === 1) renderTab1();
    else if (state.activeTab === 2) renderTab2();
    else if (state.activeTab === 3) renderTab3();
  }

  function syncPlantInputsFromState() {
    $('#inVdc').value = state.plant.Vdc;
    $('#inRs').value = state.plant.Rs;
    $('#inLs').value = (state.plant.Ls * 1000).toFixed(1);
    $('#inFsw').value = (state.plant.fsw / 1000).toFixed(0);
    $('#inTd').value = (state.plant.td * 1e6).toFixed(1);
    $('#inPsiF').value = state.plant.psiF;
  }

  function onPlantChanged() {
    state.plant.Vdc = Math.max(100, Math.min(800, Number($('#inVdc').value) || 311));
    state.plant.Rs = Math.max(0.05, Math.min(5, Number($('#inRs').value) || 0.45));
    state.plant.Ls = Math.max(0.5, Math.min(20, Number($('#inLs').value) || 3.2)) * 1e-3;
    state.plant.fsw = Math.max(2, Math.min(50, Number($('#inFsw').value) || 10)) * 1e3;
    state.plant.td = Math.max(0, Math.min(5, Number($('#inTd').value) ?? 1.0)) * 1e-6;
    state.plant.psiF = Math.max(0.05, Math.min(0.6, Number($('#inPsiF').value) || 0.185));

    const hexMax = (2 / 3) * state.plant.Vdc;
    $('#sl1Mag').max = hexMax.toFixed(2);
    if (state.t1MagV > hexMax) {
      state.t1MagV = hexMax;
      $('#sl1Mag').value = hexMax.toFixed(2);
    }

    state.t3Dirty = true;
    state.t4Dirty = true;
    updateTopSpec();
    if (state.activeTab === 2) renderTab2();
    else if (state.activeTab === 3) renderTab3();
  }

  function bindAll() {
    $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(Number(b.dataset.tab))));
    ['#inVdc', '#inRs', '#inLs', '#inFsw', '#inTd', '#inPsiF'].forEach((id) => {
      $(id)?.addEventListener('change', onPlantChanged);
    });

    $('#btnResetPlant')?.addEventListener('click', () => {
      state.plant = { ...C.PLANT_DEFAULTS };
      syncPlantInputsFromState();
      onPlantChanged();
    });
    $('#btnExportCsv')?.addEventListener('click', exportActiveCsv);

    // Tab 0
    const stopSweep = () => {
      state.t1Sweep = false;
      const b = $('#btn1Sweep');
      if (b) {
        b.textContent = 'Tự động quét góc: TẮT';
        b.classList.remove('active');
      }
    };
    $('#sl1Mag')?.addEventListener('input', (e) => { state.t1MagV = Number(e.target.value); });
    $('#sl1Ang')?.addEventListener('input', (e) => {
      stopSweep();
      state.t1AngDeg = Number(e.target.value);
    });
    $('#sl1Speed')?.addEventListener('input', (e) => {
      state.t1SpeedDegPerSec = Number(e.target.value);
    });
    $('#btn1StepM15')?.addEventListener('click', () => {
      stopSweep();
      state.t1AngDeg = (state.t1AngDeg - 15 + 360) % 360;
      $('#sl1Ang').value = state.t1AngDeg.toFixed(1);
    });
    $('#btn1StepP15')?.addEventListener('click', () => {
      stopSweep();
      state.t1AngDeg = (state.t1AngDeg + 15) % 360;
      $('#sl1Ang').value = state.t1AngDeg.toFixed(1);
    });
    $('#btn1Sweep')?.addEventListener('click', () => {
      state.t1Sweep = !state.t1Sweep;
      const b = $('#btn1Sweep');
      b.classList.toggle('active', state.t1Sweep);
      b.textContent = state.t1Sweep ? 'Tự động quét góc: BẬT' : 'Tự động quét góc: TẮT';
    });
    $('#btn1PresetAppB')?.addEventListener('click', () => {
      stopSweep();
      state.t1MagV = 160;
      state.t1AngDeg = 25;
      $('#sl1Mag').value = '160';
      $('#sl1Ang').value = '25';
    });
    $('#btn1PresetAdv')?.addEventListener('click', () => {
      stopSweep();
      const vAdv = 1.15 * 0.5 * state.plant.Vdc;
      state.t1MagV = vAdv;
      $('#sl1Mag').value = vAdv.toFixed(2);
    });
    $('#btn1PresetLinearMax')?.addEventListener('click', () => {
      stopSweep();
      const vLin = state.plant.Vdc / C.SQRT3;
      state.t1MagV = vLin;
      $('#sl1Mag').value = vLin.toFixed(2);
    });
    const cvLogic = $('#cv1Logic');
    if (cvLogic) {
      const pickSeg = (e) => {
        const rect = cvLogic.getBoundingClientRect();
        const lw = Number(cvLogic.dataset.lw || 560);
        const lh = Number(cvLogic.dataset.lh || 340);
        const x = ((e.clientX - rect.left) / rect.width) * lw;
        const y = ((e.clientY - rect.top) / rect.height) * lh;
        if (y >= 20 && y <= lh - 20) {
          for (const b of state.t1SegBounds) {
            if (x >= b.x0 && x <= b.x1) {
              state.t1ActiveSeg = b.idx;
              break;
            }
          }
        }
      };
      cvLogic.addEventListener('pointermove', pickSeg);
      cvLogic.addEventListener('click', pickSeg);
    }
    setupTab0Drag();

    // Tab 1
    $$('#schemePad .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.t2Scheme = b.dataset.scheme;
        $$('#schemePad .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
        renderTab1();
      });
    });
    $('#sl2Ma')?.addEventListener('input', (e) => {
      state.t2Ma = Number(e.target.value);
      renderTab1();
    });
    const setT2Ma = (val) => {
      state.t2Ma = val;
      $('#sl2Ma').value = String(val);
      renderTab1();
    };
    $('#btn2Ma085')?.addEventListener('click', () => setT2Ma(0.85));
    $('#btn2Ma100')?.addEventListener('click', () => setT2Ma(1.0));
    $('#btn2Ma115')?.addEventListener('click', () => setT2Ma(1.15));
    bindTab1Cursors();

    // Tab 2
    $('#sl3Ma')?.addEventListener('input', (e) => {
      state.t3Ma = Number(e.target.value);
      state.t3Dirty = true;
      renderTab2();
    });
    $('#btn3ScalePct')?.addEventListener('click', () => {
      state.t3Scale = 'pct';
      $('#btn3ScalePct').classList.add('active');
      $('#btn3ScaleDb').classList.remove('active');
      renderTab2();
    });
    $('#btn3ScaleDb')?.addEventListener('click', () => {
      state.t3Scale = 'db';
      $('#btn3ScaleDb').classList.add('active');
      $('#btn3ScalePct').classList.remove('active');
      renderTab2();
    });
    $('#btn3Scen1')?.addEventListener('click', () => {
      state.t3Ma = 0.85;
      $('#sl3Ma').value = '0.85';
      state.t3Dirty = true;
      renderTab2();
    });
    $('#btn3Scen2')?.addEventListener('click', () => {
      state.t3Ma = 1.15;
      $('#sl3Ma').value = '1.15';
      state.t3Dirty = true;
      renderTab2();
    });
    $('#btn3ToggleDt')?.addEventListener('click', () => {
      state.plant.td = state.plant.td > 0 ? 0 : 1.0e-6;
      $('#inTd').value = (state.plant.td * 1e6).toFixed(1);
      state.t3Dirty = true;
      renderTab2();
    });
    bindTab2Hover();

    // Tab 3
    $('#sl4Rpm')?.addEventListener('input', (e) => {
      state.t4RpmRef = Number(e.target.value);
      state.t4Dirty = true;
      renderTab3();
    });
    $('#sl4Tl2')?.addEventListener('input', (e) => {
      state.t4Tl2 = Number(e.target.value);
      state.t4Dirty = true;
      renderTab3();
    });
    $('#sl4Fc')?.addEventListener('input', (e) => {
      state.t4FcHz = Number(e.target.value);
      state.t4Dirty = true;
      updateTopSpec();
      renderTab3();
    });
    $('#btn4ChTorque')?.addEventListener('click', () => {
      state.t4Ch2 = 'torque';
      $('#btn4ChTorque').classList.add('active');
      $('#btn4ChVolt').classList.remove('active');
      renderTab3();
    });
    $('#btn4ChVolt')?.addEventListener('click', () => {
      state.t4Ch2 = 'volt';
      $('#btn4ChVolt').classList.add('active');
      $('#btn4ChTorque').classList.remove('active');
      renderTab3();
    });
    $('#sl4ThFsw')?.addEventListener('input', (e) => {
      state.t4ThFsw = Number(e.target.value);
      renderTab3();
    });
    $('#sl4Pout')?.addEventListener('input', (e) => {
      state.t4PoutKw = Number(e.target.value);
      renderTab3();
    });
    bindTab3Hover();
  }

  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    if (state.activeTab === 0) renderTab0(dt);
    requestAnimationFrame(tick);
  }

  syncPlantInputsFromState();
  updateTopSpec();
  bindAll();
  switchTab(0);
  requestAnimationFrame(tick);
})();
