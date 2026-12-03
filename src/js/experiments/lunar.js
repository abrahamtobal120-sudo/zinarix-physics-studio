// =============================================================================
// Zinarix Physics Studio — Experimento original: Simulador de gravedad lunar
// (c) 2026 Zinarix, MIT.
// Dos laboratorios idénticos lado a lado: Tierra (con aire) y otro cuerpo
// celeste (sin atmósfera por defecto). Pruebas: martillo y pluma (Apollo 15,
// D. Scott, 1971), tiro parabólico, rebote y péndulo no lineal.
// Gravedades superficiales: NASA Planetary Fact Sheet.
// =============================================================================
import { THREE } from '../engines/viewport.js';
import { RigidWorld, v3 } from '../physics/rigid.js';
import { makeGround, RigidRenderer, Trail, Labels } from './helpers.js';

export const BODIES_G = {
  luna:    { name: 'Luna',    g: 1.62,  air: 0 },
  marte:   { name: 'Marte',   g: 3.71,  air: 0.020 },
  venus:   { name: 'Venus',   g: 8.87,  air: 65 },
  jupiter: { name: 'Júpiter (nivel de 1 bar)', g: 24.79, air: 0.16 },
  titan:   { name: 'Titán',   g: 1.352, air: 5.4 },
  pluton:  { name: 'Plutón',  g: 0.62,  air: 0 },
  tierra:  { name: 'Tierra',  g: 9.80665, air: 1.204 },
  custom:  { name: 'Personalizada', g: 1.62, air: 0 }
};
const AIR_MU = 1.81e-5;

export const lunarExperiment = {
  id: 'lunar', name: 'Simulador de gravedad lunar', category: 'Mecánica', icon: '🌙', engine: 'scene',
  description: 'Tierra vs. Luna: caída, tiro, rebote y péndulo',
  equations: [
    'Caída libre en vacío:  y(t) = h − ½·g·t²  →  t_caída = √(2h/g)',
    'Con aire:  m·dv/dt = −m·g + ½·ρ·Cd·A·v² + 6π·η·r·v ;  v_terminal = √(2mg/(ρ·Cd·A))',
    'Tiro parabólico:  R = v0²·sin(2θ)/g ,  h_max = v0²·sin²θ/(2g)',
    'Rebote:  h_n = h0·e^{2n}',
    'Péndulo:  θ̈ = −(g/L)·sin θ ;  T ≈ 2π√(L/g)·(1 + θ0²/16 + 11θ0⁴/3072)'
  ],
  presentation: 't = √(2h/g) ;  g☾ = 1.62 m/s²',
  create: (ctx) => new LunarLab(ctx)
};

