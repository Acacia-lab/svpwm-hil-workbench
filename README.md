# PMSM-FOC / 2-Level VSI Modulation & Thermal HIL Workbench

Browser-based power electronics simulation workbench synchronized with the Master's thesis parameters (`Bảng 2.1–2.3`, `Bảng 3.1`, `Mục 3.2`, `Chương 4`, `Phụ lục B`).

## Workspaces

1. **01 · Space Vector & 7-Segment:** Interactive `(v_α, v_β)` hexagon locus, non-trigonometric sector classifier (`N = A + 2B + 4C`), symmetric 7-segment gate timing analyzer (`S_a, S_b, S_c`, `v_ab`), and cycle-averaged voltage reconstruction check.
2. **02 · Carrier & Zero-Sequence:** Side-by-side comparison of `SPWM`, `SVPWM` (min-max), `THIPWM` (`1/6 sin 3θ`), and `DPWM1` (60° discontinuous bus clamping) with pole saturation detection, `α–β` locus, and `v_ab` line-to-line verification.
3. **03 · Switching Current & FFT:** Real-time 1 MHz switching-level 3-phase VSI + dead-time polarity solver coupled with a 2048-point Cooley-Tukey Radix-2 FFT (`H2–H40`), current ripple zoom (`2 ms`), and harmonic distortion matrix (`THD_i`, `I_ripple,rms`, `H5..H13`).
4. **04 · Closed-Loop FOC & Thermal:** Coupled `d–q` PMSM ODE integration with pole-zero cancellation tuning (`K_p,dq`, `K_i,dq`, anti-windup) under step load (`2 -> 8 N.m`), plus `5–50 kHz` inverter loss and junction temperature sweep (`IKW25N120H3` Si-IGBT vs. `C3M0065090D` SiC-MOSFET).

## Local Run & Verification

```bash
python -m http.server 8765
# Open http://localhost:8765
```

Numerical core check:

```bash
node -e "const c=require('./sim-core.js'); console.log(c.runClosedLoopFOC({rpmRef:3850}).spwm.droopPct.toFixed(2));"
```

## GitHub Pages Deployment

Push `main` to GitHub and enable **Settings -> Pages -> Deploy from a branch (`main` / `(root)`)**.
