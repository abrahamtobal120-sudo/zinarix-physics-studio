// =============================================================================
// Zinarix Physics Studio — Experimentos volumétricos en GPU (solver Trinity)
// (c) 2026 Zinarix, MIT. Solver Navier–Stokes en GPU: Trinity (MIT).
// Todas las magnitudes se calculan a partir de los campos reales leídos de la
// GPU (plano medio z = Nz/2): velocidad, presión, temperatura y medio.
// Unidades de retícula: longitud en vóxeles (Δx = 1), tiempo en pasos (Δt = 1).
// =============================================================================
import { volumetricState, sanitizeGLSL, UNIFORM_LABELS, PROGRAM_NAMES, PROGRAM_LABELS } from './volumetric-scenes.js';

const NS_EQ = [
  'Navier–Stokes incompresible (Euler, ν numérica):  ∂v/∂t + (v·∇)v = −∇p + f ,  ∇·v = 0',
  'Advección semi-lagrangiana (RK4):  q(x, t+Δt) = q(x − ∫v dt, t)',
  'Proyección de presión (Jacobi):  ∇²p = ∇·v* ,  v = v* − ∇p',
  'Confinamiento de vorticidad (Fedkiw, Stam & Jensen 2001):  f = ε·Δx·(N × ω),  N = ∇|ω|/|∇|ω||'
];

const DEFS = {
  fire: {
    id: 'fire', name: 'Fuego y humo volumétrico', category: 'Fluidos', icon: '🔥', engine: 'volumetric', gpu: true,
    description: 'Combustión, flotabilidad y hollín en GPU',
    equations: [...NS_EQ,
      'Flotabilidad de Boussinesq:  f = g·[β(T − T0) − α·ρ_hollín]·ŷ',
      'Combustión de un paso:  ṁ_comb = −k·Y_comb·H(T − T_ign) ;  Q̇ = ΔH_c·ṁ_comb',
      'Enfriamiento:  T ← T0 + (T − T0)·r  (pérdida radiativa y de mezcla)',
      'Emisión térmica:  L ∝ B(T) ~ color de cuerpo negro × T⁴ (Stefan–Boltzmann)'],
    presentation: 'f = g·[β(T − T0) − α·ρ]ŷ ;  L ∝ σT⁴'
  },
  tornado: {
    id: 'tornado', name: 'Tornado', category: 'Fluidos', icon: '🌪', engine: 'volumetric', gpu: true,
    description: 'Cámara de vórtice tipo Ward en GPU',
    equations: [...NS_EQ,
      'Conservación del momento angular en la convergencia:  r·v_θ ≈ Γ/(2π) = cte.',
      'Vórtice de Rankine:  v_θ = V_max·r/R_c (r ≤ R_c) ;  V_max·R_c/r (r > R_c)',
      'Relación de remolino (Ward 1972):  S = Γ·r0 / (2Q) ,  Q = w_salida·π·r_e²',
      'Mesociclón (forzamiento en altura):  f_θ = k·h(y)·(v_θ,Rankine − v_θ) ;  estiramiento:  Dω_z/Dt ≈ ω_z·∂w/∂z',
      'Equilibrio ciclostrófico:  ∂p/∂r = ρ·v_θ²/r'],
    presentation: 'S = Γ·r0/(2Q) ;  ∂p/∂r = ρ v_θ²/r'
  },
  wind: {
    id: 'wind', name: 'Túnel de viento experimental', category: 'Fluidos', icon: '💨', engine: 'volumetric', gpu: true,
    description: 'Esfera, cilindro, NACA 0012 y cuerpo de Ahmed',
    equations: [...NS_EQ,
      'Estela medida a 1.5·d tras el modelo:  déficit Δu/U∞ = 1 − u_min/U∞ ;  semiancho b½ donde u = U∞ − Δu/2',
      'Kutta–Joukowski:  L′ = ρ·U∞·Γ ,  Γ = −∮ v·dl ,  C_l = 2Γ/(U∞·c)',
      'Teoría de perfil delgado (referencia):  C_l ≈ 2π·α',
      'Número de Strouhal:  St = f·d/U∞  (desprendimiento de vórtices de von Kármán)'],
    presentation: 'St = f·d/U∞ ;  L′ = ρ·U∞·Γ'
  },
  trinity: {
    id: 'trinity', name: 'Biblioteca Trinity', category: 'Fluidos', icon: '🧪', engine: 'volumetric', gpu: true,
    description: 'Escenas originales del proyecto Trinity (MIT)',
    equations: [...NS_EQ, 'Escenas y programas GLSL originales de Trinity © 2020 Jamie Portsmouth (MIT).'],
    presentation: '∂v/∂t + (v·∇)v = −∇p + f ,  ∇·v = 0'
  }
};

