// =============================================================================
// Zinarix Physics Studio — Motor de cuerpos rígidos 3D
// -----------------------------------------------------------------------------
// Derivado de "Fable5PhysicsSandbox" (simulation.js), Copyright (c) 2026 l2icks0r!,
// licencia MIT — https://github.com/l2icks0r/Fable5PhysicsSandbox
// La detección de colisiones (SAT + recorte de caras, esfera-convexo analítico),
// el solver de impulsos secuenciales con fricción de Coulomb y el sistema de
// "sueño" provienen de ese proyecto.
//
// Aportaciones de Zinarix (MIT, Copyright (c) 2026 Zinarix):
//   * Conversión a módulo ES sin DOM (probado con node:test).
//   * Gravedad vectorial configurable en tiempo real.
//   * Tamaño, densidad (→ masa e inercia), fricción y restitución por cuerpo.
//   * Combinación de materiales por contacto (μ = √(μa·μb), e = max(ea, eb)).
//   * Cuerpos estáticos (masa infinita) para escenarios y estructuras.
//   * Medio viscoso: arrastre de Stokes + arrastre cuadrático + empuje de Arquímedes.
//   * Retícula espacial con tamaño de celda adaptativo y estadísticas de energía.
// =============================================================================

export const v3 = (x, y, z) => ({ x, y, z });
const add = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a, s) => v3(a.x * s, a.y * s, a.z * s);
const neg = (a) => v3(-a.x, -a.y, -a.z);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len2 = (a) => dot(a, a);
const norm = (a) => { const l = Math.sqrt(len2(a)) || 1; return mul(a, 1 / l); };
const clampN = (x, lo, hi) => x < lo ? lo : (x > hi ? hi : x);

export function qMul(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w
  };
}
export function qNormalize(q) {
  const l = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  q.w /= l; q.x /= l; q.y /= l; q.z /= l;
  return q;
}
export function quatAxes(q) {
  const { w, x, y, z } = q;
  return [
    v3(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)),
    v3(2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)),
    v3(2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y))
  ];
}
export function randomQuat(rng = Math.random) {
  const u1 = rng(), u2 = rng(), u3 = rng();
  const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
  return { w: a * Math.sin(2 * Math.PI * u2), x: a * Math.cos(2 * Math.PI * u2), y: b * Math.sin(2 * Math.PI * u3), z: b * Math.cos(2 * Math.PI * u3) };
}
function qIntegrate(q, w, h) {
  const dq = qMul({ w: 0, x: w.x, y: w.y, z: w.z }, q);
  q.w += 0.5 * h * dq.w; q.x += 0.5 * h * dq.x; q.y += 0.5 * h * dq.y; q.z += 0.5 * h * dq.z;
  qNormalize(q);
}

const rotateLocal = (b, v) => add(mul(b.axes[0], v.x), add(mul(b.axes[1], v.y), mul(b.axes[2], v.z)));

function makeConvexShape(name, verts, faceLoops) {
  const faces = faceLoops.map(loop => {
    let n = norm(cross(sub(verts[loop[1]], verts[loop[0]]), sub(verts[loop[2]], verts[loop[0]])));
    if (dot(n, verts[loop[0]]) < 0) { loop = loop.slice().reverse(); n = neg(n); }
    return { v: loop, n };
  });
  const edges = [], edgeDirs = [], seen = new Set();
  for (const f of faces) {
    for (let k = 0; k < f.v.length; k++) {
      const i = f.v[k], j = f.v[(k + 1) % f.v.length];
      const key = Math.min(i, j) + '_' + Math.max(i, j);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ i, j });
      const dir = norm(sub(verts[j], verts[i]));
      if (!edgeDirs.some(d => len2(cross(d, dir)) < 1e-6)) edgeDirs.push(dir);
    }
  }
  let radius = 0;
  for (const v of verts) radius = Math.max(radius, Math.sqrt(len2(v)));
  return { name, kind: 'convex', verts, faces, edges, edgeDirs, radius };
}

