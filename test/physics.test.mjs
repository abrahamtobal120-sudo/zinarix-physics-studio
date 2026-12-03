// Pruebas de los motores físicos de Zinarix Physics Studio (node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { RigidWorld, v3, getShape } from '../src/js/physics/rigid.js';
import { PBFFluid } from '../src/js/physics/fluid.js';
import { NBodySystem, solveKepler, elementsToState, GM_SUN } from '../src/js/physics/nbody.js';
import { Structure, buildWarrenBridge } from '../src/js/physics/structure.js';

test('rígidos: caída libre coincide con y = h − ½gt² (paso 1/480 s)', () => {
  const w = new RigidWorld({ fixedDt: 1 / 480, linDamp: 0, angDamp: 0, sleep: false });
  const b = w.addBody({ shape: 'sphere', size: 0.2, material: 'acero', pos: v3(0, 50, 0) });
  for (let i = 0; i < 480; i++) w.step(1 / 480);
  const expected = 50 - 0.5 * 9.80665 * 1;
  assert.ok(Math.abs(b.pos.y - expected) < 0.02, `y=${b.pos.y} esperado ${expected}`);
});

test('rígidos: la gravedad lunar se aplica (v = g·t)', () => {
  const w = new RigidWorld({ fixedDt: 1 / 240, linDamp: 0, gravity: v3(0, -1.62, 0) });
  const b = w.addBody({ shape: 'cube', size: 1, pos: v3(0, 100, 0) });
  for (let i = 0; i < 480; i++) w.step(1 / 240);
  assert.ok(Math.abs(b.vel.y + 1.62 * 2) < 1e-6);
});

test('rígidos: masa = densidad × volumen y momento de inercia correcto', () => {
  const w = new RigidWorld();
  const c = w.addBody({ shape: 'cube', size: 2, density: 1000 });
  assert.equal(c.mass, 8000);
  assert.ok(Math.abs(c.invI - 1 / (8000 * 4 / 6)) < 1e-12);
  const s = w.addBody({ shape: 'sphere', size: 1, density: 1000 });
  assert.ok(Math.abs(s.mass - 1000 * Math.PI / 6) < 1e-9);
  assert.ok(Math.abs(getShape('tet', 1).volume - 1 / (6 * Math.SQRT2)) < 1e-12);
});

test('rígidos: un cubo reposa sobre el suelo y se duerme', () => {
  const w = new RigidWorld();
  const b = w.addBody({ shape: 'cube', size: 1, pos: v3(0, 2, 0) });
  for (let i = 0; i < 600; i++) w.step(1 / 120);
  assert.ok(Math.abs(b.pos.y - 0.5) < 0.03, 'altura ' + b.pos.y);
  assert.ok(b.sleeping);
});

test('rígidos: colisión de esferas conserva el momento lineal', () => {
  const w = new RigidWorld({ gravity: v3(0, 0, 0), floor: false, linDamp: 0, angDamp: 0, sleep: false });
  const a = w.addBody({ shape: 'sphere', size: 1, density: 1000, pos: v3(-2, 5, 0), vel: v3(3, 0, 0), restitution: 0.9, friction: 0 });
  const b = w.addBody({ shape: 'sphere', size: 1, density: 1000, pos: v3(2, 5, 0), vel: v3(-1, 0, 0), restitution: 0.9, friction: 0 });
  const p0 = a.mass * a.vel.x + b.mass * b.vel.x;
  for (let i = 0; i < 240; i++) w.step(1 / 120);
  const p1 = a.mass * a.vel.x + b.mass * b.vel.x;
  assert.ok(Math.abs(p1 - p0) / Math.abs(p0) < 1e-6);
  assert.ok(a.vel.x < b.vel.x, 'tras el choque se separan');
});

test('rígidos: fricción — cubo sobre rampa de 25° desliza con μ bajo y se sostiene con μ alto', () => {
  const run = (mu) => {
    const w = new RigidWorld({ floor: false });
    const ang = 25 * Math.PI / 180, q = { w: Math.cos(ang / 2), x: 0, y: 0, z: Math.sin(ang / 2) };
    w.addBody({ shape: 'cube', size: 12, static: true, pos: v3(0, -3.2, 0), q, friction: 1 });
    const b = w.addBody({ shape: 'cube', size: 0.8, pos: v3(1.8, 4.95, 0), q, friction: mu * mu });
    const x0 = b.pos.x;
    for (let i = 0; i < 240; i++) w.step(1 / 120);
    return Math.abs(b.pos.x - x0);
  };
  assert.ok(run(0.1) > 0.5, 'μ = 0.1 < tan25° debe deslizar');
  assert.ok(run(0.9) < 0.1, 'μ = 0.9 > tan25° debe sostenerse');
});