class LunarLab {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    ctx.viewport.root.add(this.group);
    this.labels = new Labels(ctx.viewport);
    this.opt = { test: 'drop', other: 'luna', customG: 1.62, height: 1.6, v0: 3, angle: 45, restitution: 0.8, pendL: 1.5, pendAngle: 60, earthAir: true };
    ctx.viewport.setHome(new THREE.Vector3(0, 3.2, 9), new THREE.Vector3(0, 1.1, 0));
    ctx.viewport.setShadowArea(12, 20);
    ctx.viewport.grid.visible = false;
    this.build();
  }
  get time() { return this.t; }
  gOther() { return this.opt.other === 'custom' ? this.opt.customG : BODIES_G[this.opt.other].g; }

  build() {
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry && c.geometry.dispose(); }
    this.labels.clear();
    this.t = 0; this.acc = 0;
    this.results = { A: {}, B: {} };
    const sides = [
      { key: 'A', name: 'Tierra', g: 9.80665, rho: this.opt.earthAir ? 1.204 : 0, x: -2.6, color: 0x1d2a3a },
      { key: 'B', name: BODIES_G[this.opt.other].name, g: this.gOther(), rho: BODIES_G[this.opt.other].air, x: 2.6, color: 0x2b2b2e }
    ];
    this.labs = sides.map(s => {
      const grp = new THREE.Group(); grp.position.x = s.x; this.group.add(grp);
      const gnd = makeGround(4.6, s.color); grp.add(gnd);
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(4.6, 0.001, 4.6)), new THREE.LineBasicMaterial({ color: 0x1f8fff }));
      grp.add(edge);
      // regla vertical graduada
      const ruler = new THREE.Mesh(new THREE.BoxGeometry(0.04, 3, 0.04), new THREE.MeshStandardMaterial({ color: 0x7f8898 }));
      ruler.position.set(-2.1, 1.5, -1.5); grp.add(ruler);
      for (let y = 0; y <= 3.001; y += 0.25) { const tk = new THREE.Mesh(new THREE.BoxGeometry(y % 1 < 1e-6 ? 0.22 : 0.12, 0.012, 0.012), new THREE.MeshBasicMaterial({ color: 0xc4cbd6 })); tk.position.set(-2.0, y, -1.5); grp.add(tk); }
      const world = new RigidWorld({ gravity: v3(0, -s.g, 0), floorHalf: 2.3, fixedDt: 1 / 480, linDamp: 0, angDamp: 0.02, sleep: false,
        fluidDensity: s.rho, fluidViscosity: s.rho > 0 ? AIR_MU : 0, restThreshold: 0.05, floorRestitution: 0 });
      const rr = new RigidRenderer(grp, 16);
      return { ...s, grp, world, rr, trails: [], objs: [] };
    });
    this.setupTest();
  }

  setupTest() {
    const o = this.opt;
    for (const L of this.labs) {
      L.world.clear(); L.world.time = 0;
      for (const tr of L.trails) { L.grp.remove(tr.line); }
      L.trails = []; L.objs = [];
      if (L.pend) { L.grp.remove(L.pend); L.pend = null; }
      if (o.test === 'drop') {
        const hammer = L.world.addBody({ name: 'Martillo (acero)', shape: 'cube', size: 0.12, material: 'acero', pos: v3(-0.4, o.height + 0.06, 0) });
        const feather = L.world.addBody({ name: 'Pluma (plumón, ρ=4 kg/m³)', shape: 'sphere', size: 0.3, density: 4, friction: 0.5, restitution: 0.0, color: '#f4f1ea', pos: v3(0.4, o.height + 0.15, 0) });
        L.objs = [hammer, feather];
        hammer.restitution = 0;
        L.trails = [new Trail(L.grp, 0x1f8fff, 600), new Trail(L.grp, 0xffffff, 600)];
      } else if (o.test === 'projectile') {
        const th = o.angle * Math.PI / 180;
        const ball = L.world.addBody({ name: 'Proyectil', shape: 'sphere', size: 0.1, material: 'acero', restitution: 0, pos: v3(-2.1, 0.05, 0), vel: v3(o.v0 * Math.cos(th), o.v0 * Math.sin(th), 0) });
        L.world.o.floorHalf = 1000;
        L.objs = [ball];
        L.trails = [new Trail(L.grp, 0x00c8ff, 2000)];
      } else if (o.test === 'bounce') {
        const ball = L.world.addBody({ name: 'Pelota de goma', shape: 'sphere', size: 0.2, material: 'goma', restitution: o.restitution, friction: 0.9, pos: v3(0, o.height + 0.1, 0) });
        L.world.o.floorRestitution = o.restitution;
        L.objs = [ball];
        L.trails = [new Trail(L.grp, 0xffb547, 3000)];
        L.peaks = []; L.lastVy = 0;
      } else if (o.test === 'pendulum') {
        L.theta = o.pendAngle * Math.PI / 180; L.omega = 0; L.crossings = []; L.prevTheta = L.theta;
        const pg = new THREE.Group();
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, o.pendL, 6), new THREE.MeshStandardMaterial({ color: 0xc4cbd6 }));
        rod.position.y = -o.pendL / 2;
        const bob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 20, 12), new THREE.MeshStandardMaterial({ color: 0x1f8fff, metalness: 0.6, roughness: 0.3 }));
        bob.position.y = -o.pendL; bob.castShadow = true;
        const pivot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.05), new THREE.MeshStandardMaterial({ color: 0x5a616d }));
        pg.add(rod, bob); pg.position.y = o.pendL + 0.3;
        pivot.position.y = o.pendL + 0.3;
        L.grp.add(pg, pivot); L.pend = pg; L.pendPivot = pivot;
        L.trails = [new Trail(L.grp, 0x1f8fff, 1500)];
      }
    }
    this.t = 0;
    this.ctx.refreshOutliner && this.ctx.refreshOutliner();
  }

  params() {
    const o = this.opt;
    const ps = [
      { key: 'test', label: 'Prueba', type: 'select', value: o.test, options: [{ value: 'drop', label: 'Martillo y pluma (caída libre)' }, { value: 'projectile', label: 'Tiro parabólico' }, { value: 'bounce', label: 'Rebote de una pelota' }, { value: 'pendulum', label: 'Péndulo simple (no lineal)' }] },
      { key: 'other', label: 'Comparar con', type: 'select', value: o.other, options: Object.entries(BODIES_G).filter(([k]) => k !== 'tierra').map(([k, b]) => ({ value: k, label: `${b.name} — g = ${b.g} m/s²` })) },
      { key: 'customG', label: 'Gravedad personalizada', min: 0.05, max: 40, step: 0.01, value: o.customG, unit: 'm/s²' },
      { key: 'earthAir', label: 'Atmósfera terrestre (arrastre)', type: 'toggle', value: o.earthAir }
    ];
    if (o.test === 'drop' || o.test === 'bounce') ps.push({ key: 'height', label: 'Altura inicial h', min: 0.3, max: 2.8, step: 0.05, value: o.height, unit: 'm' });
    if (o.test === 'projectile') ps.push({ key: 'v0', label: 'Velocidad inicial v0', min: 1, max: 15, step: 0.1, value: o.v0, unit: 'm/s' }, { key: 'angle', label: 'Ángulo de lanzamiento θ', min: 5, max: 85, step: 1, value: o.angle, unit: '°' });
    if (o.test === 'bounce') ps.push({ key: 'restitution', label: 'Coeficiente de restitución e', min: 0.1, max: 0.98, step: 0.01, value: o.restitution });
    if (o.test === 'pendulum') ps.push({ key: 'pendL', label: 'Longitud L', min: 0.3, max: 2.4, step: 0.05, value: o.pendL, unit: 'm' }, { key: 'pendAngle', label: 'Amplitud θ0', min: 2, max: 170, step: 1, value: o.pendAngle, unit: '°' });
    ps.push({ type: 'button', key: 'repeat', label: 'Repetir prueba', accent: true, onClick: () => this.setupTest() });
    ps.push({ type: 'note', text: 'Cada laboratorio se integra con su propio motor rígido (paso fijo de 1/480 s). El de la Tierra incluye arrastre aerodinámico; los resultados se comparan con las fórmulas analíticas del vacío.' });
    return ps;
  }
  setParam(k, v) {
    this.opt[k] = v;
    if (k === 'test') { this.ctx.refreshParams(); this.ctx.resetCharts(); }
    if (['test', 'other', 'customG', 'earthAir'].includes(k)) { this.build(); this.ctx.resetCharts(); this.ctx.refreshParams(); return; }
    this.setupTest(); this.ctx.resetCharts();
  }
  setGravity(g) { this.opt.other = 'custom'; this.opt.customG = Math.max(0.01, Math.hypot(g.x, g.y, g.z)); this.build(); this.ctx.resetCharts(); this.ctx.refreshParams(); }

  step(dt) {
    const h = 1 / 480;
    this.acc += dt; let n = 0;
    while (this.acc >= h && n < 64) {
      this.t += h; this.acc -= h; n++;
      for (const L of this.labs) {
        if (this.opt.test === 'pendulum') { this.stepPendulum(L, h); continue; }
        L.world.step(h);
        L.objs.forEach((b, i) => {
          const r = this.results[L.key];
          if (this.opt.test === 'drop' && r['land' + i] === undefined && b.pos.y - (b.shape.kind === 'sphere' ? b.radius : b.size / 2) <= 0.002) r['land' + i] = this.t;
          if (this.opt.test === 'projectile' && r.range === undefined && this.t > 0.05 && b.pos.y <= b.radius + 0.002) r.range = b.pos.x + 2.1;
          if (this.opt.test === 'projectile') r.hmax = Math.max(r.hmax || 0, b.pos.y - 0.05);
          if (this.opt.test === 'bounce') { if (L.lastVy > 0 && b.vel.y <= 0) L.peaks.push(b.pos.y - b.radius); L.lastVy = b.vel.y; }
        });
      }
    }
    if (n === 64) this.acc = 0;
    return n;
  }
  stepPendulum(L, h) {
    // RK4 de θ̈ = −(g/L)·sin θ
    const g = L.g, len = this.opt.pendL;
    const f = (th) => -(g / len) * Math.sin(th);
    const k1t = L.omega, k1w = f(L.theta);
    const k2t = L.omega + 0.5 * h * k1w, k2w = f(L.theta + 0.5 * h * k1t);
    const k3t = L.omega + 0.5 * h * k2w, k3w = f(L.theta + 0.5 * h * k2t);
    const k4t = L.omega + h * k3w, k4w = f(L.theta + h * k3t);
    const prev = L.theta;
    L.theta += h / 6 * (k1t + 2 * k2t + 2 * k3t + k4t);
    L.omega += h / 6 * (k1w + 2 * k2w + 2 * k3w + k4w);
    if (prev > 0 && L.theta <= 0) { L.crossings.push(this.t); if (L.crossings.length >= 2) this.results[L.key].period = L.crossings[L.crossings.length - 1] - L.crossings[L.crossings.length - 2]; }
  }

  frame() {
    for (const L of this.labs) {
      if (this.opt.test === 'pendulum' && L.pend) {
        L.pend.rotation.z = L.theta;
        const bx = Math.sin(L.theta) * this.opt.pendL, by = this.opt.pendL + 0.3 - Math.cos(L.theta) * this.opt.pendL;
        L.trails[0] && L.trails[0].push(bx, by, 0);
      } else {
        L.rr.sync(L.world.bodies);
        L.objs.forEach((b, i) => L.trails[i] && L.trails[i].push(b.pos.x, b.pos.y, b.pos.z));
      }
      this.labels.set('lab' + L.key, `${L.name} · g = ${L.g.toFixed(3)} m/s²${L.rho > 0 ? ' · aire ' + L.rho + ' kg/m³' : ' · vacío'}`, { x: L.x - 2.2, y: 3.25, z: -1.5 }, L.key === 'A' ? '#00c8ff' : '#eef2f7');
    }
  }

  theoryFor(L) {
    const o = this.opt, g = L.g;
    if (o.test === 'drop') return Math.sqrt(2 * o.height / g);
    if (o.test === 'projectile') { const th = o.angle * Math.PI / 180; return { R: o.v0 ** 2 * Math.sin(2 * th) / g, H: (o.v0 * Math.sin(th)) ** 2 / (2 * g) }; }
    if (o.test === 'pendulum') { const th0 = o.pendAngle * Math.PI / 180; const T0 = 2 * Math.PI * Math.sqrt(o.pendL / g); return { T0, T: T0 * (1 + th0 ** 2 / 16 + 11 * th0 ** 4 / 3072) }; }
    return null;
  }

  charts() {
    const self = this, o = this.opt;
    if (o.test === 'drop') return [{ id: 'y', title: 'Altura vs. tiempo (caída libre)', xLabel: 't [s]', yLabel: 'y [m]',
      series: [{ key: 'yA0', label: 'Martillo Tierra' }, { key: 'yA1', label: 'Pluma Tierra' }, { key: 'yB0', label: 'Martillo ' + this.labs[1].name }, { key: 'yB1', label: 'Pluma ' + this.labs[1].name }],
      theory: () => self.labs.map((L, i) => ({ label: 'Vacío ' + L.name, color: i ? '#ffb547' : '#3ad29f', data: Array.from({ length: 80 }, (_, k) => { const t = k * 0.05; const y = o.height - 0.5 * L.g * t * t; return [t, y < 0 ? NaN : y]; }) })) },
      { id: 'v', title: 'Velocidad de caída', xLabel: 't [s]', yLabel: '|v| [m/s]', series: [{ key: 'vA0', label: 'Martillo Tierra' }, { key: 'vA1', label: 'Pluma Tierra' }, { key: 'vB0', label: 'Martillo ' + this.labs[1].name }, { key: 'vB1', label: 'Pluma ' + this.labs[1].name }] }];
    if (o.test === 'projectile') return [{ id: 'traj', title: 'Trayectorias y = f(x)', xLabel: 'x [m]', yLabel: 'y [m]', series: [{ key: 'trajA', label: 'Tierra', scatter: true }, { key: 'trajB', label: this.labs[1].name, scatter: true }],
      theory: () => self.labs.map((L, i) => { const th = o.angle * Math.PI / 180; const pts = []; for (let k = 0; k <= 120; k++) { const t = k * 0.03; const x = o.v0 * Math.cos(th) * t, y = o.v0 * Math.sin(th) * t - 0.5 * L.g * t * t; if (y < 0 && k > 0) break; pts.push([x, y]); } return { label: 'Parábola ' + L.name, color: i ? '#ffb547' : '#3ad29f', data: pts }; }) }];
    if (o.test === 'bounce') return [{ id: 'yb', title: 'Altura de la pelota', xLabel: 't [s]', yLabel: 'y [m]', series: [{ key: 'yA0', label: 'Tierra' }, { key: 'yB0', label: this.labs[1].name }] },
      { id: 'peaks', title: 'Altura de cada rebote vs. h0·e^{2n}', xLabel: 'n', yLabel: 'h_n [m]', series: [{ key: 'pA', label: 'Tierra', scatter: true }, { key: 'pB', label: this.labs[1].name, scatter: true }],
        theory: () => [{ label: 'h0·e^{2n}', color: '#ffb547', data: Array.from({ length: 12 }, (_, n) => [n + 1, o.height * o.restitution ** (2 * (n + 1))]) }] }];
    return [{ id: 'theta', title: 'Ángulo del péndulo θ(t)', xLabel: 't [s]', yLabel: 'θ [°]', series: [{ key: 'thA', label: 'Tierra' }, { key: 'thB', label: this.labs[1].name }] }];
  }
  afterSample(charts) {
    if (this.opt.test === 'projectile') {
      const c = charts.get('traj'); if (!c) return;
      for (const L of this.labs) { const t = L.trails[0]; if (!t) continue; const pts = []; for (let i = 0; i < t.n; i += 3) pts.push([t.pos[i * 3] + 2.1, t.pos[i * 3 + 1] - 0.05]); c.setXY('traj' + L.key, pts); }
    }
    if (this.opt.test === 'bounce') {
      const c = charts.get('peaks'); if (!c) return;
      for (const L of this.labs) c.setXY('p' + L.key, (L.peaks || []).map((h, i) => [i + 1, h]));
    }
  }
  sample() {
    const s = { t: this.t };
    for (const L of this.labs) {
      if (this.opt.test === 'pendulum') { s['th' + L.key] = L.theta * 180 / Math.PI; continue; }
      L.objs.forEach((b, i) => { s[`y${L.key}${i}`] = b.pos.y - (b.shape.kind === 'sphere' ? b.radius : b.size / 2); s[`v${L.key}${i}`] = Math.hypot(b.vel.x, b.vel.y, b.vel.z); });
    }
    return s;
  }
  hud() {
    const out = [['Prueba', ({ drop: 'Martillo y pluma', projectile: 'Tiro parabólico', bounce: 'Rebote', pendulum: 'Péndulo' })[this.opt.test]], ['t', this.t.toFixed(3) + ' s']];
    for (const L of this.labs) {
      const r = this.results[L.key], th = this.theoryFor(L);
      if (this.opt.test === 'drop') {
        out.push([`${L.name}: martillo`, r.land0 ? `${r.land0.toFixed(3)} s (teoría ${th.toFixed(3)} s)` : 'cayendo…']);
        out.push([`${L.name}: pluma`, r.land1 ? `${r.land1.toFixed(3)} s` : 'cayendo…']);
      } else if (this.opt.test === 'projectile') {
        out.push([`${L.name}: alcance`, r.range !== undefined ? `${r.range.toFixed(3)} m (teoría ${th.R.toFixed(3)} m)` : 'en vuelo…']);
        out.push([`${L.name}: altura máx.`, `${(r.hmax || 0).toFixed(3)} m (teoría ${th.H.toFixed(3)} m)`]);
      } else if (this.opt.test === 'pendulum') {
        out.push([`${L.name}: período`, r.period ? `${r.period.toFixed(4)} s (≈ ${th.T.toFixed(4)} s; pequeña amplitud ${th.T0.toFixed(4)} s)` : 'midiendo…']);
      } else out.push([`${L.name}: rebotes`, (L.peaks || []).length]);
    }
    return out;
  }
  outliner() { return this.labs.flatMap(L => [{ id: 'lab' + L.key, label: `Laboratorio ${L.name}`, color: L.key === 'A' ? '#1f8fff' : '#c4cbd6', info: `g=${L.g.toFixed(2)}` }, ...L.objs.map(b => ({ id: L.key + b.id, label: '  ' + b.name, color: '#7f8898', info: b.mass.toFixed(3) + ' kg' }))]); }
  selectById() {}
  reset() { this.build(); }
  scriptApi() { const self = this; return { labs: () => self.labs, results: () => self.results, setTest: (t) => self.setParam('test', t) }; }
  serialize() { return { opt: { ...this.opt } }; }
  deserialize(s) { if (s && s.opt) { Object.assign(this.opt, s.opt); this.build(); } }
  dispose() { this.labels.dispose(); for (const L of this.labs) L.rr.dispose(); this.ctx.viewport.grid.visible = true; }
}