// ---------------- Formas (con tamaño) y sus propiedades de masa --------------
// size: arista del cubo, diámetro de la esfera, arista del tetraedro regular.
const shapeCache = new Map();
export function getShape(name, size) {
  const key = name + ':' + size;
  if (shapeCache.has(key)) return shapeCache.get(key);
  let s;
  if (name === 'cube') {
    const h = size / 2, verts = [];
    for (let i = 0; i < 8; i++) verts.push(v3((i & 1) ? h : -h, (i & 2) ? h : -h, (i & 4) ? h : -h));
    s = makeConvexShape('cube', verts, [[1, 3, 7, 5], [0, 2, 6, 4], [2, 3, 7, 6], [0, 1, 5, 4], [4, 5, 7, 6], [0, 1, 3, 2]]);
    s.volume = size ** 3;
    s.inertiaFactor = size * size / 6;          // I = m·a²/6
    s.cd = 1.05; s.area = size * size;
  } else if (name === 'tet') {
    const t = size / (2 * Math.SQRT2);
    const verts = [v3(t, t, t), v3(t, -t, -t), v3(-t, t, -t), v3(-t, -t, t)];
    s = makeConvexShape('tet', verts, [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]);
    s.volume = size ** 3 / (6 * Math.SQRT2);
    s.inertiaFactor = size * size / 20;         // I = m·a²/20 (tetraedro regular)
    s.cd = 0.8; s.area = Math.sqrt(3) / 4 * size * size;
  } else if (name === 'sphere') {
    const r = size / 2;
    s = { name: 'sphere', kind: 'sphere', r, radius: r };
    s.volume = 4 / 3 * Math.PI * r ** 3;
    s.inertiaFactor = 0.4 * r * r;              // I = 2/5·m·r²
    s.cd = 0.47; s.area = Math.PI * r * r;
  } else throw new Error('Forma desconocida: ' + name);
  s.size = size;
  shapeCache.set(key, s);
  return s;
}

export const MATERIALS = {
  madera:   { name: 'Madera',   density: 700,   friction: 0.5,  restitution: 0.3 },
  acero:    { name: 'Acero',    density: 7850,  friction: 0.42, restitution: 0.55 },
  hormigon: { name: 'Hormigón', density: 2400,  friction: 0.6,  restitution: 0.15 },
  goma:     { name: 'Goma',     density: 1100,  friction: 0.9,  restitution: 0.8 },
  hielo:    { name: 'Hielo',    density: 917,   friction: 0.03, restitution: 0.1 },
  plastico: { name: 'Plástico', density: 950,   friction: 0.35, restitution: 0.25 },
  plumon:   { name: 'Plumón',   density: 25,    friction: 0.5,  restitution: 0.05 }
};

export const DEFAULTS = {
  gravity: v3(0, -9.80665, 0),
  fixedDt: 1 / 120,
  solverIters: 10,
  baumgarte: 0.2,
  maxBias: 4.0,
  penSlop: 0.01,
  restThreshold: 0.8,
  linDamp: 0.01,
  angDamp: 0.05,
  rollResist: 1.2,
  floorHalf: 40,
  floorFriction: 0.5,
  floorRestitution: 0.25,
  floor: true,
  killY: -60,
  sleep: true,
  fluidDensity: 0,     // kg/m³ del medio (aire ≈ 1.225)
  fluidViscosity: 0,   // Pa·s del medio (aire ≈ 1.81e-5)
  maxBodies: 3000
};

const SLEEP_LIN2 = 0.02, SLEEP_ANG2 = 0.04, SLEEP_STEPS = 60, WAKE_SPEED2 = 1.0, WAKE_IMPULSE = 1.0;
const UP = v3(0, 1, 0);

let nextId = 1;

export class RigidWorld {
  constructor(opts = {}) {
    this.o = { ...DEFAULTS, ...opts };
    this.o.gravity = { ...(opts.gravity || DEFAULTS.gravity) };
    this.bodies = [];
    this.time = 0;
    this.acc = 0;
    this.lastContacts = 0;
    this.maxImpulse = 0;
    this.onRemove = null;
    this.listeners = [];   // fuerzas externas: fn(body, h)
  }
  setGravity(x, y, z) { this.o.gravity = v3(x, y, z); this.wakeAll(); }
  get gravity() { return this.o.gravity; }

