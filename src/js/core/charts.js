// =============================================================================
// Zinarix Physics Studio — Gráficas científicas en tiempo real (Canvas 2D)
// (c) 2026 Zinarix, MIT. Sin dependencias.
// Cada gráfica muestra series medidas y, opcionalmente, curvas teóricas
// calculadas analíticamente (líneas discontinuas) para comparar.
// =============================================================================
const PALETTE = ['#1f8fff', '#00c8ff', '#ffb547', '#3ad29f', '#ff5470', '#c58bff', '#e8ecf2'];

export class ScienceChart {
  constructor(container, spec) {
    this.spec = spec;
    this.root = document.createElement('div');
    this.root.className = 'chart';
    this.canvas = document.createElement('canvas');
    this.root.append(this.canvas);
    container.append(this.root);
    this.ctx = this.canvas.getContext('2d');
    this.series = (spec.series || []).map((s, i) => ({ ...s, color: s.color || PALETTE[i % PALETTE.length], data: [] }));
    this.maxPoints = spec.maxPoints || 1500;
    this.dirty = true;
  }
  push(x, values) {
    for (const s of this.series) {
      const v = values[s.key];
      if (v === undefined || v === null || !Number.isFinite(v)) continue;
      s.data.push([x, v]);
      if (s.data.length > this.maxPoints) s.data.splice(0, s.data.length - this.maxPoints);
    }
    this.dirty = true;
  }
  setXY(key, points) { const s = this.series.find(q => q.key === key); if (s) { s.data = points; this.dirty = true; } }
  clear() { for (const s of this.series) s.data = []; this.dirty = true; }
  draw() {
    if (!this.dirty) return;
    this.dirty = false;
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    const W = Math.max(10, c.clientWidth), H = Math.max(10, c.clientHeight);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const padL = 58, padR = 12, padT = 38, padB = 30;
    const pw = W - padL - padR, ph = H - padT - padB;
    // extremos
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    const all = [...this.series];
    for (const s of all) for (const [x, y] of s.data) { if (x < xmin) xmin = x; if (x > xmax) xmax = x; if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
    const theory = this.spec.theory ? this.spec.theory() : [];
    for (const t of theory) for (const [x, y] of t.data) { if (Number.isFinite(y)) { if (y < ymin) ymin = y; if (y > ymax) ymax = y; } if (!all.length || !Number.isFinite(xmin)) { if (x < xmin) xmin = x; if (x > xmax) xmax = x; } }
    if (this.spec.yMin !== undefined) ymin = Math.min(ymin, this.spec.yMin);
    if (this.spec.yMax !== undefined) ymax = Math.max(ymax, this.spec.yMax);
    if (!Number.isFinite(xmin)) { xmin = 0; xmax = 1; ymin = 0; ymax = 1; }
    if (xmax - xmin < 1e-12) xmax = xmin + 1;
    if (ymax - ymin < 1e-12) { const m = Math.abs(ymax) * 0.1 || 1; ymin -= m; ymax += m; }
    const ypad = (ymax - ymin) * 0.08; ymin -= ypad; ymax += ypad;
    const X = (x) => padL + (x - xmin) / (xmax - xmin) * pw;
    const Y = (y) => padT + (1 - (y - ymin) / (ymax - ymin)) * ph;
    // ejes y rejilla
    g.font = '10.5px Consolas, monospace';
    g.strokeStyle = '#1a1e25'; g.fillStyle = '#7f8898'; g.lineWidth = 1;
    const ticks = (a, b, n) => { const step = niceStep((b - a) / n); const out = []; for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toPrecision(12)); return out; };
    for (const ty of ticks(ymin, ymax, Math.max(2, Math.floor(ph / 34)))) {
      const yy = Math.round(Y(ty)) + 0.5;
      g.beginPath(); g.moveTo(padL, yy); g.lineTo(padL + pw, yy); g.stroke();
      g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(tickLabel(ty), padL - 6, yy);
    }
    for (const tx of ticks(xmin, xmax, Math.max(2, Math.floor(pw / 80)))) {
      const xx = Math.round(X(tx)) + 0.5;
      g.beginPath(); g.moveTo(xx, padT); g.lineTo(xx, padT + ph); g.stroke();
      g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(tickLabel(tx), xx, padT + ph + 5);
    }
    g.strokeStyle = '#323945'; g.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
    // título y unidades
    g.fillStyle = '#eef2f7'; g.font = '600 11.5px Segoe UI, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText(this.spec.title || '', padL, 5);
    g.fillStyle = '#7f8898'; g.font = '10.5px Segoe UI, sans-serif'; g.textAlign = 'right';
    g.fillText(this.spec.xLabel || '', padL + pw, padT + ph + 17);
    g.save(); g.translate(11, padT + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText(this.spec.yLabel || '', 0, 0); g.restore();
    // curvas teóricas
    g.save(); g.beginPath(); g.rect(padL, padT, pw, ph); g.clip();
    for (const t of theory) {
      g.setLineDash([5, 4]); g.strokeStyle = t.color || '#e8ecf2'; g.lineWidth = 1.3; g.globalAlpha = 0.8;
      g.beginPath(); let first = true;
      for (const [x, y] of t.data) { if (!Number.isFinite(y)) { first = true; continue; } if (first) { g.moveTo(X(x), Y(y)); first = false; } else g.lineTo(X(x), Y(y)); }
      g.stroke();
    }
    g.setLineDash([]); g.globalAlpha = 1;
    for (const s of this.series) {
      if (!s.data.length) continue;
      g.strokeStyle = s.color; g.lineWidth = 1.8;
      if (s.scatter) {
        g.fillStyle = s.color;
        for (const [x, y] of s.data) { g.beginPath(); g.arc(X(x), Y(y), 2.2, 0, Math.PI * 2); g.fill(); }
      } else {
        g.beginPath();
        s.data.forEach(([x, y], i) => i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)));
        g.stroke();
      }
    }
    g.restore();
    // leyenda
    let lx = padL + pw - 6; g.textAlign = 'right'; g.textBaseline = 'top'; g.font = '10.5px Segoe UI, sans-serif';
    const legend = [...this.series.map(s => ({ label: s.label, color: s.color, last: s.data.length ? s.data[s.data.length - 1][1] : null, unit: s.unit })), ...theory.map(t => ({ label: t.label + ' (teoría)', color: t.color || '#e8ecf2', dashed: true }))];
    for (const it of legend.reverse()) {
      const txt = it.label + (it.last !== null && it.last !== undefined ? ' = ' + tickLabel(it.last) + (it.unit ? ' ' + it.unit : '') : '');
      const w = g.measureText(txt).width;
      g.fillStyle = '#c4cbd6'; g.fillText(txt, lx, 21);
      g.strokeStyle = it.color; g.lineWidth = 2; g.setLineDash(it.dashed ? [4, 3] : []);
      g.beginPath(); g.moveTo(lx - w - 18, 27); g.lineTo(lx - w - 5, 27); g.stroke(); g.setLineDash([]);
      lx -= w + 28;
      if (lx < padL + 40) break;
    }
  }
  destroy() { this.root.remove(); }
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.abs(raw) || 1)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
function tickLabel(v) {
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e5 || a < 1e-3) return v.toExponential(1);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(3);
}
