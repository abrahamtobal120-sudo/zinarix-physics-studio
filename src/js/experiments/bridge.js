// =============================================================================
// Zinarix Physics Studio — Experimento original: Colapso de un puente
// (c) 2026 Zinarix, MIT.
// Puente de celosía Warren (barras de acero, XPBD) sobre un río. Un camión
// cruza el tablero; si la tensión de alguna barra supera su resistencia
// (tracción σ_u, aplastamiento o pandeo de Euler) la barra se rompe y la carga
// se redistribuye, lo que puede provocar un colapso progresivo.
// =============================================================================
import { THREE } from '../engines/viewport.js';
import { Structure, buildWarrenBridge, STRUCT_MATERIALS } from '../physics/structure.js';

export const bridgeExperiment = {
  id: 'bridge', name: 'Colapso de un puente', category: 'Estructuras', icon: '🌉', engine: 'scene',
  description: 'Celosía Warren con rotura por tensión y pandeo',
  equations: [
    'Rigidez axial:  k = E·A/L0  →  XPBD con α = 1/k,  α̃ = α/Δt²',
    'Δλ = (−C − α̃·λ)/(w_i + w_j + α̃),  C = |x_i − x_j| − L0',
    'Fuerza axial:  N = λ/Δt² ;  tensión σ = N/A',
    'Fallo por tracción:  σ ≥ σ_u',
    'Pandeo de Euler (biarticulada):  P_cr = π²·E·I/L0²,  I = A·r_g²',
    'Utilización:  U = σ/σ_u (tracción) ;  U = |N|/min(σ_u·A, P_cr) (compresión)'
  ],
  presentation: 'P_cr = π²EI / L² ;  σ = N/A ≥ σ_u → rotura',
  create: (ctx) => new BridgeCollapse(ctx)
};

