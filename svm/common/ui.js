/* ui.js — controls, legends and point dragging shared by all demos. Global `UI`. */
(function (global) {
  "use strict";

  function h(tag, attrs, html) {
    const el = document.createElement(tag);
    for (const k in attrs || {}) { if (attrs[k] != null) el.setAttribute(k, attrs[k]); }
    if (html != null) el.innerHTML = html;
    return el;
  }

  const fmtNum = (v) => {
    const a = Math.abs(v);
    if (a === 0) return "0";
    if (a >= 1000 || a < 0.01) return v.toExponential(1).replace("e+", "e").replace("-", "−");
    return String(+v.toPrecision(a < 1 ? 2 : 3));
  };

  const UI = {
    fmt: fmtNum,

    group(parent, title) {
      const g = h("div", { class: "group" });
      if (title) g.appendChild(h("p", { class: "panel-title" }, title));
      parent.appendChild(g);
      return g;
    },

    /** slider; with log:true min/max are the real values and the track is log10 */
    slider(parent, o) {
      const wrap = h("div", { class: "ctrl" });
      const row = h("div", { class: "row" });
      const lab = h("label", { for: o.id }, o.label);
      const out = h("output", { for: o.id });
      row.append(lab, out);
      const toT = (v) => o.log ? Math.log10(v) : v, fromT = (t) => o.log ? Math.pow(10, t) : t;
      const inp = h("input", {
        type: "range", id: o.id,
        min: toT(o.min), max: toT(o.max),
        step: o.step || (o.log ? 0.01 : (o.max - o.min) / 200),
        value: toT(o.value),
      });
      wrap.append(row, inp);
      if (o.hint) wrap.appendChild(h("span", { class: "hint" }, o.hint));
      parent.appendChild(wrap);
      const fmt = o.fmt || fmtNum;
      const get = () => fromT(parseFloat(inp.value));
      const show = () => { out.textContent = fmt(get()); };
      show();
      inp.addEventListener("input", () => { show(); if (o.onInput) o.onInput(get()); });
      return { el: inp, get, set(v) { inp.value = toT(v); show(); }, setLimits(min, max) { inp.min = toT(min); inp.max = toT(max); show(); } };
    },

    /** segmented control */
    seg(parent, o) {
      const wrap = h("div", { class: "ctrl" });
      if (o.label) wrap.appendChild(h("div", { class: "row" }, "<label>" + o.label + "</label>"));
      const box = h("div", { class: "seg", role: "group", "aria-label": o.aria || "" });
      let value = o.value;
      const btns = o.options.map((op) => {
        const b = h("button", { type: "button", "aria-pressed": String(op.value === value), id: o.id ? o.id + "-" + op.value : null }, op.label);
        b.addEventListener("click", () => {
          value = op.value;
          btns.forEach((x, k) => x.setAttribute("aria-pressed", String(o.options[k].value === value)));
          if (o.onChange) o.onChange(value);
        });
        box.appendChild(b);
        return b;
      });
      wrap.appendChild(box);
      parent.appendChild(wrap);
      return { get: () => value };
    },

    check(parent, o) {
      const lab = h("label", { class: "check" });
      const inp = h("input", { type: "checkbox", id: o.id });
      inp.checked = !!o.value;
      lab.append(inp, document.createTextNode(""));
      lab.insertAdjacentHTML("beforeend", o.label);
      inp.addEventListener("change", () => o.onChange && o.onChange(inp.checked));
      parent.appendChild(lab);
      return { get: () => inp.checked };
    },

    buttons(parent, list) {
      const box = h("div", { class: "btns" });
      list.forEach((b) => { const el = h("button", { type: "button", class: "btn", id: b.id }, b.label); el.addEventListener("click", b.onClick); box.appendChild(el); });
      parent.appendChild(box);
      return box;
    },

    stats(parent, rows) {
      const dl = h("dl", { class: "stats" });
      const cells = {};
      rows.forEach((r) => { dl.appendChild(h("dt", null, r.label)); const dd = h("dd", null, "–"); cells[r.key] = dd; dl.appendChild(dd); });
      parent.appendChild(dl);
      return { set(key, html) { cells[key].innerHTML = html; } };
    },

    tip(parent, html) { const p = h("p", { class: "tip" }, html); parent.appendChild(p); return p; },

    /** legend items: {label, shape:'circle'|'square'|'diamond'|'ring'|'line'|'band'|'arrow', color (css var name), dash} */
    legend(el, items) {
      el.innerHTML = "";
      items.forEach((it) => {
        const c = "var(" + it.color + ")";
        let svg;
        switch (it.shape) {
          case "line": svg = `<svg width="22" height="10"><line x1="1" y1="5" x2="21" y2="5" style="stroke:${c};stroke-width:${it.width || 2.2}" ${it.dash ? 'stroke-dasharray="4 3"' : ""}/></svg>`; break;
          case "band": svg = `<svg width="22" height="12"><rect x="1" y="1" width="20" height="10" rx="2" style="fill:${c}"/></svg>`; break;
          case "square": svg = `<svg width="12" height="12"><rect x="1.5" y="1.5" width="9" height="9" style="fill:${c}"/></svg>`; break;
          case "diamond": svg = `<svg width="12" height="12"><path d="M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z" style="fill:${c};stroke:var(--c-ink);stroke-width:0.6"/></svg>`; break;
          case "ring": svg = `<svg width="14" height="14"><circle cx="7" cy="7" r="5.5" style="fill:none;stroke:${c};stroke-width:1.6"/></svg>`; break;
          case "hollow": svg = `<svg width="12" height="12"><circle cx="6" cy="6" r="4.3" style="fill:none;stroke:${c};stroke-width:1.4"/></svg>`; break;
          case "arrow": svg = `<svg width="22" height="10"><line x1="1" y1="5" x2="15" y2="5" style="stroke:${c};stroke-width:1.8"/><path d="M21 5 L14 1.5 L14 8.5 Z" style="fill:${c}"/></svg>`; break;
          default: svg = `<svg width="12" height="12"><circle cx="6" cy="6" r="4.6" style="fill:${c}"/></svg>`;
        }
        const s = h("span", null, svg + "<span>" + it.label + "</span>");
        el.appendChild(s);
      });
    },

    /** run fn at most once per animation frame */
    frameThrottle(fn) {
      let queued = false;
      return function () { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fn(); }); };
    },

    /**
     * Drag points on a Plot2D. o.points(): array of [x,y]; o.onMove(i,x,y); o.onEnd();
     * o.onAdd(x,y) on click on empty area (optional); o.onRemove(i) on double-click (optional);
     * o.clamp(x,y) -> [x,y] (optional)
     */
    dragPoints(plot, o) {
      let drag = -1, moved = false, downPos = null;
      const near = (pos) => {
        const P = o.points(); let best = -1, bd = 14 * 14;
        P.forEach(([x, y], i) => { const dx = plot.X(x) - pos.px, dy = plot.Y(y) - pos.py, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } });
        return best;
      };
      const cv = plot.canvas;
      cv.addEventListener("pointerdown", (ev) => {
        const pos = plot.eventPos(ev); if (!pos.inside) return;
        drag = near(pos); moved = false; downPos = pos;
        if (drag >= 0) { cv.setPointerCapture(ev.pointerId); ev.preventDefault(); }
      });
      cv.addEventListener("pointermove", (ev) => {
        const pos = plot.eventPos(ev);
        if (drag < 0) { cv.style.cursor = pos.inside && near(pos) >= 0 ? "grab" : (o.onAdd && pos.inside ? "crosshair" : "default"); return; }
        cv.style.cursor = "grabbing";
        let x = pos.x, y = pos.y;
        if (o.clamp) [x, y] = o.clamp(x, y);
        moved = true; o.onMove(drag, x, y);
      });
      const up = (ev) => {
        const pos = plot.eventPos(ev);
        if (drag >= 0) { if (moved && o.onEnd) o.onEnd(); drag = -1; return; }
        if (o.onAdd && downPos && pos.inside && Math.hypot(pos.px - downPos.px, pos.py - downPos.py) < 4) o.onAdd(pos.x, pos.y, ev);
        downPos = null;
      };
      cv.addEventListener("pointerup", up);
      cv.addEventListener("pointercancel", () => { drag = -1; });
      if (o.onRemove) cv.addEventListener("dblclick", (ev) => { const i = near(plot.eventPos(ev)); if (i >= 0) o.onRemove(i); });
    },
  };

  global.UI = UI;
})(window);
