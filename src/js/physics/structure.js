// =============================================================================
// Zinarix Physics Studio — Estructuras destructibles (barras articuladas, XPBD)
// Copyright (c) 2026 Zinarix — Licencia MIT. Código original de Zinarix.
// -----------------------------------------------------------------------------
// Modelo: celosía de nodos con masa concentrada unidos por barras axiales.
//   Rigidez axial de una barra:      k = E·A / L0
//   Restricción de distancia:        C(x) = |x_i − x_j| − L0
//   XPBD (Macklin, Müller, Chentanez 2016):
//       α̃ = α/Δt² ,  α = 1/k
//       Δλ = (−C − α̃·λ) / (w_i + w_j + α̃)
//       Δx_i = +w_i·Δλ·∇C ,  Δx_j = −w_j·Δλ·∇C
//   Fuerza axial de la barra:        N = λ/Δt²  (tracción > 0)
//   Tensión normal:                  σ = N / A
// Criterios de fallo:
//   Tracción:   σ ≥ σ_u (resistencia última del material)
//   Compresión: |N| ≥ min(σ_u·A, P_cr) con carga crítica de Euler
//               P_cr = π²·E·I / (K·L0)² ,  I = A·r_g²  (K = 1, biarticulada)
// Se usan subpasos (Macklin et al. 2019, "Small Steps in Physics Simulation").
// =============================================================================

export const STRUCT_MATERIALS = {
  acero:    { name: 'Acero estructural S275', E: 210e9, sigmaU: 430e6, density: 7850 },
  aluminio: { name: 'Aluminio 6061-T6',       E: 69e9,  sigmaU: 310e6, density: 2700 },
  madera:   { name: 'Madera (pino, ∥ fibra)',  E: 11e9,  sigmaU: 40e6,  density: 500 },
  hormigon: { name: 'Hormigón armado (equiv.)', E: 30e9, sigmaU: 25e6,  density: 2500 }
};

export class Structure {
  constructor(o = {}) {
    this.gravity = o.gravity ? { ...o.gravity } : { x: 0, y: -9.80665, z: 0 };
    this.substeps = o.substeps || 40;
    this.groundY = o.groundY ?? 0;
    this.damping = o.damping ?? 0.2;        // amortiguamiento viscoso c/m [s⁻¹] (≈ 2 % del crítico)
    this.friction = o.friction ?? 0.6;
    this.nodes = [];
    this.beams = [];
    this.loads = [];                        // cargas móviles
    this.colliders = o.colliders || [];     // cajas estáticas {min,max}
    this.time = 0;
    this.brokenCount = 0;
    this.events = [];
  }
  addNode(x, y, z, mass = 0, fixed = false) {
    this.nodes.push({ x: [x, y, z], p: [x, y, z], v: [0, 0, 0], m: mass, w: 0, fixed, f: [0, 0, 0], rest: [x, y, z] });
    return this.nodes.length - 1;
  }
  /** Barra entre i y j. A [m²], rg [m] radio de giro, material ∈ STRUCT_MATERIALS. */
  addBeam(i, j, { material = 'acero', A = 0.01, rg = 0.08, kind = 'barra', strengthFactor = 1 } = {}) {
    const mat = STRUCT_MATERIALS[material];
    const a = this.nodes[i].x, b = this.nodes[j].x;
    const L0 = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const mass = mat.density * A * L0;
    this.nodes[i].m += mass / 2; this.nodes[j].m += mass / 2;
    const I = A * rg * rg;
    const beam = { i, j, L0, A, E: mat.E, sigmaU: mat.sigmaU * strengthFactor, material, kind, mass,
      alpha: L0 / (mat.E * A), Pcr: Math.PI ** 2 * mat.E * I / (L0 * L0), lambda: 0, force: 0, util: 0, broken: false };
    this.beams.push(beam);
    return beam;
  }
  finalize() { for (const n of this.nodes) n.w = n.fixed || n.m <= 0 ? 0 : 1 / n.m; }

  /** Carga móvil (p. ej. un camión) que circula sobre una línea de nodos del tablero. */
  addMovingLoad({ mass, speed, path, x0 = 0, name = 'Carga' }) {
    // path: lista de pares de nodos [[iL, iR], ...] ordenados por x (dos vigas laterales)
    const load = { mass, speed, path, s: x0, name, free: null, onDeck: true };
    this.loads.push(load);
    return load;
  }

  breakBeam(b, reason) {
    if (b.broken) return;
    b.broken = true; this.brokenCount++;
    this.events.push({ t: this.time, text: `Falla de ${b.kind} (${reason})`, beam: b });
  }

  loadPosition(load) {
    if (load.free) return load.free.x;
    const path = load.path;
    const xs = path.map(pr => this.nodes[pr[0]].x[0]);
    let k = 0; while (k < xs.length - 2 && load.s > xs[k + 1]) k++;
    const t = Math.min(1, Math.max(0, (load.s - xs[k]) / (xs[k + 1] - xs[k])));
    const pt = [0, 0, 0];
    for (const side of [0, 1]) {
      const a = this.nodes[path[k][side]].x, b = this.nodes[path[k + 1][side]].x;
      for (let c = 0; c < 3; c++) pt[c] += 0.5 * (a[c] + (b[c] - a[c]) * t);
    }
    return pt;
  }