  addBody(p = {}) {
    const shapeName = p.shape || 'cube';
    const size = p.size || 1;
    const shape = getShape(shapeName, size);
    const mat = p.material ? MATERIALS[p.material] : null;
    const density = p.density ?? mat?.density ?? 1000;
    const mass = p.mass ?? density * shape.volume;
    const q = p.q ? qNormalize({ ...p.q }) : { w: 1, x: 0, y: 0, z: 0 };
    const isStatic = !!p.static;
    const b = {
      id: nextId++,
      name: p.name || '',
      shape, size,
      pos: p.pos ? v3(p.pos.x, p.pos.y, p.pos.z) : v3(0, 5, 0),
      vel: p.vel ? v3(p.vel.x, p.vel.y, p.vel.z) : v3(0, 0, 0),
      q, axes: quatAxes(q),
      angVel: p.angVel ? v3(p.angVel.x, p.angVel.y, p.angVel.z) : v3(0, 0, 0),
      density, mass,
      invMass: isStatic ? 0 : 1 / mass,
      invI: isStatic ? 0 : 1 / (mass * shape.inertiaFactor),
      radius: shape.radius,
      friction: p.friction ?? mat?.friction ?? 0.5,
      restitution: p.restitution ?? mat?.restitution ?? 0.2,
      material: p.material || null,
      color: p.color || null,
      static: isStatic,
      sleeping: isStatic,
      sleepTimer: 0,
      touch: false,
      userData: p.userData || {}
    };
    this.bodies.push(b);
    if (this.bodies.length > this.o.maxBodies) {
      const idx = this.bodies.findIndex(x => !x.static);
      if (idx >= 0) this.removeBody(this.bodies[idx]);
    }
    return b;
  }

  /** Cambia densidad/masa/tamaño conservando la posición. */
  updateBody(b, p) {
    if (p.size !== undefined || p.shape !== undefined) {
      b.shape = getShape(p.shape || b.shape.name, p.size ?? b.size);
      b.size = b.shape.size; b.radius = b.shape.radius;
    }
    if (p.density !== undefined) { b.density = p.density; b.mass = p.density * b.shape.volume; }
    else if (p.size !== undefined) b.mass = b.density * b.shape.volume;
    if (p.mass !== undefined) { b.mass = p.mass; b.density = p.mass / b.shape.volume; }
    if (p.friction !== undefined) b.friction = p.friction;
    if (p.restitution !== undefined) b.restitution = p.restitution;
    if (p.static !== undefined) b.static = !!p.static;
    b.invMass = b.static ? 0 : 1 / b.mass;
    b.invI = b.static ? 0 : 1 / (b.mass * b.shape.inertiaFactor);
    if (b.static) { b.sleeping = true; b.vel = v3(0, 0, 0); b.angVel = v3(0, 0, 0); } else this.wake(b);
  }

  removeBody(b) {
    const i = this.bodies.indexOf(b);
    if (i < 0) return;
    this.bodies.splice(i, 1);
    for (const nb of this.bodies) {
      if (nb.sleeping && !nb.static && len2(sub(nb.pos, b.pos)) < (nb.radius + b.radius) ** 2 * 1.5) this.wake(nb);
    }
    if (this.onRemove) this.onRemove(b);
  }
  clear() { const old = this.bodies; this.bodies = []; if (this.onRemove) old.forEach(b => this.onRemove(b)); }
  wake(b) { if (b.static) return; b.sleeping = false; b.sleepTimer = 0; }
  wakeAll() { for (const b of this.bodies) this.wake(b); }
  applyImpulse(b, imp, point) {
    if (b.static) return;
    this.wake(b);
    b.vel = add(b.vel, mul(imp, b.invMass));
    if (point) b.angVel = add(b.angVel, mul(cross(sub(point, b.pos), imp), b.invI));
  }

