// =============================================================================
// Zinarix Physics Studio — Editor de escenarios: colisiones 3D y destrucción
// (c) 2026 Zinarix, MIT. Motor rígido derivado de Fable5PhysicsSandbox (MIT).
// =============================================================================
import { THREE } from '../engines/viewport.js';
import { RigidWorld, MATERIALS, randomQuat, v3 } from '../physics/rigid.js';
import { makeGround, RigidRenderer } from './helpers.js';

const MEDIA = {
  vacio:  { label: 'Vacío',                 rho: 0,     mu: 0 },
  aire:   { label: 'Aire (20 °C)',          rho: 1.204, mu: 1.81e-5 },
  agua:   { label: 'Agua (20 °C)',          rho: 998,   mu: 1.0e-3 },
  aceite: { label: 'Aceite de motor SAE 30', rho: 875,  mu: 0.29 },
  miel:   { label: 'Miel',                  rho: 1420,  mu: 10 }
};

export const sandboxExperiment = {
  id: 'sandbox', name: 'Editor de escenarios', category: 'Laboratorio', icon: '🧱', engine: 'scene',
  description: 'Colisiones 3D, materiales y destrucción de estructuras',
  equations: [
    'Newton–Euler:  m·dv/dt = m·g·(1 − ρf/ρ) + F_arrastre + Σ J_contacto ;  I·dω/dt = Σ r × J',
    'Arrastre:  F = 6π·η·r·v (Stokes) + ½·ρf·Cd·A·|v|·v (cuadrático)',
    'Contacto (impulsos secuenciales):  Jn = max(0, mN·(v_obj − vn)),  |Jt| ≤ μ·Jn  (Coulomb)',
    'Restitución:  vn⁺ = −e·vn⁻ ;  e = max(ea, eb),  μ = √(μa·μb)',
    'Estabilización de Baumgarte:  v_bias = (β/Δt)·max(0, δ − δ_slop)'
  ],
  presentation: 'm·dv/dt = m·g + Σ J ;  |Jt| ≤ μ·Jn',
  create: (ctx) => new Sandbox(ctx)
};

class Sandbox {
  constructor(ctx) {
    this.ctx = ctx;
    const vp = ctx.viewport;
    this.group = new THREE.Group();
    vp.root.add(this.group);
    this.ground = makeGround(80);
    this.group.add(this.ground);
    vp.pickables.push(this.ground);
    this.world = new RigidWorld({ floorHalf: 40, solverIters: ctx.tierSettings.rigidSolverIters, maxBodies: ctx.tierSettings.maxRigid, gravity: ctx.gravity });
    this.renderer = new RigidRenderer(this.group, ctx.tierSettings.sphereSegs);
    this.opt = { shape: 'cube', material: 'madera', size: 1, density: MATERIALS.madera.density, friction: MATERIALS.madera.friction,
                 restitution: MATERIALS.madera.restitution, speed: 25, medium: 'aire', floorFriction: 0.5, tool: 'drop' };
    this.applyMedium();
    this.selected = null;
    this.scriptHooks = [];
    vp.setHome(new THREE.Vector3(14, 10, 18), new THREE.Vector3(0, 2, 0));
    vp.setShadowArea(30, 60);
    vp.onPick = (hit, ray) => this.onPick(hit, ray);
    vp.onTransform = (obj) => this.onGizmo(obj);
    this.preset('torre');
  }

  get time() { return this.world.time; }
  setGravity(g) { this.world.setGravity(g.x, g.y, g.z); }
  applyMedium() { const m = MEDIA[this.opt.medium]; this.world.o.fluidDensity = m.rho; this.world.o.fluidViscosity = m.mu; this.world.wakeAll(); }

