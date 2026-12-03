// =============================================================================
// Zinarix Physics Studio — Experimento original: Rotura de una presa
// (c) 2026 Zinarix, MIT.
// Columna de líquido de anchura a y altura H retenida por una compuerta que se
// retira en t = 0. Se compara el frente de onda con:
//   · Ritter (1892), aguas someras sin fricción: x_f(t) = a + 2·√(g·H)·t  (cota superior)
//   · Variables adimensionales de Martin & Moyce (1952): Z = x_f/a,  T = t·√(2g/a)
// =============================================================================
import { THREE } from '../engines/viewport.js';
import { PBFFluid, LIQUIDS } from '../physics/fluid.js';
import { RigidWorld, MATERIALS, v3 } from '../physics/rigid.js';
import { RigidRenderer } from './helpers.js';

export const damBreakExperiment = {
  id: 'dam', name: 'Rotura de una presa', category: 'Fluidos', icon: '🌊', engine: 'scene',
  description: 'Líquido SPH/PBF que arrastra objetos flotantes',
  equations: [
    'Restricción de densidad (PBF):  C_i = ρ_i/ρ0 − 1,  ρ_i = Σ_j m·W_poly6(x_i − x_j, h)',
    'λ_i = −C_i / (Σ_k |∇_k C_i|² + ε);  Δx_i = (1/ρ0)·Σ_j (λ_i + λ_j + s_corr)·∇W_spiky',
    'Viscosidad física:  dv_i/dt = ν·Σ_j (m/ρ_j)(v_j − v_i)·∇²W_visc,  ∇²W_visc = 45/(π·h⁶)·(h − r)',
    'Frente de Ritter:  x_f(t) = a + 2·√(g·H)·t',
    'Adimensionales de Martin & Moyce:  Z = x_f/a ,  T = t·√(2g/a)',
    'Empuje sobre sólidos:  J = Σ m_p·Δx_p/Δt  (intercambio de impulso partícula–sólido)'
  ],
  presentation: 'ρ_i = Σ m·W(x_i − x_j, h) ;  x_f = a + 2√(gH)·t',
  create: (ctx) => new DamBreak(ctx)
};

