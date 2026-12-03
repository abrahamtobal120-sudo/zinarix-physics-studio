// =============================================================================
// Zinarix Physics Studio — Fluido lagrangiano 3D (Position Based Fluids, SPH)
// Copyright (c) 2026 Zinarix — Licencia MIT. Código original de Zinarix.
// -----------------------------------------------------------------------------
// Método: Macklin & Müller, "Position Based Fluids", ACM TOG 32(4), 2013.
//   ρ_i  = Σ_j m · W_poly6(x_i − x_j, h)
//   C_i  = ρ_i/ρ0 − 1
//   λ_i  = −C_i / (Σ_k |∇_k C_i|² + ε)
//   Δx_i = (1/ρ0) Σ_j (λ_i + λ_j + s_corr) ∇W_spiky(x_i − x_j, h)
//   s_corr = −k (W(r)/W(Δq))^n     (corrección de presión artificial, anti-cúmulos)
// Viscosidad física (Müller, Charypar & Gross 2003, núcleo de viscosidad):
//   a_i = ν Σ_j (m/ρ_j)(v_j − v_i) ∇²W_visc(r, h),  ∇²W_visc = 45/(π h⁶)(h − r)
//   (ν = viscosidad cinemática en m²/s; se limita por estabilidad explícita)
// Contornos: caja del tanque + obstáculos estáticos (cajas) + cuerpos rígidos
// dinámicos (acoplamiento bidireccional por intercambio de impulso).
// =============================================================================

const PI = Math.PI;

export const LIQUIDS = {
  agua:    { name: 'Agua (20 °C)',        density: 998,  nu: 1.0e-6 },
  aceite:  { name: 'Aceite de oliva',     density: 911,  nu: 9.2e-5 },
  glicerina:{ name: 'Glicerina',          density: 1261, nu: 1.18e-3 },
  miel:    { name: 'Miel',                density: 1420, nu: 7.0e-3 },
  mercurio:{ name: 'Mercurio',            density: 13534, nu: 1.15e-7 }
};