  // ------------------------------------------------------------- broadphase
  buildGrid() {
    let maxR = 0.1;
    for (const b of this.bodies) if (b.radius > maxR) maxR = b.radius;
    const cell = 2 * maxR;
    this.cell = cell;
    const grid = new Map();
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.cx = Math.floor(b.pos.x / cell) + 512;
      b.cy = Math.floor(b.pos.y / cell) + 512;
      b.cz = Math.floor(b.pos.z / cell) + 512;
      const key = (b.cx << 20) | (b.cy << 10) | b.cz;
      const arr = grid.get(key);
      if (arr) arr.push(i); else grid.set(key, [i]);
    }
    return grid;
  }
  forEachNeighbor(grid, b, fn) {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const arr = grid.get(((b.cx + dx) << 20) | ((b.cy + dy) << 10) | (b.cz + dz));
      if (arr) for (const j of arr) fn(j);
    }
  }
  wakeChain(b, grid) {
    this.wake(b);
    this.forEachNeighbor(grid, b, (j) => {
      const nb = this.bodies[j];
      if (nb.sleeping && !nb.static && len2(sub(nb.pos, b.pos)) < (nb.radius + b.radius) ** 2) this.wake(nb);
    });
  }

  worldVerts(b) {
    if (b.shape.kind === 'sphere') {
      const r = b.shape.r, out = [];
      for (let i = 0; i < 8; i++) out.push(v3(b.pos.x + ((i & 1) ? r : -r), b.pos.y + ((i & 2) ? r : -r), b.pos.z + ((i & 4) ? r : -r)));
      return out;
    }
    return b.shape.verts.map(v => add(b.pos, rotateLocal(b, v)));
  }

  // ------------------------------------------------------------ narrowphase
  mat(A, B) { return { e: Math.max(A.restitution, B.restitution), mu: Math.sqrt(A.friction * B.friction) }; }

  convexConvex(A, B) {
    const vertsA = this.worldVerts(A), vertsB = this.worldVerts(B);
    const d = sub(B.pos, A.pos);
    const { e, mu } = this.mat(A, B);
    const contact = (p, n, pen) => ({ a: A, b: B, p, n, pen, e, mu });
    let bestFace = { sep: -Infinity };
    const faceAxes = (body, verts, otherVerts, isA) => {
      for (const f of body.shape.faces) {
        const n = rotateLocal(body, f.n);
        const faceD = dot(n, verts[f.v[0]]);
        let minProj = Infinity;
        for (const v of otherVerts) minProj = Math.min(minProj, dot(n, v));
        const sep = minProj - faceD;
        if (sep > bestFace.sep) bestFace = { sep, n, face: f, ref: body, refVerts: verts, isA };
      }
    };
    faceAxes(A, vertsA, vertsB, true);
    if (bestFace.sep > 0) return [];
    faceAxes(B, vertsB, vertsA, false);
    if (bestFace.sep > 0) return [];
    let bestEdge = { sep: -Infinity };
    for (const da of A.shape.edgeDirs) {
      const ea = rotateLocal(A, da);
      for (const db of B.shape.edgeDirs) {
        let L = cross(ea, rotateLocal(B, db));
        const l2 = len2(L);
        if (l2 < 1e-8) continue;
        L = mul(L, 1 / Math.sqrt(l2));
        if (dot(L, d) < 0) L = neg(L);
        let maxA = -Infinity, minB = Infinity;
        for (const v of vertsA) maxA = Math.max(maxA, dot(L, v));
        for (const v of vertsB) minB = Math.min(minB, dot(L, v));
        const sep = minB - maxA;
        if (sep > 0) return [];
        if (sep > bestEdge.sep) bestEdge = { sep, L, ea, eb: rotateLocal(B, db) };
      }
    }
    if (-bestEdge.sep < -bestFace.sep * 0.95 - 1e-3) {
      const supportEdge = (body, verts, dirW, sign, L) => {
        let best = null, bestProj = -Infinity;
        for (const ed of body.shape.edges) {
          const ev = sub(verts[ed.j], verts[ed.i]);
          if (len2(cross(ev, dirW)) > 1e-6 * len2(ev)) continue;
          const proj = sign * (dot(L, verts[ed.i]) + dot(L, verts[ed.j]));
          if (proj > bestProj) { bestProj = proj; best = ed; }
        }
        return best;
      };
      const eA = supportEdge(A, vertsA, bestEdge.ea, 1, bestEdge.L);
      const eB = supportEdge(B, vertsB, bestEdge.eb, -1, bestEdge.L);
      if (eA && eB) {
        const [c1, c2] = closestSegSeg(vertsA[eA.i], vertsA[eA.j], vertsB[eB.i], vertsB[eB.j]);
        return [contact(mul(add(c1, c2), 0.5), bestEdge.L, -bestEdge.sep)];
      }
    }
    const ref = bestFace.ref;
    const inc = ref === A ? B : A;
    const incVerts = ref === A ? vertsB : vertsA;
    const refVerts = bestFace.refVerts;
    const refN = bestFace.n;
    const n = bestFace.isA ? refN : neg(refN);
    let incFace = null, most = Infinity;
    for (const f of inc.shape.faces) {
      const facing = dot(rotateLocal(inc, f.n), refN);
      if (facing < most) { most = facing; incFace = f; }
    }
    let poly = incFace.v.map(i => incVerts[i]);
    const refLoop = bestFace.face.v;
    for (let k = 0; k < refLoop.length && poly.length; k++) {
      const p = refVerts[refLoop[k]], q = refVerts[refLoop[(k + 1) % refLoop.length]];
      const side = norm(cross(sub(q, p), refN));
      poly = clipPoly(poly, side, dot(side, p));
    }
    const faceD = dot(refN, refVerts[refLoop[0]]);
    const out = [];
    for (const pt of poly) {
      const sep = dot(refN, pt) - faceD;
      if (sep < 0) out.push(contact(pt, n, -sep));
    }
    if (!out.length) out.push(contact(mul(add(A.pos, B.pos), 0.5), n, -bestFace.sep));
    return out;
  }

  sphereSphere(A, B) {
    const d = sub(B.pos, A.pos);
    const rsum = A.shape.r + B.shape.r;
    const d2 = len2(d);
    if (d2 >= rsum * rsum) return [];
    const dist = Math.sqrt(d2) || 1e-9;
    const n = mul(d, 1 / dist);
    const p = add(A.pos, mul(n, A.shape.r - (rsum - dist) / 2));
    const { e, mu } = this.mat(A, B);
    return [{ a: A, b: B, p, n, pen: rsum - dist, e, mu }];
  }

  sphereConvex(S, C) {
    const verts = this.worldVerts(C);
    const P = S.pos, r = S.shape.r;
    const { e, mu } = this.mat(S, C);
    let inside = true, deepSep = -Infinity, deepN = null;
    const front = [];
    for (const f of C.shape.faces) {
      const n = rotateLocal(C, f.n);
      const sep = dot(n, P) - dot(n, verts[f.v[0]]);
      if (sep >= r) return [];
      if (sep > 0) { inside = false; front.push({ f, n, sep }); }
      else if (sep > deepSep) { deepSep = sep; deepN = n; }
    }
    if (inside) {
      const q = sub(P, mul(deepN, deepSep));
      return [{ a: S, b: C, p: q, n: neg(deepN), pen: r - deepSep, e, mu }];
    }
    let bestQ = null, bestD2 = Infinity;
    for (const { f, n, sep } of front) {
      const q = sub(P, mul(n, sep));
      let inPoly = true;
      for (let k = 0; k < f.v.length; k++) {
        const p1 = verts[f.v[k]], p2 = verts[f.v[(k + 1) % f.v.length]];
        if (dot(sub(q, p1), cross(sub(p2, p1), n)) > 0) { inPoly = false; break; }
      }
      if (inPoly) { if (sep * sep < bestD2) { bestD2 = sep * sep; bestQ = q; } continue; }
      for (let k = 0; k < f.v.length; k++) {
        const p1 = verts[f.v[k]], p2 = verts[f.v[(k + 1) % f.v.length]];
        const ev = sub(p2, p1);
        const t = clampN(dot(sub(P, p1), ev) / len2(ev), 0, 1);
        const cand = add(p1, mul(ev, t));
        const d2c = len2(sub(P, cand));
        if (d2c < bestD2) { bestD2 = d2c; bestQ = cand; }
      }
    }
    if (!bestQ || bestD2 >= r * r) return [];
    const dist = Math.sqrt(bestD2) || 1e-9;
    return [{ a: S, b: C, p: bestQ, n: mul(sub(bestQ, P), 1 / dist), pen: r - dist, e, mu }];
  }

  collide(A, B) {
    const aS = A.shape.kind === 'sphere', bS = B.shape.kind === 'sphere';
    if (aS && bS) return this.sphereSphere(A, B);
    if (aS) return this.sphereConvex(A, B);
    if (bS) return this.sphereConvex(B, A).map(c => ({ ...c, a: A, b: B, n: neg(c.n) }));
    return this.convexConvex(A, B);
  }

  // ------------------------------------------------------------------ solver
  prepContact(c, h) {
    const o = this.o;
    c.imB = c.b.sleeping ? 0 : c.b.invMass;
    c.iiB = c.b.sleeping ? 0 : c.b.invI;
    c.imA = (c.a && !c.a.sleeping) ? c.a.invMass : 0;
    c.iiA = (c.a && !c.a.sleeping) ? c.a.invI : 0;
    c.rb = sub(c.p, c.b.pos);
    c.ra = c.a ? sub(c.p, c.a.pos) : null;
    c.t1 = norm(Math.abs(c.n.x) > 0.9 ? cross(c.n, v3(0, 1, 0)) : cross(c.n, v3(1, 0, 0)));
    c.t2 = cross(c.n, c.t1);
    c.massN = effMass(c, c.n);
    c.massT1 = effMass(c, c.t1);
    c.massT2 = effMass(c, c.t2);
    const vn0 = dot(relVel(c), c.n);
    const bias = Math.min(o.maxBias, (o.baumgarte / h) * Math.max(0, c.pen - o.penSlop));
    const rest = vn0 < -o.restThreshold ? -c.e * vn0 : 0;
    c.target = Math.max(bias, rest);
    c.accN = 0; c.accT1 = 0; c.accT2 = 0;
  }

  /** Avanza dt segundos con paso fijo. Devuelve el número de subpasos. */
  advance(dt, maxSteps = 16) {
    this.acc += dt;
    let n = 0;
    const h = this.o.fixedDt;
    while (this.acc >= h && n < maxSteps) { this.step(h); this.acc -= h; n++; }
    if (n === maxSteps) this.acc = 0;
    return n;
  }

  step(h) {
    const o = this.o, bodies = this.bodies, g = o.gravity;
    this.time += h;
    let anyAwake = false;
    const rhoF = o.fluidDensity, eta = o.fluidViscosity;
    for (const b of bodies) {
      b.touch = false;
      if (b.sleeping) continue;
      anyAwake = true;
      // gravedad + empuje de Arquímedes del medio: a = g·(1 − ρf/ρ)
      const buoy = rhoF > 0 ? 1 - rhoF / b.density : 1;
      b.vel = add(b.vel, mul(g, buoy * h));
      // arrastre: Stokes (6πηr·v) + cuadrático (½ρf·Cd·A·|v|·v)
      if (rhoF > 0 || eta > 0) {
        const sp = Math.sqrt(len2(b.vel));
        if (sp > 1e-9) {
          const rEq = Math.cbrt(3 * b.shape.volume / (4 * Math.PI));
          const F = 6 * Math.PI * eta * rEq * sp + 0.5 * rhoF * b.shape.cd * b.shape.area * sp * sp;
          const dv = Math.min(sp, F * b.invMass * h);
          b.vel = mul(b.vel, 1 - dv / sp);
        }
      }
      for (const fn of this.listeners) fn(b, h);
      b.vel = mul(b.vel, 1 - o.linDamp * h);
      b.angVel = mul(b.angVel, 1 - o.angDamp * h);
    }
    if (!anyAwake) { this.lastContacts = 0; return; }

    const grid = this.buildGrid();
    const contacts = [];
    const FH = o.floor ? o.floorHalf : -1;
    const eF = o.floorRestitution, muF = o.floorFriction;

    if (o.floor) for (const b of bodies) {
      if (b.sleeping || b.pos.y > b.radius + 0.1) continue;
      const e = Math.max(eF, b.restitution), mu = Math.sqrt(muF * b.friction);
      if (b.shape.kind === 'sphere') {
        if (b.pos.y <= 0) continue;
        const q = v3(clampN(b.pos.x, -FH, FH), 0, clampN(b.pos.z, -FH, FH));
        const dq = sub(b.pos, q);
        const d2 = len2(dq), r = b.shape.r;
        if (d2 >= r * r) continue;
        const dist = Math.sqrt(d2) || 1e-9;
        contacts.push({ a: null, b, p: q, n: mul(dq, 1 / dist), pen: r - dist, e, mu });
        b.touch = true;
        continue;
      }
      const verts = this.worldVerts(b);
      const deep = 0.3 * Math.max(1, b.size);
      let under = false;
      for (const v of verts) {
        if (-v.y > deep && Math.abs(v.x) <= FH && Math.abs(v.z) <= FH) { under = true; break; }
      }
      if (under) continue;
      for (const v of verts) {
        if (v.y >= 0.02) continue;
        const depth = -v.y;
        const inset = Math.min(FH - Math.abs(v.x), FH - Math.abs(v.z));
        if (inset < 0 || inset < depth) continue;
        contacts.push({ a: null, b, p: v, n: UP, pen: Math.max(0, depth), e, mu });
        b.touch = true;
      }
      if (Math.abs(b.pos.x) + b.radius > FH || Math.abs(b.pos.z) + b.radius > FH) {
        for (const ed of b.shape.edges) {
          const p1 = verts[ed.i], p2 = verts[ed.j];
          for (let axis = 0; axis < 2; axis++) {
            const c1 = axis ? p1.z : p1.x, c2 = axis ? p2.z : p2.x;
            for (const bound of [-FH, FH]) {
              if ((c1 < bound) === (c2 < bound)) continue;
              const t = (bound - c1) / (c2 - c1);
              const y = p1.y + t * (p2.y - p1.y);
              if (y >= 0.02 || -y > deep) continue;
              const other = axis ? p1.x + t * (p2.x - p1.x) : p1.z + t * (p2.z - p1.z);
              if (Math.abs(other) > FH) continue;
              const p = axis ? v3(other, y, bound) : v3(bound, y, other);
              contacts.push({ a: null, b, p, n: UP, pen: Math.min(Math.max(0, -y), 0.05), e, mu });
              b.touch = true;
            }
          }
        }
      }
    }

    for (let i = 0; i < bodies.length; i++) {
      const A = bodies[i];
      if (A.sleeping) continue;
      this.forEachNeighbor(grid, A, (j) => {
        const B = bodies[j];
        if (B === A || (!B.sleeping && j <= i)) return;
        const r = A.radius + B.radius;
        if (len2(sub(B.pos, A.pos)) > r * r) return;
        if (B.sleeping && !B.static && len2(A.vel) > WAKE_SPEED2) this.wakeChain(B, grid);
        const cs = this.collide(A, B);
        if (cs.length) { A.touch = B.touch = true; for (const c of cs) contacts.push(c); }
      });
    }

    for (const c of contacts) this.prepContact(c, h);
    for (let it = 0; it < o.solverIters; it++) for (const c of contacts) solveContact(c);

    let maxImp = 0;
    for (const c of contacts) {
      if (c.accN > maxImp) maxImp = c.accN;
      if (c.accN < WAKE_IMPULSE) continue;
      if (c.a && c.a.sleeping && !c.a.static) this.wakeChain(c.a, grid);
      if (c.b.sleeping && !c.b.static) this.wakeChain(c.b, grid);
    }
    this.lastContacts = contacts.length;
    this.maxImpulse = maxImp;

    for (const b of bodies) {
      if (b.sleeping) continue;
      b.pos = add(b.pos, mul(b.vel, h));
      qIntegrate(b.q, b.angVel, h);
      b.axes = quatAxes(b.q);
      if (b.touch && b.shape.kind === 'sphere') b.angVel = mul(b.angVel, Math.max(0, 1 - o.rollResist * h));
      if (o.sleep && b.touch && len2(b.vel) < SLEEP_LIN2 && len2(b.angVel) < SLEEP_ANG2) {
        b.vel = mul(b.vel, 0.94);
        b.angVel = mul(b.angVel, 0.94);
        if (++b.sleepTimer >= SLEEP_STEPS) { b.sleeping = true; b.vel = v3(0, 0, 0); b.angVel = v3(0, 0, 0); }
      } else b.sleepTimer = Math.max(0, b.sleepTimer - 4);
    }
    for (let i = bodies.length - 1; i >= 0; i--) {
      if (bodies[i].pos.y < o.killY) { const gone = bodies[i]; bodies.splice(i, 1); if (this.onRemove) this.onRemove(gone); }
    }
  }

  // ------------------------------------------------------------- mediciones
  stats() {
    const g = this.o.gravity;
    let ke = 0, pe = 0, px = 0, py = 0, pz = 0, awake = 0, mass = 0;
    for (const b of this.bodies) {
      if (b.static) continue;
      mass += b.mass;
      ke += 0.5 * b.mass * len2(b.vel) + 0.5 * b.mass * b.shape.inertiaFactor * len2(b.angVel);
      pe += -b.mass * dot(g, b.pos);
      px += b.mass * b.vel.x; py += b.mass * b.vel.y; pz += b.mass * b.vel.z;
      if (!b.sleeping) awake++;
    }
    return { kinetic: ke, potential: pe, energy: ke + pe, momentum: Math.hypot(px, py, pz), awake, count: this.bodies.length, mass, contacts: this.lastContacts, maxImpulse: this.maxImpulse };
  }
}