  // ¿Sigue existiendo apoyo bajo la carga? (alguna barra del tablero entre los nodos del tramo)
  deckIntact(load, k) {
    const path = load.path, a = path[k], b = path[k + 1];
    let ok = 0;
    for (const bm of this.beams) {
      if (bm.broken) continue;
      for (const side of [0, 1]) if ((bm.i === a[side] && bm.j === b[side]) || (bm.j === a[side] && bm.i === b[side])) ok++;
    }
    return ok > 0;
  }

  step(dt) {
    const N = this.nodes, B = this.beams, g = [this.gravity.x, this.gravity.y, this.gravity.z];
    const h = dt / this.substeps;
    const xs = this.loads;
    for (let s = 0; s < this.substeps; s++) {
      // fuerzas de cargas móviles sobre los nodos del tablero
      for (const n of N) n.f[0] = n.f[1] = n.f[2] = 0;
      for (const L of xs) {
        if (L.free) continue;
        L.s += L.speed * h;
        const path = L.path, xs0 = path.map(pr => N[pr[0]].x[0]);
        if (L.s > xs0[xs0.length - 1] || L.s < xs0[0]) { L.onDeck = false; continue; }
        let k = 0; while (k < xs0.length - 2 && L.s > xs0[k + 1]) k++;
        if (!this.deckIntact(L, k)) {
          // el tablero se rompió: la carga cae libremente con la velocidad del tablero
          const pos = this.loadPosition(L);
          L.free = { x: pos, v: [L.speed, 0, 0] };
          this.events.push({ t: this.time, text: `${L.name} cae al perder apoyo` });
          continue;
        }
        const t = Math.min(1, Math.max(0, (L.s - xs0[k]) / (xs0[k + 1] - xs0[k])));
        const W = L.mass;
        for (const side of [0, 1]) {
          const a = N[path[k][side]], b = N[path[k + 1][side]];
          for (let c = 0; c < 3; c++) { a.f[c] += 0.5 * W * g[c] * (1 - t); b.f[c] += 0.5 * W * g[c] * t; }
        }
      }
      // predicción
      const damp = Math.max(0, 1 - this.damping * h);
      for (const n of N) {
        if (n.w === 0) { n.p[0] = n.x[0]; n.p[1] = n.x[1]; n.p[2] = n.x[2]; continue; }
        for (let c = 0; c < 3; c++) {
          n.v[c] = (n.v[c] + (g[c] + n.f[c] * n.w) * h) * damp;
          n.p[c] = n.x[c] + n.v[c] * h;
        }
      }
      // restricciones de barras (XPBD, λ reiniciado por subpaso)
      const h2 = h * h;
      for (const b of B) {
        if (b.broken) continue;
        const ni = N[b.i], nj = N[b.j];
        const wsum = ni.w + nj.w; if (wsum === 0) continue;
        const dx = ni.p[0] - nj.p[0], dy = ni.p[1] - nj.p[1], dz = ni.p[2] - nj.p[2];
        const len = Math.hypot(dx, dy, dz) || 1e-9;
        const C = len - b.L0;
        const at = b.alpha / h2;
        const dl = -C / (wsum + at);
        b.lambda = dl;
        const gx = dx / len, gy = dy / len, gz = dz / len;
        ni.p[0] += ni.w * dl * gx; ni.p[1] += ni.w * dl * gy; ni.p[2] += ni.w * dl * gz;
        nj.p[0] -= nj.w * dl * gx; nj.p[1] -= nj.w * dl * gy; nj.p[2] -= nj.w * dl * gz;
        b.force = -dl / h2;           // N: tracción positiva
      }
      // contacto con el suelo / río y colisionadores estáticos (con fricción)
      for (const n of N) {
        if (n.w === 0) continue;
        if (n.p[1] < this.groundY) {
          n.p[1] = this.groundY;
          const fx = n.p[0] - n.x[0], fz = n.p[2] - n.x[2];
          n.p[0] -= fx * this.friction; n.p[2] -= fz * this.friction;
        }
        for (const cb of this.colliders) {
          const p = n.p;
          if (p[0] > cb.min.x && p[0] < cb.max.x && p[1] > cb.min.y && p[1] < cb.max.y && p[2] > cb.min.z && p[2] < cb.max.z) {
            const d = [p[0] - cb.min.x, cb.max.x - p[0], p[1] - cb.min.y, cb.max.y - p[1], p[2] - cb.min.z, cb.max.z - p[2]];
            let k = 0; for (let q = 1; q < 6; q++) if (d[q] < d[k]) k = q;
            if (k === 0) p[0] = cb.min.x; else if (k === 1) p[0] = cb.max.x; else if (k === 2) p[1] = cb.min.y;
            else if (k === 3) { p[1] = cb.max.y; p[0] -= (p[0] - n.x[0]) * this.friction; p[2] -= (p[2] - n.x[2]) * this.friction; }
            else if (k === 4) p[2] = cb.min.z; else p[2] = cb.max.z;
          }
        }
      }
      // actualización de velocidades
      for (const n of N) {
        if (n.w === 0) continue;
        for (let c = 0; c < 3; c++) { n.v[c] = (n.p[c] - n.x[c]) / h; n.x[c] = n.p[c]; }
      }
      // cargas en caída libre
      for (const L of xs) {
        if (!L.free) continue;
        for (let c = 0; c < 3; c++) { L.free.v[c] += g[c] * h; L.free.x[c] += L.free.v[c] * h; }
        if (L.free.x[1] < this.groundY + 1) { L.free.x[1] = this.groundY + 1; L.free.v = [L.free.v[0] * 0.5, 0, L.free.v[2] * 0.5]; }
      }
      // fallos
      for (const b of B) {
        if (b.broken) continue;
        const sigma = b.force / b.A;
        if (b.force >= 0) b.util = sigma / b.sigmaU;
        else b.util = -b.force / Math.min(b.sigmaU * b.A, b.Pcr);
        if (b.util >= 1) this.breakBeam(b, b.force >= 0 ? `tracción σ=${(sigma / 1e6).toFixed(0)} MPa` : (b.Pcr < b.sigmaU * b.A ? 'pandeo de Euler' : 'aplastamiento'));
      }
    }
    this.time += dt;
  }

