/* svm.js — a small, self-contained SVM toolkit for the interactive lecture demos.
 *
 *  - SMO solver for the generic SVM dual QP (port of LIBSVM's Solver, second-order
 *    working-set selection, no shrinking):
 *        min_a  1/2 a'Qa + p'a   s.t.  y'a = 0,  0 <= a_i <= C_i,   y_i in {+1,-1}
 *  - fitSVC / fitSVR built on top of it (linear, polynomial and RBF kernels)
 *  - seeded random data sets used in the slides (sine, moons, blobs, circles)
 *
 *  Exposes the global object `SVM`.
 */
(function (global) {
  "use strict";

  // ------------------------------------------------------------------ RNG
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    function uniform() {                      // mulberry32
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    let spare = null;
    function normal() {                       // Box–Muller
      if (spare !== null) { const v = spare; spare = null; return v; }
      let u = 0, v = 0;
      while (u === 0) u = uniform();
      v = uniform();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    }
    return { uniform, normal };
  }

  // ------------------------------------------------------------------ kernels
  function dot(a, b) { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; }
  function sqdist(a, b) { let s = 0; for (let k = 0; k < a.length; k++) { const d = a[k] - b[k]; s += d * d; } return s; }

  function makeKernel(opt) {
    const o = Object.assign({ type: "rbf", gamma: 1, degree: 3, coef0: 1 }, opt || {});
    if (o.type === "linear") return (a, b) => dot(a, b);
    if (o.type === "poly") return (a, b) => Math.pow(o.gamma * dot(a, b) + o.coef0, o.degree);
    return (a, b) => Math.exp(-o.gamma * sqdist(a, b));
  }

  // ------------------------------------------------------------------ SMO solver
  const TAU = 1e-12;

  function solve(Q, QD, p, y, Cvec, opts) {
    const l = p.length;
    const eps = (opts && opts.eps) || 1e-3;
    const maxIter = (opts && opts.maxIter) || Math.max(200000, 200 * l);
    const alpha = new Float64Array(l);
    const G = Float64Array.from(p);           // gradient Q a + p at a = 0
    const isUpper = (i) => alpha[i] >= Cvec[i];
    const isLower = (i) => alpha[i] <= 0;
    let iter = 0;

    while (iter < maxIter) {
      // ---- working set selection (WSS 2, Fan, Chen & Lin 2005)
      let Gmax = -Infinity, iSel = -1;
      for (let t = 0; t < l; t++) {
        if (y[t] === 1) { if (!isUpper(t) && -G[t] >= Gmax) { Gmax = -G[t]; iSel = t; } }
        else { if (!isLower(t) && G[t] >= Gmax) { Gmax = G[t]; iSel = t; } }
      }
      if (iSel < 0) break;
      const i = iSel, Qi = Q[i];
      let Gmax2 = -Infinity, jSel = -1, objMin = Infinity;
      for (let j = 0; j < l; j++) {
        if (y[j] === 1) {
          if (!isLower(j)) {
            const gd = Gmax + G[j];
            if (G[j] >= Gmax2) Gmax2 = G[j];
            if (gd > 0) {
              let qc = QD[i] + QD[j] - 2 * y[i] * Qi[j];
              const od = -(gd * gd) / (qc > 0 ? qc : TAU);
              if (od <= objMin) { jSel = j; objMin = od; }
            }
          }
        } else {
          if (!isUpper(j)) {
            const gd = Gmax - G[j];
            if (-G[j] >= Gmax2) Gmax2 = -G[j];
            if (gd > 0) {
              let qc = QD[i] + QD[j] + 2 * y[i] * Qi[j];
              const od = -(gd * gd) / (qc > 0 ? qc : TAU);
              if (od <= objMin) { jSel = j; objMin = od; }
            }
          }
        }
      }
      if (Gmax + Gmax2 < eps || jSel < 0) break;
      const j = jSel, Qj = Q[j];
      iter++;

      // ---- two-variable update (closed form, clipped to the box)
      const Ci = Cvec[i], Cj = Cvec[j];
      const oldAi = alpha[i], oldAj = alpha[j];
      if (y[i] !== y[j]) {
        let qc = QD[i] + QD[j] + 2 * Qi[j]; if (qc <= 0) qc = TAU;
        const delta = (-G[i] - G[j]) / qc;
        const diff = alpha[i] - alpha[j];
        alpha[i] += delta; alpha[j] += delta;
        if (diff > 0) { if (alpha[j] < 0) { alpha[j] = 0; alpha[i] = diff; } }
        else { if (alpha[i] < 0) { alpha[i] = 0; alpha[j] = -diff; } }
        if (diff > Ci - Cj) { if (alpha[i] > Ci) { alpha[i] = Ci; alpha[j] = Ci - diff; } }
        else { if (alpha[j] > Cj) { alpha[j] = Cj; alpha[i] = Cj + diff; } }
      } else {
        let qc = QD[i] + QD[j] - 2 * Qi[j]; if (qc <= 0) qc = TAU;
        const delta = (G[i] - G[j]) / qc;
        const sum = alpha[i] + alpha[j];
        alpha[i] -= delta; alpha[j] += delta;
        if (sum > Ci) { if (alpha[i] > Ci) { alpha[i] = Ci; alpha[j] = sum - Ci; } }
        else { if (alpha[j] < 0) { alpha[j] = 0; alpha[i] = sum; } }
        if (sum > Cj) { if (alpha[j] > Cj) { alpha[j] = Cj; alpha[i] = sum - Cj; } }
        else { if (alpha[i] < 0) { alpha[i] = 0; alpha[j] = sum; } }
      }
      const dAi = alpha[i] - oldAi, dAj = alpha[j] - oldAj;
      for (let k = 0; k < l; k++) G[k] += Qi[k] * dAi + Qj[k] * dAj;
    }

    // ---- bias (rho), averaged over free variables
    let ub = Infinity, lb = -Infinity, sumFree = 0, nFree = 0;
    for (let i = 0; i < l; i++) {
      const yG = y[i] * G[i];
      if (isUpper(i)) { if (y[i] === -1) ub = Math.min(ub, yG); else lb = Math.max(lb, yG); }
      else if (isLower(i)) { if (y[i] === 1) ub = Math.min(ub, yG); else lb = Math.max(lb, yG); }
      else { nFree++; sumFree += yG; }
    }
    const rho = nFree > 0 ? sumFree / nFree : (ub + lb) / 2;
    return { alpha, rho, iter };
  }

  function gram(X, kern) {
    const n = X.length, K = [];
    for (let i = 0; i < n; i++) K.push(new Float64Array(n));
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { const v = kern(X[i], X[j]); K[i][j] = v; K[j][i] = v; }
    return K;
  }

  // ------------------------------------------------------------------ SVC
  /** X: array of points (arrays), y: +1/-1. opts: {C, kernel:{type,gamma,degree,coef0}} */
  function fitSVC(X, y, opts) {
    const C = opts.C, kopt = opts.kernel || { type: "linear" }, kern = makeKernel(kopt);
    const n = X.length, K = gram(X, kern);
    const Q = [], QD = new Float64Array(n), p = new Float64Array(n).fill(-1), Cv = new Float64Array(n).fill(C);
    for (let i = 0; i < n; i++) {
      const row = new Float64Array(n);
      for (let j = 0; j < n; j++) row[j] = y[i] * y[j] * K[i][j];
      Q.push(row); QD[i] = row[i];
    }
    const sol = solve(Q, QD, p, Int8Array.from(y), Cv, opts);
    const alpha = sol.alpha, b = -sol.rho;
    const sv = [];
    for (let i = 0; i < n; i++) if (alpha[i] > 1e-8) sv.push(i);
    const coef = sv.map((i) => alpha[i] * y[i]);
    const svX = sv.map((i) => X[i]);
    function decision(x) { let s = b; for (let k = 0; k < svX.length; k++) s += coef[k] * kern(svX[k], x); return s; }
    let w = null;
    if (kopt.type === "linear") {
      w = new Array(X[0].length).fill(0);
      sv.forEach((i, k) => { for (let d = 0; d < w.length; d++) w[d] += coef[k] * X[i][d]; });
    }
    // training-set decision values, cheap from the Gram matrix
    const f = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = b; for (let k = 0; k < sv.length; k++) s += coef[k] * K[sv[k]][i]; f[i] = s; }
    return { alpha, b, sv, coef, decision, w, f, C, iter: sol.iter, kernel: kopt };
  }

  // ------------------------------------------------------------------ SVR
  /** X: array of points, y: real targets. opts: {C, epsilon, kernel} */
  function fitSVR(X, y, opts) {
    const C = opts.C, eps = opts.epsilon, kopt = opts.kernel || { type: "rbf", gamma: 1 }, kern = makeKernel(kopt);
    const n = X.length, K = gram(X, kern), l = 2 * n;
    const Q = [], QD = new Float64Array(l), p = new Float64Array(l), yy = new Int8Array(l), Cv = new Float64Array(l).fill(C);
    for (let i = 0; i < n; i++) { yy[i] = 1; yy[i + n] = -1; p[i] = eps - y[i]; p[i + n] = eps + y[i]; }
    for (let i = 0; i < l; i++) {
      const row = new Float64Array(l), ii = i % n;
      for (let j = 0; j < l; j++) row[j] = yy[i] * yy[j] * K[ii][j % n];
      Q.push(row); QD[i] = row[i];
    }
    const sol = solve(Q, QD, p, yy, Cv, opts);
    const a = sol.alpha.subarray(0, n), as = sol.alpha.subarray(n, l);
    const beta = new Float64Array(n);
    for (let i = 0; i < n; i++) beta[i] = a[i] - as[i];
    const b = -sol.rho;
    const sv = [];
    for (let i = 0; i < n; i++) if (Math.abs(beta[i]) > 1e-8) sv.push(i);
    const svX = sv.map((i) => X[i]), coef = sv.map((i) => beta[i]);
    function predict(x) { let s = b; for (let k = 0; k < svX.length; k++) s += coef[k] * kern(svX[k], x); return s; }
    const f = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = b; for (let k = 0; k < sv.length; k++) s += coef[k] * K[sv[k]][i]; f[i] = s; }
    let w = null;
    if (kopt.type === "linear") {
      w = new Array(X[0].length).fill(0);
      sv.forEach((i, k) => { for (let d = 0; d < w.length; d++) w[d] += coef[k] * X[i][d]; });
    }
    return { alpha: Float64Array.from(a), alphaStar: Float64Array.from(as), beta, b, sv, predict, f, w, C, epsilon: eps, iter: sol.iter };
  }

  // ------------------------------------------------------------------ helpers
  function leastSquares1D(xs, ys) {
    const n = xs.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return { slope, intercept: (sy - slope * sx) / n };
  }

  function accuracy(model, X, y) {
    let ok = 0;
    for (let i = 0; i < X.length; i++) if ((model.decision(X[i]) >= 0 ? 1 : -1) === y[i]) ok++;
    return X.length ? ok / X.length : 0;
  }

  // ------------------------------------------------------------------ data sets
  /** noisy sine on [0,5] (as in the slides), optional outliers on every 5th point */
  function sinData(n, noise, outliers, seed) {
    const r = rng(seed);
    const xs = []; for (let i = 0; i < n; i++) xs.push(5 * r.uniform());
    xs.sort((a, b) => a - b);
    const ys = xs.map((x) => Math.sin(x) + noise * r.normal());
    if (outliers) for (let i = 0; i < n; i += 5) ys[i] += 1.2 * (0.5 - r.uniform());
    return { X: xs.map((x) => [x]), y: ys };
  }

  function moons(n, noise, seed) {
    const r = rng(seed), X = [], y = [];
    const nA = Math.floor(n / 2), nB = n - nA;
    for (let i = 0; i < nA; i++) { const t = Math.PI * i / (nA - 1); X.push([Math.cos(t) + noise * r.normal(), Math.sin(t) + noise * r.normal()]); y.push(-1); }
    for (let i = 0; i < nB; i++) { const t = Math.PI * i / (nB - 1); X.push([1 - Math.cos(t) + noise * r.normal(), 0.5 - Math.sin(t) + noise * r.normal()]); y.push(1); }
    return { X, y };
  }

  function blobs(nPerClass, cPos, cNeg, std, seed) {
    const r = rng(seed), X = [], y = [];
    for (let i = 0; i < nPerClass; i++) { X.push([cPos[0] + std * r.normal(), cPos[1] + std * r.normal()]); y.push(1); }
    for (let i = 0; i < nPerClass; i++) { X.push([cNeg[0] + std * r.normal(), cNeg[1] + std * r.normal()]); y.push(-1); }
    return { X, y };
  }

  function split(data, testFrac, seed) {
    const r = rng(seed), idx = data.X.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r.uniform() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const nTest = Math.round(testFrac * idx.length);
    const te = idx.slice(0, nTest), tr = idx.slice(nTest);
    return {
      train: { X: tr.map((i) => data.X[i]), y: tr.map((i) => data.y[i]) },
      test: { X: te.map((i) => data.X[i]), y: te.map((i) => data.y[i]) },
    };
  }

  global.SVM = { rng, makeKernel, solve, fitSVC, fitSVR, leastSquares1D, accuracy, sinData, moons, blobs, split };
})(typeof window !== "undefined" ? window : globalThis);