export const volumetricExperiments = Object.values(DEFS).map(def => ({ ...def, create: (ctx) => new VolumetricExperiment(ctx, def) }));

class VolumetricExperiment {
  constructor(ctx, def) {
    this.ctx = ctx; this.def = def;
    this.codeMode = 'glsl';
    this.metrics = {};
    this.lastRead = 0; this.lastFrame = -1;
    this.probe = []; this.crossings = [];
    this.preset = 'Dust devil';
    this.ready = this.init();
  }
  async init() {
    const state = this.def.id === 'trinity' ? null : volumetricState(this.def.id, this.ctx.tier);
    this.api = await this.ctx.volumetric.ensure();
    this.api.setRenderScale(this.ctx.tierSettings.volScale || 1);
    if (state) this.loadState(state);
    else this.loadState(this.api.presetState(this.preset));
    return this;
  }
  loadState(state) {
    const r = this.api.loadState(state);
    this.specs = this.api.uniformSpecs();
    if (!r) this.ctx.log('Error al compilar la escena volumétrica: ' + this.api.compileErrors.map(e => e.log).join('\n'), 'err');
    this.lastFrame = -1; this.probe = []; this.crossings = [];
    if (this.def.id === 'fire' && this.ctx.gravity) this.setGravity(this.ctx.gravity, true);
    this.ctx.refreshParams && this.ctx.refreshParams();
  }
  get time() { return this.api ? this.api.info().frame : 0; }
  setRunning(on) { this.api && this.api.setRunning(on); }
  setTimeScale(s) { if (this.api) this.api.timeScale = s; }
  setGravity(g, silent) {
    if (!this.api) return;
    if (this.def.id !== 'fire') { if (!silent) this.ctx.log('En este experimento la gravedad entra como flotabilidad; ajústala en sus parámetros.', 'warn'); return; }
    this.api.setUniform('gravedad', Math.hypot(g.x, g.y, g.z) / 9.80665);
    if (!silent) this.ctx.refreshParams();
  }