  damageBeam(b, factor = 0.0) { b.sigmaU *= factor; if (factor === 0) this.breakBeam(b, 'daño inducido'); }

  stats() {
    let maxUtil = 0, maxStress = 0, ke = 0, minY = Infinity;
    for (const b of this.beams) if (!b.broken) { if (b.util > maxUtil) maxUtil = b.util; const s = Math.abs(b.force / b.A); if (s > maxStress) maxStress = s; }
    for (const n of this.nodes) { if (n.w === 0) continue; ke += 0.5 * n.m * (n.v[0] ** 2 + n.v[1] ** 2 + n.v[2] ** 2); }
    let maxDefl = 0;
    for (const n of this.nodes) { const d = n.rest[1] - n.x[1]; if (n.w && d > maxDefl) maxDefl = d; }
    return { maxUtil, maxStress, kinetic: ke, broken: this.brokenCount, beams: this.beams.length, maxDeflection: maxDefl,
             totalMass: this.nodes.reduce((s, n) => s + n.m, 0) };
  }
}

/**
 * Puente de celosía Warren de acero con tablero.
 * span [m], panels (número de paneles), height [m], width [m], deckY [m]
 */
export function buildWarrenBridge(st, { span = 60, panels = 10, height = 7, width = 8, deckY = 12, material = 'acero', A = 0.012, rg = 0.12, deckMassPerM = 4000 } = {}) {
  const dx = span / panels, x0 = -span / 2;
  const bottom = [[], []], top = [[], []];
  for (const side of [0, 1]) {
    const z = side ? width / 2 : -width / 2;
    for (let k = 0; k <= panels; k++) {
      const fixed = k === 0 || k === panels;
      bottom[side].push(st.addNode(x0 + k * dx, deckY, z, deckMassPerM * dx / 2, fixed));
    }
    for (let k = 0; k < panels; k++) top[side].push(st.addNode(x0 + (k + 0.5) * dx, deckY + height, z, 0, false));
  }
  for (const side of [0, 1]) {
    for (let k = 0; k < panels; k++) {
      st.addBeam(bottom[side][k], bottom[side][k + 1], { material, A, rg, kind: 'cordón inferior' });
      st.addBeam(bottom[side][k], top[side][k], { material, A, rg, kind: 'diagonal' });
      st.addBeam(top[side][k], bottom[side][k + 1], { material, A, rg, kind: 'diagonal' });
      if (k < panels - 1) st.addBeam(top[side][k], top[side][k + 1], { material, A, rg, kind: 'cordón superior' });
    }
  }
  for (let k = 0; k <= panels; k++) {
    st.addBeam(bottom[0][k], bottom[1][k], { material, A: A * 0.6, rg, kind: 'viga transversal' });
    if (k < panels) {
      st.addBeam(bottom[0][k], bottom[1][k + 1], { material, A: A * 0.3, rg, kind: 'arriostramiento' });
    }
  }
  for (let k = 0; k < panels; k++) {
    st.addBeam(top[0][k], top[1][k], { material, A: A * 0.4, rg, kind: 'travesaño superior' });
    if (k < panels - 1) st.addBeam(top[0][k], top[1][k + 1], { material, A: A * 0.2, rg, kind: 'arriostramiento' });
  }
  st.finalize();
  const path = bottom[0].map((n, k) => [n, bottom[1][k]]);
  return { bottom, top, path };
}
