// =============================================================================
// Zinarix Physics Studio — Zinarix Script: programación de experimentos en JS
// (c) 2026 Zinarix, MIT.
// El código del usuario recibe el objeto `zx` y se ejecuta localmente.
// =============================================================================

export const SCRIPT_EXAMPLES = {
  sandbox: [
    { name: 'Cañón balístico (alcance vs. ángulo)', code: `// Lanza esferas de acero con distintos ángulos y registra su alcance.
// API: zx.addBody, zx.onStep, zx.plot, zx.log, zx.setGravity
zx.clear();
const v0 = 18;                       // m/s
const balas = [];
for (let ang = 15; ang <= 75; ang += 15) {
  const th = ang * Math.PI / 180;
  const b = zx.addBody({ shape: 'sphere', size: 0.5, material: 'acero',
    pos: [-30, 0.3, (ang - 45) / 5], vel: [v0 * Math.cos(th), v0 * Math.sin(th), 0] });
  balas.push({ b, ang, done: false });
}
zx.onStep((t) => {
  for (const s of balas) {
    if (!s.done && t > 0.2 && s.b.pos.y < 0.3) {
      s.done = true;
      const R = s.b.pos.x + 30, g = -zx.gravity().y;
      const teo = v0 * v0 * Math.sin(2 * s.ang * Math.PI / 180) / g;
      zx.log('θ=' + s.ang + '°  alcance ' + R.toFixed(2) + ' m  (vacío: ' + teo.toFixed(2) + ' m)');
    }
  }
  zx.plot('altura bala 45°', balas[2].b.pos.y);
});` },
    { name: 'Cuna de Newton', code: `// Cinco esferas de acero alineadas; la primera golpea a las demás.
zx.clear();
zx.setGravity(0, -9.81, 0);
for (let i = 0; i < 5; i++)
  zx.addBody({ shape: 'sphere', size: 1, material: 'acero', restitution: 0.98, friction: 0.0, pos: [i * 1.0, 0.5, 0] });
zx.addBody({ shape: 'sphere', size: 1, material: 'acero', restitution: 0.98, friction: 0.0, pos: [-4, 0.5, 0], vel: [6, 0, 0] });
zx.onStep(() => {
  const b = zx.bodies();
  zx.plot('v última esfera', b[4] ? b[4].vel.x : 0);
  zx.plot('v primera esfera', b[5] ? b[5].vel.x : 0);
});` },
    { name: 'Terminal en distintos medios', code: `// Esferas idénticas caen en aire, agua y aceite (cambiando el medio).
zx.clear();
zx.setMedium('agua');
const b = zx.addBody({ shape: 'sphere', size: 0.3, material: 'acero', pos: [0, 30, 0] });
zx.onStep(() => zx.plot('velocidad de caída [m/s]', -b.vel.y));
zx.log('Velocidad terminal teórica en agua (Cd=0.47): v = √(2·m·g·(1−ρf/ρ)/(ρf·Cd·A))');
const m = b.mass, A = Math.PI * 0.15 * 0.15, g = 9.80665;
zx.log('≈ ' + Math.sqrt(2 * m * g * (1 - 998 / 7850) / (998 * 0.47 * A)).toFixed(3) + ' m/s');` }
  ],
  common: [
    { name: 'Registrar una magnitud', code: `// Disponible en todos los experimentos de escena:
// zx.experiment (instancia), zx.sample() (medidas actuales), zx.set(param, valor)
zx.onStep((t) => {
  const s = zx.sample();
  const k = Object.keys(s).find(k => k !== 't' && typeof s[k] === 'number');
  if (k) zx.plot(k, s[k]);
});
zx.log('Parámetros disponibles: ' + zx.params().join(', '));` }
  ]
};

export class ScriptRuntime {
  constructor(app) { this.app = app; this.running = false; this.hooks = []; this.plots = new Map(); }
  run(code, instance) {
    this.stop(instance);
    const app = this.app;
    const out = [];
    const log = (...a) => { const s = a.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' '); out.push(s); app.log('[script] ' + s); app.codeOutput(s); };
    const specific = instance.scriptApi ? instance.scriptApi() : {};
    const hooks = this.hooks;
    const zx = {
      ...specific,
      experiment: instance,
      log,
      time: () => instance.time,
      sample: () => instance.sample ? (instance.sample() || {}) : {},
      params: () => (instance.params ? instance.params() : []).filter(p => p.key && p.type !== 'button' && p.type !== 'buttons').map(p => p.key),
      set: (key, value) => { instance.setParam(key, value); app.refreshParams(); },
      setGravity: (x, y, z) => app.setGravity({ x, y, z }),
      gravity: () => ({ ...app.gravity }),
      plot: (name, value) => app.scriptPlot(name, instance.time, value),
      onStep: (fn) => { if (typeof fn !== 'function') throw new Error('onStep necesita una función'); hooks.push(fn); }
    };
    if (specific.onStep) zx.onStep = (fn) => { hooks.push(fn); };
    try {
      // eslint-disable-next-line no-new-func
      const fn = new Function('zx', '"use strict";\n' + code);
      fn(zx);
      this.running = true;
      app.codeOutput('✔ Script ejecutado' + (hooks.length ? ` · ${hooks.length} función(es) por paso activas` : ''), 'ok');
      return { ok: true };
    } catch (e) {
      app.codeOutput('✖ ' + e.name + ': ' + e.message, 'err');
      return { ok: false, error: e };
    }
  }
  tick(instance, dt) {
    if (!this.hooks.length) return;
    for (const h of this.hooks) {
      try { h(instance.time, dt); }
      catch (e) { this.app.codeOutput('✖ Error en onStep: ' + e.message, 'err'); this.stop(instance); break; }
    }
  }
  stop(instance) {
    this.hooks.length = 0;
    if (instance && instance.clearScriptHooks) instance.clearScriptHooks();
    this.running = false;
  }
}