export class PBFFluid {
  constructor(o = {}) {
    this.maxN = o.maxParticles || 4000;
    this.spacing = o.spacing || 0.05;
    this.h = o.h || 2 * this.spacing;
    this.restDensity = o.restDensity ?? 998;
    this.nu = o.viscosity ?? 1e-6;
    this.xsph = o.xsph ?? 0.01;           // suavizado numérico mínimo
    this.iterations = o.iterations ?? 3;
    this.gravity = o.gravity ? { ...o.gravity } : { x: 0, y: -9.80665, z: 0 };
    this.bmin = o.boundsMin || { x: 0, y: 0, z: 0 };
    this.bmax = o.boundsMax || { x: 2, y: 2, z: 1 };
    this.obstacles = o.obstacles || [];    // {min:{x,y,z}, max:{x,y,z}, enabled}
    this.rigidBodies = [];                 // cuerpos de RigidWorld para acoplar
    this.n = 0;
    this.time = 0;
    this.alloc();
    this.updateKernels();
  }
  alloc() {
    const N = this.maxN;
    this.x = new Float32Array(N * 3); this.p = new Float32Array(N * 3); this.v = new Float32Array(N * 3);
    this.lambda = new Float32Array(N); this.rho = new Float32Array(N); this.dp = new Float32Array(N * 3);
    this.dv = new Float32Array(N * 3);
    this.MAXNB = 64;
    this.nb = new Int32Array(N * this.MAXNB); this.nbCount = new Int32Array(N);
  }
  updateKernels() {
    const h = this.h;
    this.mass = this.restDensity * this.spacing ** 3;
    this.poly6 = 315 / (64 * PI * h ** 9);
    this.spikyGrad = -45 / (PI * h ** 6);
    this.viscLap = 45 / (PI * h ** 6);
    const dq = 0.2 * h;
    this.wDq = this.poly6 * (h * h - dq * dq) ** 3;
    // Σ|∇C|² de una partícula interior en retícula regular → escala de λ (unidades SI)
    let gx = 0, S = 0; const d = this.spacing, R = Math.ceil(h / d);
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let c = -R; c <= R; c++) {
      const r = d * Math.hypot(a, b, c);
      if (r <= 1e-9 || r >= h) continue;
      const g = -this.spikyGrad * (h - r) * (h - r) * this.mass / this.restDensity;
      S += g * g; gx += g;
    }
    this.S0 = S + 1e-12;
    this.eps = 0.05 * this.S0;
    this.kCorr = 0.002;
    this.cellSize = h;
    this.gnx = Math.max(1, Math.ceil((this.bmax.x - this.bmin.x) / h) + 1);
    this.gny = Math.max(1, Math.ceil((this.bmax.y - this.bmin.y) / h) + 1);
    this.gnz = Math.max(1, Math.ceil((this.bmax.z - this.bmin.z) / h) + 1);
    const cells = this.gnx * this.gny * this.gnz;
    this.cellStart = new Int32Array(cells + 1);
    this.cellIdx = new Int32Array(this.maxN);
    this.sorted = new Int32Array(this.maxN);
  }
  setDensity(rho) { this.restDensity = rho; this.updateKernels(); }

  addBlock(min, max, jitter = 0.001, vel = { x: 0, y: 0, z: 0 }) {
    const s = this.spacing;
    let added = 0;
    for (let y = min.y + s / 2; y < max.y; y += s)
      for (let x = min.x + s / 2; x < max.x; x += s)
        for (let z = min.z + s / 2; z < max.z; z += s) {
          if (this.n >= this.maxN) return added;
          const i = this.n++ * 3;
          this.x[i] = x + (Math.random() - 0.5) * jitter;
          this.x[i + 1] = y + (Math.random() - 0.5) * jitter;
          this.x[i + 2] = z + (Math.random() - 0.5) * jitter;
          this.v[i] = vel.x; this.v[i + 1] = vel.y; this.v[i + 2] = vel.z;
          added++;
        }
    return added;
  }
  clear() { this.n = 0; this.time = 0; }

  buildGrid(pos) {
    const n = this.n, h = this.cellSize, nx = this.gnx, ny = this.gny, nz = this.gnz;
    const cs = this.cellStart; cs.fill(0);
    const bx = this.bmin.x, by = this.bmin.y, bz = this.bmin.z;
    for (let i = 0; i < n; i++) {
      let cx = Math.floor((pos[i * 3] - bx) / h), cy = Math.floor((pos[i * 3 + 1] - by) / h), cz = Math.floor((pos[i * 3 + 2] - bz) / h);
      cx = cx < 0 ? 0 : cx >= nx ? nx - 1 : cx; cy = cy < 0 ? 0 : cy >= ny ? ny - 1 : cy; cz = cz < 0 ? 0 : cz >= nz ? nz - 1 : cz;
      const c = (cx * ny + cy) * nz + cz;
      this.cellIdx[i] = c; cs[c + 1]++;
    }
    for (let c = 0; c < nx * ny * nz; c++) cs[c + 1] += cs[c];
    const fill = cs.slice(0, nx * ny * nz);
    for (let i = 0; i < n; i++) this.sorted[fill[this.cellIdx[i]]++] = i;
    // listas de vecinos
    const h2 = this.h * this.h, MAXNB = this.MAXNB;
    for (let i = 0; i < n; i++) {
      const c = this.cellIdx[i];
      const cz = c % nz, cy = ((c - cz) / nz) % ny, cx = Math.floor(c / (ny * nz));
      const xi = pos[i * 3], yi = pos[i * 3 + 1], zi = pos[i * 3 + 2];
      let cnt = 0; const base = i * MAXNB;
      for (let ax = cx - 1; ax <= cx + 1; ax++) { if (ax < 0 || ax >= nx) continue;
        for (let ay = cy - 1; ay <= cy + 1; ay++) { if (ay < 0 || ay >= ny) continue;
          for (let az = cz - 1; az <= cz + 1; az++) { if (az < 0 || az >= nz) continue;
            const cc = (ax * ny + ay) * nz + az;
            for (let k = cs[cc]; k < cs[cc + 1]; k++) {
              const j = this.sorted[k];
              if (j === i) continue;
              const dx = xi - pos[j * 3], dy = yi - pos[j * 3 + 1], dz = zi - pos[j * 3 + 2];
              if (dx * dx + dy * dy + dz * dz < h2 && cnt < MAXNB) this.nb[base + cnt++] = j;
            }
          }
        }
      }
      this.nbCount[i] = cnt;
    }
  }

  // Colisión de una partícula con contornos; devuelve true si hubo corrección.
  collideParticle(i, pos, dtForCoupling) {
    const r = this.spacing * 0.5;
    const i3 = i * 3;
    let x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
    const b0 = this.bmin, b1 = this.bmax;
    if (x < b0.x + r) x = b0.x + r; else if (x > b1.x - r) x = b1.x - r;
    if (y < b0.y + r) y = b0.y + r; else if (y > b1.y - r) y = b1.y - r;
    if (z < b0.z + r) z = b0.z + r; else if (z > b1.z - r) z = b1.z - r;
    for (const ob of this.obstacles) {
      if (ob.enabled === false) continue;
      const mn = ob.min, mx = ob.max;
      if (x > mn.x - r && x < mx.x + r && y > mn.y - r && y < mx.y + r && z > mn.z - r && z < mx.z + r) {
        const d = [x - (mn.x - r), (mx.x + r) - x, y - (mn.y - r), (mx.y + r) - y, z - (mn.z - r), (mx.z + r) - z];
        let k = 0; for (let q = 1; q < 6; q++) if (d[q] < d[k]) k = q;
        if (k === 0) x = mn.x - r; else if (k === 1) x = mx.x + r; else if (k === 2) y = mn.y - r;
        else if (k === 3) y = mx.y + r; else if (k === 4) z = mn.z - r; else z = mx.z + r;
      }
    }
    // cuerpos rígidos dinámicos (cubos como OBB, esferas y tetraedros como esferas envolventes inscritas)
    if (dtForCoupling) for (const b of this.rigidBodies) {
      const dx = x - b.pos.x, dy = y - b.pos.y, dz = z - b.pos.z;
      const reach = b.radius + r;
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
      let nx = 0, ny = 0, nz = 0, pen = 0;
      if (b.shape.kind === 'sphere' || b.shape.name === 'tet') {
        const R = (b.shape.kind === 'sphere' ? b.shape.r : b.size / (2 * Math.sqrt(6))) + r;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        if (d >= R) continue;
        nx = dx / d; ny = dy / d; nz = dz / d; pen = R - d;
      } else {
        const A = b.axes, hs = b.size / 2 + r;
        const lx = dx * A[0].x + dy * A[0].y + dz * A[0].z;
        const ly = dx * A[1].x + dy * A[1].y + dz * A[1].z;
        const lz = dx * A[2].x + dy * A[2].y + dz * A[2].z;
        if (Math.abs(lx) >= hs || Math.abs(ly) >= hs || Math.abs(lz) >= hs) continue;
        const px = hs - Math.abs(lx), py = hs - Math.abs(ly), pz = hs - Math.abs(lz);
        let ax;
        if (px < py && px < pz) { pen = px; ax = A[0]; const s = Math.sign(lx) || 1; nx = ax.x * s; ny = ax.y * s; nz = ax.z * s; }
        else if (py < pz) { pen = py; ax = A[1]; const s = Math.sign(ly) || 1; nx = ax.x * s; ny = ax.y * s; nz = ax.z * s; }
        else { pen = pz; ax = A[2]; const s = Math.sign(lz) || 1; nx = ax.x * s; ny = ax.y * s; nz = ax.z * s; }
      }
      // reparto de la corrección según masas (la partícula pesa m, el cuerpo b.mass)
      const wP = 1 / this.mass, wB = b.static ? 0 : b.invMass;
      const fracP = wP / (wP + wB);
      x += nx * pen * fracP; y += ny * pen * fracP; z += nz * pen * fracP;
      if (wB > 0) {
        // impulso de reacción sobre el sólido: J = m_p · Δx_p / Δt  (en sentido contrario)
        const J = this.mass * pen * fracP / dtForCoupling;
        b._fluidImpulse = b._fluidImpulse || { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, n: 0 };
        const fi = b._fluidImpulse;
        fi.x -= nx * J; fi.y -= ny * J; fi.z -= nz * J;
        fi.px += x; fi.py += y; fi.pz += z; fi.n++;
      }
    }
    const moved = x !== pos[i3] || y !== pos[i3 + 1] || z !== pos[i3 + 2];
    pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
    return moved;
  }

  step(dt) {
    const n = this.n; if (!n) return;
    const x = this.x, p = this.p, v = this.v, g = this.gravity;
    const h = this.h, h2 = h * h, m = this.mass, rho0 = this.restDensity;
    const poly6 = this.poly6, spiky = this.spikyGrad, MAXNB = this.MAXNB;
    // 1) predicción
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      v[i3] += g.x * dt; v[i3 + 1] += g.y * dt; v[i3 + 2] += g.z * dt;
      p[i3] = x[i3] + v[i3] * dt; p[i3 + 1] = x[i3 + 1] + v[i3 + 1] * dt; p[i3 + 2] = x[i3 + 2] + v[i3 + 2] * dt;
      this.collideParticle(i, p, 0);
    }
    this.buildGrid(p);
    for (const b of this.rigidBodies) b._fluidImpulse = null;
    // 2) proyección de la restricción de densidad
    for (let it = 0; it < this.iterations; it++) {
      for (let i = 0; i < n; i++) {
        const i3 = i * 3, base = i * MAXNB, cnt = this.nbCount[i];
        let rho = m * poly6 * h2 * h2 * h2;   // contribución propia (r = 0)
        let gx = 0, gy = 0, gz = 0, sumGrad2 = 0;
        for (let k = 0; k < cnt; k++) {
          const j = this.nb[base + k], j3 = j * 3;
          const dx = p[i3] - p[j3], dy = p[i3 + 1] - p[j3 + 1], dz = p[i3 + 2] - p[j3 + 2];
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= h2) continue;
          const d = h2 - r2; rho += m * poly6 * d * d * d;
          const r = Math.sqrt(r2);
          if (r > 1e-9) {
            const f = spiky * (h - r) * (h - r) / r * m / rho0;
            const gxj = f * dx, gyj = f * dy, gzj = f * dz;
            gx += gxj; gy += gyj; gz += gzj;
            sumGrad2 += gxj * gxj + gyj * gyj + gzj * gzj;
          }
        }
        sumGrad2 += gx * gx + gy * gy + gz * gz;
        this.rho[i] = rho;
        const C = rho / rho0 - 1;
        this.lambda[i] = C > 0 ? -C / (sumGrad2 + this.eps) : 0;
      }
      for (let i = 0; i < n; i++) {
        const i3 = i * 3, base = i * MAXNB, cnt = this.nbCount[i], li = this.lambda[i];
        let dx0 = 0, dy0 = 0, dz0 = 0;
        for (let k = 0; k < cnt; k++) {
          const j = this.nb[base + k], j3 = j * 3;
          const dx = p[i3] - p[j3], dy = p[i3 + 1] - p[j3 + 1], dz = p[i3 + 2] - p[j3 + 2];
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= h2 || r2 < 1e-18) continue;
          const r = Math.sqrt(r2);
          const w = poly6 * (h2 - r2) ** 3 / this.wDq;
          const scorr = -this.kCorr * w * w * w * w / this.S0;
          const f = (li + this.lambda[j] + scorr) * spiky * (h - r) * (h - r) / r * m / rho0;
          dx0 += f * dx; dy0 += f * dy; dz0 += f * dz;
        }
        this.dp[i3] = dx0; this.dp[i3 + 1] = dy0; this.dp[i3 + 2] = dz0;
      }
      const last = it === this.iterations - 1;
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        p[i3] += this.dp[i3]; p[i3 + 1] += this.dp[i3 + 1]; p[i3 + 2] += this.dp[i3 + 2];
        this.collideParticle(i, p, last ? dt : 0);
      }
    }
    // 3) velocidades
    const inv = 1 / dt;
    for (let i = 0; i < n * 3; i++) { v[i] = (p[i] - x[i]) * inv; }
    // 4) viscosidad física (laplaciano) + XSPH
    const nu = this.nu, lap = this.viscLap, xs = this.xsph;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3, base = i * MAXNB, cnt = this.nbCount[i];
      let ax = 0, ay = 0, az = 0, wsum = 0, sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < cnt; k++) {
        const j = this.nb[base + k], j3 = j * 3;
        const dx = p[i3] - p[j3], dy = p[i3 + 1] - p[j3 + 1], dz = p[i3 + 2] - p[j3 + 2];
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 >= h2) continue;
        const r = Math.sqrt(r2);
        const vjx = v[j3] - v[i3], vjy = v[j3 + 1] - v[i3 + 1], vjz = v[j3 + 2] - v[i3 + 2];
        const wl = (m / (this.rho[j] || rho0)) * lap * (h - r);
        ax += wl * vjx; ay += wl * vjy; az += wl * vjz; wsum += wl;
        const wp = poly6 * (h2 - r2) ** 3 * m / (this.rho[j] || rho0);
        sx += wp * vjx; sy += wp * vjy; sz += wp * vjz;
      }
      let c = nu * dt; const stab = c * wsum;
      if (stab > 0.45) c *= 0.45 / stab;            // límite de estabilidad explícita
      this.dv[i3] = c * ax + xs * sx; this.dv[i3 + 1] = c * ay + xs * sy; this.dv[i3 + 2] = c * az + xs * sz;
    }
    for (let i = 0; i < n * 3; i++) { v[i] += this.dv[i]; x[i] = p[i]; }
    // 5) impulsos del fluido sobre los sólidos
    for (const b of this.rigidBodies) {
      const fi = b._fluidImpulse;
      if (!fi || !fi.n || b.static) continue;
      b.sleeping = false; b.sleepTimer = 0;
      b.vel.x += fi.x * b.invMass; b.vel.y += fi.y * b.invMass; b.vel.z += fi.z * b.invMass;
      const cx = fi.px / fi.n - b.pos.x, cy = fi.py / fi.n - b.pos.y, cz = fi.pz / fi.n - b.pos.z;
      const tx = cy * fi.z - cz * fi.y, ty = cz * fi.x - cx * fi.z, tz = cx * fi.y - cy * fi.x;
      b.angVel.x += tx * b.invI * 0.5; b.angVel.y += ty * b.invI * 0.5; b.angVel.z += tz * b.invI * 0.5;
    }
    this.time += dt;
  }

  stats() {
    const n = this.n, v = this.v, x = this.x, g = this.gravity;
    let ke = 0, pe = 0, vmax = 0, front = -Infinity, rhoAvg = 0, hmax = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const s2 = v[i3] ** 2 + v[i3 + 1] ** 2 + v[i3 + 2] ** 2;
      ke += 0.5 * this.mass * s2;
      pe += -this.mass * (g.x * x[i3] + g.y * x[i3 + 1] + g.z * x[i3 + 2]);
      if (s2 > vmax) vmax = s2;
      if (x[i3 + 1] < this.bmin.y + 3 * this.spacing && x[i3] > front) front = x[i3];
      if (x[i3 + 1] > hmax) hmax = x[i3 + 1];
      rhoAvg += this.rho[i];
    }
    return { count: n, kinetic: ke, potential: pe, maxSpeed: Math.sqrt(vmax), front, maxHeight: hmax,
             meanDensity: n ? rhoAvg / n : 0, totalMass: n * this.mass };
  }
}
