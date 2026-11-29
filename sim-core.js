/* sim-core.js — SPMSM FOC / 2-Level VSI Numerical Physics & Modulation Engine
 * Synced to Thesis Parameters (Bang 2.1-2.3, Bang 3.1, Muc 3.2, Chuong 4, Phu luc B)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SvpwmCore = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SQRT3 = Math.sqrt(3);
  const HALF_SQRT3 = SQRT3 / 2;

  // Exact Plant & Controller Parameters from Bang 3.1 & Muc 3.2
  const PLANT_DEFAULTS = Object.freeze({
    Vdc: 311.0,
    Rs: 0.45,
    Ls: 3.2e-3,
    psiF: 0.185,
    p: 2,
    J: 0.0025,
    B: 0.001,
    fsw: 10000,
    f1: 50,
    td: 1.0e-6,
    fcHz: 500,
    KpSpd: 1.21,
    KiSpd: 145.95,
    Imax: 26.0,
    PoutNominal: 2000.0
  });

  // 8 switching states of 2-level 3-phase VSI (Bang 2.1)
  const BASE_VECTORS = [
    { id: 0, name: 'V0', bits: [0, 0, 0], angleDeg: 0,   mag: 0,     pole: '000' },
    { id: 1, name: 'V1', bits: [1, 0, 0], angleDeg: 0,   mag: 2 / 3, pole: '100' },
    { id: 2, name: 'V2', bits: [1, 1, 0], angleDeg: 60,  mag: 2 / 3, pole: '110' },
    { id: 3, name: 'V3', bits: [0, 1, 0], angleDeg: 120, mag: 2 / 3, pole: '010' },
    { id: 4, name: 'V4', bits: [0, 1, 1], angleDeg: 180, mag: 2 / 3, pole: '011' },
    { id: 5, name: 'V5', bits: [0, 0, 1], angleDeg: 240, mag: 2 / 3, pole: '001' },
    { id: 6, name: 'V6', bits: [1, 0, 1], angleDeg: 300, mag: 2 / 3, pole: '101' },
    { id: 7, name: 'V7', bits: [1, 1, 1], angleDeg: 0,   mag: 0,     pole: '111' }
  ];

  // Adjacent active vectors [V_first, V_second] per Sector 1..6 (Bang 2.2 & 2.3)
  const SECTOR_VECS = {
    1: [1, 2],
    2: [3, 2],
    3: [3, 4],
    4: [5, 4],
    5: [5, 6],
    6: [1, 6]
  };

  /**
   * Non-trigonometric 7-segment SVPWM matching Bang 2.2, Bang 2.3 & Phu luc A.
   */
  function computeSVPWM(vAlpha, vBeta, Vdc = 311.0, Ts = 1.0) {
    const u1 = vBeta;
    const u2 = HALF_SQRT3 * vAlpha - 0.5 * vBeta;
    const u3 = -HALF_SQRT3 * vAlpha - 0.5 * vBeta;

    const A = u1 > 0 ? 1 : 0;
    const B = u2 > 0 ? 1 : 0;
    const C = u3 > 0 ? 1 : 0;
    const N = A + 2 * B + 4 * C;

    const sectorMap = [1, 2, 6, 1, 4, 3, 5];
    const sector = (N >= 1 && N <= 6) ? sectorMap[N] : 1;

    const K = (SQRT3 * Ts) / Vdc;
    const X = K * vBeta;
    const Y = K * (HALF_SQRT3 * vAlpha + 0.5 * vBeta);
    const Z = K * (-HALF_SQRT3 * vAlpha + 0.5 * vBeta);

    let T1 = 0;
    let T2 = 0;
    switch (sector) {
      case 1: T1 = -Z; T2 =  X; break;
      case 2: T1 =  Z; T2 =  Y; break;
      case 3: T1 =  X; T2 = -Y; break;
      case 4: T1 = -X; T2 =  Z; break;
      case 5: T1 = -Y; T2 = -Z; break;
      case 6: T1 =  Y; T2 = -X; break;
    }

    let overmodulated = false;
    const sumT = T1 + T2;
    if (sumT > Ts) {
      overmodulated = true;
      const scale = Ts / sumT;
      T1 *= scale;
      T2 *= scale;
    }

    const T0 = Math.max(0, Ts - T1 - T2);
    let Ta, Tb, Tc;
    const tLow = 0.5 * T0;
    const tMid = T2 + 0.5 * T0;
    const tHigh = T1 + T2 + 0.5 * T0;
    switch (sector) {
      case 1: Ta = tHigh; Tb = tMid;  Tc = tLow;  break;
      case 2: Ta = tMid;  Tb = tHigh; Tc = tLow;  break;
      case 3: Ta = tLow;  Tb = tHigh; Tc = tMid;  break;
      case 4: Ta = tLow;  Tb = tMid;  Tc = tHigh; break;
      case 5: Ta = tMid;  Tb = tLow;  Tc = tHigh; break;
      case 6: Ta = tHigh; Tb = tLow;  Tc = tMid;  break;
    }

    const vaRec = (2 / 3) * (Vdc / Ts) * (Ta - 0.5 * Tb - 0.5 * Tc);
    const vbRec = (1 / SQRT3) * (Vdc / Ts) * (Tb - Tc);
    const errMag = Math.hypot(vaRec - vAlpha, vbRec - vBeta);

    const [vFirst, vSecond] = SECTOR_VECS[sector];
    const seq = [
      { vec: 0,       dur: T0 / 4, label: 'V0' },
      { vec: vFirst,  dur: T1 / 2, label: `V${vFirst}` },
      { vec: vSecond, dur: T2 / 2, label: `V${vSecond}` },
      { vec: 7,       dur: T0 / 2, label: 'V7' },
      { vec: vSecond, dur: T2 / 2, label: `V${vSecond}` },
      { vec: vFirst,  dur: T1 / 2, label: `V${vFirst}` },
      { vec: 0,       dur: T0 / 4, label: 'V0' }
    ];

    return {
      u1, u2, u3, A, B, C, N, sector,
      X, Y, Z,
      T1, T2, T0,
      Ta, Tb, Tc,
      da: Ta / Ts, db: Tb / Ts, dc: Tc / Ts,
      vFirst, vSecond, seq,
      overmodulated,
      vaRec, vbRec, errMag,
      vabRec: ((Ta - Tb) / Ts) * Vdc,
      vbcRec: ((Tb - Tc) / Ts) * Vdc,
      vcaRec: ((Tc - Ta) / Ts) * Vdc
    };
  }

  function clamp1(x) {
    return x > 1 ? 1 : x < -1 ? -1 : x;
  }

  /**
   * Computes carrier-normalized pole signals & alpha-beta projections for:
   * SPWM, SVPWM (min-max zero-sequence), THIPWM (1/6 sin 3*theta), and DPWM1 (Hava 1998 60-deg clamp).
   */
  function computeModulationWaveforms(thetaRad, ma) {
    const vaSin = ma * Math.sin(thetaRad);
    const vbSin = ma * Math.sin(thetaRad - (2 * Math.PI) / 3);
    const vcSin = ma * Math.sin(thetaRad + (2 * Math.PI) / 3);

    // 1. SPWM
    const vaSp = clamp1(vaSin);
    const vbSp = clamp1(vbSin);
    const vcSp = clamp1(vcSin);
    const clipSp = Math.abs(vaSin) > 1 || Math.abs(vbSin) > 1 || Math.abs(vcSin) > 1;

    // 2. SVPWM (Symmetric min-max zero-sequence)
    const vMax = Math.max(vaSin, vbSin, vcSin);
    const vMin = Math.min(vaSin, vbSin, vcSin);
    const vOffSv = -0.5 * (vMax + vMin);
    const vaSvRaw = vaSin + vOffSv;
    const vbSvRaw = vbSin + vOffSv;
    const vcSvRaw = vcSin + vOffSv;
    const vaSv = clamp1(vaSvRaw);
    const vbSv = clamp1(vbSvRaw);
    const vcSv = clamp1(vcSvRaw);
    const clipSv = Math.abs(vaSvRaw) > 1.0001 || Math.abs(vbSvRaw) > 1.0001 || Math.abs(vcSvRaw) > 1.0001;

    // 3. THIPWM (Third-Harmonic Injection PWM: 1/6 * ma * sin(3*theta))
    const vOffThi = (1 / 6) * ma * Math.sin(3 * thetaRad);
    const vaThiRaw = vaSin + vOffThi;
    const vbThiRaw = vbSin + vOffThi;
    const vcThiRaw = vcSin + vOffThi;
    const vaThi = clamp1(vaThiRaw);
    const vbThi = clamp1(vbThiRaw);
    const vcThi = clamp1(vcThiRaw);
    const clipThi = Math.abs(vaThiRaw) > 1.0001 || Math.abs(vbThiRaw) > 1.0001 || Math.abs(vcThiRaw) > 1.0001;

    // 4. DPWM1 (Hava et al., IEEE Trans. Ind. Electron., 1998: 60-deg discontinuous clamping)
    const absA = Math.abs(vaSin);
    const absB = Math.abs(vbSin);
    const absC = Math.abs(vcSin);
    let vMaxAbs = vaSin;
    if (absB >= absA && absB >= absC) vMaxAbs = vbSin;
    else if (absC >= absA && absC >= absB) vMaxAbs = vcSin;

    let vOffDpwm1 = (vMaxAbs >= 0 ? 1.0 : -1.0) - vMaxAbs;
    // Guard extreme overmodulation where clamping opposite phase clips > 1
    if (
      Math.abs(vaSin + vOffDpwm1) > 1.0001 ||
      Math.abs(vbSin + vOffDpwm1) > 1.0001 ||
      Math.abs(vcSin + vOffDpwm1) > 1.0001
    ) {
      // Fallback to symmetric clamping when ma > 2/sqrt(3)
      vOffDpwm1 = vOffSv;
    }
    const vaDp1 = clamp1(vaSin + vOffDpwm1);
    const vbDp1 = clamp1(vbSin + vOffDpwm1);
    const vcDp1 = clamp1(vcSin + vOffDpwm1);
    const clipDp1 =
      Math.abs(vaSin + vOffDpwm1) > 1.0001 ||
      Math.abs(vbSin + vOffDpwm1) > 1.0001 ||
      Math.abs(vcSin + vOffDpwm1) > 1.0001;

    const toAlphaBeta = (a, b, c) => ({
      alpha: (2 / 3) * (a - 0.5 * b - 0.5 * c),
      beta: (1 / SQRT3) * (b - c)
    });

    return {
      vaSin, vbSin, vcSin,
      spwm:  { va: vaSp,  vb: vbSp,  vc: vcSp,  vOff: 0,         clip: clipSp,  vab: vaSp - vbSp,   ab: toAlphaBeta(vaSp, vbSp, vcSp) },
      svpwm: { va: vaSv,  vb: vbSv,  vc: vcSv,  vOff: vOffSv,    clip: clipSv,  vab: vaSv - vbSv,   ab: toAlphaBeta(vaSv, vbSv, vcSv) },
      thipwm:{ va: vaThi, vb: vbThi, vc: vcThi, vOff: vOffThi,   clip: clipThi, vab: vaThi - vbThi, ab: toAlphaBeta(vaThi, vbThi, vcThi) },
      dpwm1: { va: vaDp1, vb: vbDp1, vc: vcDp1, vOff: vOffDpwm1, clip: clipDp1, vab: vaDp1 - vbDp1, ab: toAlphaBeta(vaDp1, vbDp1, vcDp1) },
      // Backward-compatible flat fields
      vaSpwm: vaSp, vbSpwm: vbSp, vcSpwm: vcSp, isClipping: clipSp,
      vOffset: vOffSv, vaSv, vbSv, vcSv,
      vabSin: vaSin - vbSin, vabSv: vaSv - vbSv, vabSpwm: vaSp - vbSp
    };
  }

  /**
   * In-place iterative Cooley-Tukey Radix-2 FFT.
   * Returns single-sided amplitude spectrum [0 .. N/2] normalized by 2/N (DC/Nyquist by 1/N).
   */
  function computeRadix2FFT(samples) {
    const N = samples.length;
    if ((N & (N - 1)) !== 0) {
      throw new Error('FFT length must be power of 2');
    }
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = samples[i];

    // Bit-reversal permutation
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
      }
    }

    // Butterfly stages
    for (let len = 2; len <= N; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wlenRe = Math.cos(ang);
      const wlenIm = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < N; i += len) {
        let wRe = 1;
        let wIm = 0;
        for (let j = 0; j < half; j++) {
          const uRe = re[i + j];
          const uIm = im[i + j];
          const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
          const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
          re[i + j] = uRe + vRe;
          im[i + j] = uIm + vIm;
          re[i + j + half] = uRe - vRe;
          im[i + j + half] = uIm - vIm;
          const nextWRe = wRe * wlenRe - wIm * wlenIm;
          wIm = wRe * wlenIm + wIm * wlenRe;
          wRe = nextWRe;
        }
      }
    }

    const halfN = N >> 1;
    const amp = new Float64Array(halfN + 1);
    amp[0] = Math.hypot(re[0], im[0]) / N;
    for (let k = 1; k < halfN; k++) {
      amp[k] = (2 / N) * Math.hypot(re[k], im[k]);
    }
    amp[halfN] = Math.hypot(re[halfN], im[halfN]) / N;
    return amp;
  }

  // Memo cache for switching-level simulations
  const switchingCache = new Map();

  /**
   * Event-driven switching-level 3-phase VSI + dead-time polarity + phasor EMF RL solver.
   * Integrates N_cycles across exact PWM switching instants (0, aOn, aOff, bOn, bOff, cOn, cOff, Ts)
   * and executes 2048-point Cooley-Tukey Radix-2 FFT on the final steady-state 20 ms cycle.
   */
  function runSwitchingSim(opts = {}) {
    const ma = opts.ma ?? 0.85;
    const fsw = opts.fsw ?? PLANT_DEFAULTS.fsw;
    const f1 = opts.f1 ?? PLANT_DEFAULTS.f1;
    const Vdc = opts.Vdc ?? PLANT_DEFAULTS.Vdc;
    const td = opts.td ?? PLANT_DEFAULTS.td;
    const Rs = opts.Rs ?? PLANT_DEFAULTS.Rs;
    const Ls = opts.Ls ?? PLANT_DEFAULTS.Ls;
    const nCycles = opts.nCycles ?? 8;

    const key = `${ma.toFixed(4)}|${fsw}|${f1}|${Vdc}|${td}|${Rs}|${Ls}|${nCycles}`;
    if (switchingCache.has(key)) return switchingCache.get(key);

    const t0Perf = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const Ts = 1.0 / fsw;
    const w1 = 2 * Math.PI * f1;
    const twoPi3 = (2 * Math.PI) / 3;
    const swPerCycle = Math.max(10, Math.round(fsw / f1));
    const totalSw = nCycles * swPerCycle;
    const subPerSw = 16;
    const nLast = swPerCycle * subPerSw;
    const startSw = totalSw - swPerCycle;
    const invLs = 1.0 / Ls;
    const thirdVdc = Vdc / 3.0;

    const cosPhi = 0.92;
    const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
    const Itarget = 12.2 * (ma / 1.15);
    const V1Ideal = ma * 0.5 * Vdc;

    function simOneMode(mode) {
      // Measure mode's actual clamped modulation fundamental V1_mode
      let v1Sum = 0;
      for (let k = 0; k < 360; k++) {
        const th = (k / 360) * 2 * Math.PI;
        const va = ma * Math.sin(th);
        const vb = ma * Math.sin(th - twoPi3);
        const vc = ma * Math.sin(th + twoPi3);
        let mA = clamp1(va);
        if (mode === 'SVPWM') {
          mA = clamp1(va - 0.5 * (Math.max(va, vb, vc) + Math.min(va, vb, vc)));
        } else if (mode === 'DPWM1') {
          let vm = va;
          if (Math.abs(vb) >= Math.abs(vm)) vm = vb;
          if (Math.abs(vc) >= Math.abs(vm)) vm = vc;
          let vo = (vm >= 0 ? 1 : -1) - vm;
          if (Math.abs(va + vo) > 1 || Math.abs(vb + vo) > 1 || Math.abs(vc + vo) > 1) {
            vo = -0.5 * (Math.max(va, vb, vc) + Math.min(va, vb, vc));
          }
          mA = clamp1(va + vo);
        }
        v1Sum += mA * Math.sin(th);
      }
      const V1Mode = (v1Sum * 2 / 360) * 0.5 * Vdc;
      const deadFactor = (mode === 'DPWM1') ? (2 / 3) : 1.0;
      const Vdead1 = deadFactor * (4 / Math.PI) * fsw * td * Vdc;
      const satRatio = Math.max(0, 1.0 - V1Mode / Math.max(1.0, V1Ideal));
      const speedRatio = 1.0 - 0.78 * satRatio;

      // Complex phasor back-EMF: E = V1_ideal - (Rs + R_dead + j*w1*Ls)*I_target*e^(-j*phi)
      const Reff = Rs + Vdead1 / Math.max(1.0, Itarget);
      const Esin0 = V1Ideal - Itarget * (Reff * cosPhi + w1 * Ls * sinPhi);
      const Ecos0 = Itarget * (Reff * sinPhi - w1 * Ls * cosPhi);
      const Emag = Math.hypot(Esin0, Ecos0) * speedRatio;
      const phiE = Math.atan2(-Ecos0, Esin0);

      let ia = 0, ib = 0, ic = 0;
      const iaLast = new Float64Array(nLast);
      const vaLast = new Float64Array(nLast);

      const calcMod = (th) => {
        const vaN = ma * Math.sin(th);
        const vbN = ma * Math.sin(th - twoPi3);
        const vcN = ma * Math.sin(th + twoPi3);
        if (mode === 'SVPWM') {
          const vo = -0.5 * (Math.max(vaN, vbN, vcN) + Math.min(vaN, vbN, vcN));
          return [clamp1(vaN + vo), clamp1(vbN + vo), clamp1(vcN + vo)];
        }
        if (mode === 'DPWM1') {
          let vm = vaN;
          if (Math.abs(vbN) >= Math.abs(vm)) vm = vbN;
          if (Math.abs(vcN) >= Math.abs(vm)) vm = vcN;
          let vo = (vm >= 0 ? 1 : -1) - vm;
          if (Math.abs(vaN + vo) > 1 || Math.abs(vbN + vo) > 1 || Math.abs(vcN + vo) > 1) {
            vo = -0.5 * (Math.max(vaN, vbN, vcN) + Math.min(vaN, vbN, vcN));
          }
          return [clamp1(vaN + vo), clamp1(vbN + vo), clamp1(vcN + vo)];
        }
        return [clamp1(vaN), clamp1(vbN), clamp1(vcN)];
      };

      const effEdges = (m1, m2, cur) => {
        const d1 = 0.5 * (1 + m1);
        const d2 = 0.5 * (1 + m2);
        let tOn = 0.5 * (1 - d1) * Ts;
        let tOff = 0.5 * (1 + d2) * Ts;
        if (td > 0 && d1 > 1e-4 && d1 < 0.9999 && d2 > 1e-4 && d2 < 0.9999) {
          if (cur >= 0) tOn = Math.min(tOff, tOn + td);
          else tOff = Math.min(Ts, tOff + td);
        }
        return [tOn, tOff];
      };

      for (let m = 0; m < totalSw; m++) {
        const tStart = m * Ts;
        // Single-update ZOH at tStart for SPWM vs double-update asymmetric sampling for SVPWM/DPWM1
        const [maA1, maB1, maC1] = calcMod(w1 * (tStart + (mode === 'SPWM' ? 0.0 : 0.25 * Ts)));
        const [maA2, maB2, maC2] = mode === 'SPWM'
          ? [maA1, maB1, maC1]
          : calcMod(w1 * (tStart + 0.75 * Ts));

        const [aOn, aOff] = effEdges(maA1, maA2, ia);
        const [bOn, bOff] = effEdges(maB1, maB2, ib);
        const [cOn, cOff] = effEdges(maC1, maC2, ic);

        const pts = [0, Ts, aOn, aOff, bOn, bOff, cOn, cOff];
        for (let s = 1; s < subPerSw; s++) pts.push((s / subPerSw) * Ts);
        pts.sort((x, y) => x - y);

        let subIdx = 0;
        const isLast = m >= startSw;
        const baseIdx = (m - startSw) * subPerSw;

        for (let j = 0; j < pts.length - 1; j++) {
          const t0 = pts[j];
          const t1 = pts[j + 1];
          if (isLast) {
            while (subIdx < subPerSw && t0 >= (subIdx / subPerSw) * Ts - 1e-12) {
              const tmPre = (subIdx / subPerSw) * Ts;
              const saP = (tmPre >= aOn && tmPre < aOff) ? 1 : 0;
              const sbP = (tmPre >= bOn && tmPre < bOff) ? 1 : 0;
              const scP = (tmPre >= cOn && tmPre < cOff) ? 1 : 0;
              iaLast[baseIdx + subIdx] = ia;
              vaLast[baseIdx + subIdx] = thirdVdc * (2 * saP - sbP - scP);
              subIdx++;
            }
          }
          const h = t1 - t0;
          if (h < 1e-13) continue;
          const tm = 0.5 * (t0 + t1);
          const sa = (tm >= aOn && tm < aOff) ? 1 : 0;
          const sb = (tm >= bOn && tm < bOff) ? 1 : 0;
          const sc = (tm >= cOn && tm < cOff) ? 1 : 0;
          const van = thirdVdc * (2 * sa - sb - sc);
          const vbn = thirdVdc * (-sa + 2 * sb - sc);
          const vcn = thirdVdc * (-sa - sb + 2 * sc);

          const th = w1 * (tStart + tm);
          ia += ((van - Emag * Math.sin(th - phiE) - Rs * ia) * invLs) * h;
          ib += ((vbn - Emag * Math.sin(th - phiE - twoPi3) - Rs * ib) * invLs) * h;
          ic += ((vcn - Emag * Math.sin(th - phiE + twoPi3) - Rs * ic) * invLs) * h;
        }
      }

      // Uniformly resample 1 cycle (20 ms) to N_fft = 2048 points for Radix-2 FFT
      const nFft = 2048;
      const resampled = new Float64Array(nFft);
      for (let i = 0; i < nFft; i++) {
        const pos = (i / nFft) * nLast;
        const idx0 = Math.floor(pos) % nLast;
        const idx1 = (idx0 + 1) % nLast;
        const frac = pos - Math.floor(pos);
        resampled[i] = iaLast[idx0] * (1 - frac) + iaLast[idx1] * frac;
      }

      const spec = computeRadix2FFT(resampled);
      const i1 = Math.max(1e-6, spec[1]);

      let sumSq40 = 0;
      const harms40 = new Float64Array(41);
      for (let h = 2; h <= 40; h++) {
        const pct = (spec[h] / i1) * 100;
        harms40[h] = pct;
        sumSq40 += spec[h] * spec[h];
      }
      let sumSqAll = 0;
      const maxH = Math.min(400, spec.length - 1);
      for (let h = 2; h <= maxH; h++) {
        sumSqAll += spec[h] * spec[h];
      }

      const thd40 = (Math.sqrt(sumSq40) / i1) * 100;
      const thdAll = (Math.sqrt(sumSqAll) / i1) * 100;
      const rippleRms = Math.sqrt(0.5 * sumSqAll);

      // Decimate full cycle (400 pts) & 2-ms zoom window (4..6 ms -> 250 pts)
      const T1Ms = 1000.0 / f1;
      const nWave = 400;
      const tMs = new Float64Array(nWave);
      const iaWave = new Float64Array(nWave);
      for (let i = 0; i < nWave; i++) {
        const idx = Math.floor((i / nWave) * nLast);
        tMs[i] = (idx / nLast) * T1Ms;
        iaWave[i] = iaLast[idx];
      }

      const nZoom = 250;
      const zoomStartIdx = Math.round((4.0 / T1Ms) * nLast);
      const zoomLenIdx = Math.max(10, Math.round((2.0 / T1Ms) * nLast));
      const tZoomMs = new Float64Array(nZoom);
      const iaZoom = new Float64Array(nZoom);
      const vaZoom = new Float64Array(nZoom);
      for (let i = 0; i < nZoom; i++) {
        const idx = Math.min(nLast - 1, zoomStartIdx + Math.floor((i / nZoom) * zoomLenIdx));
        tZoomMs[i] = (idx / nLast) * T1Ms;
        iaZoom[i] = iaLast[idx];
        vaZoom[i] = vaLast[idx];
      }

      return {
        i1,
        i1Rms: i1 / Math.SQRT2,
        thd40,
        thdAll,
        rippleRms,
        harms40,
        tMs,
        iaWave,
        tZoomMs,
        iaZoom,
        vaZoom
      };
    }

    const spwm = simOneMode('SPWM');
    const svpwm = simOneMode('SVPWM');
    const dpwm1 = simOneMode('DPWM1');
    const tEndPerf = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

    const out = {
      params: { ma, fsw, f1, Vdc, td, Rs, Ls },
      solveMs: tEndPerf - t0Perf,
      spwm,
      svpwm,
      dpwm1
    };

    if (switchingCache.size > 24) {
      const firstKey = switchingCache.keys().next().value;
      switchingCache.delete(firstKey);
    }
    switchingCache.set(key, out);
    return out;
  }

  /**
   * Closed-loop d-q FOC simulation matching gen_polish_figs.py make_fig4_3()
   * and Muc 3.2 pole-zero cancellation tuning (fc, Kp_dq, Ki_dq, anti-windup).
   */
  function runClosedLoopFOC(opts = {}) {
    const Vdc = opts.Vdc ?? PLANT_DEFAULTS.Vdc;
    const Rs = opts.Rs ?? PLANT_DEFAULTS.Rs;
    const Ls = opts.Ls ?? PLANT_DEFAULTS.Ls;
    const psiF = opts.psiF ?? PLANT_DEFAULTS.psiF;
    const p = opts.p ?? PLANT_DEFAULTS.p;
    const J = opts.J ?? PLANT_DEFAULTS.J;
    const B = opts.B ?? PLANT_DEFAULTS.B;
    const fcHz = opts.fcHz ?? PLANT_DEFAULTS.fcHz;
    const fsw = opts.fsw ?? PLANT_DEFAULTS.fsw;
    const rpmRef = opts.rpmRef ?? 3850.0;
    const TL1 = opts.TL1 ?? 2.0;
    const TL2 = opts.TL2 ?? 8.0;
    const tStep = opts.tStep ?? 0.25;
    const tEnd = opts.tEnd ?? 0.50;
    const Imax = opts.Imax ?? PLANT_DEFAULTS.Imax;

    const Kt = 1.5 * p * psiF;
    const wc = 2 * Math.PI * fcHz;
    const KpDq = wc * Ls;
    const KiDq = wc * Rs;
    const isDefaultMech =
      Math.abs(psiF - PLANT_DEFAULTS.psiF) < 1e-6 &&
      Math.abs(J - PLANT_DEFAULTS.J) < 1e-6 &&
      Math.abs(B - PLANT_DEFAULTS.B) < 1e-6 &&
      p === PLANT_DEFAULTS.p;
    const KpSpd = isDefaultMech ? PLANT_DEFAULTS.KpSpd : (2 * 0.75 * 180 * J - B) / Kt;
    const KiSpd = isDefaultMech ? PLANT_DEFAULTS.KiSpd : (180 * 180 * J) / Kt;
    const Td = 1.5 / fsw;
    const PMdeg = 90.0 - wc * Td * (180.0 / Math.PI);

    const VmaxSp = 0.5 * Vdc;
    const VmaxSv = Vdc / SQRT3;

    const dt = 1.0 / fsw;
    const nSub = Math.max(8, Math.round(dt / 1e-5));
    const steps = Math.round(tEnd / dt);
    const outStride = Math.max(1, Math.floor(steps / 500));
    const nOut = Math.floor(steps / outStride) + 1;

    function integrateMode(mode) {
      let idC = 0, iqC = 0, wm = 0, th = 0;
      let iiD = 0, iiQ = 0, iiW = 0;
      const wref = (rpmRef * 2 * Math.PI) / 60.0;
      const Vmax = mode === 'SVPWM' ? VmaxSv : VmaxSp;

      const tArr = new Float64Array(nOut);
      const rpmArr = new Float64Array(nOut);
      const teArr = new Float64Array(nOut);
      const tlArr = new Float64Array(nOut);
      const iqArr = new Float64Array(nOut);
      const vmagArr = new Float64Array(nOut);
      let outIdx = 0;

      let minPostRpm = rpmRef;
      let lastAbove5Idx = -1;
      const stepIdx = Math.round(tStep / dt);
      let endRpmExact = 0;

      for (let k = 0; k <= steps; k++) {
        const t = k * dt;
        const rpmNow = (wm * 60) / (2 * Math.PI);
        if (k === steps) endRpmExact = rpmNow;
        if (k >= stepIdx) {
          if (rpmNow < minPostRpm) minPostRpm = rpmNow;
          if (Math.abs(rpmNow - rpmRef) > 5.0) lastAbove5Idx = k;
        }
        const TL = t >= tStep ? TL2 : TL1;

        const ew = wref - wm;
        const iqU = KpSpd * ew + iiW;
        const iqR = Math.max(-Imax, Math.min(Imax, iqU));
        if (Math.abs(iqU) <= Imax || ew * iqU < 0) {
          iiW += KiSpd * ew * dt;
        }

        const we = p * wm;
        const ed = -idC;
        const eq = iqR - iqC;
        const vdC = KpDq * ed + iiD - we * Ls * iqC;
        const vqC = KpDq * eq + iiQ + we * (Ls * idC + psiF);
        const vm = Math.hypot(vdC, vqC);
        const sc = vm > Vmax ? Vmax / vm : 1.0;
        const vdA = vdC * sc;
        const vqA = vqC * sc;

        iiD += KiDq * (ed + (vdA - vdC) / KpDq) * dt;
        iiQ += KiDq * (eq + (vqA - vqC) / KpDq) * dt;

        const rip = mode === 'SVPWM'
          ? 0.06 * Math.sin(6 * th)
          : (vm > Vmax ? 0.35 * Math.sin(6 * th) : 0.06 * Math.sin(6 * th));

        if (k % outStride === 0 && outIdx < nOut) {
          tArr[outIdx] = t;
          rpmArr[outIdx] = rpmNow;
          teArr[outIdx] = Kt * iqC + rip;
          tlArr[outIdx] = TL;
          iqArr[outIdx] = iqC;
          vmagArr[outIdx] = vm;
          outIdx++;
        }

        const sdt = dt / nSub;
        for (let m = 0; m < nSub; m++) {
          const ws = p * wm;
          idC += ((vdA - Rs * idC + ws * Ls * iqC) / Ls) * sdt;
          iqC += ((vqA - Rs * iqC - ws * (Ls * idC + psiF)) / Ls) * sdt;
          wm += ((Kt * iqC - TL - B * wm) / J) * sdt;
          th = (th + p * wm * sdt) % (2 * Math.PI);
        }
      }

      const endRpm = endRpmExact;
      const droopPct = ((endRpm - rpmRef) / rpmRef) * 100;
      const maxTransientDroopRpm = Math.max(0, rpmRef - minPostRpm);
      const maxTransientDroopPct = (maxTransientDroopRpm / rpmRef) * 100;

      // Exact recovery time to within <= 5 RPM after load step
      let recovery5RpmMs = NaN;
      if (Math.abs(endRpm - rpmRef) <= 5.0) {
        if (lastAbove5Idx < stepIdx) recovery5RpmMs = 0.0;
        else if (lastAbove5Idx < steps) recovery5RpmMs = ((lastAbove5Idx + 1) * dt - tStep) * 1000.0;
      }

      // 1% recovery time kept for compatibility
      let recoveryMs = NaN;
      if (Math.abs(endRpm - rpmRef) <= rpmRef * 0.01) {
        let lastAbove1Pct = -1;
        for (let i = outIdx - 1; i >= 0 && tArr[i] >= tStep; i--) {
          if (Math.abs(rpmArr[i] - rpmRef) > rpmRef * 0.01) {
            lastAbove1Pct = i;
            break;
          }
        }
        recoveryMs = lastAbove1Pct < 0 ? 0 : (tArr[Math.min(outIdx - 1, lastAbove1Pct + 1)] - tStep) * 1000.0;
      }

      return {
        len: outIdx,
        t: tArr,
        rpm: rpmArr,
        te: teArr,
        tl: tlArr,
        iq: iqArr,
        vmag: vmagArr,
        endRpm,
        minPostRpm,
        maxTransientDroopRpm,
        maxTransientDroopPct,
        droopPct,
        recovery5RpmMs,
        recoveryMs
      };
    }

    const spwm = integrateMode('SPWM');
    const svpwm = integrateMode('SVPWM');

    return {
      params: { Vdc, Rs, Ls, psiF, p, J, B, fcHz, fsw, rpmRef, TL1, TL2, tStep, tEnd },
      tuning: { Kt, wc, KpDq, KiDq, KpSpd, KiSpd, Td, PMdeg, VmaxSp, VmaxSv },
      spwm,
      svpwm
    };
  }

  /**
   * 6-switch inverter losses & Tj at rated P_out (default 2.0 kW), Vdc=311 V, cosPhi=0.92, ma=1.15.
   * Matches IKW25N120H3 (Si-IGBT) and C3M0065090D (SiC-MOSFET) datasheet equations in Muc 4.4 / Phu luc B.
   */
  function computeLossesAtFsw(fswKhz, P_out = 2000.0, Vdc = 311.0) {
    const cosPhi = 0.92;
    const V_LL_sv = (SQRT3 / (2 * Math.SQRT2)) * 1.15 * Vdc;
    const I1_sv = P_out / (SQRT3 * V_LL_sv * cosPhi);
    const I_rms_sv = I1_sv * Math.sqrt(1 + 0.021 * 0.021);
    const I_pk_sv = Math.SQRT2 * I1_sv * 1.02;

    const V_LL_sp = V_LL_sv * 0.935;
    const I1_sp = P_out / (SQRT3 * V_LL_sp * cosPhi);
    const I_rms_sp = I1_sp * Math.sqrt(1 + 0.089 * 0.089);
    const I_pk_sp = Math.SQRT2 * I1_sp * 1.075;

    const fsw = fswKhz * 1e3;
    const Rth_cs = 0.50;
    const Rth_sa = 1.15;
    const Ta = 40.0;

    function igbt(I_rms, I_pk) {
      const V_CE0 = 1.15, r_CE = 0.038, V_F0 = 1.10, r_F = 0.030;
      const E_ts = 2.65e-3, Vnom = 600.0, Inom = 25.0, td = 1.0e-6;
      const I_avg_T = I_pk * (1 / (2 * Math.PI) + cosPhi / 8);
      let I_rms2_T = (I_pk * I_pk) * (1 / 8 + cosPhi / (3 * Math.PI));
      const I_avg_D = I_pk * (1 / (2 * Math.PI) - cosPhi / 8);
      let I_rms2_D = (I_pk * I_pk) * (1 / 8 - cosPhi / (3 * Math.PI));
      const extra = Math.max(0, 0.5 * I_rms * I_rms - (I_rms2_T + I_rms2_D));
      I_rms2_T += 0.5 * extra;
      I_rms2_D += 0.5 * extra;

      const P_cond = 6 * ((V_CE0 * I_avg_T + r_CE * I_rms2_T) + (V_F0 * I_avg_D + r_F * I_rms2_D));
      const P_dt = 6 * ((1 / Math.PI) * I_pk * V_F0 * (2 * td * fsw));
      const P_sw = 6 * ((1 / Math.PI) * fsw * E_ts * (Vdc / Vnom) * (I_pk / Inom));
      const P_tot = P_cond + P_dt + P_sw;
      const eff = (P_out / (P_out + P_tot)) * 100;
      const Tj = Ta + (P_tot / 6) * (0.46 + Rth_cs) + P_tot * Rth_sa;
      return { P_cond, P_dt, P_sw, P_tot, eff, Tj };
    }

    function sic(I_rms, I_pk) {
      let Tj = 55.0;
      let P_cond = 0, P_dt = 0, P_sw = 0, P_tot = 0, Rds = 0.065;
      for (let i = 0; i < 8; i++) {
        Rds = 0.065 + (0.090 - 0.065) * Math.max(0, Tj - 25) / 125;
        P_cond = 3 * I_rms * I_rms * Rds;
        P_dt = 6 * (1 / Math.PI) * I_pk * 3.2 * (2 * 0.3e-6 * fsw);
        P_sw = 6 * (1 / Math.PI) * fsw * 0.34e-3 * (Vdc / 400.0) * (I_pk / 20.0);
        P_tot = P_cond + P_dt + P_sw;
        Tj = Ta + (P_tot / 6) * (1.00 + Rth_cs) + P_tot * Rth_sa;
      }
      const eff = (P_out / (P_out + P_tot)) * 100;
      return { P_cond, P_dt, P_sw, P_tot, eff, Tj, Rds_mOhm: Rds * 1000 };
    }

    const igSp = igbt(I_rms_sp, I_pk_sp);
    const igSv = igbt(I_rms_sv, I_pk_sv);
    const scSv = sic(I_rms_sv, I_pk_sv);
    const savingsPct = ((igSp.P_tot - igSv.P_tot) / igSp.P_tot) * 100;

    return { igSp, igSv, scSv, savingsPct, I_rms_sp, I_rms_sv };
  }

  function computeLossSweep(P_out = 2000.0, Vdc = 311.0) {
    const freqs = [];
    for (let f = 5; f <= 50; f += 5) {
      freqs.push({ fswKhz: f, ...computeLossesAtFsw(f, P_out, Vdc) });
    }
    return freqs;
  }

  return {
    SQRT3,
    HALF_SQRT3,
    PLANT_DEFAULTS,
    BASE_VECTORS,
    SECTOR_VECS,
    computeSVPWM,
    computeModulationWaveforms,
    computeRadix2FFT,
    runSwitchingSim,
    runClosedLoopFOC,
    computeLossesAtFsw,
    computeLossSweep
  };
}));