  params() {
    const o = this.opt;
    return [
      { key: 'shape', label: 'Forma a crear', type: 'select', value: o.shape, options: [{ value: 'cube', label: 'Cubo' }, { value: 'sphere', label: 'Esfera' }, { value: 'tet', label: 'Tetraedro' }] },
      { key: 'material', label: 'Material', type: 'select', value: o.material, options: Object.entries(MATERIALS).map(([k, m]) => ({ value: k, label: `${m.name} (${m.density} kg/m³)` })) },
      { key: 'size', label: 'Tamaño (arista/diámetro)', min: 0.2, max: 4, step: 0.05, value: o.size, unit: 'm' },
      { key: 'density', label: 'Densidad ρ', min: 5, max: 20000, value: o.density, unit: 'kg/m³', log: true },
      { key: 'friction', label: 'Coeficiente de fricción μ', min: 0, max: 1.5, step: 0.01, value: o.friction },
      { key: 'restitution', label: 'Coeficiente de restitución e', min: 0, max: 1, step: 0.01, value: o.restitution },
      { key: 'speed', label: 'Velocidad de lanzamiento', min: 1, max: 80, step: 0.5, value: o.speed, unit: 'm/s' },
      { type: 'sep' },
      { key: 'medium', label: 'Medio circundante (viscosidad)', type: 'select', value: o.medium, options: Object.entries(MEDIA).map(([k, m]) => ({ value: k, label: `${m.label} — ρ=${m.rho} kg/m³, η=${m.mu} Pa·s` })) },
      { key: 'floorFriction', label: 'Fricción del suelo', min: 0, max: 1.5, step: 0.01, value: o.floorFriction },
      { type: 'sep' },
      { type: 'buttons', buttons: [
        { key: 'p-torre', label: 'Torre', onClick: () => this.preset('torre') },
        { key: 'p-muro', label: 'Muro de ladrillos', onClick: () => this.preset('muro') },
        { key: 'p-piramide', label: 'Pirámide', onClick: () => this.preset('piramide') },
        { key: 'p-domino', label: 'Dominó', onClick: () => this.preset('domino') },
        { key: 'p-rampa', label: 'Plano inclinado', onClick: () => this.preset('rampa') },
        { key: 'p-lluvia', label: 'Lluvia de cuerpos', onClick: () => this.rain(40) }
      ] },
      { type: 'buttons', buttons: [
        { key: 'demolish', label: 'Bola de demolición', accent: true, onClick: () => this.wreckingBall() },
        { key: 'wake', label: 'Despertar todo', onClick: () => this.world.wakeAll() },
        { key: 'clear', label: 'Vaciar escena', danger: true, onClick: () => { this.select(null); this.world.clear(); this.ctx.refreshOutliner(); } }
      ] },
      { type: 'note', text: 'Herramientas en la esquina del visor: soltar cuerpos con clic sobre el suelo, lanzar proyectiles desde la cámara o seleccionar para editar y mover con el gizmo.' }
    ];
  }
  setParam(key, v) {
    this.opt[key] = v;
    if (key === 'material') {
      const m = MATERIALS[v]; Object.assign(this.opt, { density: m.density, friction: m.friction, restitution: m.restitution });
      this.ctx.refreshParams();
    }
    if (key === 'medium') this.applyMedium();
    if (key === 'floorFriction') { this.world.o.floorFriction = v; this.world.wakeAll(); }
  }

  tools() {
    const t = this.opt.tool;
    return [
      { key: 'drop', label: '⬇ Soltar cuerpo', on: t === 'drop', onClick: () => this.setTool('drop') },
      { key: 'throw', label: '➶ Lanzar proyectil', on: t === 'throw', onClick: () => this.setTool('throw') },
      { key: 'select', label: '✥ Seleccionar / mover', on: t === 'select', onClick: () => this.setTool('select') },
      { key: 'erase', label: '✕ Borrar', on: t === 'erase', onClick: () => this.setTool('erase') }
    ];
  }
  setTool(t) { this.opt.tool = t; if (t !== 'select') this.ctx.viewport.transform.detach(); else if (this.selected) this.attachGizmo(); this.ctx.refreshTools(); }

  spawn(p) {
    const o = this.opt;
    const b = this.world.addBody({ shape: o.shape, size: o.size, material: o.material, density: o.density, friction: o.friction, restitution: o.restitution, q: randomQuat(), ...p });
    this.ctx.refreshOutliner();
    return b;
  }

  onPick(hit, ray) {
    const tool = this.opt.tool;
    if (tool === 'throw') {
      const dir = ray.direction.clone().normalize();
      const start = ray.origin.clone().addScaledVector(dir, 1.5);
      this.spawn({ shape: 'sphere', pos: v3(start.x, start.y, start.z), vel: v3(dir.x * this.opt.speed, dir.y * this.opt.speed, dir.z * this.opt.speed) });
      return;
    }
    const body = hit && hit.object.userData && hit.object.userData.body;
    if (tool === 'drop') {
      if (!hit) return;
      const p = hit.point;
      this.spawn({ pos: v3(p.x, p.y + 4 + this.opt.size, p.z), angVel: v3((Math.random() - .5) * 4, (Math.random() - .5) * 4, (Math.random() - .5) * 4) });
      return;
    }
    if (tool === 'erase') { if (body) { if (this.selected === body) this.select(null); this.world.removeBody(body); this.ctx.refreshOutliner(); } return; }
    this.select(body || null);
  }