function clipPoly(poly, n, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dp = dot(p, n) - d, dq = dot(q, n) - d;
    if (dp <= 0) out.push(p);
    if (dp * dq < 0) { const t = dp / (dp - dq); out.push(add(p, mul(sub(q, p), t))); }
  }
  return out;
}
function closestSegSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const c = dot(d1, r), b = dot(d1, d2);
  const denom = a * e - b * b;
  let s = denom > 1e-8 ? clampN((b * f - c * e) / denom, 0, 1) : 0;
  let t = (b * s + f) / e;
  if (t < 0) { t = 0; s = clampN(-c / a, 0, 1); }
  else if (t > 1) { t = 1; s = clampN((b - c) / a, 0, 1); }
  return [add(p1, mul(d1, s)), add(p2, mul(d2, t))];
}
function relVel(c) {
  const vb = add(c.b.vel, cross(c.b.angVel, c.rb));
  return c.a ? sub(vb, add(c.a.vel, cross(c.a.angVel, c.ra))) : vb;
}
function applyImp(c, P) {
  if (c.imB) { c.b.vel = add(c.b.vel, mul(P, c.imB)); c.b.angVel = add(c.b.angVel, mul(cross(c.rb, P), c.iiB)); }
  if (c.imA) { c.a.vel = sub(c.a.vel, mul(P, c.imA)); c.a.angVel = sub(c.a.angVel, mul(cross(c.ra, P), c.iiA)); }
}
function effMass(c, dir) {
  let k = c.imB + c.iiB * len2(cross(c.rb, dir));
  if (c.a) k += c.imA + c.iiA * len2(cross(c.ra, dir));
  return k > 0 ? 1 / k : 0;
}
function clampedImpulse(c, dir, dLambda, acc, lo, hi) {
  const old = c[acc];
  c[acc] = clampN(old + dLambda, lo, hi);
  const applied = c[acc] - old;
  if (applied !== 0) applyImp(c, mul(dir, applied));
}
function solveContact(c) {
  clampedImpulse(c, c.n, (c.target - dot(relVel(c), c.n)) * c.massN, 'accN', 0, Infinity);
  const maxF = c.mu * c.accN;
  clampedImpulse(c, c.t1, -dot(relVel(c), c.t1) * c.massT1, 'accT1', -maxF, maxF);
  clampedImpulse(c, c.t2, -dot(relVel(c), c.t2) * c.massT2, 'accT2', -maxF, maxF);
}
