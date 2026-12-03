// =============================================================================
// Zinarix Physics Studio — Mecánica celeste N-cuerpos
// Copyright (c) 2026 Zinarix — Licencia MIT. Código original de Zinarix.
// -----------------------------------------------------------------------------
// Unidades: unidad astronómica (UA), día solar medio, masas como parámetro GM.
// Ecuación de movimiento (gravitación newtoniana):
//     d²r_i/dt² = Σ_{j≠i} G·m_j (r_j − r_i) / (|r_j − r_i|² + ε²)^{3/2}
// Integrador simpléctico de 4.º orden de Yoshida (1990) (composición de tres
// pasos leapfrog) o Velocity-Verlet (2.º orden); ambos conservan la energía
// a largo plazo sin deriva secular.
// Condiciones iniciales: elementos keplerianos medios de J2000.0 publicados por
// E. M. Standish (JPL), "Keplerian Elements for Approximate Positions of the
// Major Planets" (ssd.jpl.nasa.gov/planets/approx_pos.html), Tabla 1.
// Constantes de masa: razones Sol/planeta de la IAU/JPL (DE405).
// =============================================================================

export const K_GAUSS = 0.01720209895;              // constante gravitacional de Gauss
export const GM_SUN = K_GAUSS * K_GAUSS;             // UA³/día²
export const AU_M = 149597870700;                    // m (IAU 2012)
export const DAY_S = 86400;

// a [UA], e, I [°], L [°], ϖ (long. del perihelio) [°], Ω [°]   — época J2000.0
// massRatio = M_sol / M_planeta ; radiusKm = radio ecuatorial medio
export const PLANETS = [
  { name: 'Mercurio', a: 0.38709927, e: 0.20563593, I: 7.00497902, L: 252.25032350, w: 77.45779628, O: 48.33076593, massRatio: 6023600, radiusKm: 2439.7, color: '#9c9a97' },
  { name: 'Venus',    a: 0.72333566, e: 0.00677672, I: 3.39467605, L: 181.97909950, w: 131.60246718, O: 76.67984255, massRatio: 408523.71, radiusKm: 6051.8, color: '#e8cf9a' },
  { name: 'Tierra',   a: 1.00000261, e: 0.01671123, I: -0.00001531, L: 100.46457166, w: 102.93768193, O: 0.0, massRatio: 328900.56, radiusKm: 6371.0, color: '#3f8cff' },
  { name: 'Marte',    a: 1.52371034, e: 0.09339410, I: 1.84969142, L: -4.55343205, w: -23.94362959, O: 49.55953891, massRatio: 3098708, radiusKm: 3389.5, color: '#d0603a' },
  { name: 'Júpiter',  a: 5.20288700, e: 0.04838624, I: 1.30439695, L: 34.39644051, w: 14.72847983, O: 100.47390909, massRatio: 1047.3486, radiusKm: 69911, color: '#d8b48a' },
  { name: 'Saturno',  a: 9.53667594, e: 0.05386179, I: 2.48599187, L: 49.95424423, w: 92.59887831, O: 113.66242448, massRatio: 3497.898, radiusKm: 58232, color: '#e6d39c' },
  { name: 'Urano',    a: 19.18916464, e: 0.04725744, I: 0.77263783, L: 313.23810451, w: 170.95427630, O: 74.01692503, massRatio: 22902.98, radiusKm: 25362, color: '#9fdcef' },
  { name: 'Neptuno',  a: 30.06992276, e: 0.00859048, I: 1.77004347, L: -55.12002969, w: 44.96476227, O: 131.78422574, massRatio: 19412.24, radiusKm: 24622, color: '#4f6fe0' }
];
export const SUN = { name: 'Sol', radiusKm: 695700, color: '#ffd27a' };

const DEG = Math.PI / 180;

/** Resuelve la ecuación de Kepler M = E − e·sin E (Newton-Raphson). */
export function solveKepler(M, e) {
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 50; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-14) break;
  }
  return E;
}

