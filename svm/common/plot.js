/* plot.js — a small 2-D plotting layer on top of three.js (WebGL).
 *
 * Everything is drawn in screen pixels with an orthographic camera; data
 * coordinates are mapped by Plot2D.X / Plot2D.Y. Thick lines, markers, arrows,
 * filled bands and colour fields (decision regions) are three.js meshes;
 * tick labels and annotations live in an HTML overlay so they stay crisp.
 *
 * Exposes the global class `Plot2D` and the helper `Theme`.
 */
(function (global) {
  "use strict";
  const THREE = global.THREE;

  // ------------------------------------------------------------- theme tokens
  const Theme = {
    css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); },
    color(name) { return new THREE.Color(Theme.css(name) || "#888"); },
    rgb(name) { const c = Theme.color(name); return [c.r * 255, c.g * 255, c.b * 255]; },
    onChange(cb) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", cb); else mq.addListener(cb);
      new MutationObserver(cb).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    },
  };

  // ------------------------------------------------------------- tick helper
  function niceTicks(lo, hi, target) {
    const span = hi - lo; if (!(span > 0)) return [lo];
    const raw = span / Math.max(2, target), mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
    const out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9 * step; v += step) out.push(Math.abs(v) < 1e-12 ? 0 : v);
    return out;
  }
  function fmtTick(v) {
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-3 || a >= 1e4)) return v.toExponential(0).replace("+", "");
    return String(+v.toFixed(3)).replace("-", "−");
  }

  const geoCache = new Map();
  function cachedGeo(key, make) { if (!geoCache.has(key)) geoCache.set(key, make()); return geoCache.get(key); }

  // ------------------------------------------------------------- Plot2D
  class Plot2D {
    /**
     * opts: xlim, ylim, xlabel, ylabel (HTML), aspect (h/w), equal (bool),
     *       maxHeight, pad {l,r,t,b}, xticks/yticks (arrays or functions), noAxes
     */
    constructor(el, opts) {
      this.el = el;
      this.o = Object.assign({ aspect: 0.6, maxHeight: 560, minHeight: 220, equal: false, pad: { l: 50, r: 14, t: 14, b: 42 } }, opts || {});
      this.xlim0 = this.o.xlim.slice(); this.ylim0 = this.o.ylim.slice();
      el.classList.add("plot2d");
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.autoClear = false;
      this.canvas = this.renderer.domElement;
      this.canvas.style.touchAction = "none";
      el.appendChild(this.canvas);
      this.overlay = document.createElement("div");
      this.overlay.className = "plot-overlay";
      el.appendChild(this.overlay);
      this.scene = new THREE.Scene();       // data layer (scissored to plot area)
      this.front = new THREE.Scene();       // frame, ticks (not scissored)
      this.camera = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
      this._order = 0;
      this.onResize = null;
      this.resize();
      if (global.ResizeObserver) {
        let last = 0;
        new ResizeObserver(() => {
          const w = el.clientWidth; if (Math.abs(w - last) < 1) return; last = w;
          this.resize(); if (this.onResize) this.onResize();
        }).observe(el);
      }
    }

    resize() {
      const W = Math.max(200, this.el.clientWidth);
      const H = Math.round(Math.min(this.o.maxHeight, Math.max(this.o.minHeight, W * this.o.aspect)));
      this.W = W; this.H = H;
      this.renderer.setSize(W, H);
      this.camera.right = W; this.camera.top = H; this.camera.updateProjectionMatrix();
      const p = this.o.pad;
      this.rect = { x0: p.l, y0: p.b, w: W - p.l - p.r, h: H - p.t - p.b };
      this.xlim = this.xlim0.slice(); this.ylim = this.ylim0.slice();
      if (this.o.equal) {   // same scale on both axes: widen the shorter range
        const sx = this.rect.w / (this.xlim[1] - this.xlim[0]), sy = this.rect.h / (this.ylim[1] - this.ylim[0]);
        if (sx > sy) { const c = (this.xlim[0] + this.xlim[1]) / 2, half = this.rect.w / sy / 2; this.xlim = [c - half, c + half]; }
        else { const c = (this.ylim[0] + this.ylim[1]) / 2, half = this.rect.h / sx / 2; this.ylim = [c - half, c + half]; }
      }
    }

    setLimits(xlim, ylim) { if (xlim) this.xlim0 = xlim.slice(); if (ylim) this.ylim0 = ylim.slice(); this.resize(); }

    X(x) { return this.rect.x0 + (x - this.xlim[0]) / (this.xlim[1] - this.xlim[0]) * this.rect.w; }
    Y(y) { return this.rect.y0 + (y - this.ylim[0]) / (this.ylim[1] - this.ylim[0]) * this.rect.h; }
    invX(px) { return this.xlim[0] + (px - this.rect.x0) / this.rect.w * (this.xlim[1] - this.xlim[0]); }
    invY(py) { return this.ylim[0] + (py - this.rect.y0) / this.rect.h * (this.ylim[1] - this.ylim[0]); }
    pxPerUnit() { return this.rect.w / (this.xlim[1] - this.xlim[0]); }

    /** pointer event -> {x, y, px, py} in data and pixel coordinates */
    eventPos(ev) {
      const r = this.canvas.getBoundingClientRect();
      const px = ev.clientX - r.left, py = this.H - (ev.clientY - r.top);
      return { x: this.invX(px), y: this.invY(py), px, py, inside: px >= this.rect.x0 && px <= this.rect.x0 + this.rect.w && py >= this.rect.y0 && py <= this.rect.y0 + this.rect.h };
    }

    // ---------------------------------------------------------- frame
    begin() {
      for (const s of [this.scene, this.front]) {
        for (let i = s.children.length - 1; i >= 0; i--) {
          const m = s.children[i]; s.remove(m);
          if (m.userData.ownGeo && m.geometry) m.geometry.dispose();
          if (m.material) { if (m.material.map) m.material.map.dispose(); m.material.dispose(); }
        }
      }
      this.overlay.innerHTML = "";
      this._order = 0;
      this.renderer.setClearColor(Theme.color("--plot-bg"), 1);
      if (!this.o.noAxes) this._axes();
      return this;
    }

    end() {
      const r = this.renderer, R = this.rect;
      r.setScissorTest(false); r.clear();
      r.setScissor(R.x0, R.y0, R.w, R.h); r.setScissorTest(true);
      r.render(this.scene, this.camera);
      r.setScissorTest(false);
      r.render(this.front, this.camera);
    }

    _axes() {
      const R = this.rect, grid = Theme.css("--plot-grid"), axis = Theme.css("--plot-axis");
      const xt = typeof this.o.xticks === "function" ? this.o.xticks(this.xlim) : (this.o.xticks || niceTicks(this.xlim[0], this.xlim[1], Math.max(3, Math.round(R.w / 90))));
      const yt = typeof this.o.yticks === "function" ? this.o.yticks(this.ylim) : (this.o.yticks || niceTicks(this.ylim[0], this.ylim[1], Math.max(3, Math.round(R.h / 60))));
      const segs = [];
      xt.forEach((t) => { const v = (typeof t === "object") ? t.v : t; const px = this.X(v); if (px < R.x0 - 0.5 || px > R.x0 + R.w + 0.5) return; segs.push([px, R.y0, px, R.y0 + R.h]); });
      yt.forEach((t) => { const v = (typeof t === "object") ? t.v : t; const py = this.Y(v); if (py < R.y0 - 0.5 || py > R.y0 + R.h + 0.5) return; segs.push([R.x0, py, R.x0 + R.w, py]); });
      this._segments(segs, grid, 1, this.scene);
      // frame
      const fr = [[R.x0, R.y0, R.x0 + R.w, R.y0], [R.x0, R.y0 + R.h, R.x0 + R.w, R.y0 + R.h], [R.x0, R.y0, R.x0, R.y0 + R.h], [R.x0 + R.w, R.y0, R.x0 + R.w, R.y0 + R.h]];
      this._segments(fr, axis, 1, this.front);
      if (this.o.hideTicks) return;
      xt.forEach((t) => {
        const v = (typeof t === "object") ? t.v : t, lab = (typeof t === "object") ? t.label : fmtTick(v), px = this.X(v);
        if (px < R.x0 - 0.5 || px > R.x0 + R.w + 0.5) return;
        this._label(px, R.y0 - 6, lab, "tick", "t");
      });
      yt.forEach((t) => {
        const v = (typeof t === "object") ? t.v : t, lab = (typeof t === "object") ? t.label : fmtTick(v), py = this.Y(v);
        if (py < R.y0 - 0.5 || py > R.y0 + R.h + 0.5) return;
        this._label(R.x0 - 6, py, lab, "tick", "r");
      });
      if (this.o.xlabel) this._label(R.x0 + R.w / 2, 4, this.o.xlabel, "axlabel", "b");
      if (this.o.ylabel) this._label(13, R.y0 + R.h / 2, this.o.ylabel, "axlabel ylab", "c");
    }

    _label(px, py, html, cls, anchor) {
      const s = document.createElement("span");
      s.className = "plot-label " + (cls || "");
      s.innerHTML = html;
      s.style.left = px + "px"; s.style.top = (this.H - py) + "px";
      const tf = { c: "-50%,-50%", t: "-50%,0", b: "-50%,-100%", l: "0,-50%", r: "-100%,-50%", tl: "0,0", tr: "-100%,0", bl: "0,-100%", br: "-100%,-100%" }[anchor || "c"];
      s.style.transform = "translate(" + tf + ")" + (cls && cls.indexOf("ylab") >= 0 ? " rotate(-90deg)" : "");
      this.overlay.appendChild(s);
      return s;
    }

    // ---------------------------------------------------------- primitives
    _mat(color, opacity) {
      return new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: opacity == null ? 1 : opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    }
    _add(mesh, scene, ownGeo) { mesh.renderOrder = this._order++; mesh.userData.ownGeo = !!ownGeo; (scene || this.scene).add(mesh); return mesh; }

    _tri(positions, color, opacity, scene) {
      if (!positions.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      return this._add(new THREE.Mesh(g, this._mat(color, opacity)), scene, true);
    }

    /** list of pixel segments [x0,y0,x1,y1] drawn as quads of width w */
    _segments(segs, color, w, scene, opacity) {
      const pos = [], h = w / 2;
      for (const [x0, y0, x1, y1] of segs) {
        const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy); if (L < 1e-9) continue;
        const nx = -dy / L * h, ny = dx / L * h;
        pos.push(x0 + nx, y0 + ny, 0, x1 + nx, y1 + ny, 0, x1 - nx, y1 - ny, 0, x0 + nx, y0 + ny, 0, x1 - nx, y1 - ny, 0, x0 - nx, y0 - ny, 0);
      }
      return this._tri(pos, color, opacity, scene);
    }

    /** polyline in data coords. style: {color, width, dash:[on,off] (px), opacity} */
    line(pts, style) {
      const s = Object.assign({ color: "#000", width: 2, opacity: 1 }, style || {});
      const P = pts.map(([x, y]) => [this.X(x), this.Y(y)]);
      const segs = [];
      if (!s.dash) {
        for (let i = 0; i + 1 < P.length; i++) segs.push([P[i][0], P[i][1], P[i + 1][0], P[i + 1][1]]);
      } else {
        const [on, off] = s.dash, period = on + off; let acc = 0;
        for (let i = 0; i + 1 < P.length; i++) {
          let [x0, y0] = P[i]; const [x1, y1] = P[i + 1];
          let L = Math.hypot(x1 - x0, y1 - y0); const ux = (x1 - x0) / (L || 1), uy = (y1 - y0) / (L || 1);
          while (L > 1e-9) {
            const ph = acc % period, inOn = ph < on, rem = inOn ? on - ph : period - ph, step = Math.min(rem, L);
            if (inOn) segs.push([x0, y0, x0 + ux * step, y0 + uy * step]);
            x0 += ux * step; y0 += uy * step; L -= step; acc += step;
          }
        }
      }
      this._segments(segs, s.color, s.width, this.scene, s.opacity);
      if (!s.dash && s.width >= 2.5) {   // round joins for thick solid lines
        for (let i = 1; i + 1 < P.length; i++) this._disc(P[i][0], P[i][1], s.width / 2, s.color, s.opacity);
      }
    }

    /** function graph y=f(x) over the x-range */
    fn(f, style, n) {
      const N = n || 300, pts = [];
      for (let i = 0; i <= N; i++) { const x = this.xlim[0] + (this.xlim[1] - this.xlim[0]) * i / N; pts.push([x, f(x)]); }
      this.line(pts, style);
    }

    /** filled band between lo(x) and hi(x) given as arrays over xs (data coords) */
    band(xs, lo, hi, color, opacity) {
      const pos = [];
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = this.X(xs[i]), b = this.X(xs[i + 1]);
        const l0 = this.Y(lo[i]), l1 = this.Y(lo[i + 1]), h0 = this.Y(hi[i]), h1 = this.Y(hi[i + 1]);
        pos.push(a, l0, 0, b, l1, 0, b, h1, 0, a, l0, 0, b, h1, 0, a, h0, 0);
      }
      return this._tri(pos, color, opacity);
    }

    /** filled polygon (data coords), any simple polygon */
    polygon(pts, color, opacity) {
      const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(this.X(x), this.Y(y))));
      return this._add(new THREE.Mesh(new THREE.ShapeGeometry(shape), this._mat(color, opacity)), this.scene, true);
    }

    rectFill(x0, y0, x1, y1, color, opacity) { return this.polygon([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], color, opacity); }

    _disc(px, py, r, color, opacity, scene) {
      const g = cachedGeo("c" + r.toFixed(2), () => new THREE.CircleGeometry(r, Math.max(16, Math.round(r * 4))));
      const m = this._add(new THREE.Mesh(g, this._mat(color, opacity)), scene || this.scene, false);
      m.position.set(px, py, 0); return m;
    }

    /**
     * marker at data coords. style: {shape:'circle'|'square'|'diamond'|'triangle', size (radius px),
     *   fill (color or null for hollow), stroke, strokeWidth, opacity}
     */
    marker(x, y, style) {
      const s = Object.assign({ shape: "circle", size: 4.5, fill: "#000", stroke: null, strokeWidth: 1.2, opacity: 1 }, style || {});
      const px = this.X(x), py = this.Y(y);
      const sides = { circle: 0, square: 4, diamond: 4, triangle: 3 }[s.shape];
      const rot = { square: Math.PI / 4, diamond: 0, triangle: Math.PI / 2, circle: 0 }[s.shape];
      const scale = { square: Math.SQRT2 * 0.9, diamond: 1.3, triangle: 1.35, circle: 1 }[s.shape];
      const make = (r) => sides ? new THREE.CircleGeometry(r, sides, rot) : new THREE.CircleGeometry(r, Math.max(16, Math.round(r * 4)));
      const R = s.size * scale;
      if (s.stroke) {
        const outer = R + (s.fill ? s.strokeWidth * 0.5 : 0);
        if (s.fill) {
          const g = cachedGeo(s.shape + "o" + outer.toFixed(2), () => make(outer));
          this._add(new THREE.Mesh(g, this._mat(s.stroke, s.opacity)), this.scene).position.set(px, py, 0);
        } else {
          const inner = Math.max(0.1, outer - s.strokeWidth * (sides ? 1.3 : 1));
          const g = cachedGeo(s.shape + "r" + outer.toFixed(2) + "_" + inner.toFixed(2), () => sides ? new THREE.RingGeometry(inner, outer, sides, 1, rot) : new THREE.RingGeometry(inner, outer, Math.max(16, Math.round(outer * 4))));
          this._add(new THREE.Mesh(g, this._mat(s.stroke, s.opacity)), this.scene).position.set(px, py, 0);
          return;
        }
      }
      if (s.fill) {
        const r = s.stroke ? R - s.strokeWidth * 0.5 : R;
        const g = cachedGeo(s.shape + "f" + r.toFixed(2), () => make(r));
        this._add(new THREE.Mesh(g, this._mat(s.fill, s.opacity)), this.scene).position.set(px, py, 0);
      }
    }

    /** arrow from (x0,y0) to (x1,y1) in data coords; style {color,width,head,both} */
    arrow(x0, y0, x1, y1, style) {
      const s = Object.assign({ color: "#000", width: 1.6, head: 8, both: false, opacity: 1 }, style || {});
      const a = [this.X(x0), this.Y(y0)], b = [this.X(x1), this.Y(y1)];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1) return;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, hl = Math.min(s.head, L * 0.45), hw = hl * 0.55;
      const p0 = s.both ? [a[0] + ux * hl * 0.8, a[1] + uy * hl * 0.8] : a, p1 = [b[0] - ux * hl * 0.8, b[1] - uy * hl * 0.8];
      this._segments([[p0[0], p0[1], p1[0], p1[1]]], s.color, s.width, this.scene, s.opacity);
      const head = (tip, dx, dy) => [tip[0], tip[1], 0, tip[0] - dx * hl - dy * hw, tip[1] - dy * hl + dx * hw, 0, tip[0] - dx * hl + dy * hw, tip[1] - dy * hl - dx * hw, 0];
      const pos = head(b, ux, uy); if (s.both) pos.push(...head(a, -ux, -uy));
      this._tri(pos, s.color, s.opacity);
    }

    /** HTML annotation at data coords */
    text(x, y, html, opt) {
      const o = Object.assign({ anchor: "c", dx: 0, dy: 0, cls: "" }, opt || {});
      const el = this._label(this.X(x) + o.dx, this.Y(y) + o.dy, html, "note " + o.cls, o.anchor);
      if (o.color) el.style.color = o.color;
      return el;
    }

    /**
     * colour field over the plot area. valueFn(x,y) -> number, colorFn(v) -> [r,g,b,a] (0..255).
     * Returns {nx, ny, vals, xs, ys} for contouring.
     */
    field(valueFn, colorFn, res) {
      const nx = Math.max(40, Math.round(this.rect.w / (res || 4))), ny = Math.max(30, Math.round(this.rect.h / (res || 4)));
      const xs = [], ys = [], vals = new Float32Array(nx * ny), data = new Uint8Array(nx * ny * 4);
      for (let i = 0; i < nx; i++) xs.push(this.xlim[0] + (this.xlim[1] - this.xlim[0]) * i / (nx - 1));
      for (let j = 0; j < ny; j++) ys.push(this.ylim[0] + (this.ylim[1] - this.ylim[0]) * j / (ny - 1));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const v = valueFn(xs[i], ys[j]); vals[j * nx + i] = v;
        if (colorFn) { const c = colorFn(v); const k = 4 * (j * nx + i); data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2]; data[k + 3] = c[3] == null ? 255 : c[3]; }
      }
      if (colorFn) {
        const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat);
        tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
        const R = this.rect, dxp = R.w / (nx - 1), dyp = R.h / (ny - 1);
        const g = new THREE.PlaneGeometry(R.w + dxp, R.h + dyp);
        const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
        const mesh = this._add(new THREE.Mesh(g, m), this.scene, true);
        mesh.position.set(R.x0 + R.w / 2, R.y0 + R.h / 2, 0);
      }
      return { nx, ny, vals, xs, ys };
    }

    /** iso-line of a field returned by field(); style as in line() */
    contour(F, level, style) {
      const { nx, ny, vals, xs, ys } = F, V = (i, j) => vals[j * nx + i] - level;
      const pt = new Map(), adj = new Map();
      const edgePt = (key, xa, ya, va, xb, yb, vb) => {
        if (!pt.has(key)) { const t = va / (va - vb); pt.set(key, [xa + t * (xb - xa), ya + t * (yb - ya)]); }
        return key;
      };
      const link = (a, b) => { (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a); };
      for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
        const v00 = V(i, j), v10 = V(i + 1, j), v11 = V(i + 1, j + 1), v01 = V(i, j + 1);
        const e = [];
        if ((v00 > 0) !== (v10 > 0)) e.push(edgePt("h" + i + "_" + j, xs[i], ys[j], v00, xs[i + 1], ys[j], v10));
        if ((v10 > 0) !== (v11 > 0)) e.push(edgePt("v" + (i + 1) + "_" + j, xs[i + 1], ys[j], v10, xs[i + 1], ys[j + 1], v11));
        if ((v01 > 0) !== (v11 > 0)) e.push(edgePt("h" + i + "_" + (j + 1), xs[i], ys[j + 1], v01, xs[i + 1], ys[j + 1], v11));
        if ((v00 > 0) !== (v01 > 0)) e.push(edgePt("v" + i + "_" + j, xs[i], ys[j], v00, xs[i], ys[j + 1], v01));
        if (e.length === 2) link(e[0], e[1]);
        else if (e.length === 4) { link(e[0], e[1]); link(e[2], e[3]); }
      }
      // chain the segments into polylines so dashes run continuously
      const seen = new Set();
      const walk = (start) => {
        const chain = [start]; seen.add(start); let cur = start;
        for (;;) { const nb = (adj.get(cur) || []).find((k) => !seen.has(k)); if (!nb) break; seen.add(nb); chain.push(nb); cur = nb; }
        return chain;
      };
      const chains = [];
      for (const [k, nbs] of adj) if (!seen.has(k) && nbs.length === 1) chains.push(walk(k));
      for (const k of adj.keys()) if (!seen.has(k)) { const c = walk(k); c.push(c[0]); chains.push(c); }
      for (const c of chains) this.line(c.map((k) => pt.get(k)), style);
    }
  }

  global.Plot2D = Plot2D;
  global.Theme = Theme;
})(window);