  params() {
    if (!this.api) return [{ type: 'note', text: 'Iniciando el motor volumétrico en la GPU…' }];
    const ps = [];
    if (this.def.id === 'trinity') {
      ps.push({ key: '__preset', label: 'Escena de Trinity', type: 'select', value: this.preset, options: this.api.presetNames().map(n => ({ value: n, label: n })) });
    }
    for (const s of this.specs) {
      const v = this.api.getUniform(s.name);
      if (s.type === 'float') ps.push({ key: 'u:' + s.name, label: UNIFORM_LABELS[s.name] || s.label || s.name, min: s.min ?? 0, max: s.max ?? (s.default * 5 || 1), step: s.step ?? 0.001, value: v ?? s.default, digits: 3 });
      else if (s.type === 'vec3') ps.push({ key: 'c:' + s.name, label: UNIFORM_LABELS[s.name] || s.name, type: 'color', value: rgbToHex(v || s.default) });
    }
    const st = this.api.getState();
    ps.push({ type: 'sep' },
      { key: 's:vorticity_scale', label: 'Confinamiento de vorticidad ε', min: 0, max: 1, step: 0.01, value: st.SOLVER_STATE.vorticity_scale },
      { key: 's:NprojSteps', label: 'Iteraciones de presión (Jacobi)', min: 4, max: 96, step: 1, value: st.SOLVER_STATE.NprojSteps, digits: 0 },
      { key: 'r:exposure', label: 'Exposición', min: 0.1, max: 8, step: 0.05, value: st.RENDERER_STATE.exposure },
      { key: 'r:extinctionScale', label: 'Escala de extinción (log)', min: -3, max: 3, step: 0.05, value: st.RENDERER_STATE.extinctionScale },
      { key: 'r:emissionScale', label: 'Escala de emisión (log)', min: -3, max: 6, step: 0.05, value: st.RENDERER_STATE.emissionScale },
      { key: 'r:Nraymarch', label: 'Pasos de raymarching', min: 16, max: 256, step: 1, value: st.RENDERER_STATE.Nraymarch, digits: 0 },
      { type: 'note', text: `Retícula ${st.SOLVER_STATE.Nx}×${st.SOLVER_STATE.Ny}×${st.SOLVER_STATE.Nz} vóxeles en GPU (nivel ${this.ctx.tier}). Unidades de retícula: Δx = 1 vóxel, Δt = 1 paso.` },
      { type: 'buttons', buttons: [
        { key: 'vol-restart', label: 'Reiniciar simulación', accent: true, onClick: () => { this.api.restart(); this.probe = []; this.crossings = []; this.ctx.resetCharts(); } },
        { key: 'vol-cam', label: 'Cámara estándar', onClick: () => this.api.resetCamera() }
      ] });
    return ps;
  }
  setParam(key, v) {
    if (key === '__preset') { this.preset = v; this.loadState(this.api.presetState(v)); this.ctx.resetCharts(); return; }
    const [kind, name] = key.split(':');
    if (kind === 'u') this.api.setUniform(name, v);
    else if (kind === 'c') this.api.setUniform(name, hexToRgb(v));
    else if (kind === 's') this.api.setSolver(name, v);
    else if (kind === 'r') this.api.setRenderer(name, v);
  }

  // --------------------------------------------------- editor de programas
  programs() { return PROGRAM_NAMES.map(n => ({ name: n, label: PROGRAM_LABELS[n], code: this.api ? this.api.getProgram(n) : '' })); }
  setProgram(name, code) {
    const r = this.api.setProgram(name, sanitizeGLSL(code));
    this.specs = this.api.uniformSpecs();
    return r;
  }
  defaultPrograms() {
    const st = this.def.id === 'trinity' ? this.api.presetState(this.preset) : volumetricState(this.def.id, this.ctx.tier);
    return Object.fromEntries(PROGRAM_NAMES.map(n => [n, st.EDITOR_STATE[n + '_glsl']]));
  }

  step() { return 0; }
  frame() {
    if (!this.api) return;
    const now = performance.now();
    const info = this.api.info();
    if (now - this.lastRead < 400 || info.frame === this.lastFrame) return;
    this.lastRead = now; this.lastFrame = info.frame;
    let plane;
    try { plane = this.api.readMidPlane(); } catch (e) { this.ctx.log('Lectura de campos GPU fallida: ' + e.message, 'err'); return; }
    if (!plane) return;
    this.plane = plane;
    this.metrics = this.analyze(plane, info);
    this.metrics.t = info.frame;
    this.fresh = true;
  }