test('rígidos: arrastre viscoso — velocidad terminal en agua ≈ teoría cuadrática', () => {
  const w = new RigidWorld({ fixedDt: 1 / 240, linDamp: 0, floor: false, fluidDensity: 998, fluidViscosity: 1e-3, sleep: false });
  const b = w.addBody({ shape: 'sphere', size: 0.3, material: 'acero', pos: v3(0, 1000, 0) });
  for (let i = 0; i < 240 * 20; i++) w.step(1 / 240);
  const A = Math.PI * 0.15 ** 2, g = 9.80665;
  const vt = Math.sqrt(2 * b.mass * g * (1 - 998 / 7850) / (998 * 0.47 * A));
  assert.ok(Math.abs(-b.vel.y - vt) / vt < 0.02, `v=${-b.vel.y} teoría ${vt}`);
});

test('fluido PBF: la masa se conserva y la densidad media es cercana a ρ0', () => {
  const f = new PBFFluid({ maxParticles: 3000, spacing: 0.05, restDensity: 1000, boundsMin: { x: 0, y: 0, z: 0 }, boundsMax: { x: 1, y: 1, z: 0.5 } });
  const n = f.addBlock({ x: 0, y: 0, z: 0 }, { x: 0.5, y: 0.5, z: 0.5 });
  for (let i = 0; i < 120; i++) f.step(1 / 120);
  const s = f.stats();
  assert.equal(s.count, n);
  assert.ok(Math.abs(s.totalMass - n * 1000 * 0.05 ** 3) < 1e-6);
  assert.ok(s.meanDensity > 850 && s.meanDensity < 1100, 'ρ media ' + s.meanDensity);
  for (let i = 0; i < n * 3; i++) assert.ok(Number.isFinite(f.x[i]));
});

test('fluido PBF: rotura de presa — el frente avanza sin superar la cota de Ritter', () => {
  const a = 0.6, H = 1.2;
  const f = new PBFFluid({ maxParticles: 4000, spacing: 0.05, boundsMin: { x: 0, y: 0, z: 0 }, boundsMax: { x: 3.2, y: 1.6, z: 0.5 } });
  f.addBlock({ x: 0, y: 0, z: 0 }, { x: a, y: H, z: 0.5 });
  for (let i = 0; i < 48; i++) f.step(1 / 120);     // t = 0.4 s
  const xf = f.stats().front, ritter = a + 2 * Math.sqrt(9.80665 * H) * 0.4;
  assert.ok(xf > a + 0.5, 'el frente avanza: ' + xf);
  assert.ok(xf < ritter, `frente ${xf} < Ritter ${ritter}`);
});

test('fluido: mayor viscosidad frena el flujo', () => {
  const run = (nu) => {
    const f = new PBFFluid({ maxParticles: 3000, spacing: 0.05, viscosity: nu, boundsMin: { x: 0, y: 0, z: 0 }, boundsMax: { x: 2, y: 1, z: 0.4 } });
    f.addBlock({ x: 0, y: 0, z: 0 }, { x: 0.5, y: 0.8, z: 0.4 });
    for (let i = 0; i < 40; i++) f.step(1 / 120);
    return f.stats().kinetic;
  };
  assert.ok(run(5e-2) < run(1e-6));
});

test('N-cuerpos: ecuación de Kepler', () => {
  for (const e of [0, 0.2, 0.7, 0.95]) for (const M of [0.1, 1, 3]) {
    const E = solveKepler(M, e);
    assert.ok(Math.abs(E - e * Math.sin(E) - M) < 1e-12);
  }
});

test('N-cuerpos: la Tierra está a ~0.983 UA el 1-ene-2000 (perihelio cercano)', () => {
  const st = elementsToState({ a: 1.00000261, e: 0.01671123, I: -0.00001531, L: 100.46457166, w: 102.93768193, O: 0 }, GM_SUN);
  const r = Math.hypot(...st.pos);
  assert.ok(Math.abs(r - 0.9833) < 0.001, 'r = ' + r);
});

