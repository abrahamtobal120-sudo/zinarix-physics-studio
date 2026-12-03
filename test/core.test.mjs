import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreHardware, gpuClass, TIER_SETTINGS, TIERS } from '../src/js/core/hardware.js';
import { makeProject, parseProject, toCSV } from '../src/js/core/project.js';
import { volumetricState, sanitizeGLSL } from '../src/js/experiments/volumetric-scenes.js';

test('hardware: GPU por software → nivel bajo', () => {
  assert.equal(scoreHardware({ gpuName: 'Google SwiftShader', cores: 32, memGB: 64, benchMs: 2 }).tier, 'bajo');
});
test('hardware: equipo de gama alta → ultra', () => {
  assert.equal(scoreHardware({ gpuName: 'NVIDIA GeForce RTX 4080', cores: 16, memGB: 32, benchMs: 3, maxTex: 16384 }).tier, 'ultra');
});
test('hardware: integrada modesta → bajo/medio', () => {
  const t = scoreHardware({ gpuName: 'Intel(R) UHD Graphics 620', cores: 4, memGB: 8, benchMs: 20 }).tier;
  assert.ok(t === 'bajo' || t === 'medio');
});
test('hardware: clases de GPU y niveles definidos', () => {
  assert.equal(gpuClass('AMD Radeon RX 7900 XTX').cls, 'gama alta');
  for (const t of TIERS) assert.ok(TIER_SETTINGS[t].fluidParticles > 0);
});
test('proyecto: ida y vuelta JSON', () => {
  const p = makeProject({ experiment: 'sandbox', state: { a: 1 }, gravity: { x: 0, y: -1.62, z: 0 } });
  const q = parseProject(JSON.stringify(p));
  assert.equal(q.experiment, 'sandbox'); assert.equal(q.gravity.y, -1.62);
  assert.throws(() => parseProject('{"format":"otro"}'));
  assert.throws(() => parseProject('no json'));
});
test('CSV con metadatos y valores no finitos vacíos', () => {
  const csv = toCSV([{ t: 0, x: 1 }, { t: 0.1, x: NaN }], ['t', 'x'], { experimento: 'Prueba' });
  assert.equal(csv, '# experimento: Prueba\nt,x\n0,1\n0.1,\n');
});
test('escenas volumétricas: GLSL ASCII y retícula por nivel', () => {
  for (const id of ['fire', 'tornado', 'wind']) for (const tier of TIERS) {
    const s = volumetricState(id, tier);
    for (const code of Object.values(s.EDITOR_STATE)) assert.ok(!/[^\x00-\x7F]/.test(code));
    assert.ok(s.SOLVER_STATE.Nx >= 48);
    assert.ok(Object.keys(s.SIMULATION_STATE).length > 3);
  }
  assert.equal(sanitizeGLSL('// ρ·v² año'), '// rho*v^2 ano');
});
