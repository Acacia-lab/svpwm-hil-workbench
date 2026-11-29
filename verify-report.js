/* verify-report.js — Bo kiem thu tu dong doi chieu 100% Bao cao Thac si */
'use strict';

const assert = require('assert');
const C = require('./sim-core.js');

function approx(actual, expected, tol, label) {
  const diff = Math.abs(actual - expected);
  assert(
    diff <= tol,
    `${label}: expected ${expected} +/- ${tol}, got ${actual} (diff=${diff})`
  );
}

console.log('=== KIEM THU DONG BO BAO CAO THAC SI (svpwm-hil-workbench) ===');

// ---------------------------------------------------------------------------
// TEST 1: Bai test vang Phu luc B.1 — computeSVPWM(145.01, 67.62, 311, 100)
// ---------------------------------------------------------------------------
{
  const r = C.computeSVPWM(145.01, 67.62, 311, 100);
  assert.strictEqual(r.sector, 1, 'Sector must be 1');
  assert.strictEqual(r.N, 3, 'N must be 3');
  approx(r.T1, 51.11, 0.05, 'T1 (us)');
  approx(r.T2, 37.66, 0.05, 'T2 (us)');
  approx(r.T0, 11.23, 0.05, 'T0 (us)');
  approx(r.da * 100, 94.39, 0.08, 'da (%)');
  approx(r.db * 100, 43.28, 0.08, 'db (%)');
  approx(r.dc * 100, 5.62, 0.08, 'dc (%)');
  approx(r.vabRec, 158.95, 0.10, 'vabRec (V)');
  assert(r.errMag < 1e-9, `errMag must be < 1e-9, got ${r.errMag}`);
  console.log(
    `[PASS] Test 1 (Phu luc B.1): S${r.sector}/N=${r.N} | T1=${r.T1.toFixed(2)}, T2=${r.T2.toFixed(2)}, T0=${r.T0.toFixed(2)} us | ` +
    `Duty=(${(r.da*100).toFixed(2)}%, ${(r.db*100).toFixed(2)}%, ${(r.dc*100).toFixed(2)}%) | <Vab>=${r.vabRec.toFixed(2)} V | ||e||=${r.errMag.toExponential(2)}`
  );
}

// ---------------------------------------------------------------------------
// TEST 2: Quet du 360 deg qua 6 Sector (160 V tuyen tinh & 200 V qua dieu che)
// ---------------------------------------------------------------------------
{
  let maxErrLin = 0;
  let maxErrOver = 0;
  const sectorsSeen = new Set();

  for (const mag of [160, 200]) {
    for (let deg = 0; deg < 360; deg += 1) {
      const rad = (deg * Math.PI) / 180;
      const va = mag * Math.cos(rad);
      const vb = mag * Math.sin(rad);
      const r = C.computeSVPWM(va, vb, 311, 100);
      sectorsSeen.add(r.sector);

      for (const v of [r.da, r.db, r.dc, r.T1, r.T2, r.T0, r.vaRec, r.vbRec, r.errMag]) {
        assert(Number.isFinite(v), `NaN/Inf detected at mag=${mag}, deg=${deg}`);
      }
      assert(r.da >= -1e-12 && r.da <= 1 + 1e-12, `da out of [0,1] at ${deg}`);
      assert(r.db >= -1e-12 && r.db <= 1 + 1e-12, `db out of [0,1] at ${deg}`);
      assert(r.dc >= -1e-12 && r.dc <= 1 + 1e-12, `dc out of [0,1] at ${deg}`);

      if (mag === 160) {
        assert(!r.overmodulated, `160 V must stay linear at ${deg} deg`);
        maxErrLin = Math.max(maxErrLin, r.errMag);
        assert(r.errMag < 1e-9, `Linear error >= 1e-9 at ${deg} deg: ${r.errMag}`);
      } else {
        maxErrOver = Math.max(maxErrOver, r.errMag);
      }
    }
  }
  assert.strictEqual(sectorsSeen.size, 6, 'All 6 sectors must be covered');
  console.log(
    `[PASS] Test 2 (Quet 360 deg x 6 Sector): 160V max_err=${maxErrLin.toExponential(2)} V | 200V duty in [0,1], all finite`
  );
}