  attachGizmo() {
    const m = this.selected && this.renderer.meshOf(this.selected);
    if (m && this.opt.tool === 'select') { this.ctx.viewport.transform.attach(m); this.ctx.viewport.transform.setMode('translate'); }
  }
  select(b) {
    this.selected = b; this.renderer.selected = b;
    this.ctx.viewport.transform.detach();
    this.renderer.sync(this.world.bodies);
    if (b) this.attachGizmo();
    this.ctx.refreshSelection(); this.ctx.refreshOutliner();
  }
  onGizmo(mesh) {
    const b = mesh.userData.body; if (!b) return;
    b.pos = v3(mesh.position.x, Math.max(mesh.position.y, b.radius * 0.5), mesh.position.z);
    b.vel = v3(0, 0, 0); b.angVel = v3(0, 0, 0);
    this.world.wake(b);
    if (b.static) b.sleeping = true;
  }

  selection() {
    const b = this.selected; if (!b) return null;
    const upd = (p) => { this.world.updateBody(b, p); this.ctx.refreshSelection(); };
    return [
      { type: 'note', html: `<b>${b.name || 'Cuerpo #' + b.id}</b> · ${({ cube: 'cubo', sphere: 'esfera', tet: 'tetraedro' })[b.shape.name]}<br>m = ${b.mass.toFixed(2)} kg · V = ${b.shape.volume.toFixed(3)} m³<br>|v| = ${Math.hypot(b.vel.x, b.vel.y, b.vel.z).toFixed(2)} m/s · y = ${b.pos.y.toFixed(2)} m` },
      { key: 'sel-size', label: 'Tamaño', min: 0.2, max: 6, step: 0.05, value: b.size, unit: 'm', onChange: (v) => upd({ size: v }) },
      { key: 'sel-density', label: 'Densidad ρ', min: 5, max: 20000, value: b.density, unit: 'kg/m³', log: true, onChange: (v) => upd({ density: v }) },
      { key: 'sel-mass', label: 'Masa m', min: 0.01, max: 1e6, value: b.mass, unit: 'kg', log: true, onChange: (v) => upd({ mass: v }) },
      { key: 'sel-friction', label: 'Fricción μ', min: 0, max: 1.5, step: 0.01, value: b.friction, onChange: (v) => upd({ friction: v }) },
      { key: 'sel-rest', label: 'Restitución e', min: 0, max: 1, step: 0.01, value: b.restitution, onChange: (v) => upd({ restitution: v }) },
      { key: 'sel-static', label: 'Estático (masa infinita)', type: 'toggle', value: b.static, onChange: (v) => upd({ static: v }) },
      { key: 'sel-color', label: 'Color', type: 'color', value: '#' + this.renderer.colorOf(b).getHexString(), onChange: (v) => { b.color = v; } },
      { type: 'buttons', buttons: [
        { key: 'sel-up', label: 'Impulso ↑', onClick: () => this.world.applyImpulse(b, v3(0, b.mass * 8, 0)) },
        { key: 'sel-dup', label: 'Duplicar', onClick: () => { const c = this.world.addBody({ shape: b.shape.name, size: b.size, density: b.density, friction: b.friction, restitution: b.restitution, material: b.material, color: b.color, static: b.static, q: { ...b.q }, pos: v3(b.pos.x + b.size * 1.2, b.pos.y + b.size, b.pos.z) }); this.select(c); } },
        { key: 'sel-focus', label: 'Encuadrar (F)', onClick: () => { const m = this.renderer.meshOf(b); if (m) this.ctx.viewport.focus(m); } },
        { key: 'sel-del', label: 'Eliminar', danger: true, onClick: () => { this.world.removeBody(b); this.select(null); } }
      ] }
    ];
  }

