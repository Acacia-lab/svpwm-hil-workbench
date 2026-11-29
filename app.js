/* app.js — HIL Oscilloscope & Power Electronics Workbench Controller */
(() => {
  'use strict';

  const C = window.SvpwmCore;
  if (!C) {
    console.error('SvpwmCore not loaded');
    return;
  }

  const SCOPE = {
    bg: '#0B1117',
    grid: '#1B2632',
    axis: '#334155',
    text: '#94A3B8',
    textHi: '#E2E8F0',
    sv: '#38BDF8',   // CH1 SVPWM (cyan phosphor)
    sp: '#F87171',   // CH2 SPWM (red-coral)
    grn: '#34D399',  // CH3 / SiC / Ideal (emerald)
    amb: '#F59E0B',  // CH4 / Vref / Zero-seq / Load (amber)
    purp: '#A78BFA', // DPWM1 / Phase C alt
    lim: '#EF4444'
  };

  const state = {
    activeTab: 0,
    plant: { ...C.PLANT_DEFAULTS },

    // Tab 0: Space Vector & 7-Segment
    t1MagV: 160.0,
    t1AngDeg: 25.0,
    t1Sweep: false,
    t1Drag: false,

    // Tab 1: Modulation & Zero-Sequence
    t2Scheme: 'svpwm',
    t2Ma: 1.15,
    t2CursorFrac: null,

    // Tab 2: Switching Current & FFT
    t3Ma: 1.15,
    t3Scale: 'pct', // 'pct' | 'db'
    t3HoverH: null,
    t3Dirty: true,
    t3Sim: null,

    // Tab 3: Closed-Loop FOC & Thermal
    t4RpmRef: 3850,
    t4Tl2: 8.0,
    t4FcHz: 500,
    t4Ch2: 'torque', // 'torque' | 'volt'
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
        `SPMSM 2p=4 · VDC ${fmt(p.Vdc, 0)} V · Rs ${fmt(p.Rs, 2)} Ω · Ls ${fmt(p.Ls * 1000, 1)} mH · fsw ${fmt(p.fsw / 1000, 0)} kHz · fc ${fc} Hz`;
    }
  }

  // =========================================================================
  // TAB 0: SPACE VECTOR HEXAGON & 7-SEGMENT LOGIC ANALYZER
  // =========================================================================
  function renderTab0(dt) {
    if (state.t1Sweep) {
      state.t1AngDeg = (state.t1AngDeg + dt * 28) % 360;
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

    // Update Inspector Labels & Matrix
    $('#lbl1Mag').textContent = `${fmt(state.t1MagV, 1)} V (${fmt(state.t1MagV / vLinMax, 3)} pu)`;
    $('#lbl1Ang').textContent = `${fmt(state.t1AngDeg, 1)} deg`;
    $('#meta1Hex').textContent =
      `Sector ${res.sector} · V_DC/sqrt(3) = ${fmt(vLinMax, 2)} V` +
      (res.overmodulated ? ' · [OVERMODULATED]' : '');
    $('#meta1Seq').textContent = res.seq.map((s) => s.label).join(' -> ');

    $('#td1Sec').textContent = `S${res.sector} / N=${res.N} (${res.A},${res.B},${res.C})`;
    $('#td1Vab').textContent = `${fmt(vAlpha, 2)} / ${fmt(vBeta, 2)}`;
    $('#td1U123').textContent = `${fmt(res.u1, 1)} / ${fmt(res.u2, 1)} / ${fmt(res.u3, 1)}`;
    $('#td1XYZ').textContent = `${fmt(res.X, 2)} / ${fmt(res.Y, 2)} / ${fmt(res.Z, 2)}`;
    $('#td1T120').textContent = `${fmt(res.T1, 2)} / ${fmt(res.T2, 2)} / ${fmt(res.T0, 2)}`;
    $('#td1Duty').textContent = `${fmt(res.da * 100, 2)} / ${fmt(res.db * 100, 2)} / ${fmt(res.dc * 100, 2)}`;
    $('#td1Vrec').textContent = `${fmt(res.vaRec, 2)} / ${fmt(res.vbRec, 2)}`;
    $('#td1Err').textContent = res.errMag.toExponential(2);

    // 1. Dark Scope Hexagon (560x420)
    const hBox = setupCanvas($('#cv1Hex'));
    if (hBox) {
      const { ctx, w, h } = hBox;
      clearScope(ctx, w, h);

      const cx = w / 2;
      const cy = h / 2 + 6;
      const R = 146; // corresponds to vHexMax = (2/3)*Vdc
      const rSvMax = R * C.HALF_SQRT3;
      const rSpMax = R * 0.75; // 0.5*Vdc

      // Background subtle concentric grid circles
      ctx.strokeStyle = SCOPE.grid;
      ctx.lineWidth = 1;
      [0.25, 0.5, 0.75, 1.0].forEach((f) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Alpha-Beta orthogonal axes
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
      ctx.fillText('+alpha', w - 10, cy - 10);
      ctx.textAlign = 'left';
      ctx.fillText('+beta', cx + 8, 18);

      // Highlight active Sector wedge
      const a0 = (-(res.sector - 1) * 60 * Math.PI) / 180;
      const a1 = (-res.sector * 60 * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a0, a1, true);
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
      ctx.fill();

      // Sector spoke lines & hexagon perimeter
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

        // Sector numeral tag at 0.42 R
        const am = (-((i + 0.5) * 60) * Math.PI) / 180;
        ctx.fillStyle = (i + 1 === res.sector) ? SCOPE.sv : '#475569';
        ctx.font = '700 11px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`S${i + 1}`, cx + Math.cos(am) * (R * 0.46), cy + Math.sin(am) * (R * 0.46));
      }

      // Inscribed SVPWM circle (cyan) & SPWM circle (red dashed)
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

      // Vertex labels V1..V6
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

      // Basis decomposition vectors (T1/Ts)*Vfirst, (T2/Ts)*Vsecond
      const bv1 = C.BASE_VECTORS[res.vFirst];
      const bv2 = C.BASE_VECTORS[res.vSecond];
      const rad1 = (-bv1.angleDeg * Math.PI) / 180;
      const rad2 = (-bv2.angleDeg * Math.PI) / 180;
      const p1x = cx + Math.cos(rad1) * ((res.T1 / TsUs) * R);
      const p1y = cy + Math.sin(rad1) * ((res.T1 / TsUs) * R);
      const p2x = cx + Math.cos(rad2) * ((res.T2 / TsUs) * R);
      const p2y = cy + Math.sin(rad2) * ((res.T2 / TsUs) * R);
      const tipR = Math.min(1.0, state.t1MagV / vHexMax) * R;
      const tipX = cx + Math.cos(-rad) * tipR;
      const tipY = cy + Math.sin(-rad) * tipR;

      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p1x, p1y);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(p2x, p2y);
      ctx.stroke();
      ctx.restore();

      drawArrow(ctx, cx, cy, p1x, p1y, SCOPE.grn, 2.2, 8);
      drawArrow(ctx, cx, cy, p2x, p2y, SCOPE.sv, 2.2, 8);
      drawArrow(ctx, cx, cy, tipX, tipY, SCOPE.amb, 2.8, 10);

      // Tip handle
      ctx.beginPath();
      ctx.arc(tipX, tipY, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = SCOPE.bg;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = SCOPE.amb;
      ctx.stroke();

      // Legend overlay top-left
      ctx.font = '11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = SCOPE.sv;
      ctx.fillText(`-- SVPWM linear limit: ${fmt(vLinMax, 1)} V`, 14, 18);
      ctx.fillStyle = SCOPE.sp;
      ctx.fillText(`-- SPWM linear limit:  ${fmt(0.5 * Vdc, 1)} V`, 14, 34);
      ctx.fillStyle = SCOPE.amb;
      ctx.fillText(`Vref = (${fmt(vAlpha, 1)}, ${fmt(vBeta, 1)}) V`, 14, h - 14);
    }

    // 2. 7-Segment Logic Analyzer (560x420)
    const lBox = setupCanvas($('#cv1Logic'));
    if (lBox) {
      const { ctx, w, h } = lBox;
      clearScope(ctx, w, h);

      const left = 56;
      const right = w - 18;
      const pw = right - left;

      // Top zone: 7-segment timing blocks
      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`PWM PERIOD Ts = ${fmt(TsUs, 1)} us (7-SEGMENT SYMMETRIC)`, left, 20);

      let cx = left;
      const segY = 30;
      const segH = 34;
      res.seq.forEach((seg, idx) => {
        const sw = (seg.dur / TsUs) * pw;
        const isZ = idx === 0 || idx === 3 || idx === 6;
        const is1 = idx === 1 || idx === 5;
        ctx.fillStyle = isZ ? '#1E293B' : is1 ? 'rgba(52, 211, 153, 0.22)' : 'rgba(56, 189, 248, 0.22)';
        ctx.fillRect(cx, segY, sw, segH);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx, segY, sw, segH);

        if (sw >= 22) {
          ctx.fillStyle = isZ ? SCOPE.text : SCOPE.textHi;
          ctx.font = '700 10.5px Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(seg.label, cx + sw / 2, segY + segH / 2);
        }
        // Vertical dashed align marker
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = '#1E293B';
        ctx.beginPath();
        ctx.moveTo(cx, segY + segH);
        ctx.lineTo(cx, h - 28);
        ctx.stroke();
        ctx.restore();

        cx += sw;
      });
      ctx.textBaseline = 'alphabetic';

      // Channel 1..3 Gate Signals: Sa, Sb, Sc
      const gates = [
        { name: 'CH1 Sa', d: res.da, tUs: res.Ta, col: SCOPE.sv,  yTop: 84,  h: 48 },
        { name: 'CH2 Sb', d: res.db, tUs: res.Tb, col: SCOPE.grn, yTop: 150, h: 48 },
        { name: 'CH3 Sc', d: res.dc, tUs: res.Tc, col: SCOPE.sp,  yTop: 216, h: 48 }
      ];
      gates.forEach((g) => {
        ctx.fillStyle = g.col;
        ctx.font = '700 11px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(g.name, 10, g.yTop + 20);
        ctx.fillStyle = SCOPE.text;
        ctx.font = '10px Consolas, monospace';
        ctx.fillText(`${fmt(g.d * 100, 1)}%`, 10, g.yTop + 36);

        const yHi = g.yTop + 6;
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

      // Channel 4: Reconstructed instantaneous v_ab(t) = (Sa - Sb)*Vdc
      const vTop = 292;
      const vH = 92;
      const vMid = vTop + vH / 2;
      drawGrid(ctx, left, vTop, pw, vH, 8, 4);

      ctx.fillStyle = SCOPE.amb;
      ctx.font = '700 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('Vab(t)', 10, vMid - 4);
      ctx.fillStyle = SCOPE.text;
      ctx.font = '10px Consolas, monospace';
      ctx.fillText(`±${fmt(Vdc, 0)}V`, 10, vMid + 12);

      // Compute exact step transitions across 7 segments
      let tAccum = 0;
      ctx.strokeStyle = SCOPE.amb;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      res.seq.forEach((seg, idx) => {
        const bv = C.BASE_VECTORS[seg.vec];
        const vabInst = (bv.bits[0] - bv.bits[1]); // -1, 0, +1 of Vdc
        const x0 = left + (tAccum / TsUs) * pw;
        const x1 = left + ((tAccum + seg.dur) / TsUs) * pw;
        const yy = vMid - vabInst * (vH * 0.38);
        if (idx === 0) ctx.moveTo(x0, yy);
        else ctx.lineTo(x0, yy);
        ctx.lineTo(x1, yy);
        tAccum += seg.dur;
      });
      ctx.stroke();

      // Cycle-averaged dashed v_ab level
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
      ctx.fillText(`<Vab>avg = ${fmt(res.vabRec, 2)} V`, right, vTop - 6);
      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      ctx.fillText('0', left, h - 10);
      ctx.fillText('Ts / 2', left + pw / 2, h - 10);
      ctx.fillText(`Ts (${fmt(TsUs, 0)} us)`, right - 18, h - 10);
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
      const mag = Math.max(20, Math.min(Math.floor(vHexMax), (Math.hypot(dx, dy) / R) * vHexMax));
      state.t1Sweep = false;
      $('#btn1Sweep').textContent = 'Auto Sweep: OFF';
      $('#btn1Sweep').classList.remove('active');
      state.t1AngDeg = deg;
      state.t1MagV = mag;
      $('#sl1Mag').value = Math.round(mag);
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
  // TAB 1: CARRIER & ZERO-SEQUENCE COMPARISON
  // =========================================================================
  function renderTab1() {
    const ma = state.t2Ma;
    const scheme = state.t2Scheme;
    const schemeNames = { spwm: 'SPWM', svpwm: 'SVPWM', thipwm: 'THIPWM', dpwm1: 'DPWM1' };
    $('#lbl2Ma').textContent = fmt(ma, 3);
    $('#lbl2TblMa').textContent = fmt(ma, 3);

    // Sample 360 deg
    const N = 360;
    const samples = [];
    let peakActive = 0;
    for (let i = 0; i <= N; i++) {
      const th = (i / N) * Math.PI * 2;
      const wf = C.computeModulationWaveforms(th, ma);
      samples.push({ th, wf });
      const active = wf[scheme];
      peakActive = Math.max(peakActive, Math.abs(wf.vaSin + active.vOff));
    }

    const activeClip = peakActive > 1.0005;
    $('#meta2Pole').textContent =
      `${schemeNames[scheme]} · ma = ${fmt(ma, 3)} · Peak = ${fmt(peakActive, 3)} pu` +
      (activeClip ? ' [SATURATED]' : ' [LINEAR]');
    $('#meta2Locus').textContent =
      `SPWM limit: 1,000 | SVPWM limit: 1,155 (+15,47%)`;

    // 1. Pole Reference & Zero-Sequence Scope (640x310)
    const pBox = setupCanvas($('#cv2Pole'));
    if (pBox) {
      const { ctx, w, h } = pBox;
      clearScope(ctx, w, h);
      const padL = 48, padR = 26, padT = 26, padB = 28;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const midY = padT + ph / 2;
      const yScale = ph * 0.36; // +/- 1.0 pu at +/- 0.36 ph

      drawGrid(ctx, padL, padT, pw, ph, 12, 4);

      // +/- 1.0 pu saturation limits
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

      // Axis labels
      ctx.fillStyle = SCOPE.lim;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('+1,00', padL - 5, midY - yScale + 3);
      ctx.fillText('-1,00', padL - 5, midY + yScale + 3);
      ctx.fillStyle = SCOPE.text;
      ctx.fillText('0,00', padL - 5, midY + 3);

      // Ideal sinusoidal reference vaSin dashed if different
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

      // Draw va, vb, vc & zero-sequence v0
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

      // Legend & degree axis
      ctx.textAlign = 'left';
      ctx.font = '10.5px Consolas, monospace';
      ctx.fillStyle = SCOPE.sv;  ctx.fillText('CH1 va*', padL + 8, padT + 14);
      ctx.fillStyle = SCOPE.grn; ctx.fillText('CH2 vb*', padL + 72, padT + 14);
      ctx.fillStyle = SCOPE.sp;  ctx.fillText('CH3 vc*', padL + 136, padT + 14);
      ctx.fillStyle = SCOPE.amb; ctx.fillText('-- v0 (zero-seq)', padL + 202, padT + 14);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      [0, 90, 180, 270, 360].forEach((d) => {
        ctx.fillText(`${d} deg`, padL + (d / 360) * pw, h - 10);
      });

      // Cursor line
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

    // 2. Alpha-Beta Locus (460x310)
    const lBox = setupCanvas($('#cv2Locus'));
    if (lBox) {
      const { ctx, w, h } = lBox;
      clearScope(ctx, w, h);
      const cx = w / 2;
      const cy = h / 2 + 6;
      const R = 104; // 2/3 Vdc normalized -> 4/3 pu half-dc -> wait: ab components normalized to Vdc/2=1: hex radius = 4/3?
      // Check: for va,vb,vc in [-1,1], max alpha for (1,-1,-1) = (2/3)*(1 + 0.5 + 0.5) = 4/3!
      // Inscribed SVPWM circle radius = 2/sqrt(3) = 1.1547; SPWM circle radius = 1.0!
      const scaleR = R / (4 / 3);

      // Axes & circles
      ctx.strokeStyle = SCOPE.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - R - 20, cy); ctx.lineTo(cx + R + 20, cy);
      ctx.moveTo(cx, cy - R - 18); ctx.lineTo(cx, cy + R + 18);
      ctx.stroke();

      // Hexagon boundary (radius = 4/3 in half-Vdc units -> 2/3 Vdc)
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

      // Ideal SPWM limit circle (ma = 1.0)
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, 1.0 * scaleR, 0, Math.PI * 2);
      ctx.strokeStyle = '#475569';
      ctx.stroke();
      ctx.restore();

      // SPWM trajectory (clips to hexagon when ma > 1)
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

      // Active Scheme trajectory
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

      ctx.fillStyle = SCOPE.sp;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('SPWM locus (clips >1,00)', 12, 18);
      ctx.fillStyle = SCOPE.sv;
      ctx.fillText(`${schemeNames[scheme]} locus`, 12, 34);
    }

    // 3. Line-to-Line Output v_ab(theta) (1120x220)
    const abBox = setupCanvas($('#cv2Line'));
    if (abBox) {
      const { ctx, w, h } = abBox;
      clearScope(ctx, w, h);
      const padL = 52, padR = 26, padT = 28, padB = 26;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const midY = padT + ph / 2;
      const yScale = ph / 4.4; // +/- 2.0 pu

      drawGrid(ctx, padL, padT, pw, ph, 12, 4);

      ctx.fillStyle = SCOPE.text;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('+2,0', padL - 6, midY - 2.0 * yScale + 3);
      ctx.fillText('0,0', padL - 6, midY + 3);
      ctx.fillText('-2,0', padL - 6, midY + 2.0 * yScale + 3);

      // Legend cleanly above grid box so curves never overlap labels
      ctx.textAlign = 'left';
      ctx.font = '10.5px Consolas, monospace';
      ctx.fillStyle = SCOPE.grn; ctx.fillText('-- Ideal sin(v_ab)', padL, 17);
      ctx.fillStyle = SCOPE.sp;  ctx.fillText('SPWM v_ab', padL + 148, 17);
      ctx.fillStyle = SCOPE.sv;  ctx.fillText(`${schemeNames[scheme]} v_ab`, padL + 236, 17);

      // Ideal pure sine reference vabSin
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

      // SPWM line-to-line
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

      // Active Scheme line-to-line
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
          `theta = ${idx} deg | v0 = ${fmt(s.wf[scheme].vOff, 3)} pu | ` +
          `v_ab(${schemeNames[scheme]}) = ${fmt(s.wf[scheme].vab, 3)} pu vs SPWM = ${fmt(s.wf.spwm.vab, 3)} pu`;
      }
    }

    // 4. Populate Comparison Table
    const rows = [
      { key: 'spwm',   name: 'SPWM (Sinusoidal)',        law: '0',                        lim: '1,000',       sw: '1,00x (Continuous)' },
      { key: 'svpwm',  name: 'SVPWM (7-Seg Symmetric)',  law: '-0,5*(max + min)',         lim: '1,155 (+15,5%)', sw: '1,00x (Optimal ripple)' },
      { key: 'thipwm', name: 'THIPWM (1/6 Harmonic)',    law: '(ma/6)*sin(3*theta)',      lim: '1,155 (+15,5%)', sw: '1,00x (Continuous)' },
      { key: 'dpwm1',  name: 'DPWM1 (Hava 60-deg Clamp)',law: 'sign(vmax)*1 - vmax',      lim: '1,155 (+15,5%)', sw: '0,67x (-33% sw loss)' }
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
          <td class="${sat ? 'tag-warn' : 'tag-ok'}">${sat ? `CLIPPED (err=${fmt(maxErr, 3)})` : 'LINEAR (0,000 err)'}</td>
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
        const padR = sel === '#cv2Pole' ? 16 : 20;
        const x = ((e.clientX - rect.left) / rect.width) * lw;
        const frac = Math.max(0, Math.min(1, (x - padL) / (lw - padL - padR)));
        state.t2CursorFrac = frac;
        if (state.activeTab === 1) renderTab1();
      });
      cv.addEventListener('pointerleave', () => {
        state.t2CursorFrac = null;
        $('#meta2Cursor').textContent = 'Move cursor over wave to inspect theta_e, v0, v_ab';
        if (state.activeTab === 1) renderTab1();
      });
    });
  }

  // =========================================================================
  // TAB 2: REAL SWITCHING CURRENT ODE + 2048-PT RADIX-2 FFT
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
    $('#lbl3Scale').textContent = state.t3Scale === 'pct' ? '% of I1' : 'dBc (Log)';
    $('#meta3Time').textContent =
      `dt = 1 us · td = ${fmt(p.td * 1e6, 1)} us · fsw = ${fmt(p.fsw / 1000, 0)} kHz · solved in ${fmt(sim.solveMs, 1)} ms`;

    // 1. Time-domain current + 2-ms ripple zoom (560x390)
    const tBox = setupCanvas($('#cv3Time'));
    if (tBox) {
      const { ctx, w, h } = tBox;
      clearScope(ctx, w, h);

      // Determine Y-range across SPWM & SVPWM
      let iMax = 4.0;
      sim.spwm.iaWave.forEach((v) => { if (Math.abs(v) > iMax) iMax = Math.abs(v); });
      sim.svpwm.iaWave.forEach((v) => { if (Math.abs(v) > iMax) iMax = Math.abs(v); });
      iMax *= 1.18;

      // Top plot: Full 20 ms cycle (y: 22..210)
      const padL = 48, padR = 16;
      const pw = w - padL - padR;
      const topY = 22, topH = 182;
      const midTop = topY + topH / 2;
      drawGrid(ctx, padL, topY, pw, topH, 10, 4);

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('FULL 50 Hz CYCLE: i_a(t) [0 - 20 ms]', padL + 6, topY + 14);
      ctx.fillStyle = SCOPE.sp; ctx.fillText('SPWM', w - 120, topY + 14);
      ctx.fillStyle = SCOPE.sv; ctx.fillText('SVPWM', w - 64, topY + 14);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`+${fmt(iMax, 1)}A`, padL - 5, topY + 10);
      ctx.fillText('0A', padL - 5, midTop + 3);
      ctx.fillText(`-${fmt(iMax, 1)}A`, padL - 5, topY + topH - 2);

      // Highlight zoom window 4..6 ms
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

      // Bottom plot: 2-ms switching ripple zoom (4..6 ms)
      const botY = 228, botH = 136;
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
      ctx.fillText('2-ms ZOOM WINDOW [4,0 - 6,0 ms]: SWITCHING RIPPLE', padL + 6, botY + 14);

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
      ctx.fillText('6,0 ms', padL + pw - 14, h - 8);
    }

    // 2. Live 2048-pt Cooley-Tukey FFT Spectrum H2..H40 (560x390)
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
        const db = 20 * Math.log10(Math.max(1e-4, pct / 100)); // 0 dBc .. -80 dBc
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

      const nBins = 39; // H2..H40
      const slotW = pw / nBins;
      const bw = Math.max(2, slotW * 0.38);

      for (let hIdx = 2; hIdx <= 40; hIdx++) {
        const i = hIdx - 2;
        const x0 = padL + i * slotW + 1;
        const hSp = yVal(sim.spwm.harms40[hIdx]) * ph;
        const hSv = yVal(sim.svpwm.harms40[hIdx]) * ph;

        const isHover = state.t3HoverH === hIdx;
        if (isHover) {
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

      // Legend & THD readout inside header area
      ctx.textAlign = 'left';
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.fillStyle = SCOPE.sp;
      ctx.fillText(`SPWM THD40 = ${fmt(sim.spwm.thd40, 2)}%`, padL, 18);
      ctx.fillStyle = SCOPE.sv;
      ctx.fillText(`SVPWM THD40 = ${fmt(sim.svpwm.thd40, 2)}%`, padL + 160, 18);

      if (state.t3HoverH !== null) {
        const hk = state.t3HoverH;
        $('#meta3Fft').textContent =
          `H${hk} (${hk * p.f1} Hz) · SPWM: ${fmt(sim.spwm.harms40[hk], 2)}% | SVPWM: ${fmt(sim.svpwm.harms40[hk], 2)}%`;
      } else {
        $('#meta3Fft').textContent = 'Hover spectrum bars for exact harmonic value';
      }
    }

    // 3. Numerical FFT Table
    const rows = [
      { name: 'SPWM',                cls: 'row-sp', tag: 'tag-sp',  d: sim.spwm },
      { name: 'SVPWM (7-Segment)',   cls: 'row-sv', tag: 'tag-sv',  d: sim.svpwm },
      { name: 'DPWM1 (60-deg Clamp)',cls: '',       tag: 'tag-sic', d: sim.dpwm1 }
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
  // TAB 3: CLOSED-LOOP FOC ODE & THERMAL ANALYZER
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

    $('#lbl4Rpm').textContent = `${state.t4RpmRef} RPM`;
    $('#lbl4Tl2').textContent = `${fmt(state.t4Tl2, 1)} N·m`;
    $('#lbl4Fc').textContent = `${state.t4FcHz} Hz`;
    $('#lbl4Ch2').textContent = state.t4Ch2 === 'torque' ? 'Torque Te / TL' : '|Vdq| vs Vmax';
    $('#lbl4ThFsw').textContent = `${state.t4ThFsw} kHz`;
    $('#lbl4Pout').textContent = `${fmt(state.t4PoutKw, 2)} kW`;
    $('#hdr4Tl2').textContent = fmt(state.t4Tl2, 1);
    $('#hdr4Pout').textContent = fmt(state.t4PoutKw, 2);

    $('#meta4Foc').textContent =
      `Kp,dq = ${fmt(tn.KpDq, 2)} V/A · Ki,dq = ${fmt(tn.KiDq, 1)} V/(A·s) · PM = ${fmt(tn.PMdeg, 1)} deg`;

    // 1. Stacked MSO Scopes for FOC Step Response (640x430)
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

      // Top subplot: Rotor Speed (0 .. maxRpm)
      const maxRpm = Math.max(4200, state.t4RpmRef * 1.12);
      drawGrid(ctx, padL, topY, pw, topH, 10, 4);

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('CH1: ROTOR SPEED n(t) [RPM]', padL, 16);
      ctx.fillStyle = SCOPE.sp; ctx.fillText(`SPWM (${fmt(foc.spwm.endRpm, 0)})`, w - 210, 16);
      ctx.fillStyle = SCOPE.sv; ctx.fillText(`SVPWM (${fmt(foc.svpwm.endRpm, 0)})`, w - 105, 16);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(maxRpm)}`, padL - 5, topY + 10);
      ctx.fillText(`${Math.round(maxRpm / 2)}`, padL - 5, topY + topH / 2 + 3);
      ctx.fillText('0', padL - 5, topY + topH);

      // Speed ref dashed line
      const refY = topY + topH - (state.t4RpmRef / maxRpm) * topH;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#64748B';
      ctx.beginPath();
      ctx.moveTo(padL, refY);
      ctx.lineTo(padL + pw, refY);
      ctx.stroke();
      ctx.restore();

      // Step load marker at t = 0.25 s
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

      // Zoomed inset for transient 0.24..0.35 s inside top subplot
      const ix = padL + 58, iy = topY + 86, iw = 168, ih = 86;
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
      ctx.fillText('Zoom 0,24-0,35s', ix + 5, iy + 11);

      // Bottom subplot: Torque OR Stator Voltage (header placed cleanly above box at y=238)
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
        ctx.fillText('CH2: TORQUE Te(t) vs LOAD TL(t) [N·m]', padL, botY - 8);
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
        ctx.fillText('CH2: STATOR VOLTAGE MAGNITUDE |V_dq(t)| vs Vmax [V]', padL, botY - 8);
        ctx.fillStyle = SCOPE.text;
        ctx.textAlign = 'right';
        ctx.fillText(`${Math.round(vMaxPlot)}V`, padL - 5, botY + 10);
        ctx.fillText('0V', padL - 5, botY + botH);
      }

      // Time axis ticks
      ctx.fillStyle = SCOPE.text;
      ctx.font = '10.5px Consolas, monospace';
      ctx.textAlign = 'center';
      [0, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5].forEach((tv) => {
        ctx.fillText(`${fmt(tv, 2)}s`, padL + (tv / tEnd) * pw, h - 10);
      });

      // Hover readout cursor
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
        ctx.fillRect(padL + 4, topY + 22, 330, 18);
        ctx.fillStyle = SCOPE.textHi;
        ctx.font = '10.5px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `t=${fmt(foc.svpwm.t[idx], 3)}s | SPWM:${fmt(foc.spwm.rpm[idx], 0)}rpm | SVPWM:${fmt(foc.svpwm.rpm[idx], 0)}rpm`,
          padL + 8,
          topY + 34
        );
      }
    }

    // 2. Thermal & Switching Loss Sweep Canvas (460x430)
    const thBox = setupCanvas($('#cv4Thermal'));
    if (thBox) {
      const { ctx, w, h } = thBox;
      clearScope(ctx, w, h);

      const padL = 48, padR = 18;
      const pw = w - padL - padR;
      const topY = 34, topH = 178;
      const botY = 248, botH = 152;

      // Top: Total Inverter Power Loss P_tot (W) vs fsw (5..50 kHz)
      const maxP = Math.max(90, sweep[sweep.length - 1].igSp.P_tot * 1.12);
      drawGrid(ctx, padL, topY, pw, topH, 9, 4);
      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('INVERTER LOSS P_tot(fsw) [W]', padL, 14);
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

      // Selected fsw cursor vertical line
      const selX = padL + ((state.t4ThFsw - 5) / 45) * pw;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = SCOPE.amb;
      ctx.beginPath();
      ctx.moveTo(selX, topY); ctx.lineTo(selX, topY + topH);
      ctx.moveTo(selX, botY); ctx.lineTo(selX, botY + botH);
      ctx.stroke();
      ctx.restore();

      // Bottom: Junction Temperature Tj (°C) vs fsw, with 150 °C ceiling
      const maxTj = Math.max(165, sweep[sweep.length - 1].igSp.Tj * 1.05);
      const minTj = 35;
      drawGrid(ctx, padL, botY, pw, botH, 9, 4);

      const y150 = botY + botH - ((150 - minTj) / (maxTj - minTj)) * botH;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = SCOPE.lim;
      ctx.beginPath();
      ctx.moveTo(padL, y150);
      ctx.lineTo(padL + pw, y150);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = SCOPE.lim;
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('150 C LIMIT', padL + pw - 4, y150 - 4);

      ctx.fillStyle = SCOPE.textHi;
      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('JUNCTION TEMP Tj(fsw) [C]', padL, botY - 8);
      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(maxTj)}C`, padL - 5, botY + 10);
      ctx.fillText(`${minTj}C`, padL - 5, botY + botH);

      drawSweep((pt) => pt.igSp.Tj, botY, botH, minTj, maxTj, SCOPE.sp, 2.0);
      drawSweep((pt) => pt.igSv.Tj, botY, botH, minTj, maxTj, SCOPE.sv, 2.0);
      drawSweep((pt) => pt.scSv.Tj, botY, botH, minTj, maxTj, SCOPE.grn, 2.2);

      ctx.fillStyle = SCOPE.text;
      ctx.textAlign = 'center';
      [5, 10, 20, 30, 40, 50].forEach((fk) => {
        ctx.fillText(`${fk}k`, padL + ((fk - 5) / 45) * pw, h - 10);
      });
    }

    // 3. FOC + Loss Breakdown Table
    const rows = [
      {
        name: 'FOC + SPWM | IKW25N120H3 (Si-IGBT)',
        cls: 'row-sp',
        tag: 'tag-sp',
        rpm: foc.spwm.endRpm,
        droop: foc.spwm.droopPct,
        loss: lossNow.igSp
      },
      {
        name: 'FOC + SVPWM | IKW25N120H3 (Si-IGBT)',
        cls: 'row-sv',
        tag: 'tag-sv',
        rpm: foc.svpwm.endRpm,
        droop: foc.svpwm.droopPct,
        loss: lossNow.igSv
      },
      {
        name: 'FOC + SVPWM | C3M0065090D (SiC-MOSFET)',
        cls: 'row-sic',
        tag: 'tag-sic',
        rpm: foc.svpwm.endRpm,
        droop: foc.svpwm.droopPct,
        loss: lossNow.scSv
      }
    ];
    const tb = $('#tb4Body');
    if (tb) {
      tb.innerHTML = rows.map((r) => {
        const tjWarn = r.loss.Tj >= 150.0;
        const drWarn = Math.abs(r.droop) > 1.5;
        return `<tr class="${r.cls}">
          <td class="${r.tag}">${r.name}</td>
          <td>${fmt(r.rpm, 1)}</td>
          <td class="${drWarn ? 'tag-warn' : 'tag-ok'}">${fmt(r.droop, 2)}%</td>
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
      const padL = 52, padR = 16;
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
  // CSV EXPORT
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
      const lines = ['angle_deg,sector,N,T1_us,T2_us,T0_us,Ta_pct,Tb_pct,Tc_pct,err_V'];
      const TsUs = 1e6 / state.plant.fsw;
      for (let d = 0; d < 360; d += 5) {
        const r = (d * Math.PI) / 180;
        const o = C.computeSVPWM(state.t1MagV * Math.cos(r), state.t1MagV * Math.sin(r), state.plant.Vdc, TsUs);
        lines.push(`${d},${o.sector},${o.N},${o.T1.toFixed(4)},${o.T2.toFixed(4)},${o.T0.toFixed(4)},${(o.da * 100).toFixed(2)},${(o.db * 100).toFixed(2)},${(o.dc * 100).toFixed(2)},${o.errMag.toExponential(3)}`);
      }
      downloadCsv('svpwm_sector_sweep.csv', lines);
    } else if (state.activeTab === 1) {
      const lines = ['theta_deg,va_sin,v0_svpwm,v0_dpwm1,vab_spwm,vab_svpwm,vab_dpwm1'];
      for (let d = 0; d <= 360; d += 5) {
        const wf = C.computeModulationWaveforms((d * Math.PI) / 180, state.t2Ma);
        lines.push(`${d},${wf.vaSin.toFixed(4)},${wf.svpwm.vOff.toFixed(4)},${wf.dpwm1.vOff.toFixed(4)},${wf.spwm.vab.toFixed(4)},${wf.svpwm.vab.toFixed(4)},${wf.dpwm1.vab.toFixed(4)}`);
      }
      downloadCsv('modulation_waveforms.csv', lines);
    } else if (state.activeTab === 2) {
      const sim = ensureSwitchingSim();
      const lines = ['harmonic,freq_Hz,SPWM_pct,SVPWM_pct,DPWM1_pct'];
      for (let h = 1; h <= 40; h++) {
        const sp = h === 1 ? 100 : sim.spwm.harms40[h];
        const sv = h === 1 ? 100 : sim.svpwm.harms40[h];
        const dp = h === 1 ? 100 : sim.dpwm1.harms40[h];
        lines.push(`${h},${h * state.plant.f1},${sp.toFixed(4)},${sv.toFixed(4)},${dp.toFixed(4)}`);
      }
      downloadCsv('switching_fft_spectrum.csv', lines);
    } else {
      const foc = ensureFocSim();
      const lines = ['time_s,rpm_spwm,rpm_svpwm,te_spwm_Nm,te_svpwm_Nm,tl_Nm'];
      for (let i = 0; i < foc.svpwm.len; i++) {
        lines.push(`${foc.svpwm.t[i].toFixed(4)},${foc.spwm.rpm[i].toFixed(2)},${foc.svpwm.rpm[i].toFixed(2)},${foc.spwm.te[i].toFixed(3)},${foc.svpwm.te[i].toFixed(3)},${foc.svpwm.tl[i].toFixed(2)}`);
      }
      downloadCsv('foc_step_response.csv', lines);
    }
  }

  // =========================================================================
  // NAVIGATION & PARAMETER BINDINGS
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

    // Clamp Tab 0 slider max to 2/3 * Vdc
    const hexMax = Math.floor((2 / 3) * state.plant.Vdc);
    $('#sl1Mag').max = String(hexMax);
    if (state.t1MagV > hexMax) {
      state.t1MagV = hexMax;
      $('#sl1Mag').value = String(hexMax);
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

    // Tab 0 controls
    $('#sl1Mag')?.addEventListener('input', (e) => { state.t1MagV = Number(e.target.value); });
    $('#sl1Ang')?.addEventListener('input', (e) => {
      state.t1Sweep = false;
      $('#btn1Sweep').textContent = 'Auto Sweep: OFF';
      $('#btn1Sweep').classList.remove('active');
      state.t1AngDeg = Number(e.target.value);
    });
    $('#btn1Sweep')?.addEventListener('click', () => {
      state.t1Sweep = !state.t1Sweep;
      const b = $('#btn1Sweep');
      b.classList.toggle('active', state.t1Sweep);
      b.textContent = state.t1Sweep ? 'Auto Sweep: ON' : 'Auto Sweep: OFF';
    });
    $('#btn1PresetAppB')?.addEventListener('click', () => {
      state.t1Sweep = false;
      $('#btn1Sweep').textContent = 'Auto Sweep: OFF';
      $('#btn1Sweep').classList.remove('active');
      state.t1MagV = 160;
      state.t1AngDeg = 25;
      $('#sl1Mag').value = '160';
      $('#sl1Ang').value = '25';
    });
    $('#btn1PresetLinearMax')?.addEventListener('click', () => {
      state.t1MagV = state.plant.Vdc / C.SQRT3;
      $('#sl1Mag').value = String(Math.round(state.t1MagV));
    });
    setupTab0Drag();

    // Tab 1 controls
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
    $('#btn2Ma115')?.addEventListener('click', () => setT2Ma(1.1547));
    bindTab1Cursors();

    // Tab 2 controls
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

    // Tab 3 controls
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

  // Boot
  syncPlantInputsFromState();
  updateTopSpec();
  bindAll();
  switchTab(0);
  requestAnimationFrame(tick);
})();