test('N-cuerpos: año sideral ≈ 365.256 días y energía conservada', () => {
  const s = NBodySystem.solarSystem();
  const E0 = s.energy();
  const earth = s.find('Tierra'), sun = s.find('Sol');
  let prev = Math.atan2(earth.pos[1] - sun.pos[1], earth.pos[0] - sun.pos[0]), acc = 0, t = 0, period = null;
  while (t < 400) {
    s.step(0.25); t += 0.25;
    const a = Math.atan2(earth.pos[1] - sun.pos[1], earth.pos[0] - sun.pos[0]);
    let d = a - prev; if (d < -Math.PI) d += 2 * Math.PI; if (d > Math.PI) d -= 2 * Math.PI;
    acc += d; prev = a;
    if (acc >= 2 * Math.PI && period === null) period = t - (acc - 2 * Math.PI) / d * 0.25;
  }
  assert.ok(Math.abs(period - 365.256) < 0.1, 'período ' + period);
  assert.ok(Math.abs((s.energy() - E0) / E0) < 1e-9);
});

test('N-cuerpos: tercera ley de Kepler para Júpiter (T ≈ 4331 d)', () => {
  const T = 2 * Math.PI * Math.sqrt(5.20288700 ** 3 / (GM_SUN * (1 + 1 / 1047.3486)));
  assert.ok(Math.abs(T - 4330.6) < 5, 'T = ' + T);
});

test('N-cuerpos: colisión inelástica conserva masa y momento', () => {
  const s = new NBodySystem({ collisions: true });
  s.add({ name: 'A', gm: 1e-6, pos: [0, 0, 0], vel: [0.01, 0, 0], radius: 0.01 });
  s.add({ name: 'B', gm: 3e-6, pos: [0.05, 0, 0], vel: [-0.01, 0, 0], radius: 0.01 });
  const p0 = 1e-6 * 0.01 + 3e-6 * -0.01;
  for (let i = 0; i < 100 && s.bodies.length > 1; i++) s.step(0.1);
  assert.equal(s.bodies.length, 1);
  assert.ok(Math.abs(s.bodies[0].gm - 4e-6) < 1e-18);
  assert.ok(Math.abs(s.bodies[0].gm * s.bodies[0].vel[0] - p0) < 1e-15);
});

test('estructuras: carga de Euler y rigidez axial', () => {
  const st = new Structure();
  const a = st.addNode(0, 0, 0, 0, true), b = st.addNode(5, 0, 0);
  const bm = st.addBeam(a, b, { material: 'acero', A: 0.01, rg: 0.1 });
  assert.ok(Math.abs(bm.Pcr - Math.PI ** 2 * 210e9 * 0.01 * 0.01 / 25) < 1);
  assert.ok(Math.abs(bm.alpha - 5 / (210e9 * 0.01)) < 1e-20);
});

test('estructuras: barra colgante — fuerza axial = peso (equilibrio estático)', () => {
  const st = new Structure({ damping: 20, substeps: 30 });
  const top = st.addNode(0, 10, 0, 0, true), bot = st.addNode(0, 8, 0, 1000);
  const bm = st.addBeam(top, bot, { material: 'acero', A: 0.001 });
  st.finalize();
  for (let i = 0; i < 300; i++) st.step(1 / 60);
  const W = st.nodes[bot].m * 9.80665;
  assert.ok(Math.abs(bm.force - W) / W < 0.05, `N=${bm.force} W=${W}`);
});

test('estructuras: el puente resiste 40 t y colapsa con 2000 t', () => {
  const run = (mass) => {
    const st = new Structure({ groundY: 0 });
    const br = buildWarrenBridge(st, {});
    const keep = st.beams.map(b => b.sigmaU); st.beams.forEach(b => { b.sigmaU = Infinity; }); st.damping = 5;
    for (let i = 0; i < 90; i++) st.step(1 / 60);
    st.beams.forEach((b, i) => { b.sigmaU = keep[i]; }); st.damping = 0.2;
    st.addMovingLoad({ mass, speed: 10, path: br.path, x0: -29.9 });
    for (let i = 0; i < 60 * 7; i++) st.step(1 / 60);
    return st.stats().broken;
  };
  assert.equal(run(40000), 0);
  assert.ok(run(2000000) > 5);
});