/** Elementos keplerianos → vector de estado heliocéntrico eclíptico J2000. */
export function elementsToState(el, mu) {
  const a = el.a, e = el.e, I = el.I * DEG, O = el.O * DEG;
  const w = (el.w - el.O) * DEG;                 // argumento del perihelio ω = ϖ − Ω
  let M = ((el.L - el.w) * DEG) % (2 * Math.PI);  // anomalía media M = L − ϖ
  if (M > Math.PI) M -= 2 * Math.PI; if (M < -Math.PI) M += 2 * Math.PI;
  const E = solveKepler(M, e);
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const n = Math.sqrt(mu / (a * a * a));
  const Edot = n / (1 - e * Math.cos(E));
  const vxp = -a * Math.sin(E) * Edot, vyp = a * Math.sqrt(1 - e * e) * Math.cos(E) * Edot;
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), cI = Math.cos(I), sI = Math.sin(I);
  const r = (x, y) => [
    (cw * cO - sw * sO * cI) * x + (-sw * cO - cw * sO * cI) * y,
    (cw * sO + sw * cO * cI) * x + (-sw * sO + cw * cO * cI) * y,
    (sw * sI) * x + (cw * sI) * y
  ];
  return { pos: r(xp, yp), vel: r(vxp, vyp) };
}