class DamBreak {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    ctx.viewport.root.add(this.group);
    this.opt = { liquid: 'agua', density: LIQUIDS.agua.density, nu: LIQUIDS.agua.nu, width: 0.6, height: 1.2, floaters: 6, floaterMat: 'madera',
                 obstacle: true, iterations: 3, particles: ctx.tierSettings.fluidParticles, gravity: ctx.gravity };
    this.tank = { x: 3.2, y: 1.8, z: 0.6 };
    ctx.viewport.setHome(new THREE.Vector3(1.6, 2.4, 4.2), new THREE.Vector3(1.6, 0.5, 0.3));
    ctx.viewport.setShadowArea(4, 10);
    ctx.viewport.grid.visible = false;
    this.build();
  }
  get time() { return this.fluid.time; }

  build() {
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry && c.geometry.dispose(); }
    const o = this.opt, T = this.tank;
    const colVol = o.width * o.height * T.z;
    const spacing = Math.cbrt(colVol / o.particles);
    this.fluid = new PBFFluid({ maxParticles: o.particles + 50, spacing, restDensity: o.density, viscosity: o.nu, iterations: o.iterations,
      boundsMin: { x: 0, y: 0, z: 0 }, boundsMax: { x: T.x, y: T.y, z: T.z }, gravity: o.gravity });
    this.fluid.addBlock({ x: 0, y: 0, z: 0 }, { x: o.width, y: o.height, z: T.z }, spacing * 0.02);
    this.gate = { min: { x: o.width, y: 0, z: 0 }, max: { x: o.width + 0.04, y: T.y, z: T.z }, enabled: true };
    this.fluid.obstacles = [this.gate];
    if (o.obstacle) this.fluid.obstacles.push({ min: { x: 2.2, y: 0, z: 0.2 }, max: { x: 2.4, y: 0.32, z: 0.4 }, enabled: true });
    // Sólidos rígidos acoplados con el fluido
    this.world = new RigidWorld({ gravity: o.gravity, floorHalf: 100, sleep: false, fixedDt: 1 / 240, linDamp: 0.05 });
    const S = 20;   // paredes del tanque como cubos estáticos exteriores
    for (const [x, y, z] of [[-S / 2, S / 2 - 1, T.z / 2], [T.x + S / 2, S / 2 - 1, T.z / 2], [T.x / 2, S / 2 - 1, -S / 2], [T.x / 2, S / 2 - 1, T.z + S / 2]])
      this.world.addBody({ shape: 'cube', size: S, static: true, pos: v3(x, y, z) });
    if (o.obstacle) this.world.addBody({ shape: 'cube', size: 0.2, static: true, pos: v3(2.3, 0.1, 0.3) }), this.world.addBody({ shape: 'cube', size: 0.2, static: true, pos: v3(2.3, 0.3, 0.3) });
    this.floaters = [];
    for (let i = 0; i < o.floaters; i++) {
      const b = this.world.addBody({ name: 'Flotante', shape: i % 3 === 2 ? 'sphere' : 'cube', size: 0.14, material: o.floaterMat,
        pos: v3(1.2 + (i % 3) * 0.3, 0.07 + Math.floor(i / 3) * 0.16, 0.12 + (i % 2) * 0.32) });
      this.floaters.push(b);
    }
    this.fluid.rigidBodies = this.floaters;
    this.gateOpenedAt = 0;
    // ----- visualización -----
    const N = this.fluid.maxN;
    const geo = new THREE.SphereGeometry(spacing * 0.62, 8, 6);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.1 });
    this.particles = new THREE.InstancedMesh(geo, mat, N);
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particles.castShadow = false; this.particles.receiveShadow = true;
    this.particles.frustumCulled = false;
    this.group.add(this.particles);
    this.tmpM = new THREE.Matrix4(); this.tmpC = new THREE.Color();
    // tanque
    const glass = new THREE.Mesh(new THREE.BoxGeometry(T.x, T.y, T.z), new THREE.MeshPhysicalMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.06, roughness: 0.05, side: THREE.BackSide }));
    glass.position.set(T.x / 2, T.y / 2, T.z / 2);
    this.group.add(glass);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(T.x, T.y, T.z)), new THREE.LineBasicMaterial({ color: 0x1f8fff }));
    edges.position.copy(glass.position); this.group.add(edges);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(T.x + 0.2, 0.05, T.z + 0.2), new THREE.MeshStandardMaterial({ color: 0x1b1f26, roughness: 0.8 }));
    floor.position.set(T.x / 2, -0.025, T.z / 2); floor.receiveShadow = true; this.group.add(floor);
    this.gateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.04, T.y, T.z), new THREE.MeshStandardMaterial({ color: 0xb8c2cf, metalness: 0.6, roughness: 0.35 }));
    this.gateMesh.position.set(o.width + 0.02, T.y / 2, T.z / 2); this.gateMesh.castShadow = true; this.group.add(this.gateMesh);
    if (o.obstacle) {
      const ob = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.32, 0.2), new THREE.MeshStandardMaterial({ color: 0x5a616d, roughness: 0.7 }));
      ob.position.set(2.3, 0.16, 0.3); ob.castShadow = true; this.group.add(ob);
    }
    // escala métrica
    for (let x = 0; x <= T.x + 1e-6; x += 0.2) {
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.002, x % 1 < 1e-6 || Math.abs(x % 1 - 1) < 1e-6 ? 0.1 : 0.05), new THREE.MeshBasicMaterial({ color: 0x7f8898 }));
      tick.position.set(x, 0.002, T.z + 0.06); this.group.add(tick);
    }
    this.rigidRender = new RigidRenderer(this.group, 10);
    this.frontLog = [];
    this.syncVisual();
    this.ctx.refreshOutliner && this.ctx.refreshOutliner();
  }

  openGate() {
    if (!this.gate.enabled) return;
    this.gate.enabled = false;
    this.gateOpenedAt = this.fluid.time;
    this.ctx.log(`Compuerta abierta en t = ${this.fluid.time.toFixed(3)} s`, 'ok');
    this.ctx.refreshOutliner && this.ctx.refreshOutliner();
  }

  params() {
    const o = this.opt;
    return [
      { key: 'liquid', label: 'Líquido', type: 'select', value: o.liquid, options: Object.entries(LIQUIDS).map(([k, l]) => ({ value: k, label: `${l.name} — ρ=${l.density}, ν=${l.nu} m²/s` })) },
      { key: 'density', label: 'Densidad ρ0', min: 100, max: 15000, value: o.density, unit: 'kg/m³', log: true },
      { key: 'nu', label: 'Viscosidad cinemática ν', min: 1e-7, max: 5e-2, value: o.nu, unit: 'm²/s', log: true, format: (v) => v.toExponential(2) + ' m²/s' },
      { key: 'width', label: 'Anchura de la columna a', min: 0.3, max: 1.2, step: 0.05, value: o.width, unit: 'm' },
      { key: 'height', label: 'Altura de la columna H', min: 0.3, max: 1.5, step: 0.05, value: o.height, unit: 'm' },
      { key: 'floaters', label: 'Objetos flotantes', min: 0, max: 12, step: 1, value: o.floaters, digits: 0 },
      { key: 'floaterMat', label: 'Material de los objetos', type: 'select', value: o.floaterMat, options: ['madera', 'hielo', 'plastico', 'hormigon', 'acero'].map(k => ({ value: k, label: `${MATERIALS[k].name} (${MATERIALS[k].density} kg/m³)` })) },
      { key: 'obstacle', label: 'Obstáculo en el cauce', type: 'toggle', value: o.obstacle },
      { key: 'iterations', label: 'Iteraciones del solver', min: 1, max: 8, step: 1, value: o.iterations, digits: 0 },
      { key: 'particles', label: 'Partículas', min: 800, max: 16000, step: 100, value: o.particles, digits: 0 },
      { type: 'note', text: 'Los cambios de geometría, partículas y objetos se aplican al reiniciar. Densidad y viscosidad cambian en caliente.' },
      { type: 'buttons', buttons: [
        { key: 'gate', label: 'Abrir compuerta', accent: true, onClick: () => this.openGate() },
        { key: 'rebuild', label: 'Reiniciar con cambios', onClick: () => this.reset() }
      ] }
    ];
  }
  setParam(k, v) {
    this.opt[k] = v;
    if (k === 'liquid') { this.opt.density = LIQUIDS[v].density; this.opt.nu = LIQUIDS[v].nu; this.fluid.setDensity(this.opt.density); this.fluid.nu = this.opt.nu; this.ctx.refreshParams(); }
    if (k === 'density') this.fluid.setDensity(v);
    if (k === 'nu') this.fluid.nu = v;
    if (k === 'iterations') this.fluid.iterations = v;
  }
  setGravity(g) { this.opt.gravity = { ...g }; this.fluid.gravity = { ...g }; this.world.setGravity(g.x, g.y, g.z); }

  step(dt) {
    const h = 1 / 120;
    this.acc = (this.acc || 0) + dt;
    let n = 0;
    if (this.gate.enabled && this.fluid.time > 0.3) this.openGate();   // asentamiento inicial
    while (this.acc >= h && n < 3) {
      this.fluid.step(h);
      this.world.advance(h);
      this.acc -= h; n++;
    }
    if (n === 3) this.acc = 0;
    return n;
  }
  frame() { this.syncVisual(); }

  syncVisual() {
    const f = this.fluid, M = this.tmpM, C = this.tmpC;
    const vmax = Math.max(1.0, 2 * Math.sqrt(9.81 * this.opt.height));
    for (let i = 0; i < f.n; i++) {
      M.makeTranslation(f.x[i * 3], f.x[i * 3 + 1], f.x[i * 3 + 2]);
      this.particles.setMatrixAt(i, M);
      const s = Math.min(1, Math.hypot(f.v[i * 3], f.v[i * 3 + 1], f.v[i * 3 + 2]) / vmax);
      C.setRGB(0.05 + 0.85 * s * s, 0.35 + 0.6 * s, 0.95);
      this.particles.setColorAt(i, C);
    }
    this.particles.count = f.n;
    this.particles.instanceMatrix.needsUpdate = true;
    if (this.particles.instanceColor) this.particles.instanceColor.needsUpdate = true;
    this.gateMesh.visible = this.gate.enabled;
    this.rigidRender.sync(this.floaters);
  }

  charts() {
    const self = this;
    return [
      { id: 'frente', title: 'Frente de onda x_f(t) vs. teoría de Ritter', xLabel: 't desde la apertura [s]', yLabel: 'x_f [m]',
        series: [{ key: 'front', label: 'Frente medido', unit: 'm' }],
        theory: () => {
          const g = Math.abs(self.opt.gravity.y) || 9.81, a = self.opt.width, H = self.opt.height, out = [];
          for (let t = 0; t <= 1.2; t += 0.02) out.push([t, Math.min(self.tank.x, a + 2 * Math.sqrt(g * H) * t)]);
          return [{ label: 'Ritter x = a + 2√(gH)·t', color: '#ffb547', data: out }];
        } },
      { id: 'adim', title: 'Variables adimensionales (Martin & Moyce)', xLabel: 'T = t·√(2g/a)', yLabel: 'Z = x_f/a', series: [{ key: 'Z', label: 'Z medido', scatter: true }], x: 'T' },
      { id: 'energia', title: 'Energía del fluido', xLabel: 't [s]', yLabel: 'E [J]', series: [{ key: 'Ek', label: 'Cinética', unit: 'J' }, { key: 'Ep', label: 'Potencial', unit: 'J' }, { key: 'E', label: 'Total', unit: 'J' }] }
    ];
  }
  sample() {
    const s = this.fluid.stats();
    const g = Math.abs(this.opt.gravity.y) || 9.81, a = this.opt.width;
    const tOpen = this.gate.enabled ? null : this.fluid.time - this.gateOpenedAt;
    const front = tOpen === null ? null : Math.max(s.front, a);
    return { t: this.fluid.time, tOpen: tOpen ?? undefined, front: tOpen === null ? undefined : front, x_t: tOpen ?? undefined,
      Z: tOpen === null ? undefined : front / a, T: tOpen === null ? undefined : tOpen * Math.sqrt(2 * g / a),
      Ek: s.kinetic, Ep: s.potential, E: s.kinetic + s.potential, vmax: s.maxSpeed, rho: s.meanDensity, particles: s.count };
  }
  chartX(chart, sample) { if (chart.id === 'frente') return sample.tOpen; if (chart.id === 'adim') return sample.T; return sample.t; }
  hud() {
    const s = this.fluid.stats();
    return [['Partículas', s.count], ['Masa de líquido', s.totalMass.toFixed(1) + ' kg'], ['ρ media (SPH)', s.meanDensity.toFixed(0) + ' kg/m³'],
      ['Velocidad máx.', s.maxSpeed.toFixed(2) + ' m/s'], ['Frente', this.gate.enabled ? 'compuerta cerrada' : s.front.toFixed(3) + ' m'],
      ['ν', this.opt.nu.toExponential(2) + ' m²/s'], ['Objetos', this.floaters.length + ' (' + MATERIALS[this.opt.floaterMat].name + ')']];
  }
  outliner() {
    return [{ id: 'fluid', label: 'Líquido (' + LIQUIDS[this.opt.liquid].name + ')', color: '#1f8fff', info: this.fluid.n + ' part.' },
      { id: 'gate', label: 'Compuerta', color: '#b8c2cf', info: this.gate.enabled ? 'cerrada' : 'abierta' },
      ...this.floaters.map(b => ({ id: b.id, label: 'Flotante #' + b.id, color: '#b0794a', info: b.mass.toFixed(2) + ' kg' }))];
  }
  selectById(id) { if (id === 'gate') this.openGate(); }
  reset() { this.acc = 0; this.build(); }
  scriptApi() { const self = this; return { fluid: () => self.fluid, openGate: () => self.openGate(), stats: () => self.fluid.stats() }; }
  serialize() { return { opt: { ...this.opt } }; }
  deserialize(s) { if (s && s.opt) { Object.assign(this.opt, s.opt); this.build(); } }
  dispose() { this.rigidRender.dispose(); this.ctx.viewport.grid.visible = true; }
}
