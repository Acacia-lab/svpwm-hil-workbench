/* app.js - SVPWM vs SPWM Interactive Visual Lab
 * Drives all 4 educational screens with HiDPI 60fps canvas rendering,
 * drag interaction, and student/committee mode switching.
 */
(() => {
  'use strict';

  const C = window.SvpwmCore;
  if (!C) {
    console.error('SvpwmCore missing');
    return;
  }

  const COL = {
    bg: '#FAF9F6',
    grid: '#E5E0D5',
    ink: '#1C1917',
    muted: '#6B665E',
    a: '#2563EB',
    b: '#059669',
    c: '#DC2626',
    gold: '#D97706',
    goldSoft: 'rgba(217, 119, 6, 0.16)',
    rotorN: '#E11D48',
    rotorS: '#334155',
    danger: '#DC2626',
    ok: '#059669',
    spwm: '#64748B'
  };

  const state = {
    activeTab: 0,
    mode: 'student', // 'student' | 'committee'

    // Screen 1: 6-step magnet
    s1Vec: 1,
    s1Auto: true,
    s1AutoTimer: 0,
    s1RotorAngle: 0,
    s1RotorOmega: 0,

    // Screen 2: Parallelogram & 7-seg
    s2AngleDeg: 25,
    s2MagNorm: 0.514, // fraction of Vdc (0.577 = 100% inscribed circle)
    s2Auto: false,
    s2Dragging: false,
    s2RotorAngle: 0,

    // Screen 3: 311V Race
    s3Ma: 0.85,
    s3HeavyLoad: false,
    s3Fsw: 20,
    s3Theta: 0,
    s3RotorSp: 0,
    s3RotorSv: 0,

    // Screen 4: 3 Water Tanks
    s4Mode: 'svpwm', // 'svpwm' | 'spwm' | 'manual'
    s4ManualOffset: 0,
    s4Theta: 0.65,
    s4Playing: true
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function fmtComma(num, digits = 1) {
    return Number(num).toFixed(digits).replace('.', ',');
  }

  // ---- HiDPI Canvas Helper ----
  function setupCanvas(cv) {
    if (!cv) return null;
    if (!cv.dataset.lw) {
      cv.dataset.lw = String(cv.getAttribute('width') || 540);
      cv.dataset.lh = String(cv.getAttribute('height') || 380);
    }
    const lw = Number(cv.dataset.lw);
    const lh = Number(cv.dataset.lh);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(lw * dpr);
    const targetH = Math.round(lh * dpr);
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW;
      cv.height = targetH;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: lw, h: lh };
  }

  function clearCanvas(ctx, w, h) {
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, w, h);
  }

  function drawArrow(ctx, x1, y1, x2, y2, color, width = 2.5, head = 10) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 2) return;
    const ang = Math.atan2(dy, dx);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(ang) * head * 0.65, y2 - Math.sin(ang) * head * 0.65);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(ang - 0.42), y2 - head * Math.sin(ang - 0.42));
    ctx.lineTo(x2 - head * Math.cos(ang + 0.42), y2 - head * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function drawRotor(ctx, cx, cy, r, angleMathRad, label = '') {
    // Convert math angle (+X right, +Y up) -> canvas (+Y down)
    const ang = -angleMathRad;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);

    // Shadow ring
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#CBD5E1';
    ctx.stroke();

    // North half (+x direction in local rotor frame)
    ctx.beginPath();
    ctx.arc(0, 0, r - 3, -Math.PI / 2, Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = COL.rotorN;
    ctx.fill();

    // South half (-x direction)
    ctx.beginPath();
    ctx.arc(0, 0, r - 3, Math.PI / 2, (3 * Math.PI) / 2);
    ctx.closePath();
    ctx.fillStyle = COL.rotorS;
    ctx.fill();

    // Center shaft
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#1E293B';
    ctx.stroke();

    // N / S labels
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', r * 0.56, 0);
    ctx.fillText('S', -r * 0.56, 0);

    ctx.restore();

    if (label) {
      ctx.fillStyle = COL.muted;
      ctx.font = '600 12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, cx, cy + r + 18);
    }
  }

  function angleDiff(target, current) {
    let d = target - current;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  // ============================================================
  // SCREEN 1: 3-CORNER MAGNET (V0..V7)
  // ============================================================
  function computeVecVoltages(vec) {
    const [sa, sb, sc] = vec.bits;
    const Vdc = 311;
    const avg = (sa + sb + sc) / 3;
    const va = (sa - avg) * Vdc;
    const vb = (sb - avg) * Vdc;
    const vc = (sc - avg) * Vdc;
    const vab = (sa - sb) * Vdc;
    return { va, vb, vc, vab };
  }

  function updateScreen1Text() {
    const v = C.BASE_VECTORS[state.s1Vec];
    const volts = computeVecVoltages(v);
    const bitsStr = v.bits.join('');

    $$('#vecPad .vec-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.vec) === state.s1Vec);
    });

    const exp = $('#s1Explain');
    if (exp) {
      if (v.mag === 0) {
        exp.innerHTML =
          `<b>${v.name} (Vector 0 — Cả 3 dây nối chung một cực):</b> ` +
          `Không có dòng điện nào chạy qua cuộn dây, nam châm đứng yên để <b>nghỉ lấy đà / phanh từ</b>. ` +
          `Trong mỗi chu kỳ đóng cắt, các vector 0 này giúp căn giữa xung cho đều và êm.`;
      } else {
        exp.innerHTML =
          `<b>${v.name} (Góc ${v.angleDeg}°):</b> Công tắc bật theo mã <code>${bitsStr}</code>. ` +
          `${v.desc} — tạo ra từ trường kéo cực <b>N</b> của rô-to xoay thẳng tới góc <b>${v.angleDeg}°</b>! ` +
          `Thử bấm lần lượt <code>V1 → V2 → V3 → V4 → V5 → V6</code> để thấy rô-to quay tròn.`;
      }
    }

    const fmtThird = (x) => {
      const k = Math.round(x * 3);
      if (k === 0) return '0';
      return k > 0 ? `+${k}/3` : `−${Math.abs(k)}/3`;
    };
    const avg = (v.bits[0] + v.bits[1] + v.bits[2]) / 3;
    const tBits = $('#t1Bits');
    const tVan = $('#t1Van');
    const tVab = $('#t1Vab');
    if (tBits) tBits.textContent = `(${v.bits.join(', ')})`;
    if (tVan) {
      tVan.textContent = `(${fmtThird(v.bits[0] - avg)}, ${fmtThird(v.bits[1] - avg)}, ${fmtThird(v.bits[2] - avg)})`;
    }
    if (tVab) {
      tVab.textContent = v.mag > 0 ? `(2/3)·VDC·∠${v.angleDeg}°` : '0 (Vector 0)';
    }
  }

  function renderScreen1(dt) {
    if (state.s1Auto) {
      state.s1AutoTimer += dt;
      if (state.s1AutoTimer >= 1.15) {
        state.s1AutoTimer = 0;
        const next = state.s1Vec >= 1 && state.s1Vec <= 6 ? (state.s1Vec % 6) + 1 : 1;
        state.s1Vec = next;
        updateScreen1Text();
      }
    }

    const vec = C.BASE_VECTORS[state.s1Vec];
    const volts = computeVecVoltages(vec);

    // Rotor spring-damper physics chasing active field
    if (vec.mag > 0) {
      const target = (vec.angleDeg * Math.PI) / 180;
      const err = angleDiff(target, state.s1RotorAngle);
      state.s1RotorOmega += (err * 28 - state.s1RotorOmega * 6.5) * dt;
    } else {
      state.s1RotorOmega *= Math.max(0, 1 - 3.5 * dt);
    }
    state.s1RotorAngle += state.s1RotorOmega * dt;

    // 1. Motor canvas (540x420)
    const m = setupCanvas($('#cv1Motor'));
    if (m) {
      const { ctx, w, h } = m;
      clearCanvas(ctx, w, h);
      const cx = w / 2;
      const cy = h / 2 + 6;
      const R = 148;

      // Subtle compass ticks
      ctx.save();
      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      for (let d = 0; d < 360; d += 60) {
        const rad = (-d * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(rad) * (R + 28), cy + Math.sin(rad) * (R + 28));
        ctx.stroke();

        ctx.fillStyle = COL.muted;
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `${d}°`,
          cx + Math.cos(rad) * (R + 40),
          cy + Math.sin(rad) * (R + 40)
        );
      }
      ctx.restore();

      // Stator outer housing
      ctx.beginPath();
      ctx.arc(cx, cy, R + 16, 0, Math.PI * 2);
      ctx.fillStyle = '#F1EFEA';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#D6D1C7';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R - 26, 0, Math.PI * 2);
      ctx.fillStyle = COL.bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#D6D1C7';
      ctx.stroke();

      // 3 Stator Coils (A:0, B:120, C:240)
      const coils = [
        { name: 'Pha A', deg: 0, col: COL.a, v: volts.va },
        { name: 'Pha B', deg: 120, col: COL.b, v: volts.vb },
        { name: 'Pha C', deg: 240, col: COL.c, v: volts.vc }
      ];
      coils.forEach((coil) => {
        const rad = (-coil.deg * Math.PI) / 180;
        const x = cx + Math.cos(rad) * (R - 5);
        const y = cy + Math.sin(rad) * (R - 5);
        const strength = Math.abs(coil.v) / 210;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rad);

        if (strength > 0.05) {
          ctx.beginPath();
          ctx.arc(0, 0, 26, 0, Math.PI * 2);
          ctx.fillStyle = coil.v > 0 ? 'rgba(217, 119, 6, 0.22)' : 'rgba(100, 116, 139, 0.16)';
          ctx.fill();
        }

        drawRoundRect(ctx, -18, -14, 36, 28, 7);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = coil.col;
        ctx.stroke();

        ctx.fillStyle = coil.col;
        ctx.font = '800 13px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const sign = coil.v > 1 ? '+' : coil.v < -1 ? '−' : '0';
        ctx.fillText(sign, 0, 0);
        ctx.restore();

        // Coil title placed clear of degree spoke labels
        const labelOffsets = {
          0: { dx: 0, dy: 30 },
          120: { dx: -38, dy: -22 },
          240: { dx: -38, dy: 24 }
        };
        const off = labelOffsets[coil.deg];
        ctx.fillStyle = coil.col;
        ctx.font = '700 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(coil.name, x + off.dx, y + off.dy);
      });

      // Stator rotating magnetic vector arrow
      if (vec.mag > 0) {
        const rad = (-vec.angleDeg * Math.PI) / 180;
        const vx = cx + Math.cos(rad) * 102;
        const vy = cy + Math.sin(rad) * 102;
        drawArrow(ctx, cx, cy, vx, vy, COL.gold, 4, 13);
      }

      // Rotor
      drawRotor(ctx, cx, cy, 62, state.s1RotorAngle);

      // Top badge on canvas
      ctx.fillStyle = COL.ink;
      ctx.font = '700 14px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`Trạng thái: ${vec.name} (${vec.bits.join('')})`, 16, 24);
      ctx.fillStyle = COL.muted;
      ctx.font = '500 12px Inter, sans-serif';
      ctx.fillText(
        vec.mag > 0 ? `Hướng kéo từ trường: ${vec.angleDeg}°` : 'Không có lực kéo (vector 0)',
        16,
        42
      );
    }

    // 2. Mini Hexagon + 6-Switch Bridge (540x270)
    const s = setupCanvas($('#cv1HexSwitch'));
    if (s) {
      const { ctx, w, h } = s;
      clearCanvas(ctx, w, h);

      // Left: Mini Hexagon
      const hx = 128;
      const hy = h / 2 + 8;
      const hr = 82;
      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Bản đồ 6 hướng + 2 gốc (0)', hx, 20);

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (-i * 60 * Math.PI) / 180;
        const px = hx + Math.cos(a) * hr;
        const py = hy + Math.sin(a) * hr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(217, 119, 6, 0.06)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      // Active vector arrow inside hex
      if (vec.mag > 0) {
        const rad = (-vec.angleDeg * Math.PI) / 180;
        drawArrow(ctx, hx, hy, hx + Math.cos(rad) * hr, hy + Math.sin(rad) * hr, COL.gold, 3, 9);
      }

      // 6 nodes + center
      for (let id = 1; id <= 6; id++) {
        const bv = C.BASE_VECTORS[id];
        const a = (-bv.angleDeg * Math.PI) / 180;
        const px = hx + Math.cos(a) * hr;
        const py = hy + Math.sin(a) * hr;
        const active = state.s1Vec === id;
        ctx.beginPath();
        ctx.arc(px, py, active ? 13 : 9, 0, Math.PI * 2);
        ctx.fillStyle = active ? COL.gold : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = active ? COL.ink : '#94A3B8';
        ctx.stroke();
        ctx.fillStyle = active ? '#FFFFFF' : COL.ink;
        ctx.font = '700 10px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`V${id}`, px, py);
      }
      const zeroActive = vec.mag === 0;
      ctx.beginPath();
      ctx.arc(hx, hy, zeroActive ? 14 : 10, 0, Math.PI * 2);
      ctx.fillStyle = zeroActive ? COL.ink : '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COL.ink;
      ctx.stroke();
      ctx.fillStyle = zeroActive ? '#FFFFFF' : COL.ink;
      ctx.font = '700 9px Inter, sans-serif';
      ctx.fillText(state.s1Vec === 7 ? 'V7' : 'V0', hx, hy);

      // Divider
      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(252, 16);
      ctx.lineTo(252, h - 16);
      ctx.stroke();

      // Right: 6-Switch Bridge Diagram
      const bx0 = 285;
      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('6 công tắc đóng/mở (+311V / 0V)', bx0, 20);

      // +311V & GND bus rails
      ctx.strokeStyle = COL.c;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(bx0, 48);
      ctx.lineTo(w - 22, 48);
      ctx.stroke();
      ctx.fillStyle = COL.c;
      ctx.font = '700 11px JetBrains Mono, monospace';
      ctx.fillText('+311V', bx0, 41);

      ctx.strokeStyle = COL.rotorS;
      ctx.beginPath();
      ctx.moveTo(bx0, h - 30);
      ctx.lineTo(w - 22, h - 30);
      ctx.stroke();
      ctx.fillStyle = COL.rotorS;
      ctx.fillText('0V (GND)', bx0, h - 14);

      const legs = [
        { label: 'Pha A', col: COL.a, bit: vec.bits[0], x: 315 },
        { label: 'Pha B', col: COL.b, bit: vec.bits[1], x: 395 },
        { label: 'Pha C', col: COL.c, bit: vec.bits[2], x: 475 }
      ];
      legs.forEach((leg) => {
        const midY = (48 + (h - 30)) / 2;
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(leg.x, 48);
        ctx.lineTo(leg.x, h - 30);
        ctx.stroke();

        // Top switch box
        const topOn = leg.bit === 1;
        drawRoundRect(ctx, leg.x - 24, 64, 48, 42, 7);
        ctx.fillStyle = topOn ? leg.col : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = topOn ? leg.col : '#CBD5E1';
        ctx.stroke();
        ctx.fillStyle = topOn ? '#FFFFFF' : COL.muted;
        ctx.font = '700 11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(topOn ? 'TRÊN: ON' : 'TRÊN: OFF', leg.x, 85);

        // Bottom switch box
        const botOn = leg.bit === 0;
        drawRoundRect(ctx, leg.x - 24, midY + 26, 48, 42, 7);
        ctx.fillStyle = botOn ? '#334155' : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = botOn ? '#1E293B' : '#CBD5E1';
        ctx.stroke();
        ctx.fillStyle = botOn ? '#FFFFFF' : COL.muted;
        ctx.fillText(botOn ? 'DƯỚI: ON' : 'DƯỚI: OFF', leg.x, midY + 47);

        // Phase output dot
        ctx.beginPath();
        ctx.arc(leg.x, midY, 6, 0, Math.PI * 2);
        ctx.fillStyle = leg.col;
        ctx.fill();

        ctx.fillStyle = leg.col;
        ctx.font = '700 12px Inter, sans-serif';
        ctx.fillText(leg.label, leg.x, midY - 14);
      });
    }
  }

  // ============================================================
  // SCREEN 2: PARALLELOGRAM & 7-SEGMENT TIMELINE
  // ============================================================
  function getS2Svpwm() {
    const Vdc = 311.0;
    const rad = (state.s2AngleDeg * Math.PI) / 180;
    const mag = state.s2MagNorm * Vdc;
    const vAlpha = mag * Math.cos(rad);
    const vBeta = mag * Math.sin(rad);
    return {
      Vdc,
      rad,
      mag,
      vAlpha,
      vBeta,
      res: C.computeSVPWM(vAlpha, vBeta, Vdc, 1.0)
    };
  }

  function updateScreen2Text(info) {
    const { res } = info;
    const v1Name = C.BASE_VECTORS[res.vFirst].name;
    const v2Name = C.BASE_VECTORS[res.vSecond].name;

    const badge = $('#s2SectorBadge');
    if (badge) badge.textContent = `Sector ${res.sector} (${v1Name} & ${v2Name})`;

    const exp = $('#s2Explain');
    if (exp) {
      const pct1 = Math.round(res.T1 * 100);
      const pct2 = Math.round(res.T2 * 100);
      const pct0 = Math.max(0, 100 - pct1 - pct2);
      exp.innerHTML =
        `<b>Góc ${Math.round(state.s2AngleDeg)}° (Sector ${res.sector}):</b> Không có mũi tên sẵn ở góc này, ` +
        `nên ta chia nhỏ 1 chớp mắt (100 µs) thành 3 phần: bật <b>${v1Name} trong ${pct1}%</b> thời gian, ` +
        `bật <b>${v2Name} trong ${pct2}%</b> thời gian, phần còn lại <b>${pct0}%</b> nghỉ bằng vector 0. ` +
        `Theo quy tắc hình bình hành, động cơ chỉ cảm nhận được <b>đúng mũi tên vàng tổng hợp</b>!`;
    }

    const lblMag = $('#lbl2Mag');
    if (lblMag) lblMag.textContent = `${fmtComma(state.s2MagNorm, 3)} (${Math.round(state.s2MagNorm * 311)} V)`;

    if ($('#t2Sec')) $('#t2Sec').textContent = `Sector ${res.sector} (N = ${res.N})`;
    if ($('#t2Vab')) {
      $('#t2Vab').textContent = `${fmtComma(info.vAlpha, 2)} V ; ${fmtComma(info.vBeta, 2)} V`;
    }
    if ($('#t2XYZ')) {
      $('#t2XYZ').textContent = `${fmtComma(res.X * 100, 2)} ; ${fmtComma(res.Y * 100, 2)} ; ${fmtComma(res.Z * 100, 2)}`;
    }
    if ($('#t2T120')) {
      $('#t2T120').textContent = `${fmtComma(res.T1 * 100, 2)} ; ${fmtComma(res.T2 * 100, 2)} ; ${fmtComma(res.T0 * 100, 2)}`;
    }
    if ($('#t2Duty')) {
      $('#t2Duty').textContent = `${fmtComma(res.da * 100, 2)}% ; ${fmtComma(res.db * 100, 2)}% ; ${fmtComma(res.dc * 100, 2)}%`;
    }
  }

  function renderScreen2(dt) {
    if (state.s2Auto) {
      state.s2AngleDeg = (state.s2AngleDeg + dt * 36) % 360;
    }
    state.s2RotorAngle += dt * 2.2;

    const info = getS2Svpwm();
    const { res, Vdc, rad } = info;
    updateScreen2Text(info);

    // 1. Hexagon + Parallelogram canvas (540x400)
    const cvHex = $('#cv2Hex');
    const hBox = setupCanvas(cvHex);
    if (hBox) {
      const { ctx, w, h } = hBox;
      clearCanvas(ctx, w, h);
      const cx = w / 2;
      const cy = h / 2 + 8;
      const R = 148; // pixel length corresponding to (2/3)*Vdc
      const maxInscribedR = R * C.HALF_SQRT3; // Vdc / sqrt(3)
      const spwmR = R * 0.75; // Vdc / 2 = 0.75 * (2/3 Vdc)

      // Fill active sector wedge
      const sStart = (-(res.sector - 1) * 60 * Math.PI) / 180;
      const sEnd = (-res.sector * 60 * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, sStart, sEnd, true);
      ctx.closePath();
      ctx.fillStyle = COL.goldSoft;
      ctx.fill();

      // Draw hexagon boundary + spoke lines
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (-i * 60 * Math.PI) / 180;
        const px = cx + Math.cos(a) * R;
        const py = cy + Math.sin(a) * R;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#94A3B8';
      ctx.stroke();

      for (let i = 0; i < 6; i++) {
        const a = (-i * 60 * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.strokeStyle = COL.grid;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Inscribed SVPWM circle (100%)
      ctx.beginPath();
      ctx.arc(cx, cy, maxInscribedR, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = COL.ok;
      ctx.stroke();

      // SPWM limit circle (86.6%)
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, spwmR, 0, Math.PI * 2);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = COL.spwm;
      ctx.stroke();
      ctx.restore();

      // Circle captions
      ctx.fillStyle = COL.ok;
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Vòng tròn SVPWM (100%)', 14, 22);
      ctx.fillStyle = COL.spwm;
      ctx.fillText('- - Giới hạn SPWM (86,6%)', 14, 39);

      // Vertex labels V1..V6
      for (let id = 1; id <= 6; id++) {
        const bv = C.BASE_VECTORS[id];
        const a = (-bv.angleDeg * Math.PI) / 180;
        const px = cx + Math.cos(a) * (R + 20);
        const py = cy + Math.sin(a) * (R + 20);
        const used = id === res.vFirst || id === res.vSecond;
        ctx.fillStyle = used ? COL.ink : COL.muted;
        ctx.font = used ? '800 12px Inter, sans-serif' : '600 11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(bv.name, px, py);
      }

      // Parallelogram decomposition
      const bv1 = C.BASE_VECTORS[res.vFirst];
      const bv2 = C.BASE_VECTORS[res.vSecond];
      const a1 = (-bv1.angleDeg * Math.PI) / 180;
      const a2 = (-bv2.angleDeg * Math.PI) / 180;

      // Length of vector component in pixels: T_i * R
      const p1x = cx + Math.cos(a1) * (res.T1 * R);
      const p1y = cy + Math.sin(a1) * (res.T1 * R);
      const p2x = cx + Math.cos(a2) * (res.T2 * R);
      const p2y = cy + Math.sin(a2) * (res.T2 * R);
      const tipX = cx + Math.cos(-rad) * ((info.mag / ((2 / 3) * Vdc)) * R);
      const tipY = cy + Math.sin(-rad) * ((info.mag / ((2 / 3) * Vdc)) * R);

      // Dashed parallelogram sides
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p1x, p1y);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(p2x, p2y);
      ctx.stroke();
      ctx.restore();

      drawArrow(ctx, cx, cy, p1x, p1y, COL.a, 3, 9);
      drawArrow(ctx, cx, cy, p2x, p2y, COL.b, 3, 9);
      drawArrow(ctx, cx, cy, tipX, tipY, COL.gold, 4.5, 13);

      // Draggable handle on Vref tip
      ctx.beginPath();
      ctx.arc(tipX, tipY, state.s2Dragging ? 9 : 7, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = COL.gold;
      ctx.stroke();

      ctx.fillStyle = COL.gold;
      ctx.font = '800 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Vref (kéo)', tipX + 10, tipY - 8);
    }

    // 2. Smooth rotor preview (540x240)
    const mBox = setupCanvas($('#cv2Motor'));
    if (mBox) {
      const { ctx, w, h } = mBox;
      clearCanvas(ctx, w, h);

      // Left: Rotor spinning continuously
      const rcx = 135;
      const rcy = h / 2 + 8;
      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Rô-to cảm nhận mũi tên tổng hợp', rcx, 20);

      ctx.beginPath();
      ctx.arc(rcx, rcy, 76, 0, Math.PI * 2);
      ctx.fillStyle = '#F1EFEA';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#D6D1C7';
      ctx.stroke();

      const targetRad = (state.s2AngleDeg * Math.PI) / 180;
      drawArrow(
        ctx,
        rcx,
        rcy,
        rcx + Math.cos(-targetRad) * 68,
        rcy + Math.sin(-targetRad) * 68,
        COL.gold,
        3.5,
        10
      );
      drawRotor(ctx, rcx, rcy, 48, targetRad);

      // Right: Visual breakdown bar (T1, T2, T0)
      const bx = 265;
      const bw = w - bx - 22;
      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Tỉ lệ pha trộn trong 100 µs', bx, 20);

      const bars = [
        { name: `${C.BASE_VECTORS[res.vFirst].name} (cạnh 1)`, val: res.T1, col: COL.a, y: 54 },
        { name: `${C.BASE_VECTORS[res.vSecond].name} (cạnh 2)`, val: res.T2, col: COL.b, y: 112 },
        { name: 'V0 + V7 (nghỉ giữa)', val: res.T0, col: '#64748B', y: 170 }
      ];
      bars.forEach((b) => {
        ctx.fillStyle = COL.ink;
        ctx.font = '600 12px Inter, sans-serif';
        ctx.fillText(`${b.name}: ${Math.round(b.val * 100)}%`, bx, b.y);
        drawRoundRect(ctx, bx, b.y + 8, bw, 20, 6);
        ctx.fillStyle = '#EAE6DC';
        ctx.fill();
        const fillW = Math.max(4, bw * Math.min(1, b.val));
        drawRoundRect(ctx, bx, b.y + 8, fillW, 20, 6);
        ctx.fillStyle = b.col;
        ctx.fill();
      });
    }

    // 3. 7-Segment Symmetric PWM Timeline (540x190)
    const tBox = setupCanvas($('#cv2Timeline'));
    if (tBox) {
      const { ctx, w, h } = tBox;
      clearCanvas(ctx, w, h);

      const left = 58;
      const right = w - 18;
      const width = right - left;

      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('7 đoạn đối xứng trong 1 chu kỳ Ts:', 14, 18);

      // Segment bar row
      let curX = left;
      const segY = 30;
      const segH = 30;
      res.seq.forEach((seg, idx) => {
        const sw = Math.max(0, seg.dur * width);
        const isZero = idx === 0 || idx === 3 || idx === 6;
        const isFirst = idx === 1 || idx === 5;
        ctx.fillStyle = isZero ? '#E2E8F0' : isFirst ? 'rgba(37, 99, 235, 0.18)' : 'rgba(5, 150, 105, 0.22)';
        ctx.fillRect(curX, segY, sw, segH);
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 1;
        ctx.strokeRect(curX, segY, sw, segH);

        if (sw > 22) {
          ctx.fillStyle = COL.ink;
          ctx.font = '700 10px JetBrains Mono, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(seg.label, curX + sw / 2, segY + segH / 2);
        }
        curX += sw;
      });

      // 3 Phase Gate PWM traces aligned directly below
      const duties = [
        { name: 'Pha A', d: res.da, col: COL.a, y: 78 },
        { name: 'Pha B', d: res.db, col: COL.b, y: 116 },
        { name: 'Pha C', d: res.dc, col: COL.c, y: 154 }
      ];
      duties.forEach((row) => {
        ctx.fillStyle = row.col;
        ctx.font = '700 11px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.name, 12, row.y + 12);

        const baseLine = row.y + 24;
        const highLine = row.y + 2;
        const onW = width * row.d;
        const offSide = (width - onW) / 2;

        ctx.strokeStyle = row.col;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(left, baseLine);
        ctx.lineTo(left + offSide, baseLine);
        ctx.lineTo(left + offSide, highLine);
        ctx.lineTo(left + offSide + onW, highLine);
        ctx.lineTo(left + offSide + onW, baseLine);
        ctx.lineTo(right, baseLine);
        ctx.stroke();

        ctx.fillStyle = COL.muted;
        ctx.font = '600 10px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${Math.round(row.d * 100)}%`, left + width / 2, highLine + 11);
      });
    }
  }

  // Interactive hex drag handlers
  function setupHexDrag() {
    const cv = $('#cv2Hex');
    if (!cv) return;

    function updateFromPointer(e) {
      const rect = cv.getBoundingClientRect();
      const lw = Number(cv.dataset.lw || cv.getAttribute('width')) || 540;
      const lh = Number(cv.dataset.lh || cv.getAttribute('height')) || 400;
      const x = ((e.clientX - rect.left) / rect.width) * lw;
      const y = ((e.clientY - rect.top) / rect.height) * lh;
      const cx = lw / 2;
      const cy = lh / 2 + 8;
      const R = 148;
      const dx = x - cx;
      const dy = -(y - cy); // math Y up
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (deg < 0) deg += 360;
      const dist = Math.hypot(dx, dy);
      // Max inscribed circle radius = R * sqrt(3)/2 -> 0.57735 Vdc
      const norm = Math.max(0.15, Math.min(0.577, (dist / R) * (2 / 3)));

      state.s2Auto = false;
      $('#btnS2Auto')?.classList.remove('active');
      state.s2AngleDeg = deg;
      state.s2MagNorm = norm;
      const sl = $('#sl2Mag');
      if (sl) sl.value = norm.toFixed(3);
    }

    cv.addEventListener('pointerdown', (e) => {
      state.s2Dragging = true;
      cv.setPointerCapture(e.pointerId);
      updateFromPointer(e);
    });
    cv.addEventListener('pointermove', (e) => {
      if (state.s2Dragging) updateFromPointer(e);
    });
    cv.addEventListener('pointerup', (e) => {
      state.s2Dragging = false;
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    });
  }

  // ============================================================
  // SCREEN 3: 311 V RACE (SPWM vs SVPWM)
  // ============================================================
  function drawModRacePanel(cv, isSvpwm, metrics, dt) {
    const box = setupCanvas(cv);
    if (!box) return;
    const { ctx, w, h } = box;
    clearCanvas(ctx, w, h);

    const ma = state.s3Ma;
    const padL = 44;
    const padR = 16;
    const plotW = w - padL - padR;

    // Zone 1: Modulation Waves (y: 26..196)
    const z1Top = 30;
    const z1Bot = 190;
    const z1Mid = (z1Top + z1Bot) / 2;
    const scaleY = 58; // 1.0 pu -> 58px

    ctx.fillStyle = COL.ink;
    ctx.font = '700 12px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Sóng điều khiển trong nguồn ±155,5 V', padL, 18);

    // Ceiling & floor red dashed lines (+1.0 / -1.0)
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = COL.danger;
    ctx.lineWidth = 1.6;
    [z1Mid - scaleY, z1Mid + scaleY].forEach((yy) => {
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(w - padR, yy);
      ctx.stroke();
    });
    ctx.restore();

    ctx.fillStyle = COL.danger;
    ctx.font = '700 10px JetBrains Mono, monospace';
    ctx.textAlign = 'right';
    ctx.fillText('+155,5V', padL - 4, z1Mid - scaleY + 3);
    ctx.fillText('−155,5V', padL - 4, z1Mid + scaleY + 3);

    // Zero center line
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, z1Mid);
    ctx.lineTo(w - padR, z1Mid);
    ctx.stroke();

    // Draw 3 phases + optional clip shading
    const phaseSpecs = isSvpwm
      ? [
          { key: 'vaSv', col: COL.a },
          { key: 'vbSv', col: COL.b },
          { key: 'vcSv', col: COL.c }
        ]
      : [
          { key: 'vaSpwm', col: COL.a },
          { key: 'vbSpwm', col: COL.b },
          { key: 'vcSpwm', col: COL.c }
        ];

    const N = 140;
    let clippedAny = false;
    phaseSpecs.forEach((ps, pIdx) => {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const x = padL + (i / N) * plotW;
        const th = state.s3Theta + (i / N) * Math.PI * 2;
        const wf = C.computeModulationWaveforms(th, ma);
        const raw = isSvpwm
          ? pIdx === 0
            ? wf.vaSv
            : pIdx === 1
            ? wf.vbSv
            : wf.vcSv
          : pIdx === 0
          ? wf.vaSin
          : pIdx === 1
          ? wf.vbSin
          : wf.vcSin;
        const clamped = Math.max(-1, Math.min(1, raw));
        if (Math.abs(raw) > 1.001) clippedAny = true;
        const y = z1Mid - clamped * scaleY;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = ps.col;
      ctx.lineWidth = pIdx === 0 ? 2.6 : 1.6;
      ctx.stroke();
    });

    if (!isSvpwm && ma > 1.001 && clippedAny) {
      ctx.fillStyle = 'rgba(220, 38, 38, 0.14)';
      ctx.fillRect(padL, z1Mid - scaleY - 12, plotW, 12);
      ctx.fillRect(padL, z1Mid + scaleY, plotW, 12);
      ctx.fillStyle = COL.danger;
      ctx.font = '800 11px Inter, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('ĐỈNH BỊ CẮT PHẲNG!', w - padR, z1Mid - scaleY - 3);
    } else if (isSvpwm && ma > 1.001) {
      ctx.fillStyle = COL.ok;
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('Hình yên ngựa: né trần, không méo!', w - padR, z1Mid - scaleY - 4);
    }

    // Divider
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(14, 206);
    ctx.lineTo(w - 14, 206);
    ctx.stroke();

    // Zone 2 Bottom: Line voltage V_ab + Live Rotor + RPM Gauge (y: 215..405)
    ctx.fillStyle = COL.ink;
    ctx.font = '700 12px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Điện áp dây Vab tới mô-tơ', 16, 226);

    const vMid = 304;
    const vW = 285;
    ctx.strokeStyle = COL.grid;
    ctx.beginPath();
    ctx.moveTo(padL, vMid);
    ctx.lineTo(padL + vW, vMid);
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const x = padL + (i / N) * vW;
      const th = state.s3Theta + (i / N) * Math.PI * 2;
      const wf = C.computeModulationWaveforms(th, ma);
      const val = isSvpwm ? wf.vabSv : wf.vabSpwm;
      const y = vMid - val * 30;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = isSvpwm ? COL.ok : ma > 1.0 ? COL.danger : COL.ink;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Spinning rotor showing speed & jitter
    const rpm = isSvpwm ? metrics.rpmSv : metrics.rpmSp;
    const omega = (rpm / 1500) * 5.2;
    const jitter = !isSvpwm && ma > 1.0 ? Math.sin(state.s3Theta * 6) * 0.12 : 0;
    if (isSvpwm) state.s3RotorSv += (omega + jitter) * dt;
    else state.s3RotorSp += (omega + jitter) * dt;

    const rcx = w - 102;
    const rcy = 306;
    drawRotor(
      ctx,
      rcx,
      rcy,
      54,
      isSvpwm ? state.s3RotorSv : state.s3RotorSp,
      `${Math.round(rpm)} RPM`
    );
  }

  function renderScreen3Fft(metrics) {
    const box = setupCanvas($('#cv3Fft'));
    if (!box) return;
    const { ctx, w, h } = box;
    clearCanvas(ctx, w, h);

    const labels = ['Bậc 5', 'Bậc 7', 'Bậc 11', 'Bậc 13'];
    const padL = 42;
    const padB = 34;
    const top = 48;
    const chartH = h - top - padB;
    const chartW = w - padL - 20;
    const maxVal = Math.max(
      4.5,
      ...metrics.harmonicsSp,
      ...metrics.harmonicsSv
    );

    ctx.fillStyle = COL.ink;
    ctx.font = '700 12px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Phổ sóng hài gây rung/ồn (% sóng chính)', 14, 18);

    // Grid horizontal
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, top + chartH);
    ctx.lineTo(w - 16, top + chartH);
    ctx.stroke();

    const groupW = chartW / labels.length;
    const barW = 28;
    labels.forEach((lbl, i) => {
      const gx = padL + groupW * i + groupW / 2;
      const vSp = metrics.harmonicsSp[i];
      const vSv = metrics.harmonicsSv[i];
      const hSp = (vSp / maxVal) * chartH;
      const hSv = (vSv / maxVal) * chartH;

      // SPWM bar
      drawRoundRect(ctx, gx - barW - 4, top + chartH - hSp, barW, hSp, 4);
      ctx.fillStyle = COL.spwm;
      ctx.fill();
      ctx.fillStyle = COL.spwm;
      ctx.font = '700 10px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${fmtComma(vSp, 1)}%`, gx - barW / 2 - 4, top + chartH - hSp - 5);

      // SVPWM bar
      drawRoundRect(ctx, gx + 4, top + chartH - hSv, barW, hSv, 4);
      ctx.fillStyle = COL.ok;
      ctx.fill();
      ctx.fillStyle = COL.ok;
      ctx.fillText(`${fmtComma(vSv, 1)}%`, gx + barW / 2 + 4, top + chartH - hSv - 5);

      ctx.fillStyle = COL.ink;
      ctx.font = '700 11px Inter, sans-serif';
      ctx.fillText(lbl, gx, top + chartH + 16);
    });

    // Legend top right
    ctx.fillStyle = COL.spwm;
    ctx.fillRect(w - 175, 8, 12, 12);
    ctx.fillStyle = COL.ink;
    ctx.font = '600 11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('SPWM', w - 158, 18);

    ctx.fillStyle = COL.ok;
    ctx.fillRect(w - 102, 8, 12, 12);
    ctx.fillStyle = COL.ink;
    ctx.fillText('SVPWM', w - 85, 18);
  }

  function updateScreen3Ui(metrics) {
    const ma = state.s3Ma;
    $('#lbl3Ma').innerHTML = `m<sub>a</sub> = ${fmtComma(ma, 2)}`;
    $('#lbl3Fsw').textContent = `${state.s3Fsw} kHz`;

    const overSp = ma > 1.0;
    const badgeSp = $('#badgeSpStatus');
    const badgeSv = $('#badgeSvStatus');
    if (badgeSp) {
      badgeSp.textContent = overSp ? 'ĐỤNG TRẦN / MÉO SÓNG!' : 'Đang chạy êm';
      badgeSp.className = `status-badge ${overSp ? 'warn' : 'ok'}`;
    }
    if (badgeSv) {
      badgeSv.textContent = ma > 1.0 ? 'Vượt đỉnh +15,47% vẫn mượt' : 'Tuyến tính & Mượt';
      badgeSv.className = 'status-badge great';
    }

    $('#kpiSpRpm').textContent = `${Math.round(metrics.rpmSp)} RPM`;
    $('#kpiSpThd').textContent = `${fmtComma(metrics.thdSp, 1)}%`;
    $('#kpiSpClip').textContent = overSp ? `Méo đỉnh (+${fmtComma((ma - 1) * 100, 0)}%)` : 'Không cắt';

    $('#kpiSvRpm').textContent = `${Math.round(metrics.rpmSv)} RPM`;
    $('#kpiSvThd').textContent = `${fmtComma(metrics.thdSv, 1)}%`;
    $('#kpiSvClip').textContent = '0% (Sạch)';

    const losses = C.computeLossesAtFsw(state.s3Fsw);
    $('#lcIgSp').textContent = `${fmtComma(losses.igSp.P_tot, 1)} W (${fmtComma(losses.igSp.eff, 2)}% · ${fmtComma(losses.igSp.Tj, 1)}°C)`;
    $('#lcIgSv').textContent = `${fmtComma(losses.igSv.P_tot, 1)} W (−${fmtComma(losses.savingsPct, 1)}% · ${fmtComma(losses.igSv.Tj, 1)}°C)`;
    $('#lcSicSv').textContent = `${fmtComma(losses.scSv.P_tot, 1)} W (${fmtComma(losses.scSv.eff, 2)}% · ${fmtComma(losses.scSv.Tj, 1)}°C)`;

    const exp = $('#s3Explain');
    if (exp) {
      if (overSp) {
        exp.innerHTML =
          `<b>Thử thách vượt trần (mₐ = ${fmtComma(ma, 2)}):</b> Cả hai xe cùng chỉ có ắc-quy <b>311 V</b>. ` +
          `SPWM đụng trần nên đỉnh sóng bị <b>xén cụt</b>, sóng hài tăng vọt lên <b>${fmtComma(metrics.thdSp, 1)}%</b> và sụt tốc xuống <b>${Math.round(metrics.rpmSp)} RPM</b>! ` +
          `Trong khi đó SVPWM nhờ "nhấn sàn" thông minh vẫn đạt đủ <b>${Math.round(metrics.rpmSv)} RPM</b> mượt mà.`;
      } else if (state.s3HeavyLoad) {
        exp.innerHTML =
          `<b>Đang kéo tải nặng tại mₐ = ${fmtComma(ma, 2)}:</b> Độ gợn dòng điện của SVPWM thấp hơn rõ rệt ` +
          `(<b>THDi ${fmtComma(metrics.thdSv, 1)}%</b> so với <b>${fmtComma(metrics.thdSp, 1)}%</b> của SPWM), giúp mô-tơ giữ tốc ổn định hơn và mát hơn.`;
      } else {
        exp.innerHTML =
          `<b>Kịch bản bình thường (mₐ = ${fmtComma(ma, 2)}):</b> Ở tốc độ vừa phải, cả hai chưa đụng trần nguồn 311 V. ` +
          `Tuy nhiên SVPWM vẫn cho dòng điện êm hơn (THDi <b>${fmtComma(metrics.thdSv, 1)}%</b> so với <b>${fmtComma(metrics.thdSp, 1)}%</b>). ` +
          `Hãy bấm <b>"Thử thách Vượt Trần (mₐ = 1,15)"</b> để xem phép màu của SVPWM!`;
      }
    }
  }

  function renderScreen3(dt) {
    state.s3Theta += dt * 3.0;
    const metrics = C.getBenchmarkMetrics(state.s3Ma, state.s3HeavyLoad);
    updateScreen3Ui(metrics);
    drawModRacePanel($('#cv3Spwm'), false, metrics, dt);
    drawModRacePanel($('#cv3Svpwm'), true, metrics, dt);
    renderScreen3Fft(metrics);
  }

  // ============================================================
  // SCREEN 4: 3 WATER TANKS (ZERO-SEQUENCE ELEVATOR)
  // ============================================================
  function getS4Snapshot(th) {
    const ma = 1.15;
    const wf = C.computeModulationWaveforms(th, ma);
    let vOff = 0;
    if (state.s4Mode === 'svpwm') vOff = wf.vOffset;
    else if (state.s4Mode === 'manual') vOff = state.s4ManualOffset;

    const aRaw = wf.vaSin + vOff;
    const bRaw = wf.vbSin + vOff;
    const cRaw = wf.vcSin + vOff;

    const aClip = Math.max(-1, Math.min(1, aRaw));
    const bClip = Math.max(-1, Math.min(1, bRaw));
    const cClip = Math.max(-1, Math.min(1, cRaw));

    const vab = (aClip - bClip) * (311 / 2);
    const vabIdeal = (wf.vaSin - wf.vbSin) * (311 / 2);
    const peak = Math.max(Math.abs(aRaw), Math.abs(bRaw), Math.abs(cRaw));

    return { vOff, aRaw, bRaw, cRaw, aClip, bClip, cClip, vab, vabIdeal, peak };
  }

  function renderScreen4(dt) {
    if (state.s4Playing) {
      state.s4Theta += dt * 1.35;
    }

    const snap = getS4Snapshot(state.s4Theta);
    const overflow = snap.peak > 1.005;

    // UI badges & numbers
    const roofBadge = $('#s4RoofBadge');
    if (roofBadge) {
      roofBadge.textContent = overflow
        ? `TRÀN NÓC! (Đỉnh ${fmtComma(snap.peak, 2)} > 1,00)`
        : `An toàn dưới trần ±1,0 (Đỉnh ${fmtComma(snap.peak, 2)})`;
      roofBadge.className = `status-badge ${overflow ? 'warn' : 'great'}`;
    }

    const vabLive = $('#s4VabLive');
    if (vabLive) vabLive.textContent = `Vab = ${fmtComma(snap.vab, 1)} V`;
    if ($('#lbl4Offset')) $('#lbl4Offset').textContent = fmtComma(snap.vOff, 2);
    if ($('#t4Voff')) $('#t4Voff').textContent = `${fmtComma(snap.vOff * 155.5, 1)} V (${fmtComma(snap.vOff, 2)} pu)`;
    if ($('#t4Peak')) $('#t4Peak').textContent = `${fmtComma(snap.peak, 3)} pu`;

    const exp = $('#s4Explain');
    if (exp) {
      if (state.s4Mode === 'svpwm') {
        exp.innerHTML =
          `<b>Chế độ SVPWM (Bàn nâng tự động):</b> Ở mức điện áp cao <code>mₐ = 1,15</code>, cả 3 cột nước (A, B, C) đặt trên một <b>bàn nâng thủy lực</b>. ` +
          `Khi cột cao nhất sắp chạm trần đỏ <code>+1,00</code>, bàn nâng tự hạ xuống đúng mức <code>v_offset</code> để kéo cả 3 cột lọt thỏm vào đường ống. ` +
          `Kết quả: <b>khoảng cách chênh lệch Vab giữa cột A và B không hề thay đổi!</b>`;
      } else if (state.s4Mode === 'spwm') {
        exp.innerHTML =
          `<b>Chế độ SPWM (Khoá cứng bàn nâng = 0):</b> Bàn nâng đứng im ở giữa. Vì <code>mₐ = 1,15</code> quá cao nên đỉnh cột nước bị <b>tràn khỏi trần đỏ</b> và bị xén cụt — làm hiệu điện thế <code>Vab</code> bị méo!`;
      } else {
        exp.innerHTML =
          `<b>Thử nghiệm tự kéo bàn nâng (v_offset = ${fmtComma(snap.vOff, 2)}):</b> ` +
          `Hãy nhìn đường sóng <code>Vab</code> bên phải: chừng nào cả 3 cột còn nằm trong 2 vạch đỏ <code>±1,00</code>, ` +
          `dù bạn kéo bàn nâng lên hay xuống thì <b>hình sin Vab vẫn giữ nguyên vẹn 100%!</b>`;
      }
    }

    // 1. Tanks & Hydraulic Platform Canvas (540x390)
    const tBox = setupCanvas($('#cv4Tanks'));
    if (tBox) {
      const { ctx, w, h } = tBox;
      clearCanvas(ctx, w, h);

      const midY = h / 2 + 4;
      const scale = 112; // 1.0 pu = 112px
      const roofY = midY - scale;
      const floorY = midY + scale;

      // Tunnel safe zone background
      ctx.fillStyle = 'rgba(5, 150, 105, 0.05)';
      ctx.fillRect(36, roofY, w - 72, scale * 2);

      // Ceiling & Floor red lines
      ctx.save();
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = COL.danger;
      ctx.lineWidth = 2;
      [roofY, floorY].forEach((yy) => {
        ctx.beginPath();
        ctx.moveTo(30, yy);
        ctx.lineTo(w - 30, yy);
        ctx.stroke();
      });
      ctx.restore();

      ctx.fillStyle = COL.danger;
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('TRẦN NGUỒN +155,5 V (+1,00)', 36, roofY - 8);
      ctx.fillText('SÀN NGUỒN −155,5 V (−1,00)', 36, floorY + 16);

      // Moving elevator platform line (y = midY - vOff * scale)
      const platY = midY - snap.vOff * scale;
      ctx.strokeStyle = COL.gold;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(54, platY);
      ctx.lineTo(392, platY);
      ctx.stroke();

      // Platform height tag placed cleanly to the right of all 3 tanks
      drawRoundRect(ctx, 398, platY - 14, 128, 28, 6);
      ctx.fillStyle = '#FFFBEB';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COL.gold;
      ctx.stroke();
      ctx.fillStyle = '#92400E';
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Sàn: ${fmtComma(snap.vOff, 2)} pu`, 462, platY);
      ctx.textBaseline = 'alphabetic';

      // 3 Water Columns relative to platform (shifted slightly left so right badge has room)
      const cols = [
        { name: 'Cột A', raw: snap.aRaw, clip: snap.aClip, x: 112, col: COL.a },
        { name: 'Cột B', raw: snap.bRaw, clip: snap.bClip, x: 232, col: COL.b },
        { name: 'Cột C', raw: snap.cRaw, clip: snap.cClip, x: 344, col: COL.c }
      ];
      const barW = 48;
      cols.forEach((c) => {
        const yTipRaw = midY - c.raw * scale;
        const yTipClip = midY - c.clip * scale;
        const isClip = Math.abs(c.raw) > 1.005;

        // Draw water bar from platform line to tip
        const topBar = Math.min(platY, yTipClip);
        const botBar = Math.max(platY, yTipClip);
        drawRoundRect(ctx, c.x - barW / 2, topBar, barW, Math.max(4, botBar - topBar), 6);
        ctx.fillStyle = c.col;
        ctx.globalAlpha = 0.85;
        ctx.fill();
        ctx.globalAlpha = 1;

        if (isClip) {
          // Spillover warning band
          ctx.fillStyle = 'rgba(220, 38, 38, 0.35)';
          const spTop = Math.min(yTipRaw, yTipClip);
          const spH = Math.abs(yTipRaw - yTipClip);
          ctx.fillRect(c.x - barW / 2, spTop, barW, spH);
        }

        // Tip level dot
        ctx.beginPath();
        ctx.arc(c.x, yTipClip, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = c.col;
        ctx.stroke();

        ctx.fillStyle = COL.ink;
        ctx.font = '700 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(c.name, c.x, h - 14);
      });

      // Height difference indicator A - B = Vab with white pill backing
      const yA = midY - snap.aClip * scale;
      const yB = midY - snap.bClip * scale;
      const midDeltaY = (yA + yB) / 2;
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(140, yA);
      ctx.lineTo(172, yA);
      ctx.lineTo(172, yB);
      ctx.lineTo(204, yB);
      ctx.stroke();

      drawRoundRect(ctx, 141, midDeltaY - 10, 62, 20, 5);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      ctx.fillStyle = COL.ink;
      ctx.font = '800 10.5px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Δ=${fmtComma(snap.vab, 0)}V`, 172, midDeltaY);
      ctx.textBaseline = 'alphabetic';
    }

    // 2. Scope Canvas (540x390)
    const sBox = setupCanvas($('#cv4Scope'));
    if (sBox) {
      const { ctx, w, h } = sBox;
      clearCanvas(ctx, w, h);

      const padL = 46;
      const padR = 16;
      const plotW = w - padL - padR;

      // Top graph: Va, Vb, Vc + v_offset
      const tMid = 112;
      const tScale = 68;
      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Mức các cột nước (Va, Vb, Vc) & Bàn nâng (vàng đứt nét)', padL, 20);

      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = COL.danger;
      ctx.lineWidth = 1.5;
      [tMid - tScale, tMid + tScale].forEach((yy) => {
        ctx.beginPath();
        ctx.moveTo(padL, yy);
        ctx.lineTo(w - padR, yy);
        ctx.stroke();
      });
      ctx.restore();

      const N = 140;
      const traces = [
        { idx: 0, col: COL.a, lw: 2.3 },
        { idx: 1, col: COL.b, lw: 1.8 },
        { idx: 2, col: COL.c, lw: 1.8 },
        { idx: 3, col: COL.gold, lw: 2.0, dashed: true }
      ];
      traces.forEach((tr) => {
        ctx.save();
        if (tr.dashed) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        for (let i = 0; i <= N; i++) {
          const x = padL + (i / N) * plotW;
          const th = state.s4Theta - Math.PI + (i / N) * Math.PI * 2;
          const sn = getS4Snapshot(th);
          const v =
            tr.idx === 0
              ? sn.aClip
              : tr.idx === 1
              ? sn.bClip
              : tr.idx === 2
              ? sn.cClip
              : sn.vOff;
          const y = tMid - v * tScale;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = tr.col;
        ctx.lineWidth = tr.lw;
        ctx.stroke();
        ctx.restore();
      });

      // Cursor for live instant (center)
      const curX = padL + plotW * 0.5;
      ctx.strokeStyle = 'rgba(28, 25, 23, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(curX, 34);
      ctx.lineTo(curX, h - 20);
      ctx.stroke();

      // Bottom graph: V_ab = V_a - V_b
      const bMid = 296;
      const bScale = 36;
      ctx.fillStyle = COL.ink;
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Hiệu điện thế Vab = Va − Vb (mô-tơ nhận được)', padL, 218);

      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, bMid);
      ctx.lineTo(w - padR, bMid);
      ctx.stroke();

      // Ideal dashed sine reference
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const x = padL + (i / N) * plotW;
        const th = state.s4Theta - Math.PI + (i / N) * Math.PI * 2;
        const wf = C.computeModulationWaveforms(th, 1.15);
        const y = bMid - (wf.vaSin - wf.vbSin) * bScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      // Actual V_ab
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const x = padL + (i / N) * plotW;
        const th = state.s4Theta - Math.PI + (i / N) * Math.PI * 2;
        const sn = getS4Snapshot(th);
        const y = bMid - (sn.vab / 155.5) * bScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = overflow ? COL.danger : COL.ok;
      ctx.lineWidth = 2.8;
      ctx.stroke();
    }
  }

  // ============================================================
  // UI WIRING & NAVIGATION
  // ============================================================
  function switchTab(idx) {
    state.activeTab = Math.max(0, Math.min(3, idx));
    $$('.tab-pill').forEach((b) => {
      const active = Number(b.dataset.tab) === state.activeTab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    $$('.stage-panel').forEach((p, i) => {
      p.classList.toggle('active', i === state.activeTab);
    });
    const prev = $('#btnPrevStep');
    const next = $('#btnNextStep');
    if (prev) prev.disabled = state.activeTab === 0;
    if (next) next.disabled = state.activeTab === 3;
  }

  function setAudienceMode(mode) {
    state.mode = mode;
    document.body.classList.toggle('mode-student', mode === 'student');
    document.body.classList.toggle('mode-committee', mode === 'committee');
    $('#btnModeStudent')?.classList.toggle('active', mode === 'student');
    $('#btnModeCommittee')?.classList.toggle('active', mode === 'committee');
  }

  function bindEvents() {
    // Mode toggle
    $('#btnModeStudent')?.addEventListener('click', () => setAudienceMode('student'));
    $('#btnModeCommittee')?.addEventListener('click', () => setAudienceMode('committee'));

    // Tabs & step buttons
    $$('.tab-pill').forEach((b) => {
      b.addEventListener('click', () => switchTab(Number(b.dataset.tab)));
    });
    $('#btnPrevStep')?.addEventListener('click', () => switchTab(state.activeTab - 1));
    $('#btnNextStep')?.addEventListener('click', () => switchTab(state.activeTab + 1));

    // Screen 1 controls
    $('#btnS1Auto')?.addEventListener('click', () => {
      state.s1Auto = !state.s1Auto;
      const btn = $('#btnS1Auto');
      if (btn) {
        btn.classList.toggle('active', state.s1Auto);
        btn.textContent = state.s1Auto ? 'Đang tự động quay V1→V6' : 'Tự động quay V1→V6';
      }
    });
    $$('#vecPad .vec-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.s1Auto = false;
        const autoBtn = $('#btnS1Auto');
        if (autoBtn) {
          autoBtn.classList.remove('active');
          autoBtn.textContent = 'Tự động quay V1→V6';
        }
        state.s1Vec = Number(btn.dataset.vec);
        updateScreen1Text();
      });
    });

    // Screen 2 controls
    $('#btnS2Auto')?.addEventListener('click', () => {
      state.s2Auto = !state.s2Auto;
      const b = $('#btnS2Auto');
      if (b) {
        b.classList.toggle('active', state.s2Auto);
        b.textContent = state.s2Auto ? '⏸ Dừng quay' : '▶ Tự quay 360°';
      }
    });
    $('#btnS2Preset25')?.addEventListener('click', () => {
      state.s2Auto = false;
      const b = $('#btnS2Auto');
      if (b) {
        b.classList.remove('active');
        b.textContent = '▶ Tự quay 360°';
      }
      state.s2AngleDeg = 25;
      state.s2MagNorm = 0.514;
      const sl = $('#sl2Mag');
      if (sl) sl.value = '0.514';
    });
    $('#sl2Mag')?.addEventListener('input', (e) => {
      state.s2MagNorm = Number(e.target.value);
    });
    setupHexDrag();

    // Screen 3 controls
    $('#sl3Ma')?.addEventListener('input', (e) => {
      state.s3Ma = Number(e.target.value);
    });
    $('#btn3Normal')?.addEventListener('click', () => {
      state.s3Ma = 0.85;
      if ($('#sl3Ma')) $('#sl3Ma').value = '0.85';
    });
    $('#btn3Challenge')?.addEventListener('click', () => {
      state.s3Ma = 1.15;
      if ($('#sl3Ma')) $('#sl3Ma').value = '1.15';
    });
    $('#btn3Load')?.addEventListener('click', () => {
      state.s3HeavyLoad = !state.s3HeavyLoad;
      const b = $('#btn3Load');
      if (b) {
        b.classList.toggle('active', state.s3HeavyLoad);
        b.setAttribute('aria-pressed', String(state.s3HeavyLoad));
        b.textContent = state.s3HeavyLoad ? '⛰️ Đang tải nặng (6 N·m)' : '⛰️ Tải nhẹ (2 N·m)';
      }
    });
    $('#sl3Fsw')?.addEventListener('input', (e) => {
      state.s3Fsw = Number(e.target.value);
    });

    // Screen 4 controls
    const setS4Mode = (mode) => {
      state.s4Mode = mode;
      const buttons = [
        { el: $('#btn4Svpwm'), key: 'svpwm' },
        { el: $('#btn4Spwm'), key: 'spwm' },
        { el: $('#btn4Manual'), key: 'manual' }
      ];
      buttons.forEach(({ el, key }) => {
        if (!el) return;
        const on = mode === key;
        el.className = on ? 'btn-primary active' : 'btn-ghost';
      });
      const sl = $('#sl4Offset');
      if (sl) sl.disabled = mode !== 'manual';
    };
    $('#btn4Svpwm')?.addEventListener('click', () => setS4Mode('svpwm'));
    $('#btn4Spwm')?.addEventListener('click', () => setS4Mode('spwm'));
    $('#btn4Manual')?.addEventListener('click', () => setS4Mode('manual'));
    $('#sl4Offset')?.addEventListener('input', (e) => {
      state.s4ManualOffset = Number(e.target.value);
    });
  }

  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    if (state.activeTab === 0) renderScreen1(dt);
    else if (state.activeTab === 1) renderScreen2(dt);
    else if (state.activeTab === 2) renderScreen3(dt);
    else if (state.activeTab === 3) renderScreen4(dt);

    requestAnimationFrame(tick);
  }

  // Boot
  setAudienceMode('student');
  updateScreen1Text();
  bindEvents();
  const b1 = $('#btnS1Auto');
  if (b1) {
    b1.classList.toggle('active', state.s1Auto);
    b1.textContent = state.s1Auto ? '⏸ Dừng tự quay' : '▶ Tự quay từng nấc';
  }
  const b2 = $('#btnS2Auto');
  if (b2) {
    b2.classList.toggle('active', state.s2Auto);
    b2.textContent = state.s2Auto ? '⏸ Dừng quay' : '▶ Tự quay 360°';
  }
  switchTab(0);
  requestAnimationFrame(tick);
})();