let uid = 1;
export class NBodySystem {
  constructor(o = {}) {
    this.bodies = [];
    this.G = 1;                    // GM ya incluye G; multiplicador para «G personalizada»
    this.softening = o.softening ?? 1e-6;
    this.integrator = o.integrator || 'yoshida4';
    this.collisions = o.collisions ?? true;
    this.radiusScaleForCollisions = 1;
    this.time = 0;                 // días desde la época
    this.events = [];
  }
  add(b) {
    const body = { id: uid++, name: b.name || 'Cuerpo', gm: b.gm, pos: [...b.pos], vel: [...b.vel],
      radius: b.radius ?? 1e-5, color: b.color || '#ffffff', acc: [0, 0, 0], fixed: !!b.fixed, trail: [] };
    this.bodies.push(body);
    return body;
  }
  static solarSystem(opts = {}) {
    const s = new NBodySystem(opts);
    const sunR = SUN.radiusKm * 1000 / AU_M;
    s.add({ name: SUN.name, gm: GM_SUN, pos: [0, 0, 0], vel: [0, 0, 0], radius: sunR, color: SUN.color });
    for (const p of PLANETS) {
      const gm = GM_SUN / p.massRatio;
      // problema de dos cuerpos con μ = GM_sol + GM_planeta
      const st = elementsToState(p, GM_SUN + gm);
      s.add({ name: p.name, gm, pos: st.pos, vel: st.vel, radius: p.radiusKm * 1000 / AU_M, color: p.color });
    }
    s.toBarycentric();
    return s;
  }
  toBarycentric() {
    let M = 0; const P = [0, 0, 0], R = [0, 0, 0];
    for (const b of this.bodies) { M += b.gm; for (let k = 0; k < 3; k++) { P[k] += b.gm * b.vel[k]; R[k] += b.gm * b.pos[k]; } }
    for (const b of this.bodies) for (let k = 0; k < 3; k++) { b.vel[k] -= P[k] / M; b.pos[k] -= R[k] / M; }
  }
  computeAcc() {
    const B = this.bodies, n = B.length, eps2 = this.softening ** 2, G = this.G;
    for (const b of B) b.acc[0] = b.acc[1] = b.acc[2] = 0;
    for (let i = 0; i < n; i++) {
      const bi = B[i];
      for (let j = i + 1; j < n; j++) {
        const bj = B[j];
        const dx = bj.pos[0] - bi.pos[0], dy = bj.pos[1] - bi.pos[1], dz = bj.pos[2] - bi.pos[2];
        const r2 = dx * dx + dy * dy + dz * dz + eps2;
        const inv = G / (r2 * Math.sqrt(r2));
        const fi = bj.gm * inv, fj = bi.gm * inv;
        bi.acc[0] += fi * dx; bi.acc[1] += fi * dy; bi.acc[2] += fi * dz;
        bj.acc[0] -= fj * dx; bj.acc[1] -= fj * dy; bj.acc[2] -= fj * dz;
      }
    }
  }
  drift(c, dt) { for (const b of this.bodies) if (!b.fixed) for (let k = 0; k < 3; k++) b.pos[k] += c * dt * b.vel[k]; }
  kick(d, dt) { this.computeAcc(); for (const b of this.bodies) if (!b.fixed) for (let k = 0; k < 3; k++) b.vel[k] += d * dt * b.acc[k]; }
  step(dt) {
    if (this.integrator === 'verlet') {
      this.drift(0.5, dt); this.kick(1, dt); this.drift(0.5, dt);
    } else {
      const cr = Math.cbrt(2), w1 = 1 / (2 - cr), w0 = -cr / (2 - cr);
      const c1 = w1 / 2, c2 = (w0 + w1) / 2;
      this.drift(c1, dt); this.kick(w1, dt); this.drift(c2, dt); this.kick(w0, dt);
      this.drift(c2, dt); this.kick(w1, dt); this.drift(c1, dt);
    }
    this.time += dt;
    if (this.collisions) this.handleCollisions();
  }
  advance(days, maxDt = 0.5) {
    const n = Math.max(1, Math.ceil(Math.abs(days) / maxDt));
    const dt = days / n;
    for (let i = 0; i < n; i++) this.step(dt);
    return n;
  }
  handleCollisions() {
    const B = this.bodies;
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
      const a = B[i], b = B[j];
      const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]);
      if (d < (a.radius + b.radius) * this.radiusScaleForCollisions) {
        // fusión perfectamente inelástica: conserva masa y momento lineal
        const big = a.gm >= b.gm ? a : b, small = big === a ? b : a;
        const M = a.gm + b.gm;
        for (let k = 0; k < 3; k++) {
          big.vel[k] = (a.gm * a.vel[k] + b.gm * b.vel[k]) / M;
          big.pos[k] = (a.gm * a.pos[k] + b.gm * b.pos[k]) / M;
        }
        big.radius = Math.cbrt(big.radius ** 3 + small.radius ** 3);
        big.gm = M;
        this.events.push({ t: this.time, text: `${small.name} colisionó con ${big.name}` });
        B.splice(B.indexOf(small), 1);
        return this.handleCollisions();
      }
    }
  }
  energy() {
    const B = this.bodies; let K = 0, U = 0;
    for (const b of B) K += 0.5 * b.gm * (b.vel[0] ** 2 + b.vel[1] ** 2 + b.vel[2] ** 2);
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
      const d = Math.hypot(B[i].pos[0] - B[j].pos[0], B[i].pos[1] - B[j].pos[1], B[i].pos[2] - B[j].pos[2]);
      U -= this.G * B[i].gm * B[j].gm / Math.sqrt(d * d + this.softening ** 2);
    }
    return K + U;   // en unidades de GM·UA²/día² (proporcional a la energía)
  }
  angularMomentum() {
    const L = [0, 0, 0];
    for (const b of this.bodies) {
      const r = b.pos, v = b.vel;
      L[0] += b.gm * (r[1] * v[2] - r[2] * v[1]); L[1] += b.gm * (r[2] * v[0] - r[0] * v[2]); L[2] += b.gm * (r[0] * v[1] - r[1] * v[0]);
    }
    return Math.hypot(...L);
  }
  find(name) { return this.bodies.find(b => b.name === name); }
  distance(a, b) { return Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]); }
}

/** Fecha de calendario (UTC aprox.) a partir de días desde J2000.0 (2000-01-01 12:00). */
export function j2000ToDate(days) {
  return new Date(Date.UTC(2000, 0, 1, 12, 0, 0) + days * 86400000);
}