class BridgeCollapse {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    ctx.viewport.root.add(this.group);
    this.opt = { truckMass: 40, speed: 12, material: 'acero', areaCm2: 120, rg: 0.12, span: 60, panels: 10, gravity: ctx.gravity, damping: 0.2 };
    ctx.viewport.setHome(new THREE.Vector3(42, 30, 58), new THREE.Vector3(0, 10, 0));
    ctx.viewport.setShadowArea(60, 80);
    ctx.viewport.grid.visible = false;
    this.selectedBeam = null;
    this.build();
  }
  get time() { return this.st.time; }

  build() {
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry && c.geometry.dispose(); }
    const o = this.opt;
    const half = o.span / 2;
    this.st = new Structure({ gravity: o.gravity, groundY: 0.3, substeps: 40, damping: 5,
      colliders: [{ min: { x: -half - 30, y: -1, z: -20 }, max: { x: -half + 2, y: 12, z: 20 } }, { min: { x: half - 2, y: -1, z: -20 }, max: { x: half + 30, y: 12, z: 20 } }] });
    this.bridge = buildWarrenBridge(this.st, { span: o.span, panels: o.panels, height: 7, width: 8, deckY: 12, material: o.material, A: o.areaCm2 / 1e4, rg: o.rg });
    // asentamiento estático con amortiguamiento alto (precarga del peso propio)
    const keep = this.st.beams.map(b => b.sigmaU);
    for (const b of this.st.beams) b.sigmaU = Infinity;
    for (let i = 0; i < 90; i++) this.st.step(1 / 60);
    this.st.beams.forEach((b, i) => { b.sigmaU = keep[i]; });
    for (const n of this.st.nodes) n.rest = [...n.x];
    this.st.damping = o.damping; this.st.time = 0; this.st.events = [];
    this.load = null;
    // ---- visual ----
    const ground = new THREE.MeshStandardMaterial({ color: 0x2a2f37, roughness: 0.95 });
    for (const s of [-1, 1]) {
      const bank = new THREE.Mesh(new THREE.BoxGeometry(32, 12, 40), ground);
      bank.position.set(s * (half + 14), 6, 0); bank.receiveShadow = true; bank.castShadow = true; this.group.add(bank);
      const road = new THREE.Mesh(new THREE.BoxGeometry(32, 0.2, 8), new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.8 }));
      road.position.set(s * (half + 14), 12.1, 0); this.group.add(road);
    }
    const river = new THREE.Mesh(new THREE.BoxGeometry(o.span + 8, 0.6, 60), new THREE.MeshStandardMaterial({ color: 0x0d3c6e, roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.85 }));
    river.position.set(0, 0, 0); river.receiveShadow = true; this.group.add(river);
    const bed = new THREE.Mesh(new THREE.BoxGeometry(o.span + 8, 0.2, 60), ground); bed.position.y = -0.4; this.group.add(bed);
    const nb = this.st.beams.length;
    const geo = new THREE.CylinderGeometry(1, 1, 1, 8, 1); geo.translate(0, 0.5, 0); geo.rotateX(Math.PI / 2);
    this.beamMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.6 }), nb);
    this.beamMesh.castShadow = true; this.beamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beamMesh.frustumCulled = false;
    this.group.add(this.beamMesh);
    this.ctx.viewport.pickables = [this.beamMesh];
    this.deck = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.35, 1), new THREE.MeshStandardMaterial({ color: 0x3b414b, roughness: 0.9 }), this.bridge.path.length);
    this.deck.castShadow = true; this.deck.receiveShadow = true; this.deck.frustumCulled = false; this.group.add(this.deck);
    this.truck = new THREE.Group();
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.6, 2.4), new THREE.MeshStandardMaterial({ color: 0x1f8fff, metalness: 0.3, roughness: 0.4 }));
    cab.position.set(3.2, 1.6, 0);
    const box = new THREE.Mesh(new THREE.BoxGeometry(6.5, 3.2, 2.5), new THREE.MeshStandardMaterial({ color: 0xe8ecf2, roughness: 0.6 }));
    box.position.set(-1.2, 1.9, 0);
    cab.castShadow = box.castShadow = true;
    this.truck.add(cab, box); this.truck.visible = false; this.group.add(this.truck);
    this.tmpM = new THREE.Matrix4(); this.tmpQ = new THREE.Quaternion(); this.tmpC = new THREE.Color();
    this.ctx.viewport.onPick = (hit) => { if (hit && hit.object === this.beamMesh) this.selectBeam(this.st.beams[hit.instanceId]); else this.selectBeam(null); };
    this.syncVisual();
    this.ctx.refreshOutliner && this.ctx.refreshOutliner();
  }

  launchTruck() {
    if (this.load && !this.load.free && this.load.onDeck) return this.ctx.toast('Ya hay un camión sobre el puente');
    this.st.loads = [];
    const x0 = this.st.nodes[this.bridge.path[0][0]].x[0];
    this.load = this.st.addMovingLoad({ mass: this.opt.truckMass * 1000, speed: this.opt.speed, path: this.bridge.path, x0: x0 + 0.01, name: 'Camión' });
    this.truck.visible = true;
    const W = this.opt.truckMass * 1000 * 9.80665;
    this.ctx.log(`Camión de ${this.opt.truckMass} t (peso ${(W / 1000).toFixed(0)} kN) a ${this.opt.speed} m/s`, 'ok');
  }

  selectBeam(b) { this.selectedBeam = b; this.ctx.refreshSelection(); }
  selection() {
    const b = this.selectedBeam; if (!b) return null;
    const mat = STRUCT_MATERIALS[b.material];
    return [
      { type: 'note', html: `<b>${b.kind}</b> (${mat.name})<br>L0 = ${b.L0.toFixed(2)} m · A = ${(b.A * 1e4).toFixed(0)} cm²<br>N = ${(b.force / 1000).toFixed(1)} kN ${b.force >= 0 ? '(tracción)' : '(compresión)'}<br>σ = ${(b.force / b.A / 1e6).toFixed(1)} MPa · σ_u = ${(b.sigmaU / 1e6).toFixed(0)} MPa<br>P_cr (Euler) = ${(b.Pcr / 1000).toFixed(0)} kN<br>Utilización = ${(b.util * 100).toFixed(1)} %${b.broken ? '<br><b style="color:#ff5470">ROTA</b>' : ''}` },
      { type: 'buttons', buttons: [
        { key: 'beam-weaken', label: 'Debilitar 50 %', onClick: () => { this.st.damageBeam(b, 0.5); this.ctx.refreshSelection(); } },
        { key: 'beam-break', label: 'Romper barra', danger: true, onClick: () => { this.st.damageBeam(b, 0); this.ctx.refreshSelection(); } }
      ] }
    ];
  }

  params() {
    const o = this.opt;
    return [
      { key: 'truckMass', label: 'Masa del camión', min: 1, max: 5000, value: o.truckMass, unit: 't', log: true },
      { key: 'speed', label: 'Velocidad del camión', min: 1, max: 40, step: 0.5, value: o.speed, unit: 'm/s' },
      { type: 'buttons', buttons: [
        { key: 'truck', label: 'Lanzar camión', accent: true, onClick: () => this.launchTruck() },
        { key: 'random-damage', label: 'Dañar barra al azar', onClick: () => { const alive = this.st.beams.filter(b => !b.broken && b.kind !== 'arriostramiento'); const b = alive[Math.floor(Math.random() * alive.length)]; if (b) { this.st.damageBeam(b, 0); this.selectBeam(b); } } }
      ] },
      { type: 'sep' },
      { key: 'material', label: 'Material de la estructura', type: 'select', value: o.material, options: Object.entries(STRUCT_MATERIALS).map(([k, m]) => ({ value: k, label: `${m.name} — E=${m.E / 1e9} GPa, σu=${m.sigmaU / 1e6} MPa` })) },
      { key: 'areaCm2', label: 'Área de la sección A', min: 20, max: 600, step: 5, value: o.areaCm2, unit: 'cm²' },
      { key: 'rg', label: 'Radio de giro r_g', min: 0.02, max: 0.4, step: 0.005, value: o.rg, unit: 'm' },
      { key: 'span', label: 'Vano', min: 24, max: 120, step: 4, value: o.span, unit: 'm' },
      { key: 'panels', label: 'Número de paneles', min: 4, max: 20, step: 1, value: o.panels, digits: 0 },
      { key: 'damping', label: 'Amortiguamiento estructural c/m', min: 0, max: 3, step: 0.05, value: o.damping, unit: '1/s' },
      { type: 'note', text: 'Material, sección, vano y paneles reconstruyen el puente. Haz clic en una barra para ver su esfuerzo y dañarla.' },
      { type: 'button', key: 'rebuild', label: 'Reconstruir puente', onClick: () => this.reset() }
    ];
  }
  setParam(k, v) {
    this.opt[k] = v;
    if (['material', 'areaCm2', 'rg', 'span', 'panels'].includes(k)) this.reset();
    if (k === 'damping') this.st.damping = v;
    if (k === 'truckMass' && this.load && !this.load.free) this.load.mass = v * 1000;
    if (k === 'speed' && this.load) this.load.speed = v;
  }
  setGravity(g) { this.opt.gravity = { ...g }; this.st.gravity = { ...g }; }

  step(dt) {
    const h = 1 / 60;
    this.acc = (this.acc || 0) + dt; let n = 0;
    const before = this.st.events.length;
    while (this.acc >= h && n < 4) { this.st.step(h); this.acc -= h; n++; }
    if (n === 4) this.acc = 0;
    for (const e of this.st.events.slice(before)) this.ctx.log(`t = ${e.t.toFixed(2)} s · ${e.text}`, 'warn');
    return n;
  }

  frame() { this.syncVisual(); if (this.selectedBeam && Math.random() < 0.1) this.ctx.refreshSelection(); }
  syncVisual() {
    const N = this.st.nodes, M = this.tmpM, Q = this.tmpQ, C = this.tmpC;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), z = new THREE.Vector3(0, 0, 1), s = new THREE.Vector3();
    this.st.beams.forEach((bm, i) => {
      if (bm.broken) { M.makeScale(0, 0, 0); this.beamMesh.setMatrixAt(i, M); return; }
      a.fromArray(N[bm.i].x); b.fromArray(N[bm.j].x);
      d.subVectors(b, a); const len = d.length(); d.normalize();
      Q.setFromUnitVectors(z, d);
      const r = Math.sqrt(bm.A) * 1.6;
      s.set(r, r, len);
      M.compose(a, Q, s);
      this.beamMesh.setMatrixAt(i, M);
      const u = Math.min(1, Math.abs(bm.util));
      if (bm === this.selectedBeam) C.setRGB(1, 1, 0.2);
      else if (u < 0.5) C.setRGB(0.12 + u * 1.4, 0.45 + u * 0.9, 1.0);
      else C.setRGB(1.0, 1.4 - u * 1.2, 1.6 - u * 1.6);
      this.beamMesh.setColorAt(i, C);
    });
    this.beamMesh.instanceMatrix.needsUpdate = true;
    if (this.beamMesh.instanceColor) this.beamMesh.instanceColor.needsUpdate = true;
    // tablero: losas entre nodos consecutivos (desaparecen si el cordón inferior se rompe)
    const path = this.bridge.path;
    for (let k = 0; k < path.length; k++) {
      if (k === path.length - 1) { M.makeScale(0, 0, 0); this.deck.setMatrixAt(k, M); continue; }
      const p0 = N[path[k][0]].x, p1 = N[path[k][1]].x, q0 = N[path[k + 1][0]].x, q1 = N[path[k + 1][1]].x;
      const intact = this.st.deckIntact({ path }, k);
      const cx = (p0[0] + p1[0] + q0[0] + q1[0]) / 4, cy = (p0[1] + p1[1] + q0[1] + q1[1]) / 4, cz = (p0[2] + p1[2] + q0[2] + q1[2]) / 4;
      a.set((q0[0] + q1[0] - p0[0] - p1[0]) / 2, (q0[1] + q1[1] - p0[1] - p1[1]) / 2, (q0[2] + q1[2] - p0[2] - p1[2]) / 2);
      const len = a.length(); a.normalize();
      Q.setFromUnitVectors(new THREE.Vector3(1, 0, 0), a);
      s.set(intact ? len : 0, 1, intact ? 8 : 0);
      M.compose(b.set(cx, cy + 0.2, cz), Q, s);
      this.deck.setMatrixAt(k, M);
    }
    this.deck.instanceMatrix.needsUpdate = true;
    if (this.load) {
      const p = this.st.loadPosition(this.load);
      this.truck.position.set(p[0], p[1] + 0.2, p[2]);
      this.truck.visible = this.load.free ? true : this.load.onDeck;
      if (this.load.free) this.truck.rotation.z = Math.max(-1.2, this.truck.rotation.z - 0.01);
      else this.truck.rotation.z = 0;
    }
  }

  charts() {
    return [
      { id: 'util', title: 'Utilización máxima de las barras', xLabel: 't [s]', yLabel: 'U = σ/σ_límite', series: [{ key: 'util', label: 'U máx.' }],
        theory: () => [{ label: 'Límite de rotura', color: '#ff5470', data: [[0, 1], [Math.max(1, this.st.time), 1]] }] },
      { id: 'flecha', title: 'Flecha máxima del tablero', xLabel: 't [s]', yLabel: 'δ [m]', series: [{ key: 'defl', label: 'δ máx.', unit: 'm' }] },
      { id: 'rotas', title: 'Barras rotas y tensión máxima', xLabel: 't [s]', yLabel: 'valor', series: [{ key: 'broken', label: 'Barras rotas' }, { key: 'stressMPa', label: 'σ máx. [MPa]' }] }
    ];
  }
  sample() {
    const s = this.st.stats();
    return { t: this.st.time, util: s.maxUtil, defl: s.maxDeflection, broken: s.broken, stressMPa: s.maxStress / 1e6, Ek: s.kinetic,
      truckX: this.load ? this.st.loadPosition(this.load)[0] : undefined };
  }
  hud() {
    const s = this.st.stats();
    return [['Barras', `${s.beams - s.broken}/${s.beams}`], ['Rotas', s.broken], ['Utilización máx.', (s.maxUtil * 100).toFixed(1) + ' %'],
      ['Tensión máx.', (s.maxStress / 1e6).toFixed(1) + ' MPa'], ['Flecha máx.', s.maxDeflection.toFixed(3) + ' m'], ['Masa del puente', (s.totalMass / 1000).toFixed(0) + ' t'],
      ['Camión', this.load ? (this.load.free ? 'en caída' : this.load.onDeck ? 'cruzando' : 'fuera del puente') : 'en espera']];
  }
  outliner() {
    const kinds = {};
    for (const b of this.st.beams) { kinds[b.kind] = kinds[b.kind] || { n: 0, broken: 0 }; kinds[b.kind].n++; if (b.broken) kinds[b.kind].broken++; }
    return Object.entries(kinds).map(([k, v]) => ({ id: k, label: k[0].toUpperCase() + k.slice(1), color: '#9aa4b1', info: `${v.n - v.broken}/${v.n}` }))
      .concat([{ id: 'truck', label: 'Camión', color: '#1f8fff', info: this.opt.truckMass + ' t' }]);
  }
  selectById(id) {
    if (id === 'truck') return this.launchTruck();
    const worst = this.st.beams.filter(b => b.kind === id && !b.broken).sort((a, b) => b.util - a.util)[0];
    if (worst) this.selectBeam(worst);
  }
  reset() { this.acc = 0; this.selectedBeam = null; this.build(); this.ctx.refreshSelection && this.ctx.refreshSelection(); }
  scriptApi() { const self = this; return { structure: () => self.st, launchTruck: () => self.launchTruck(), beams: () => self.st.beams, breakBeam: (i) => self.st.damageBeam(self.st.beams[i], 0) }; }
  serialize() { return { opt: { ...this.opt }, broken: this.st.beams.map((b, i) => b.broken ? i : -1).filter(i => i >= 0) }; }
  deserialize(s) { if (!s) return; Object.assign(this.opt, s.opt || {}); this.build(); for (const i of s.broken || []) if (this.st.beams[i]) this.st.damageBeam(this.st.beams[i], 0); }
  dispose() { this.ctx.viewport.onPick = null; this.ctx.viewport.grid.visible = true; }
}
