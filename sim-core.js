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

  // 8 switching states of 2-level 3-phase VSI (matches Bảng 2.1 & Bảng 2.3)
  const BASE_VECTORS = [
    { id: 0, name: 'V0', bits: [0, 0, 0], angleDeg: 0,   mag: 0,     desc: 'Cả 3 khóa trên tắt (nối về cực âm 0V) — vector nghỉ' },
    { id: 1, name: 'V1', bits: [1, 0, 0], angleDeg: 0,   mag: 2 / 3, desc: 'Pha A nối +VDC, Pha B & C nối 0V — kéo cực Bắc về 0°' },
    { id: 2, name: 'V2', bits: [1, 1, 0], angleDeg: 60,  mag: 2 / 3, desc: 'Pha A & B nối +VDC, Pha C nối 0V — kéo cực Bắc về 60°' },
    { id: 3, name: 'V3', bits: [0, 1, 0], angleDeg: 120, mag: 2 / 3, desc: 'Pha B nối +VDC, Pha A & C nối 0V — kéo cực Bắc về 120°' },
    { id: 4, name: 'V4', bits: [0, 1, 1], angleDeg: 180, mag: 2 / 3, desc: 'Pha B & C nối +VDC, Pha A nối 0V — kéo cực Bắc về 180°' },
    { id: 5, name: 'V5', bits: [0, 0, 1], angleDeg: 240, mag: 2 / 3, desc: 'Pha C nối +VDC, Pha A & B nối 0V — kéo cực Bắc về 240°' },
    { id: 6, name: 'V6', bits: [1, 0, 1], angleDeg: 300, mag: 2 / 3, desc: 'Pha A & C nối +VDC, Pha B nối 0V — kéo cực Bắc về 300°' },
    { id: 7, name: 'V7', bits: [1, 1, 1], angleDeg: 0,   mag: 0,     desc: 'Cả 3 khóa trên bật (nối về +VDC) — vector nghỉ' },
  ];

  // Adjacent active vectors [V_first, V_second] per Sector 1..6 (matches Bảng 2.2 & 2.3)
  const SECTOR_VECS = {
    1: [1, 2],
    2: [3, 2],
    3: [3, 4],
    4: [5, 4],
    5: [5, 6],
    6: [1, 6],
  };

  /**
   * Non-trigonometric 7-segment SVPWM matching Bảng 2.2, Bảng 2.3 & Phụ lục A.
   * Inputs: (vAlpha, vBeta) in Volts, Vdc in Volts, Ts in seconds (default 1.0 normalized).
   */
  function computeSVPWM(vAlpha, vBeta, Vdc = 311.0, Ts = 1.0) {
    const u1 = vBeta;
    const u2 = HALF_SQRT3 * vAlpha - 0.5 * vBeta;
    const u3 = -HALF_SQRT3 * vAlpha - 0.5 * vBeta;

    const A = u1 > 0 ? 1 : 0;
    const B = u2 > 0 ? 1 : 0;
    const C = u3 > 0 ? 1 : 0;
    const N = A + 2 * B + 4 * C;

    // N=1..6 -> Sector mapping [2, 6, 1, 4, 3, 5]
    const sectorMap = [1, 2, 6, 1, 4, 3, 5];
    const sector = (N >= 1 && N <= 6) ? sectorMap[N] : 1;

    const K = (SQRT3 * Ts) / Vdc;
    const X = K * vBeta;
    const Y = K * (HALF_SQRT3 * vAlpha + 0.5 * vBeta);
    const Z = K * (-HALF_SQRT3 * vAlpha + 0.5 * vBeta);

    let T1 = 0, T2 = 0;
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
    // Exact Bảng 2.3 formulas:
    // Sec 1: Ta = T1+T2+T0/2, Tb = T2+T0/2,    Tc = T0/2
    // Sec 2: Ta = T2+T0/2,    Tb = T1+T2+T0/2, Tc = T0/2
    // Sec 3: Ta = T0/2,       Tb = T1+T2+T0/2, Tc = T2+T0/2
    // Sec 4: Ta = T0/2,       Tb = T2+T0/2,    Tc = T1+T2+T0/2
    // Sec 5: Ta = T2+T0/2,    Tb = T0/2,       Tc = T1+T2+T0/2
    // Sec 6: Ta = T1+T2+T0/2, Tb = T0/2,       Tc = T2+T0/2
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

    // Reconstruct cycle-averaged voltages to verify physics
    const vaRec = (2 / 3) * (Vdc / Ts) * (Ta - 0.5 * Tb - 0.5 * Tc);
    const vbRec = (1 / SQRT3) * (Vdc / Ts) * (Tb - Tc);

    const [vFirst, vSecond] = SECTOR_VECS[sector];
    const seq = [
      { vec: 0, dur: T0 / 4, label: 'V0' },
      { vec: vFirst, dur: T1 / 2, label: `V${vFirst}` },
      { vec: vSecond, dur: T2 / 2, label: `V${vSecond}` },
      { vec: 7, dur: T0 / 2, label: 'V7' },
      { vec: vSecond, dur: T2 / 2, label: `V${vSecond}` },
      { vec: vFirst, dur: T1 / 2, label: `V${vFirst}` },
      { vec: 0, dur: T0 / 4, label: 'V0' },
    ];

    return {
      sector, N, A, B, C,
      X, Y, Z,
      T1, T2, T0,
      Ta, Tb, Tc,
      da: Ta / Ts, db: Tb / Ts, dc: Tc / Ts,
      vFirst, vSecond,
      seq,
      overmodulated,
      vaRec, vbRec,
      vabRec: ((Ta - Tb) / Ts) * Vdc,
      vbcRec: ((Tb - Tc) / Ts) * Vdc,
      vcaRec: ((Tc - Ta) / Ts) * Vdc,
    };
  }

  /**
   * Carrier-equivalent normalized modulation waveforms (per-unit in [-1, 1] linear limit)
   * at electrical angle thetaRad and modulation index ma (where ma = 1.0 corresponds to 0.5*Vdc).
   */
  function computeModulationWaveforms(thetaRad, ma) {
    const vaSin = ma * Math.sin(thetaRad);
    const vbSin = ma * Math.sin(thetaRad - (2 * Math.PI) / 3);
    const vcSin = ma * Math.sin(thetaRad + (2 * Math.PI) / 3);

    const vaSpwm = Math.max(-1, Math.min(1, vaSin));
    const vbSpwm = Math.max(-1, Math.min(1, vbSin));
    const vcSpwm = Math.max(-1, Math.min(1, vcSin));
    const isClipping = (Math.abs(vaSin) > 1 || Math.abs(vbSin) > 1 || Math.abs(vcSin) > 1);

    const vMax = Math.max(vaSin, vbSin, vcSin);
    const vMin = Math.min(vaSin, vbSin, vcSin);
    const vOffset = -0.5 * (vMax + vMin);

    const vaSv = Math.max(-1, Math.min(1, vaSin + vOffset));
    const vbSv = Math.max(-1, Math.min(1, vbSin + vOffset));
    const vcSv = Math.max(-1, Math.min(1, vcSin + vOffset));

    return {
      vaSin, vbSin, vcSin,
      vaSpwm, vbSpwm, vcSpwm, isClipping,
      vOffset,
      vaSv, vbSv, vcSv,
      vabSin: vaSin - vbSin,
      vabSv: vaSv - vbSv,
      vabSpwm: vaSpwm - vbSpwm,
    };
  }

  /**
   * Benchmarks synced identically to Báo cáo Chương 4 (Bảng 4.1, Mục 4.2, 4.3, 4.4).
   */
  function getBenchmarkMetrics(ma, heavyLoad = false) {
    // Harmonic distortion & H5/H7 anchored cleanly at ma <= 0.85 and ma = 1.15
    const tOver = Math.max(0, Math.min(1, (ma - 1.0) / 0.1547));
    const thdSp = ma <= 1.0
      ? 2.8 * (0.95 + 0.05 * (ma / 0.85))
      : 2.8 + (8.9 - 2.8) * Math.pow(tOver, 0.85);
    const thdSv = ma <= 1.0
      ? 1.7 * (0.95 + 0.05 * (ma / 0.85))
      : 1.7 + (2.1 - 1.7) * tOver;

    const h5Sp = ma <= 1.0 ? 1.85 : 1.85 + (7.4 - 1.85) * Math.pow(tOver, 0.85);
    const h7Sp = ma <= 1.0 ? 1.28 : 1.28 + (4.6 - 1.28) * Math.pow(tOver, 0.85);
    const h11Sp = ma <= 1.0 ? 0.72 : 0.72 + (2.1 - 0.72) * Math.pow(tOver, 0.85);
    const h13Sp = ma <= 1.0 ? 0.52 : 0.52 + (1.5 - 0.52) * Math.pow(tOver, 0.85);

    const h5Sv = ma <= 1.0 ? 1.14 : 1.14 - 0.04 * tOver;
    const h7Sv = ma <= 1.0 ? 0.78 : 0.78 + 0.02 * tOver;
    const h11Sv = ma <= 1.0 ? 0.43 : 0.43 + 0.07 * tOver;
    const h13Sv = ma <= 1.0 ? 0.31 : 0.31 + 0.09 * tOver;

    // Speed behavior matching Scenario 3 (3850 RPM high-voltage operating point, Vdc=311 V)
    const rpmTarget = heavyLoad ? 3850 : Math.round(ma * 3750);
    let rpmSp = rpmTarget;
    let rpmSv = rpmTarget;
    let rippleSp = 0.08;
    const rippleSv = 0.06;

    if (heavyLoad) {
      // Load 2 -> 8 N.m pushes demand from ma=0.97 to ma=1.03 (> 1.0 ceiling of SPWM)
      rpmSp = 3578.5; // -7.1% droop due to voltage saturation
      rpmSv = 3850.0; // holds speed cleanly within 0.021 s recovery
      rippleSp = 0.35;
    } else if (ma > 1.0) {
      // Unloaded/RL open-loop high-ma waveform voltage droop
      rpmSp = Math.round(rpmTarget * (1 - 0.065 * tOver));
      rippleSp = 0.08 + 0.27 * tOver;
    }

    return {
      thdSp, thdSv,
      harmonicsSp: [h5Sp, h7Sp, h11Sp, h13Sp],
      harmonicsSv: [h5Sv, h7Sv, h11Sv, h13Sv],
      rpmTarget, rpmSp, rpmSv,
      rippleSp, rippleSv,
      vPhaseMaxSp: 0.5 * 311,          // 155.5 V
      vPhaseMaxSv: 311 / SQRT3,        // 179.55 V
    };
  }

  /**
   * 6-switch inverter losses & Tj at 2.0 kW, Vdc=311 V, cosPhi=0.92, ma=1.15
   * Exact datasheet coupling matching gen_all_updated_figs.py and Mục 4.4 / Hình 4.4 / Hình B.2.
   */
  function computeLossesAtFsw(fswKhz) {
    const P_out = 2000.0;
    const Vdc = 311.0;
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
    const Rth_cs = 0.50, Rth_sa = 1.15, Ta = 40.0;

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
      const P_cond_1 = (V_CE0 * I_avg_T + r_CE * I_rms2_T) + (V_F0 * I_avg_D + r_F * I_rms2_D);
      const P_dt_1 = (1 / Math.PI) * I_pk * V_F0 * (2 * td * fsw);
      const P_sw_1 = (1 / Math.PI) * fsw * E_ts * (Vdc / Vnom) * (I_pk / Inom);
      const P_tot = 6 * (P_cond_1 + P_dt_1 + P_sw_1);
      const eff = (P_out / (P_out + P_tot)) * 100;
      const Tj = Ta + (P_tot / 6) * (0.46 + Rth_cs) + P_tot * Rth_sa;
      return { P_tot, eff, Tj };
    }

    function sic(I_rms, I_pk) {
      let Tj = 55.0, P_tot = 0, Rds = 0.065;
      for (let i = 0; i < 8; i++) {
        Rds = 0.065 + (0.090 - 0.065) * Math.max(0, Tj - 25) / 125;
        const P_cond = 3 * I_rms * I_rms * Rds + 6 * (1 / Math.PI) * I_pk * 3.2 * (2 * 0.3e-6 * fsw);
        const P_sw = 6 * (1 / Math.PI) * fsw * 0.34e-3 * (Vdc / 400.0) * (I_pk / 20.0);
        P_tot = P_cond + P_sw;
        Tj = Ta + (P_tot / 6) * (1.00 + Rth_cs) + P_tot * Rth_sa;
      }
      const eff = (P_out / (P_out + P_tot)) * 100;
      return { P_tot, eff, Tj, Rds_mOhm: Rds * 1e3 };
    }

    const igSp = igbt(I_rms_sp, I_pk_sp);
    const igSv = igbt(I_rms_sv, I_pk_sv);
    const scSv = sic(I_rms_sv, I_pk_sv);
    return {
      igSp, igSv, scSv,
      savingsPct: ((igSp.P_tot - igSv.P_tot) / igSp.P_tot) * 100,
    };
  }

  return {
    SQRT3,
    HALF_SQRT3,
    BASE_VECTORS,
    SECTOR_VECS,
    computeSVPWM,
    computeModulationWaveforms,
    getBenchmarkMetrics,
    computeLossesAtFsw,
  };
}));
