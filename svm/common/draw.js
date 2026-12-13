/* draw.js — SVM-specific drawing helpers shared by the demos. Global `Draw`. */
(function (global) {
  "use strict";
  const css = (n) => Theme.css(n);

  const Draw = {
    css,

    /** SVR model, epsilon tube, data points (support vectors filled red) */
    svr(plot, m, X, y, eps, opt) {
      const o = Object.assign({ points: true, highlight: -1, tubeEdges: true }, opt || {});
      const N = 320, xs = [], f = [], lo = [], hi = [];
      for (let i = 0; i <= N; i++) {
        const x = plot.xlim[0] + (plot.xlim[1] - plot.xlim[0]) * i / N;
        const v = m.predict([x]); xs.push(x); f.push(v); lo.push(v - eps); hi.push(v + eps);
      }
      if (eps > 0) plot.band(xs, lo, hi, css("--c-tube"), 0.7);
      if (o.tubeEdges && eps > 0) {
        plot.line(xs.map((x, i) => [x, hi[i]]), { color: css("--c-model"), width: 1, dash: [5, 4], opacity: 0.8 });
        plot.line(xs.map((x, i) => [x, lo[i]]), { color: css("--c-model"), width: 1, dash: [5, 4], opacity: 0.8 });
      }
      plot.line(xs.map((x, i) => [x, f[i]]), { color: css("--c-model"), width: 2.4 });
      if (o.points) Draw.svrPoints(plot, m, X, y, o.highlight);
    },

    svrPoints(plot, m, X, y, highlight) {
      const isSV = new Set(m.sv);
      X.forEach((p, i) => {
        if (isSV.has(i)) plot.marker(p[0], y[i], { fill: css("--c-model"), stroke: css("--plot-bg"), strokeWidth: 1.2, size: 4.6 });
        else plot.marker(p[0], y[i], { fill: null, stroke: css("--c-pos"), strokeWidth: 1.5, size: 4.4 });
      });
      if (highlight >= 0 && highlight < X.length) plot.marker(X[highlight][0], y[highlight], { fill: null, stroke: css("--focus"), strokeWidth: 2.2, size: 9 });
    },

    /** SVC decision regions + boundary (f=0) and margins (f=±1) */
    regions(plot, m, opt) {
      const o = Object.assign({ margins: true, res: 4 }, opt || {});
      const pos = Theme.rgb("--c-region-pos"), neg = Theme.rgb("--c-region-neg");
      const F = plot.field((x, y) => m.decision([x, y]), (v) => (v >= 0 ? pos : neg), o.res);
      if (o.margins) {
        plot.contour(F, 1, { color: css("--c-ink"), width: 1.2, dash: [6, 5], opacity: 0.85 });
        plot.contour(F, -1, { color: css("--c-ink"), width: 1.2, dash: [6, 5], opacity: 0.85 });
      }
      plot.contour(F, 0, { color: css("--c-ink"), width: 2.4 });
      return F;
    },

    /** class markers: +1 circles (blue), -1 squares (red); opt.hollow for test points */
    classes(plot, X, y, opt) {
      const o = Object.assign({ size: 4.6, hollow: false }, opt || {});
      X.forEach((p, i) => {
        const pos = y[i] === 1;
        const col = css(pos ? "--c-pos" : "--c-neg");
        if (o.hollow) plot.marker(p[0], p[1], { shape: pos ? "circle" : "square", fill: null, stroke: col, strokeWidth: 1.4, size: o.size });
        else plot.marker(p[0], p[1], { shape: pos ? "circle" : "square", fill: col, stroke: css("--plot-bg"), strokeWidth: 1.2, size: o.size });
      });
    },

    rings(plot, X, idx, opt) {
      const o = Object.assign({ color: css("--c-ink"), size: 8.5, width: 1.4 }, opt || {});
      idx.forEach((i) => plot.marker(X[i][0], X[i][1], { fill: null, stroke: o.color, strokeWidth: o.width, size: o.size }));
    },

    /** short sklearn-style label for a kernel */
    kernelLabel(k) {
      if (k.type === "linear") return "linear";
      if (k.type === "poly") return "polynomial, p = " + k.degree;
      return "RBF, γ = " + UI.fmt(k.gamma);
    },
  };

  global.Draw = Draw;
})(window);