  analyze(P, info) {
    const { Nx, Ny, v, T, medium } = P;
    const m = { vmax: 0, Tmax: 0, smoke: 0 };
    for (let k = 0; k < Nx * Ny; k++) {
      const s = Math.hypot(v[k * 3], v[k * 3 + 1], v[k * 3 + 2]);
      if (s > m.vmax) m.vmax = s;
      if (T[k] > m.Tmax) m.Tmax = T[k];
      m.smoke += medium[k];
    }
    const id = this.def.id;
    if (id === 'fire') {
      let Tsum = 0, cnt = 0, top = 0, wmax = 0;
      for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
        const t = T[j * Nx + i];
        if (t > 0.5) { Tsum += t; cnt++; }
        if (t > 0.1 * m.Tmax && m.Tmax > 1) top = Math.max(top, j);
        wmax = Math.max(wmax, v[(j * Nx + i) * 3 + 1]);
      }
      const ic = Math.floor(Nx / 2), prof = [], profW = [];
      for (let j = 0; j < Ny; j += 2) { prof.push([j, T[j * Nx + ic]]); profW.push([j, v[(j * Nx + ic) * 3 + 1]]); }
      const k2K = this.api.getUniform('TtoKelvin') || 1;
      Object.assign(m, { Tmean: cnt ? Tsum / cnt : 0, plume: top, wmax, TmaxK: m.Tmax * k2K, profT: prof, profW });
    } else if (id === 'tornado') {
      const j0 = Math.max(3, Math.floor(Ny * 0.3)), cx = (Nx - 1) / 2, prof = [];
      let Vmax = 0, Rc = 0;
      const bins = new Map();
      for (let i = 0; i < Nx; i++) {
        const r = Math.abs(i - cx), sgn = i >= cx ? 1 : -1;
        const vt = v[(j0 * Nx + i) * 3 + 2] * sgn;
        const rb = Math.round(r);
        const b = bins.get(rb) || [0, 0]; b[0] += vt; b[1]++; bins.set(rb, b);
      }
      for (const [r, [s, n]] of [...bins].sort((a, b) => a[0] - b[0])) { const vt = s / n; prof.push([r, vt]); if (r < 0.8 * cx && Math.abs(vt) > Math.abs(Vmax)) { Vmax = vt; Rc = r; } }
      let wAxis = 0; const ic = Math.round(cx);
      for (let j = 0; j < Ny; j++) wAxis = Math.max(wAxis, v[(j * Nx + ic) * 3 + 1]);
      const pc = P.P[j0 * Nx + ic], pe = P.P[j0 * Nx + 2];
      const G = this.api.getUniform('circulacion'), we = this.api.getUniform('extraccion'), re = this.api.getUniform('radio_extraccion') * Nx;
      const Q = we * Math.PI * re * re, r0 = 0.43 * Nx;
      Object.assign(m, { Vmax: Math.abs(Vmax), Rc, wAxis, dP: pe - pc, swirl: Q > 0 ? G * r0 / (2 * Q) : Infinity, profVt: prof });
    } else if (id === 'wind') {
      const U = this.api.getUniform('velocidad') || 1e-6, model = Math.round(this.api.getUniform('modelo'));
      const D = this.api.getUniform('tamano') * Ny, x0 = 0.3 * Nx;
      const ref = model === 2 ? 2.5 * D : D;
      const xw = Math.min(Nx - 4, Math.round(x0 + (model === 2 ? 2.5 * D : 0.5 * D) + 1.5 * D));
      // Estela medida directamente: déficit máximo de velocidad y semiancho b½
      let umin = Infinity; const wake = [];
      for (let j = 3; j < Ny - 3; j++) { const ud = v[(j * Nx + xw) * 3]; if (ud < umin) umin = ud; wake.push([ud / U, j / Ny]); }
      const deficit = 1 - umin / U;
      let half = 0; for (const [ur] of wake) if (ur < 1 - deficit / 2) half++;
      const halfWidth = half / 2 / D;
      // circulación alrededor del modelo (contorno rectangular en el plano medio)
      const x1 = Math.max(2, Math.round(x0 - 1.0 * ref)), x2 = Math.min(Nx - 3, Math.round(x0 + (model === 2 ? 2.5 * D : 0.5 * D) + 0.6 * ref));
      const y1 = Math.max(3, Math.round(Ny / 2 - 1.2 * D)), y2 = Math.min(Ny - 4, Math.round(Ny / 2 + 1.2 * D));
      let Gccw = 0;
      for (let i = x1; i < x2; i++) Gccw += v[(y1 * Nx + i) * 3] - v[(y2 * Nx + i) * 3];
      for (let j = y1; j < y2; j++) Gccw += v[(j * Nx + x2) * 3 + 1] - v[(j * Nx + x1) * 3 + 1];
      const Cl = -2 * Gccw / (U * ref);
      // sonda de estela para el número de Strouhal
      const xp = Math.min(Nx - 4, Math.round(x0 + 2 * D + (model === 2 ? 2.5 * D : 0))), jp = Math.round(Ny / 2);
      const vy = v[(jp * Nx + xp) * 3 + 1];
      const last = this.probe.length ? this.probe[this.probe.length - 1] : null;
      if (last && last[1] < 0 && vy >= 0) this.crossings.push(info.frame - (vy / (vy - last[1])) * (info.frame - last[0]));
      this.probe.push([info.frame, vy]); if (this.probe.length > 400) this.probe.shift();
      if (this.crossings.length > 8) this.crossings.shift();
      let St = null;
      if (this.crossings.length >= 3) { const c = this.crossings; const per = (c[c.length - 1] - c[0]) / (c.length - 1); if (per > 0) St = (1 / per) * D / U; }
      const alpha = model === 2 ? this.api.getUniform('angulo_ataque') : 0;
      Object.assign(m, { deficit, halfWidth, Cl, St, probeVy: vy, wake, U, D, model, alpha, ClThin: 2 * Math.PI * alpha * Math.PI / 180, Re: null });
    }
    return m;
  }

  charts() {
    const id = this.def.id, self = this;
    if (id === 'fire') return [
      { id: 'temp', title: 'Temperatura en el plano medio', xLabel: 'paso', yLabel: 'T [u. ret.]', series: [{ key: 'Tmax', label: 'T máx.' }, { key: 'Tmean', label: 'T media (zona caliente)' }] },
      { id: 'pluma', title: 'Altura de la pluma y velocidad ascensional', xLabel: 'paso', yLabel: 'vóxeles / (vóx/paso)', series: [{ key: 'plume', label: 'Altura de la pluma' }, { key: 'wmax', label: 'w máx. ×100' }] },
      { id: 'perfil', title: 'Perfil en el eje del quemador', xLabel: 'altura j [vóxeles]', yLabel: 'valor', series: [{ key: 'profT', label: 'T(eje)' }, { key: 'profW', label: 'w(eje)×100' }] }
    ];
    if (id === 'tornado') return [
      { id: 'vt', title: 'Velocidad tangencial máxima y radio del núcleo', xLabel: 'paso', yLabel: 'vóx/paso · vóx', series: [{ key: 'Vmax', label: 'V_θ máx.' }, { key: 'RcScaled', label: 'R_c / 10' }, { key: 'wAxis', label: 'w eje máx.' }] },
      { id: 'perfil', title: 'Perfil v_θ(r) a 0.3·H vs. Rankine', xLabel: 'r [vóxeles]', yLabel: 'v_θ [vóx/paso]', series: [{ key: 'profVt', label: 'v_θ medido', scatter: true }],
        theory: () => { const m = self.metrics; if (!m.Vmax || !m.Rc) return []; const out = []; for (let r = 0; r <= 60; r += 0.5) out.push([r, r <= m.Rc ? m.Vmax * r / m.Rc : m.Vmax * m.Rc / r]); return [{ label: 'Rankine', color: '#ffb547', data: out }]; } },
      { id: 'dp', title: 'Déficit de presión central (ciclostrófico)', xLabel: 'paso', yLabel: 'Δp [u. ret.]', series: [{ key: 'dP', label: 'p_borde − p_centro' }] }
    ];
    if (id === 'wind') return [
      { id: 'coef', title: 'Estela y sustentación', xLabel: 'paso', yLabel: 'adimensional', series: [{ key: 'deficit', label: 'Déficit 1 − u_min/U∞' }, { key: 'halfWidth', label: 'Semiancho b½/d' }, { key: 'Cl', label: 'C_l (circulación)' }],
        theory: () => { const m = self.metrics; if (m.model !== 2) return []; const t = Math.max(10, this.time); return [{ label: 'C_l = 2πα', color: '#ffb547', data: [[0, m.ClThin], [t, m.ClThin]] }]; } },
      { id: 'sonda', title: 'Sonda en la estela: v_y (desprendimiento de vórtices)', xLabel: 'paso', yLabel: 'v_y [vóx/paso]', series: [{ key: 'probeVy', label: 'v_y sonda' }] },
      { id: 'estela', title: 'Perfil de velocidad en la estela', xLabel: 'u/U∞', yLabel: 'y/H', series: [{ key: 'wake', label: 'u/U∞', scatter: true }] }
    ];
    return [{ id: 'gen', title: 'Campos en el plano medio', xLabel: 'paso', yLabel: 'valor', series: [{ key: 'vmax', label: '|v| máx.' }, { key: 'Tmax', label: 'T máx.' }] }];
  }
  sample() {
    if (!this.fresh) return null;
    this.fresh = false;
    const m = this.metrics;
    return { t: m.t, vmax: m.vmax, Tmax: m.Tmax, Tmean: m.Tmean, plume: m.plume, wmax: m.wmax !== undefined ? m.wmax * 100 : undefined, smoke: m.smoke,
      Vmax: m.Vmax, RcScaled: m.Rc !== undefined ? m.Rc / 10 : undefined, wAxis: m.wAxis, dP: m.dP, swirl: m.swirl,
      deficit: m.deficit, halfWidth: m.halfWidth, Cl: m.Cl, St: m.St ?? undefined, probeVy: m.probeVy };
  }
  afterSample(charts) {
    const m = this.metrics;
    if (this.def.id === 'fire') { const c = charts.get('perfil'); if (c && m.profT) { c.setXY('profT', m.profT); c.setXY('profW', m.profW.map(([j, w]) => [j, w * 100])); } }
    if (this.def.id === 'tornado') { const c = charts.get('perfil'); if (c && m.profVt) c.setXY('profVt', m.profVt); }
    if (this.def.id === 'wind') { const c = charts.get('estela'); if (c && m.wake) c.setXY('wake', m.wake); }
  }
  hud() {
    if (!this.api) return [['Estado', 'iniciando GPU…']];
    const i = this.api.info(), m = this.metrics, f = (x, d = 3) => (x === undefined || x === null || !Number.isFinite(x)) ? '—' : x.toFixed(d);
    const base = [['Paso', i.frame], ['Retícula', `${i.Nx}×${i.Ny}×${i.Nz}`], ['|v| máx.', f(m.vmax) + ' vóx/paso']];
    if (this.def.id === 'fire') return [...base, ['T máx.', f(m.Tmax, 1) + ` (≈ ${f(m.TmaxK, 0)} K)`], ['Altura de la pluma', f(m.plume, 0) + ' vóx'], ['w máx.', f(m.wmax)], ['Humo (plano)', f(m.smoke, 1)]];
    if (this.def.id === 'tornado') return [...base, ['V_θ máx.', f(m.Vmax)], ['Radio del núcleo R_c', f(m.Rc, 0) + ' vóx'], ['Ascenso en el eje', f(m.wAxis)], ['Déficit de presión', f(m.dP, 4)], ['Relación de remolino S', f(m.swirl, 2)]];
    if (this.def.id === 'wind') {
      const names = ['Esfera', 'Cilindro', 'Perfil NACA 0012', 'Cubo', 'Cuerpo de Ahmed'];
            return [...base, ['Modelo', names[m.model] || '—'], ['U∞', f(m.U)], ['Déficit de estela', f(m.deficit)], ['Semiancho b½/d', f(m.halfWidth, 2)],
        ['C_l', f(m.Cl) + (m.model === 2 ? ` (perfil delgado ${f(m.ClThin)})` : '')], ['Strouhal St', m.St ? f(m.St) + (m.model === 1 ? ' (ref. ≈ 0.2)' : '') : 'midiendo…']];
    }
    return [...base, ['T máx.', f(m.Tmax, 2)], ['Medio (plano)', f(m.smoke, 1)], ['Escena', this.preset]];
  }
  outliner() {
    if (!this.api) return [];
    return PROGRAM_NAMES.map(n => ({ id: n, label: 'Programa GLSL: ' + PROGRAM_LABELS[n], color: '#00c8ff', info: '' }));
  }
  selectById(id) { this.ctx.openCodeTab && this.ctx.openCodeTab(id); }
  reset() { if (this.api) { this.api.restart(); this.probe = []; this.crossings = []; } }
  scriptApi() { const self = this; return { trinity: () => self.api, readMidPlane: () => self.api.readMidPlane(), setUniform: (n, v) => self.api.setUniform(n, v) }; }
  serialize() { return this.api ? { preset: this.preset, state: this.api.getState() } : null; }
  async deserialize(s) { await this.ready; if (s && s.state) { this.preset = s.preset || this.preset; this.loadState(s.state); } }
  dispose() { if (this.api) this.api.setRunning(false); }
}

function rgbToHex(a) { return '#' + (a || [0, 0, 0]).map(x => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join(''); }
function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