// ---------------------------------------------------------------------------
// TEST 3: Mo phong dong cat 1 us & FFT 2048 diem (Kich ban 1: 0.85 & Kich ban 2: 1.15)
// ---------------------------------------------------------------------------
{
  const s1 = C.runSwitchingSim({ ma: 0.85, fsw: 10000, f1: 50, Vdc: 311, td: 1.0e-6, Rs: 0.45, Ls: 3.2e-3 });
  const s2 = C.runSwitchingSim({ ma: 1.15, fsw: 10000, f1: 50, Vdc: 311, td: 1.0e-6, Rs: 0.45, Ls: 3.2e-3 });

  console.log(
    `[INFO] Test 3 Kich ban 1 (ma=0.85): ` +
    `SPWM(I1=${s1.spwm.i1.toFixed(2)}A, THD40=${s1.spwm.thd40.toFixed(2)}%, H5=${s1.spwm.harms40[5].toFixed(2)}%, H7=${s1.spwm.harms40[7].toFixed(2)}%) | ` +
    `SVPWM(I1=${s1.svpwm.i1.toFixed(2)}A, THD40=${s1.svpwm.thd40.toFixed(2)}%, H5=${s1.svpwm.harms40[5].toFixed(2)}%, H7=${s1.svpwm.harms40[7].toFixed(2)}%)`
  );
  console.log(
    `[INFO] Test 3 Kich ban 2 (ma=1.15): ` +
    `SPWM(I1=${s2.spwm.i1.toFixed(2)}A, THD40=${s2.spwm.thd40.toFixed(2)}%, H5=${s2.spwm.harms40[5].toFixed(2)}%, H7=${s2.spwm.harms40[7].toFixed(2)}%) | ` +
    `SVPWM(I1=${s2.svpwm.i1.toFixed(2)}A, THD40=${s2.svpwm.thd40.toFixed(2)}%, H5=${s2.svpwm.harms40[5].toFixed(2)}%, H7=${s2.svpwm.harms40[7].toFixed(2)}%)`
  );

  // Check Kich ban 1 scales (~9 A) and SVPWM < SPWM
  assert(s1.spwm.i1 >= 8.0 && s1.spwm.i1 <= 9.6, `KB1 SPWM I1 out of ~9A band: ${s1.spwm.i1}`);
  assert(s1.svpwm.i1 >= 8.3 && s1.svpwm.i1 <= 9.6, `KB1 SVPWM I1 out of ~9A band: ${s1.svpwm.i1}`);
  assert(s1.svpwm.thd40 < s1.spwm.thd40, 'KB1: SVPWM THD40 must be < SPWM THD40');
  assert(s1.svpwm.thd40 >= 1.5 && s1.svpwm.thd40 <= 3.5, `KB1 SVPWM THD40 out of 1.5..3.5%: ${s1.svpwm.thd40}`);
  assert(s1.spwm.thd40 >= 1.5 && s1.spwm.thd40 <= 3.5, `KB1 SPWM THD40 out of 1.5..3.5%: ${s1.spwm.thd40}`);

  // Check Kich ban 2 scales (~12 A SVPWM, < 11.6 A SPWM) and harmonic explosion in SPWM
  assert(s2.svpwm.i1 >= 11.7 && s2.svpwm.i1 <= 12.4, `KB2 SVPWM I1 out of ~12A band: ${s2.svpwm.i1}`);
  assert(s2.spwm.i1 < 11.6, `KB2 SPWM I1 must drop < 11.6A under saturation: ${s2.spwm.i1}`);
  assert(s2.svpwm.thd40 >= 1.4 && s2.svpwm.thd40 <= 2.6, `KB2 SVPWM THD40 out of 1.4..2.6%: ${s2.svpwm.thd40}`);
  assert(s2.spwm.thd40 >= 7.5 && s2.spwm.thd40 <= 10.5, `KB2 SPWM THD40 out of 7.5..10.5%: ${s2.spwm.thd40}`);
  assert(s2.spwm.harms40[5] > 5.0, `KB2 SPWM H5 must exceed 5%: ${s2.spwm.harms40[5]}`);
  console.log('[PASS] Test 3 (Switching + FFT): Both scenarios match Hinh 4.2a/b scale and harmonic superiority.');
}

