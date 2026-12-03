// =============================================================================
// Zinarix Physics Studio — Experimento original: Sistema solar interactivo
// (c) 2026 Zinarix, MIT.
// Integración N-cuerpos (Sol + 8 planetas) desde los elementos keplerianos de
// J2000.0 (JPL). Gravedad personalizable (multiplicador de G), masas editables,
// estrella errante, asteroides y fusiones por colisión.
// =============================================================================
import { THREE } from '../engines/viewport.js';
import { NBodySystem, PLANETS, GM_SUN, AU_M, DAY_S, j2000ToDate } from '../physics/nbody.js';
import { Trail, Labels } from './helpers.js';

const AU = 10;   // unidades de escena por UA

export const solarExperiment = {
  id: 'solar', name: 'Sistema solar interactivo', category: 'Astrofísica', icon: '🪐', engine: 'scene',
  description: 'N-cuerpos con efemérides J2000 de JPL',
  equations: [
    'Gravitación de Newton:  d²r_i/dt² = Σ_j G·m_j·(r_j − r_i)/|r_j − r_i|³',
    'Integrador simpléctico de Yoshida (4.º orden): w1 = 1/(2 − 2^{1/3}),  w0 = −2^{1/3}/(2 − 2^{1/3})',
    'Ecuación de Kepler:  M = E − e·sin E ;  M = L − ϖ',
    'Tercera ley de Kepler:  T² = 4π²·a³/(G·(M☉ + m))',
    'Energía:  E = Σ ½·m_i·v_i² − Σ_{i<j} G·m_i·m_j/r_ij  (debe conservarse)',
    'Colisión inelástica:  v = (m1·v1 + m2·v2)/(m1 + m2)'
  ],
  presentation: 'r̈_i = Σ G·m_j (r_j − r_i)/|r_j − r_i|³',
  create: (ctx) => new SolarSystem(ctx)
};

// eclíptica (x, y, z) → escena (x, z, −y) con Y hacia arriba
const toScene = (p, s = AU) => new THREE.Vector3(p[0] * s, p[2] * s, -p[1] * s);

class SolarSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    ctx.viewport.root.add(this.group);
    ctx.viewport.grid.visible = false;
    ctx.viewport.scene.fog = null;
    this.labels = new Labels(ctx.viewport);
    this.opt = { daysPerSec: 20, integrator: 'yoshida4', gMult: 1, sunMass: 1, radiusScale: 1, showTrails: true, follow: 'Sol', distScale: 'lineal' };
    ctx.viewport.setHome(new THREE.Vector3(0, 28, 34), new THREE.Vector3(0, 0, 0));
    this.selected = null;
    this.build();
    ctx.viewport.onPick = (hit) => { const b = hit && hit.object.userData.nbody; this.selected = b || null; this.ctx.refreshSelection(); };
  }
  get time() { return this.sys.time; }

  build() {
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry && c.geometry.dispose(); }
    this.labels.clear();
    this.sys = NBodySystem.solarSystem({ integrator: this.opt.integrator });
    this.sys.G = this.opt.gMult;
    this.E0 = this.sys.energy();
    this.L0 = this.sys.angularMomentum();
    this.meshes = new Map();
    this.trails = new Map();
    this.crossings = new Map();
    this.periods = {};
    // campo de estrellas (posiciones pseudoaleatorias deterministas, solo decorativo)
    const sg = new THREE.BufferGeometry(); const sp = [];
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 2500; i++) { const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 1500; sp.push(r * Math.sqrt(1 - u * u) * Math.cos(th), r * u, r * Math.sqrt(1 - u * u) * Math.sin(th)); }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.group.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x9fb4d0, size: 1.2, sizeAttenuation: false })));
    this.sunLight = new THREE.PointLight(0xfff1d6, 3.0, 0, 0);
    this.group.add(this.sunLight);
    for (const b of this.sys.bodies) this.addMesh(b);
    this.syncVisual();
  }

  visualRadius(b) {
    // radios exagerados para que sean visibles (escala logarítmica, solo visual)
    const km = b.radius * AU_M / 1000;
    const r = b.name === 'Sol' ? 0.75 : 0.12 + 0.11 * Math.log10(Math.max(km, 100) / 1000);
    return r * this.opt.radiusScale * (b.name === 'Sol' ? 1 : 1.6);
  }
  addMesh(b) {
    const isSun = b.name === 'Sol';
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), isSun
      ? new THREE.MeshBasicMaterial({ color: 0xffd27a })
      : new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.8, emissive: new THREE.Color(b.color).multiplyScalar(0.08) }));
    m.userData.nbody = b;
    this.group.add(m);
    this.meshes.set(b.id, m);
    this.ctx.viewport.pickables.push(m);
    if (!isSun) this.trails.set(b.id, new Trail(this.group, new THREE.Color(b.color).multiplyScalar(0.8), this.ctx.tierSettings.trails, 0.6));
    if (b.name === 'Saturno') {
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.3, 2.2, 48), new THREE.MeshBasicMaterial({ color: 0xd9c89a, side: THREE.DoubleSide, transparent: true, opacity: 0.55 }));
      ring.rotation.x = -Math.PI / 2 + 0.47; m.add(ring);
    }
  }

  params() {
    const o = this.opt;
    return [
      { key: 'daysPerSec', label: 'Velocidad de la simulación', min: 0.1, max: 3650, value: o.daysPerSec, unit: 'días/s', log: true },
      { key: 'integrator', label: 'Integrador', type: 'select', value: o.integrator, options: [{ value: 'yoshida4', label: 'Yoshida simpléctico (4.º orden)' }, { value: 'verlet', label: 'Velocity-Verlet (2.º orden)' }] },
      { key: 'gMult', label: 'Gravedad personalizada (G / G₀)', min: 0.1, max: 5, step: 0.01, value: o.gMult },
      { key: 'sunMass', label: 'Masa del Sol (× M☉)', min: 0.05, max: 10, step: 0.01, value: o.sunMass },
      { key: 'radiusScale', label: 'Escala visual de los radios', min: 0.3, max: 4, step: 0.05, value: o.radiusScale },
      { key: 'showTrails', label: 'Mostrar órbitas', type: 'toggle', value: o.showTrails },
      { key: 'follow', label: 'Seguir con la cámara', type: 'select', value: o.follow, options: [{ value: '', label: '— libre —' }, ...this.sys.bodies.map(b => ({ value: b.name, label: b.name }))] },
      { type: 'buttons', buttons: [
        { key: 'rogue', label: 'Estrella errante', accent: true, onClick: () => this.addRogueStar() },
        { key: 'asteroid', label: 'Lanzar asteroides', onClick: () => this.addAsteroids(12) },
        { key: 'impactor', label: 'Impactor hacia la Tierra', onClick: () => this.addImpactor() },
        { key: 'j2000', label: 'Restaurar J2000', onClick: () => this.reset() }
      ] },
      { type: 'note', text: 'Distancias a escala real (1 UA = 10 unidades). Los radios se exageran solo para poder verlos. Las colisiones usan los radios físicos reales.' }
    ];
  }
  setParam(k, v) {
    this.opt[k] = v;
    if (k === 'integrator') this.sys.integrator = v;
    if (k === 'gMult') { this.sys.G = v; this.E0 = this.sys.energy(); }
    if (k === 'sunMass') { const s = this.sys.find('Sol'); if (s) { s.gm = GM_SUN * v; this.E0 = this.sys.energy(); } }
    if (k === 'showTrails') for (const t of this.trails.values()) t.line.visible = v;
  }
  setGravity(g) {
    // la gravedad global se interpreta como multiplicador relativo a la terrestre
    const rel = Math.hypot(g.x, g.y, g.z) / 9.80665;
    this.setParam('gMult', Math.max(0.01, rel)); this.ctx.refreshParams();
  }

  addRogueStar() {
    // estrella de 0.5 M☉ que cruza el plano a 25 UA/año desde 60 UA
    const b = this.sys.add({ name: 'Estrella errante', gm: GM_SUN * 0.5, pos: [-60, 8, 2], vel: [25 / 365.25, -2 / 365.25, 0], radius: 0.0023, color: '#ff8a5c' });
    this.addMesh(b); this.ctx.log('Estrella errante de 0.5 M☉ entrando desde 60 UA a ~119 km/s', 'warn'); this.ctx.refreshParams();
  }
  addAsteroids(n) {
    const sun = this.sys.find('Sol');
    for (let i = 0; i < n; i++) {
      const a = 2.2 + Math.random() * 1.1, th = Math.random() * Math.PI * 2, e = Math.random() * 0.15;
      const r = a * (1 - e), v = Math.sqrt(GM_SUN * this.sys.G * (1 + e) / r);
      const b = this.sys.add({ name: 'Asteroide ' + (this.sys.bodies.length), gm: 1e-16, pos: [sun.pos[0] + r * Math.cos(th), sun.pos[1] + r * Math.sin(th), (Math.random() - .5) * 0.1],
        vel: [sun.vel[0] - v * Math.sin(th), sun.vel[1] + v * Math.cos(th), 0], radius: 1e-7, color: '#c9c3b8' });
      this.addMesh(b);
    }
    this.ctx.log(`${n} asteroides en el cinturón principal (2.2–3.3 UA)`, 'ok');
  }
  addImpactor() {
    const earth = this.sys.find('Tierra'); if (!earth) return;
    const dir = [earth.vel[0], earth.vel[1], earth.vel[2]], vn = Math.hypot(...dir);
    const pos = [earth.pos[0] + dir[0] / vn * 0.05, earth.pos[1] + dir[1] / vn * 0.05, earth.pos[2]];
    const b = this.sys.add({ name: 'Impactor', gm: 1e-13, pos, vel: [earth.vel[0] - dir[0] / vn * 0.004, earth.vel[1] - dir[1] / vn * 0.004, earth.vel[2]], radius: 2e-6, color: '#ff5470' });
    this.sys.radiusScaleForCollisions = 1;
    this.addMesh(b); this.ctx.log('Impactor lanzado en dirección a la Tierra (velocidad relativa ≈ 6.9 km/s); la gravedad diferencial decide si impacta.', 'warn');
  }

  selection() {
    const b = this.selected; if (!b || !this.sys.bodies.includes(b)) return null;
    const sun = this.sys.find('Sol');
    const v = Math.hypot(...b.vel) * AU_M / DAY_S / 1000;
    const d = sun && b !== sun ? this.sys.distance(b, sun) : 0;
    return [
      { type: 'note', html: `<b>${b.name}</b><br>m = ${(b.gm / GM_SUN * 1.98847e30).toExponential(3)} kg<br>|v| = ${v.toFixed(2)} km/s<br>Distancia al Sol = ${d.toFixed(4)} UA${this.periods[b.name] ? `<br>Período medido = ${this.periods[b.name].toFixed(2)} días` : ''}` },
      { key: 'sel-mass', label: 'Masa relativa (× actual)', min: 0.01, max: 1000, value: 1, log: true, onChange: (x) => { b.gm = (b._gm0 || (b._gm0 = b.gm)) * x; this.E0 = this.sys.energy(); } },
      { type: 'buttons', buttons: [
        { key: 'sel-follow', label: 'Seguir', onClick: () => { this.opt.follow = b.name; this.ctx.refreshParams(); } },
        { key: 'sel-remove', label: 'Eliminar', danger: true, onClick: () => { this.removeBody(b); } }
      ] }
    ];
  }
  removeBody(b) {
    this.sys.bodies.splice(this.sys.bodies.indexOf(b), 1);
    const m = this.meshes.get(b.id); if (m) { this.group.remove(m); m.geometry.dispose(); }
    const t = this.trails.get(b.id); if (t) { this.group.remove(t.line); t.geo.dispose(); }
    this.meshes.delete(b.id); this.trails.delete(b.id); this.labels.remove(b.id);
    this.selected = null; this.E0 = this.sys.energy(); this.ctx.refreshSelection(); this.ctx.refreshOutliner();
  }

  step(dt) {
    const days = dt * this.opt.daysPerSec;
    const maxDt = 0.25;
    const before = this.sys.events.length;
    const sun = this.sys.find('Sol');
    const angBefore = new Map(this.sys.bodies.map(b => [b.id, sun ? Math.atan2(b.pos[1] - sun.pos[1], b.pos[0] - sun.pos[0]) : 0]));
    const n = this.sys.advance(days, maxDt);
    // medición de períodos siderales por cruce del eje +x heliocéntrico
    if (sun) for (const b of this.sys.bodies) {
      if (b === sun) continue;
      const a0 = angBefore.get(b.id), a1 = Math.atan2(b.pos[1] - sun.pos[1], b.pos[0] - sun.pos[0]);
      if (a0 !== undefined && a0 < 0 && a1 >= 0 && a1 - a0 < Math.PI) {
        const tc = this.sys.time;
        const last = this.crossings.get(b.id);
        if (last !== undefined) this.periods[b.name] = tc - last;
        this.crossings.set(b.id, tc);
      }
    }
    for (const e of this.sys.events.slice(before)) { this.ctx.log(`${j2000ToDate(e.t).toISOString().slice(0, 10)} · ${e.text}`, 'warn'); this.cleanupMeshes(); }
    return n;
  }
  cleanupMeshes() {
    const ids = new Set(this.sys.bodies.map(b => b.id));
    for (const [id, m] of this.meshes) if (!ids.has(id)) { this.group.remove(m); this.meshes.delete(id); this.labels.remove(id); const t = this.trails.get(id); if (t) { this.group.remove(t.line); this.trails.delete(id); } }
    this.ctx.refreshOutliner();
  }

  frame() { this.syncVisual(); }
  syncVisual() {
    const sun = this.sys.find('Sol');
    for (const b of this.sys.bodies) {
      const m = this.meshes.get(b.id); if (!m) continue;
      const p = toScene(b.pos);
      m.position.copy(p);
      const r = this.visualRadius(b); m.scale.setScalar(r);
      if (b === sun) this.sunLight.position.copy(p);
      const t = this.trails.get(b.id);
      if (t) { const last = t.n ? new THREE.Vector3(t.pos[(t.n - 1) * 3], t.pos[(t.n - 1) * 3 + 1], t.pos[(t.n - 1) * 3 + 2]) : null; if (!last || last.distanceTo(p) > 0.05) t.push(p.x, p.y, p.z); }
      if (!b.name.startsWith('Asteroide')) this.labels.set(b.id, b.name, { x: p.x, y: p.y + r * 1.2, z: p.z }, b === this.selected ? '#00c8ff' : '#c4cbd6');
    }
    const f = this.opt.follow && this.sys.find(this.opt.follow);
    if (f) {
      const p = toScene(f.pos), vp = this.ctx.viewport;
      const delta = p.clone().sub(vp.controls.target);
      vp.controls.target.add(delta); vp.camera.position.add(delta);
    }
  }

  charts() {
    const self = this;
    return [
      { id: 'dist', title: 'Distancia Tierra–Sol', xLabel: 't [días desde J2000]', yLabel: 'r [UA]', series: [{ key: 'rEarth', label: 'r Tierra', unit: 'UA' }, { key: 'rMars', label: 'r Marte', unit: 'UA' }],
        theory: () => {
          const out1 = [], out2 = [];
          const t1 = self.sys.time;
          const e = PLANETS[2], m = PLANETS[3];
          out1.push([0, e.a * (1 - e.e)], [Math.max(1, t1), e.a * (1 - e.e)]); out2.push([0, e.a * (1 + e.e)], [Math.max(1, t1), e.a * (1 + e.e)]);
          return [{ label: 'Perihelio a(1−e)', color: '#3ad29f', data: out1 }, { label: 'Afelio a(1+e)', color: '#ff5470', data: out2 },
            { label: 'Marte a(1±e)', color: '#c58bff', data: [[0, m.a * (1 - m.e)], [Math.max(1, t1), m.a * (1 - m.e)], [NaN, NaN], [0, m.a * (1 + m.e)], [Math.max(1, t1), m.a * (1 + m.e)]] }];
        } },
      { id: 'energia', title: 'Conservación: error relativo de energía y momento angular', xLabel: 't [días]', yLabel: 'error relativo', series: [{ key: 'dE', label: 'ΔE/E₀' }, { key: 'dL', label: 'ΔL/L₀' }] },
      { id: 'kepler', title: 'Tercera ley de Kepler (períodos medidos)', xLabel: 'a³ [UA³]', yLabel: 'T² [años²]', series: [{ key: 'kepler', label: 'Planetas', scatter: true }],
        theory: () => [{ label: 'T² = a³', color: '#ffb547', data: [[0, 0], [1000, 1000]] }] }
    ];
  }
  chartX(chart, s) { return s.t; }
  afterSample(charts) {
    // la gráfica de Kepler se recalcula entera con los períodos medidos
    const c = charts.get('kepler'); if (!c) return;
    const pts = [];
    for (const p of PLANETS) if (this.periods[p.name]) pts.push([p.a ** 3, (this.periods[p.name] / 365.25) ** 2]);
    c.setXY('kepler', pts);
  }
  sample() {
    const sun = this.sys.find('Sol'), earth = this.sys.find('Tierra'), mars = this.sys.find('Marte');
    const E = this.sys.energy(), L = this.sys.angularMomentum();
    return { t: this.sys.time, rEarth: earth && sun ? this.sys.distance(earth, sun) : undefined, rMars: mars && sun ? this.sys.distance(mars, sun) : undefined,
      dE: (E - this.E0) / Math.abs(this.E0), dL: (L - this.L0) / Math.abs(this.L0),
      vEarth: earth ? Math.hypot(...earth.vel) * AU_M / DAY_S / 1000 : undefined, bodies: this.sys.bodies.length };
  }
  hud() {
    const s = this.sample();
    const date = j2000ToDate(this.sys.time);
    return [['Fecha (UTC)', date.toISOString().slice(0, 10)], ['Días desde J2000', this.sys.time.toFixed(1)], ['Tierra–Sol', s.rEarth ? s.rEarth.toFixed(5) + ' UA' : '—'],
      ['v Tierra', s.vEarth ? s.vEarth.toFixed(3) + ' km/s' : '—'], ['ΔE/E₀', s.dE.toExponential(2)], ['Año sideral medido', this.periods.Tierra ? this.periods.Tierra.toFixed(3) + ' d' : 'midiendo…'], ['Cuerpos', this.sys.bodies.length]];
  }
  outliner() { return this.sys.bodies.filter(b => !b.name.startsWith('Asteroide')).map(b => ({ id: b.id, label: b.name, color: b.color, info: this.periods[b.name] ? this.periods[b.name].toFixed(1) + ' d' : '', selected: b === this.selected })); }
  selectById(id) { this.selected = this.sys.bodies.find(b => b.id === id) || null; if (this.selected) { this.opt.follow = this.selected.name; this.ctx.refreshParams(); } this.ctx.refreshSelection(); }
  reset() { this.opt.follow = 'Sol'; this.selected = null; this.build(); this.ctx.refreshParams && this.ctx.refreshParams(); this.ctx.refreshOutliner && this.ctx.refreshOutliner(); }
  scriptApi() { const self = this; return { system: () => self.sys, addBody: (p) => { const b = self.sys.add(p); self.addMesh(b); return b; }, GM_SUN }; }
  serialize() { return { opt: { ...this.opt }, time: this.sys.time, bodies: this.sys.bodies.map(b => ({ name: b.name, gm: b.gm, pos: b.pos, vel: b.vel, radius: b.radius, color: b.color })) }; }
  deserialize(s) {
    if (!s) return; Object.assign(this.opt, s.opt || {}); this.build();
    if (s.bodies) { for (const m of this.meshes.values()) this.group.remove(m); for (const t of this.trails.values()) this.group.remove(t.line); this.meshes.clear(); this.trails.clear(); this.labels.clear();
      this.sys.bodies = []; for (const b of s.bodies) this.addMesh(this.sys.add(b)); this.sys.time = s.time || 0; this.sys.G = this.opt.gMult; this.E0 = this.sys.energy(); this.L0 = this.sys.angularMomentum(); }
  }
  dispose() { this.labels.dispose(); this.ctx.viewport.grid.visible = true; this.ctx.viewport.scene.fog = new THREE.Fog(0x090b0f, 120, 600); this.ctx.viewport.onPick = null; }
}