  outliner() {
    return this.world.bodies.slice(0, 250).map(b => ({ id: b.id, label: (b.name || ({ cube: 'Cubo', sphere: 'Esfera', tet: 'Tetraedro' })[b.shape.name]) + ' #' + b.id,
      color: '#' + this.renderer.colorOf(b).getHexString(), info: b.static ? 'estático' : b.sleeping ? 'reposo' : b.mass.toFixed(1) + ' kg', selected: b === this.selected }));
  }
  selectById(id) { this.select(this.world.bodies.find(b => b.id === id) || null); }

  // ---------------------------------------------------------------- escenas
  preset(name) {
    this.select(null);
    this.world.clear();
    this.world.time = 0;
    const W = this.world;
    if (name === 'torre') {
      for (let lvl = 0; lvl < 9; lvl++) for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) {
        if (i === 0 && k === 0) continue;   // torre hueca de 8 bloques por planta
        W.addBody({ name: 'Bloque', shape: 'cube', size: 1, material: 'hormigon', pos: v3(i * 1.0, 0.5 + lvl * 1.0, k * 1.0) });
      }
    } else if (name === 'muro') {
      for (let row = 0; row < 8; row++) for (let i = 0; i < 10; i++) {
        const off = (row % 2) * 0.5;
        W.addBody({ name: 'Ladrillo', shape: 'cube', size: 0.8, material: 'hormigon', color: '#a5523a', pos: v3(-4 + i * 0.82 + off, 0.4 + row * 0.8, 0) });
      }
    } else if (name === 'piramide') {
      const n = 7;
      for (let lvl = 0; lvl < n; lvl++) for (let i = 0; i < n - lvl; i++) for (let j = 0; j < n - lvl; j++)
        W.addBody({ name: 'Bloque', shape: 'cube', size: 1, material: 'madera', pos: v3((i - (n - lvl - 1) / 2) * 1.01, 0.5 + lvl, (j - (n - lvl - 1) / 2) * 1.01) });
    } else if (name === 'domino') {
      // fichas aproximadas con columnas de 3 cubos pequeños (formas isótropas del motor)
      for (let k = 0; k < 18; k++) {
        const a = k * 0.3, r = 7, x = Math.cos(a) * r, z = Math.sin(a) * r;
        for (let h = 0; h < 4; h++) W.addBody({ name: 'Ficha', shape: 'cube', size: 0.45, material: 'plastico', color: k === 0 ? '#ff5470' : '#e8ecf2', pos: v3(x, 0.225 + h * 0.45, z) });
      }
      W.addBody({ name: 'Disparador', shape: 'sphere', size: 0.8, material: 'acero', pos: v3(7, 3, -3), vel: v3(0, 0, 9) });
    } else if (name === 'rampa') {
      const ang = 25 * Math.PI / 180;
      W.addBody({ name: 'Rampa', shape: 'cube', size: 12, static: true, material: 'madera', color: '#3a414c', pos: v3(0, -3.2, 0), q: { w: Math.cos(ang / 2), x: 0, y: 0, z: Math.sin(ang / 2) } });
      const mats = ['hielo', 'madera', 'goma', 'acero'];
      mats.forEach((m, i) => W.addBody({ name: MATERIALS[m].name, shape: i === 3 ? 'sphere' : 'cube', size: 0.8, material: m, pos: v3(1.8, 4.95, -3 + i * 2), q: { w: Math.cos(ang / 2), x: 0, y: 0, z: Math.sin(ang / 2) } }));
      this.ctx.log('Plano inclinado de 25° (madera, μ=0.5): μ_ef = √(μ_rampa·μ_cuerpo); desliza si μ_ef < tan 25° ≈ 0.466 → hielo (0.12) desliza; madera (0.50) y goma (0.67) se sostienen; la esfera de acero rueda.', 'ok');
    }
    this.ctx.refreshOutliner && this.ctx.refreshOutliner();
  }
  rain(n) {
    for (let i = 0; i < n; i++) {
      const shapes = ['cube', 'sphere', 'tet'];
      this.world.addBody({ shape: shapes[i % 3], size: 0.6 + Math.random() * 0.8, material: Object.keys(MATERIALS)[i % 6],
        pos: v3((Math.random() - .5) * 10, 8 + Math.random() * 10, (Math.random() - .5) * 10), q: randomQuat(),
        angVel: v3((Math.random() - .5) * 6, (Math.random() - .5) * 6, (Math.random() - .5) * 6) });
    }
    this.ctx.refreshOutliner();
  }
  wreckingBall() {
    const b = this.world.addBody({ name: 'Bola de demolición', shape: 'sphere', size: 2, material: 'acero', pos: v3(-16, 3, 0.2), vel: v3(22, 2, 0) });
    this.ctx.log(`Bola de acero: m = ${b.mass.toFixed(0)} kg, v = 22 m/s, E = ${(0.5 * b.mass * 22 * 22 / 1000).toFixed(0)} kJ`, 'ok');
    this.ctx.refreshOutliner();
  }

  // ------------------------------------------------------------- simulación
  step(dt) {
    for (const h of this.scriptHooks) h(this.world.time, dt);
    return this.world.advance(dt);
  }
  frame() { this.renderer.sync(this.world.bodies); }
  reset() { this.preset('torre'); }

  charts() {
    return [
      { id: 'energia', title: 'Energía mecánica del sistema', xLabel: 't [s]', yLabel: 'E [J]', series: [{ key: 'Ek', label: 'Cinética', unit: 'J' }, { key: 'Ep', label: 'Potencial', unit: 'J' }, { key: 'E', label: 'Total', unit: 'J' }] },
      { id: 'contacto', title: 'Colisiones', xLabel: 't [s]', yLabel: 'valor', series: [{ key: 'contacts', label: 'Contactos activos' }, { key: 'awake', label: 'Cuerpos en movimiento' }, { key: 'impulse', label: 'Impulso máx. [N·s]' }] },
      { id: 'momento', title: 'Momento lineal total |p|', xLabel: 't [s]', yLabel: '|p| [kg·m/s]', series: [{ key: 'p', label: '|p|', unit: 'kg·m/s' }] }
    ];
  }
  sample() {
    const s = this.world.stats();
    return { t: this.world.time, Ek: s.kinetic, Ep: s.potential, E: s.energy, contacts: s.contacts, awake: s.awake, impulse: s.maxImpulse, p: s.momentum, bodies: s.count };
  }
  hud() {
    const s = this.world.stats();
    return [['Cuerpos', s.count], ['En movimiento', s.awake], ['Contactos', s.contacts], ['Energía cinética', s.kinetic.toFixed(1) + ' J'], ['Impulso máx.', s.maxImpulse.toFixed(2) + ' N·s'],
      ['Medio', MEDIA[this.opt.medium].label]];
  }

  // ------------------------------------------------------------- scripting
  scriptApi() {
    const W = this.world, self = this;
    const arr = (a, d) => Array.isArray(a) ? v3(a[0], a[1], a[2]) : (a && typeof a === 'object' ? v3(a.x, a.y, a.z) : d);
    return {
      addBody(p = {}) { const b = W.addBody({ ...p, pos: arr(p.pos, v3(0, 5, 0)), vel: arr(p.vel, v3(0, 0, 0)), angVel: arr(p.angVel, v3(0, 0, 0)) }); self.ctx.refreshOutliner(); return b; },
      removeBody(b) { W.removeBody(b); self.ctx.refreshOutliner(); },
      bodies: () => W.bodies,
      clear() { W.clear(); self.ctx.refreshOutliner(); },
      setMedium(name) { if (!MEDIA[name]) throw new Error('Medio desconocido: ' + name); self.opt.medium = name; self.applyMedium(); },
      impulse(b, x, y, z) { W.applyImpulse(b, v3(x, y, z)); },
      stats: () => W.stats(),
      onStep(fn) { self.scriptHooks.push(fn); },
      materials: MATERIALS
    };
  }
  clearScriptHooks() { this.scriptHooks = []; }

  serialize() {
    return { opt: { ...this.opt }, time: this.world.time, gravity: this.world.gravity,
      bodies: this.world.bodies.map(b => ({ name: b.name, shape: b.shape.name, size: b.size, pos: b.pos, q: b.q, vel: b.vel, angVel: b.angVel,
        density: b.density, friction: b.friction, restitution: b.restitution, static: b.static, color: b.color, material: b.material })) };
  }
  deserialize(s) {
    if (!s) return;
    Object.assign(this.opt, s.opt || {});
    this.applyMedium();
    this.world.clear(); this.world.time = s.time || 0;
    for (const b of s.bodies || []) this.world.addBody(b);
    this.ctx.refreshOutliner();
  }
  dispose() { this.renderer.dispose(); this.ctx.viewport.onPick = null; this.ctx.viewport.onTransform = null; }
}