// ---------------------------------------------------------------------------
// TEST 4: FOC vong kin (Kich ban 3 — 3850 v/p, nhay tai 2 -> 8 N.m tai 0.25 s)
// ---------------------------------------------------------------------------
{
  const foc = C.runClosedLoopFOC({ rpmRef: 3850, TL1: 2.0, TL2: 8.0, tStep: 0.25, tEnd: 0.50 });
  console.log(
    `[INFO] Test 4 FOC (3850 RPM): ` +
    `SVPWM(minPost=${foc.svpwm.minPostRpm.toFixed(1)}, droopMax=${foc.svpwm.maxTransientDroopRpm.toFixed(1)}, rec5=${foc.svpwm.recovery5RpmMs.toFixed(1)}ms, end=${foc.svpwm.endRpm.toFixed(1)}, pct=${foc.svpwm.droopPct.toFixed(2)}%) | ` +
    `SPWM(minPost=${foc.spwm.minPostRpm.toFixed(1)}, rec5=${foc.spwm.recovery5RpmMs}, end=${foc.spwm.endRpm.toFixed(1)}, pct=${foc.spwm.droopPct.toFixed(2)}%)`
  );
  assert(Math.abs(foc.svpwm.endRpm - 3850) < 5.0, 'SVPWM must recover to 3850 RPM');
  assert(Number.isFinite(foc.svpwm.recovery5RpmMs) && foc.svpwm.recovery5RpmMs <= 30.0, 'SVPWM rec5 must settle ~21-22 ms');
  assert(foc.spwm.endRpm < 3600 && foc.spwm.droopPct < -6.5, 'SPWM must droop ~-7.1% permanently');
  assert(Number.isNaN(foc.spwm.recovery5RpmMs), 'SPWM must never recover within 5 RPM');
  console.log('[PASS] Test 4 (FOC Closed-Loop): SVPWM recovers (~59 v/p dip, ~21-22 ms), SPWM saturates (-7.05%).');
}

// ---------------------------------------------------------------------------
// TEST 5: Ton hao & Nhiet do tiep giap (Muc 4.4 & Phu luc B.2)
// ---------------------------------------------------------------------------
{
  const l20 = C.computeLossesAtFsw(20, 2000, 311);
  const l50 = C.computeLossesAtFsw(50, 2000, 311);

  console.log(
    `[INFO] Test 5 @ 20 kHz: ` +
    `IG_SP=${l20.igSp.P_tot.toFixed(2)}W (${l20.igSp.eff.toFixed(2)}%, Tj=${l20.igSp.Tj.toFixed(1)}C) | ` +
    `IG_SV=${l20.igSv.P_tot.toFixed(2)}W (${l20.igSv.eff.toFixed(2)}%, Tj=${l20.igSv.Tj.toFixed(1)}C) | ` +
    `SiC=${l20.scSv.P_tot.toFixed(2)}W (${l20.scSv.eff.toFixed(2)}%, Rds=${l20.scSv.Rds_mOhm.toFixed(1)}mOhm, Tj=${l20.scSv.Tj.toFixed(1)}C)`
  );
  console.log(
    `[INFO] Test 5 @ 50 kHz: ` +
    `IG_SP=${l50.igSp.P_tot.toFixed(2)}W (${l50.igSp.eff.toFixed(2)}%, Tj=${l50.igSp.Tj.toFixed(1)}C) | ` +
    `IG_SV=${l50.igSv.P_tot.toFixed(2)}W (${l50.igSv.eff.toFixed(2)}%, Tj=${l50.igSv.Tj.toFixed(1)}C) | ` +
    `SiC=${l50.scSv.P_tot.toFixed(2)}W (${l50.scSv.eff.toFixed(2)}%, Rds=${l50.scSv.Rds_mOhm.toFixed(1)}mOhm, Tj=${l50.scSv.Tj.toFixed(1)}C)`
  );

  approx(l20.scSv.P_tot, 11.8, 0.25, 'SiC 20kHz P_tot');
  approx(l20.scSv.eff, 99.41, 0.05, 'SiC 20kHz eff');
  approx(l20.scSv.Rds_mOhm, 71.3, 0.3, 'SiC 20kHz Rds');
  approx(l20.scSv.Tj, 56.5, 0.2, 'SiC 20kHz Tj');

  approx(l50.scSv.P_tot, 19.2, 0.3, 'SiC 50kHz P_tot');
  approx(l50.scSv.eff, 99.05, 0.05, 'SiC 50kHz eff');
  approx(l50.scSv.Tj, 66.9, 0.25, 'SiC 50kHz Tj');

  assert(l50.igSp.Tj > 125.0 && l50.igSv.Tj > 125.0, 'Both Si-IGBT modes must exceed 125C safe limit at 50 kHz');
  assert(l50.scSv.Tj < 125.0, 'SiC-MOSFET must remain well below 125C at 50 kHz');
  console.log('[PASS] Test 5 (Losses & Thermal Rth_jc=1.00): All 20 kHz & 50 kHz benchmarks verified.');
}

console.log('=== ALL 5 REPORT BENCHMARK SUITES PASSED ===');
