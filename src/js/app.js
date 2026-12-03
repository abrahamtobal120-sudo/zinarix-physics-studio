// =============================================================================
// Zinarix Physics Studio — controlador principal de la aplicación
// (c) 2026 Zinarix, MIT.
// =============================================================================
import { Viewport, THREE } from './engines/viewport.js';
import { VolumetricEngine } from './engines/volumetric.js';
import { EXPERIMENTS, CATEGORY_ORDER, getExperiment } from './experiments/index.js';
import { detectHardware, TIER_SETTINGS, TIER_LABEL } from './core/hardware.js';
import { ScienceChart } from './core/charts.js';
import { CanvasRecorder } from './core/recorder.js';
import { makeProject, parseProject, toCSV } from './core/project.js';
import { $, $$, el, fmt, toast, openModal, closeModal, modalOpen, buildControl, blobToBase64, download, mdToHtml } from './core/ui.js';
import { ScriptRuntime, SCRIPT_EXAMPLES } from './editor/scripting.js';

const host = window.zinarixHost || {
  info: async () => ({ selftest: false }), saveFile: async (o) => { download(o.defaultPath, o.encoding === 'base64' ? Uint8Array.from(atob(o.data), c => c.charCodeAt(0)) : o.data); return { canceled: false, path: o.defaultPath }; },
  openFile: async () => ({ canceled: true }), recent: async () => [], readLicense: async () => null, setFullscreen: async (on) => { on ? document.documentElement.requestFullscreen() : document.exitFullscreen(); }, showItem: async () => {}, selftestDone: async () => {}
};
const QS = new URLSearchParams(location.search);
const SELFTEST = QS.has('selftest');
const SHOT = QS.get('shot');
const G0 = 9.80665;
const GRAVITY_PRESETS = { Tierra: G0, Luna: 1.62, Marte: 3.71, Júpiter: 24.79, Cero: 0 };

class App {
  constructor() {
    this.playing = true;
    this.timeScale = 1;
    this.slowmo = false;
    this.gravity = { x: 0, y: -G0, z: 0 };
    this.instance = null; this.def = null;
    this.charts = new Map();
    this.rows = [];
    this.chartsPaused = false;
    this.recorder = new CanvasRecorder();
    this.projectPath = null;
    this.errors = [];
    this.script = new ScriptRuntime(this);
    this.scriptPlots = new Map();
    this.codeBuffers = {};
    this.lastSample = 0; this.lastHud = 0;
    this.fpsFrames = 0; this.fpsTime = 0; this.fps = 0; this.stepsLast = 0;
  }

  splash(msg, pct) { $('#splash-status').textContent = msg; $('#splash-progress').style.width = pct + '%'; }

  async boot() {
    window.addEventListener('error', (e) => this.recordError(e.message));
    window.addEventListener('unhandledrejection', (e) => this.recordError(String(e.reason && e.reason.message || e.reason)));
    this.splash('Consultando el sistema…', 10);
    this.hostInfo = await host.info();
    this.splash('Midiendo CPU y GPU…', 30);
    await new Promise(r => setTimeout(r, 30));
    this.hw = detectHardware(this.hostInfo);
    const saved = localStorage.getItem('zinarix.quality') || 'auto';
    $('#quality-select').value = saved;
    this.tier = saved === 'auto' ? this.hw.tier : saved;
    this.splash(`Nivel gráfico ${TIER_LABEL[this.tier]} · ${this.hw.gpuName || 'GPU desconocida'}`, 55);
    this.viewport = new Viewport($('#scene-canvas'), TIER_SETTINGS[this.tier]);
    this.volumetric = new VolumetricEngine($('#volumetric-frame'));
    this.splash('Preparando interfaz…', 75);
    this.buildExperimentList();
    this.buildGravityPanel();
    this.bindActions();
    this.bindKeys();
    this.setupEditor();
    this.refreshRecent();
    this.updateStatus();
    $('#timescale').addEventListener('input', (e) => this.setTimeScale(Number(e.target.value), false));
    $('#quality-select').addEventListener('change', (e) => this.setQuality(e.target.value));
    $$('.dock-tab').forEach(t => t.addEventListener('click', () => this.showTab(t.dataset.tab)));
    this.splash('Cargando experimento…', 90);
    const first = this.hostInfo.openFile ? null : 'dam';
    await this.loadExperiment(first || 'dam');
    if (this.hostInfo.openFile) await this.openProject(this.hostInfo.openFile);
    $('#splash').style.opacity = '0';
    setTimeout(() => $('#splash').remove(), 400);
    $('#app').classList.remove('hidden');
    this.viewport.resize();
    this.log(`Zinarix Physics Studio listo · ${this.hw.gpuName} · aceleración GPU ${this.hw.hwAccel ? 'activa' : 'no disponible'} · nivel ${TIER_LABEL[this.tier]}`, 'ok');
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
    if (SELFTEST) setTimeout(() => this.selftest(), 500);
    if (SHOT) setTimeout(() => this.shot(SHOT, Number(QS.get('wait')) || 8000), 300);
  }

  recordError(msg) { this.errors.push(msg); this.log('Error: ' + msg, 'err'); }

  // ------------------------------------------------------------ contexto
  ctx() {
    const self = this;
    return {
      viewport: this.viewport, volumetric: this.volumetric, tier: this.tier, tierSettings: TIER_SETTINGS[this.tier], gravity: { ...this.gravity },
      log: (m, k) => self.log(m, k), toast: (m, k) => toast(m, k),
      refreshParams: () => self.refreshParams(), refreshSelection: () => self.refreshSelection(), refreshOutliner: () => self.refreshOutliner(),
      refreshTools: () => self.refreshTools(), resetCharts: () => self.resetCharts(), openCodeTab: (n) => { self.showTab('code'); self.selectCodeTab(n); }, host
    };
  }

  // ------------------------------------------------------- experimentos
  buildExperimentList() {
    const list = $('#experiment-list'); list.innerHTML = '';
    for (const cat of CATEGORY_ORDER) {
      const items = EXPERIMENTS.filter(e => e.category === cat);
      if (!items.length) continue;
      list.append(el('div', { class: 'exp-cat' }, cat));
      for (const e of items) {
        list.append(el('button', { class: 'exp-item', 'data-exp': e.id, onclick: () => this.loadExperiment(e.id) },
          el('span', { class: 'exp-ico' }, e.icon),
          el('span', { class: 'exp-meta' }, el('span', { class: 'exp-name' }, e.name), el('span', { class: 'exp-desc' }, e.description)),
          el('span', { class: 'exp-badge' + (e.gpu ? ' gpu' : '') }, e.gpu ? 'GPU' : 'CPU')));
      }
    }
  }

  async loadExperiment(id, state) {
    const def = getExperiment(id);
    if (!def) throw new Error('Experimento desconocido: ' + id);
    if (this.recorder.active) await this.toggleRecord();
    if (this.instance) {
      this.script.stop(this.instance);
      try { this.instance.dispose(); } catch (e) { this.recordError(e.message); }
    }
    this.viewport.clearScene();
    this.viewport.onPick = null; this.viewport.onTransform = null;
    this.viewport.grid.visible = true;
    this.viewport.scene.fog = new THREE.Fog(0x090b0f, 120, 600);
    this.def = def;
    $$('.exp-item').forEach(b => b.classList.toggle('active', b.dataset.exp === id));
    const vol = def.engine === 'volumetric';
    this.volumetric.show(vol);
    $('#scene-canvas').classList.toggle('hidden', vol);
    $('#vol-error').classList.add('hidden');
    $('#hud-title').textContent = def.name;
    $('#hud-camera').innerHTML = vol ? 'Cámara: <b>Órbita</b> (arrastrar) · rueda: zoom · W A S D / Q E: volar'
      : 'Cámara: <b id="cam-mode">Órbita</b> · Clic derecho + W A S D / Q E: vuelo libre · Botón central: desplazar';
    this.instance = def.create(this.ctx());
    if (this.instance.ready) {
      try { await this.instance.ready; }
      catch (e) {
        const box = $('#vol-error'); box.classList.remove('hidden');
        box.innerHTML = `<b>No se pudo iniciar el motor volumétrico en la GPU.</b><br>${e.message}<br><br>Este experimento requiere WebGL2 con texturas de coma flotante (EXT_color_buffer_float). Prueba a actualizar el controlador gráfico o elige otro experimento.`;
        this.recordError('Motor volumétrico: ' + e.message);
      }
    }
    if (state && this.instance.deserialize) await this.instance.deserialize(state);
    if (this.instance.setRunning) this.instance.setRunning(this.playing);
    if (this.instance.setTimeScale) this.instance.setTimeScale(this.timeScale);
    if (!vol && this.instance.setGravity) this.instance.setGravity(this.gravity);
    this.resetCharts();
    this.refreshParams(); this.refreshSelection(); this.refreshOutliner(); this.refreshTools();
    this.setupCodeForExperiment();
    this.updateStatus();
    localStorage.setItem('zinarix.lastExperiment', id);
  }

  // ------------------------------------------------------------ paneles
  refreshParams() {
    const box = $('#properties'); if (!box || !this.instance) return;
    box.innerHTML = '';
    box.append(el('div', { class: 'prop-note' }, this.def.description));
    for (const p of this.instance.params()) box.append(buildControl(p, (pp, v) => { this.instance.setParam(pp.key, v); }));
  }
  refreshSelection() {
    const box = $('#selection-panel'); if (!box) return;
    const sel = this.instance && this.instance.selection ? this.instance.selection() : null;
    box.innerHTML = '';
    if (!sel) { box.append(el('div', { class: 'muted small' }, this.instance && this.instance.selection ? 'Haz clic sobre un objeto de la escena para editarlo.' : 'Este experimento no tiene objetos seleccionables; usa el panel de propiedades.')); return; }
    for (const p of sel) box.append(buildControl(p, (pp, v) => pp.onChange && pp.onChange(v)));
  }
  refreshOutliner() {
    const box = $('#outliner'); if (!box || !this.instance) return;
    const items = this.instance.outliner ? this.instance.outliner() : [];
    box.innerHTML = '';
    if (!items.length) box.append(el('div', { class: 'muted small', style: { padding: '6px 8px' } }, 'Sin objetos.'));
    for (const it of items) box.append(el('div', { class: 'out-item' + (it.selected ? ' sel' : ''), 'data-out': it.id, onclick: () => this.instance.selectById && this.instance.selectById(it.id) },
      el('span', { class: 'out-dot', style: { background: it.color } }), el('span', {}, it.label), el('span', { class: 'out-info' }, it.info || '')));
  }
  refreshTools() {
    const box = $('#scene-tools'); box.innerHTML = '';
    const tools = this.instance && this.instance.tools ? this.instance.tools() : [];
    for (const t of tools) box.append(el('button', { class: t.on ? 'on' : '', 'data-tool': t.key, onclick: t.onClick }, t.label));
  }

  buildGravityPanel() {
    const box = $('#gravity-panel'); box.innerHTML = '';
    const inputs = ['x', 'y', 'z'].map(a => el('input', { type: 'number', step: '0.01', value: this.gravity[a], 'data-g': a }));
    const mag = el('span', { class: 'val' });
    const update = () => { mag.textContent = Math.hypot(this.gravity.x, this.gravity.y, this.gravity.z).toFixed(3) + ' m/s²'; inputs.forEach(i => { i.value = +this.gravity[i.dataset.g].toFixed(4); }); };
    inputs.forEach(i => i.addEventListener('change', () => { const g = { ...this.gravity, [i.dataset.g]: Number(i.value) || 0 }; this.setGravity(g); }));
    const presets = el('div', { class: 'grav-presets' }, ...Object.entries(GRAVITY_PRESETS).map(([n, g]) => el('button', { class: 'prop-btn', 'data-gpreset': n, onclick: () => this.setGravity({ x: 0, y: -g, z: 0 }) }, n)));
    box.append(el('div', { class: 'prop' }, el('div', { class: 'prop-row' }, el('label', {}, 'Vector g (m/s²)'), mag),
      el('div', { class: 'vec3' }, ...inputs)), presets,
      el('div', { class: 'prop-note' }, 'La gravedad se aplica en caliente a los experimentos que la admiten (escenario, presa, puente, órbitas como G relativa, lunar como cuerpo personalizado, fuego como flotabilidad).'));
    this._updGravity = update; update();
  }
  setGravity(g) {
    this.gravity = { x: g.x, y: g.y, z: g.z };
    this._updGravity && this._updGravity();
    if (this.instance && this.instance.setGravity) this.instance.setGravity({ ...this.gravity });
    else this.log('Este experimento no admite cambiar la gravedad.', 'warn');
  }

  // ------------------------------------------------------------- gráficas
  resetCharts() {
    const box = $('#charts'); box.innerHTML = '';
    this.charts.forEach(c => c.destroy && c.destroy());
    this.charts = new Map();
    this.rows = [];
    this.scriptPlots = new Map();
    const specs = this.instance && this.instance.charts ? this.instance.charts() : [];
    for (const s of specs) this.charts.set(s.id, new ScienceChart(box, s));
    this.renderDataTable(true);
  }
  scriptPlot(name, t, value) {
    if (!Number.isFinite(value)) return;
    let c = this.charts.get('__script');
    if (!c) { c = new ScienceChart($('#charts'), { id: '__script', title: 'Script (zx.plot)', xLabel: 't', yLabel: 'valor', series: [] }); this.charts.set('__script', c); }
    if (!c.series.find(s => s.key === name)) c.series.push({ key: name, label: name, color: ['#ff5470', '#c58bff', '#3ad29f', '#ffb547'][c.series.length % 4], data: [] });
    c.push(t, { [name]: value });
  }
  sampleNow() {
    const s = this.instance && this.instance.sample ? this.instance.sample() : null;
    if (!s) return;
    this.rows.push(s);
    if (this.rows.length > 50000) this.rows.shift();
    if (!this.chartsPaused) {
      for (const [id, c] of this.charts) {
        if (id === '__script') continue;
        const spec = c.spec;
        const x = this.instance.chartX ? this.instance.chartX(spec, s) : s[spec.x || 't'];
        if (x !== undefined && x !== null && Number.isFinite(x)) c.push(x, s);
      }
      if (this.instance.afterSample) this.instance.afterSample(this.charts);
    }
  }
  renderDataTable(reset) {
    const t = $('#data-table');
    if (reset) t.innerHTML = '';
    if (!$('#page-data').classList.contains('active') && !reset) return;
    const rows = this.rows.slice(-200);
    if (!rows.length) { t.innerHTML = '<tr><td style="text-align:left">Aún no hay muestras.</td></tr>'; return; }
    const cols = [...new Set(rows.flatMap(r => Object.keys(r).filter(k => typeof r[k] === 'number')))];
    t.innerHTML = '<tr>' + cols.map(c => `<th>${c}</th>`).join('') + '</tr>' + rows.reverse().map(r => '<tr>' + cols.map(c => `<td>${r[c] === undefined ? '' : fmt(r[c], 4)}</td>`).join('') + '</tr>').join('');
  }

  // ------------------------------------------------------------- bucle
  loop(now) {
    const realDt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const inst = this.instance;
    if (inst && (!inst.ready || inst.api)) {
      try {
        if (this.playing && this.def.engine === 'scene') {
          const simDt = Math.min(1 / 20, realDt) * this.timeScale;
          this.stepsLast = inst.step(simDt) || 0;
          this.script.tick(inst, simDt);
        } else if (this.playing && this.def.engine === 'volumetric') this.script.tick(inst, realDt);
        inst.frame(realDt);
        if (now - this.lastSample > 50) { this.lastSample = now; this.sampleNow(); }
        if (now - this.lastHud > 200) { this.lastHud = now; this.updateHud(); this.updateStatus(); this.renderDataTable(); }
      } catch (e) { this.recordError((e && e.message) || String(e)); console.error(e); }
    }
    if (this.def && this.def.engine === 'scene') this.viewport.render(realDt);
    for (const c of this.charts.values()) c.draw();
    this.fpsFrames++; this.fpsTime += realDt;
    if (this.fpsTime >= 0.5) { this.fps = this.fpsFrames / this.fpsTime; this.fpsFrames = 0; this.fpsTime = 0; }
    if (this.recorder.active) $('#rec-time').textContent = new Date(this.recorder.elapsed() * 1000).toISOString().slice(14, 19);
    requestAnimationFrame((t) => this.loop(t));
  }

  updateHud() {
    if (!this.instance || !this.instance.hud) return;
    const h = this.instance.hud();
    $('#hud-metrics').innerHTML = h.map(([k, v]) => `<span class="k">${k}</span><span class="v">${typeof v === 'number' ? fmt(v) : v}</span>`).join('');
    if (document.body.classList.contains('presentation')) {
      $('#pres-metrics').innerHTML = h.slice(0, 5).map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${typeof v === 'number' ? fmt(v) : v}</div></div>`).join('');
    }
  }
  updateStatus() {
    $('#st-engine').textContent = 'Motor: ' + (this.def ? (this.def.engine === 'volumetric' ? 'Volumétrico GPU (Trinity)' : 'Escena 3D (three.js + CPU)') : '—');
    const t = this.instance ? this.instance.time : 0;
    $('#st-time').textContent = this.def && this.def.engine === 'volumetric' ? `paso ${t}` : this.def && this.def.id === 'solar' ? `t = ${(+t).toFixed(2)} días` : `t = ${(+t || 0).toFixed(3)} s`;
    $('#st-fps').textContent = this.fps.toFixed(0) + ' FPS';
    $('#st-steps').textContent = this.def && this.def.engine === 'scene' ? `${this.stepsLast} pasos/fotograma · ×${this.timeScale.toFixed(2)}` : `×${this.timeScale.toFixed(2)}`;
    $('#st-gpu').textContent = 'GPU: ' + (this.hw ? (this.hw.hwAccel ? 'acelerada' : 'software') + ' · ' + (this.hw.gpuName || '').slice(0, 42) : '—');
    $('#st-tier').textContent = 'Nivel: ' + TIER_LABEL[this.tier] + ($('#quality-select').value === 'auto' ? ' (auto)' : '');
    $('#st-project').textContent = this.projectPath ? this.projectPath.split(/[\\/]/).pop() : 'Proyecto sin guardar';
  }

  // ---------------------------------------------------------- transporte
  setPlaying(on) {
    this.playing = on;
    document.body.classList.toggle('paused', !on);
    if (this.instance && this.instance.setRunning) this.instance.setRunning(on);
  }
  stepOnce() {
    this.setPlaying(false);
    const inst = this.instance; if (!inst) return;
    if (this.def.engine === 'scene') { inst.step(1 / 60); this.script.tick(inst, 1 / 60); inst.frame(0); this.sampleNow(); this.updateHud(); }
    else if (inst.api) { inst.api.setRunning(true); requestAnimationFrame(() => requestAnimationFrame(() => inst.api.setRunning(false))); }
  }
  setTimeScale(v, updateSlider = true) {
    this.timeScale = v;
    if (updateSlider) $('#timescale').value = v;
    $('#timescale-out').textContent = '×' + v.toFixed(2);
    this.slowmo = v < 0.99;
    $('#btn-slowmo').classList.toggle('on', this.slowmo);
    if (this.instance && this.instance.setTimeScale) this.instance.setTimeScale(v);
  }
  async reset() {
    if (!this.instance) return;
    this.script.stop(this.instance);
    this.instance.reset();
    this.resetCharts(); this.refreshOutliner(); this.refreshSelection();
    this.log('Experimento reiniciado', 'ok');
  }
  async setQuality(v) {
    localStorage.setItem('zinarix.quality', v);
    this.tier = v === 'auto' ? this.hw.tier : v;
    this.viewport.applySettings(TIER_SETTINGS[this.tier]);
    toast(`Nivel gráfico: ${TIER_LABEL[this.tier]}${v === 'auto' ? ' (automático)' : ''}`);
    await this.loadExperiment(this.def.id);
  }

  // ------------------------------------------------------------ consola
  log(msg, kind = '') {
    const c = $('#console'); if (!c) return;
    const line = el('div', { class: kind }, `[${new Date().toLocaleTimeString()}] ${msg}`);
    c.append(line);
    while (c.childNodes.length > 800) c.firstChild.remove();
    c.scrollTop = c.scrollHeight;
  }
  showTab(tab) {
    $$('.dock-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    $$('.dock-page').forEach(p => p.classList.toggle('active', p.id === 'page-' + tab));
    $('#dock-tools-charts').style.display = tab === 'charts' ? 'flex' : 'none';
    document.body.classList.remove('hide-dock');
    if (tab === 'code' && this.cm) setTimeout(() => this.cm.refresh(), 10);
    if (tab === 'data') this.renderDataTable(true);
    if (tab === 'charts') for (const c of this.charts.values()) c.dirty = true;
  }

  // ------------------------------------------------------------- editor
  setupEditor() {
    this.cm = window.CodeMirror($('#code-editor'), { lineNumbers: true, theme: 'zinarix', mode: 'javascript', matchBrackets: true, autoCloseBrackets: true, indentUnit: 2, tabSize: 2, extraKeys: { 'Ctrl-Enter': () => this.runCode(), 'Cmd-Enter': () => this.runCode() } });
    this.cm.on('change', () => { if (this.codeTab) this.codeBuffers[this.codeTab] = this.cm.getValue(); });
    $('#code-examples').addEventListener('change', (e) => {
      const ex = this.examples && this.examples[Number(e.target.value)];
      if (ex) { this.cm.setValue(ex.code); this.codeOutput('Ejemplo cargado: ' + ex.name + ' · pulsa Ejecutar (Ctrl+Enter).'); }
      e.target.value = '';
    });
  }
  setupCodeForExperiment() {
    const tabs = $('#code-tabs'); tabs.innerHTML = '';
    this.codeBuffers = {};
    $('#code-output').textContent = '';
    const sel = $('#code-examples'); sel.innerHTML = '';
    if (this.instance.codeMode === 'glsl') {
      this.cm.setOption('mode', 'x-shader/x-fragment');
      const progs = this.instance.api ? this.instance.programs() : [];
      for (const p of progs) {
        this.codeBuffers[p.name] = p.code;
        tabs.append(el('button', { 'data-codetab': p.name, onclick: () => this.selectCodeTab(p.name) }, p.label));
      }
      sel.append(el('option', { value: '' }, 'Programas GLSL del solver GPU'));
      this.examples = [];
      this.codeOutput('Edita los programas GLSL del solver (Común, Inicial, Inyección, Fuerzas, Colisión, Render) y pulsa Ejecutar / compilar.\nLos uniformes declarados como  uniform float x; // {"name":"x","min":0,"max":1,"default":0.5}  aparecen como controles en Propiedades.');
      if (progs.length) this.selectCodeTab('inject');
    } else {
      this.cm.setOption('mode', 'javascript');
      this.codeBuffers.script = `// Zinarix Script — programa tu experimento en JavaScript.\n// Objeto disponible: zx  (zx.log, zx.plot, zx.onStep, zx.set, zx.sample, zx.setGravity…)\n// Pulsa Ctrl+Enter para ejecutar. Carga un ejemplo desde la lista de la derecha.\n\nzx.log('Experimento: ${this.def.name}');\nzx.log('Parámetros: ' + zx.params().join(', '));\n`;
      tabs.append(el('button', { 'data-codetab': 'script', class: 'active' }, 'Zinarix Script (JS)'));
      this.examples = [...(this.def.id === 'sandbox' ? SCRIPT_EXAMPLES.sandbox : []), ...SCRIPT_EXAMPLES.common];
      sel.append(el('option', { value: '' }, 'Cargar ejemplo…'));
      this.examples.forEach((e, i) => sel.append(el('option', { value: i }, e.name)));
      this.selectCodeTab('script');
    }
  }
  selectCodeTab(name) {
    if (!(name in this.codeBuffers)) return;
    this.codeTab = null;
    this.cm.setValue(this.codeBuffers[name]);
    this.codeTab = name;
    $$('#code-tabs button').forEach(b => b.classList.toggle('active', b.dataset.codetab === name));
    setTimeout(() => this.cm.refresh(), 10);
  }
  codeOutput(msg, kind = '') {
    const o = $('#code-output');
    o.append(el('div', { class: kind }, msg));
    o.scrollTop = o.scrollHeight;
  }
  runCode() {
    if (!this.instance) return;
    $('#code-output').textContent = '';
    if (this.instance.codeMode === 'glsl') {
      if (!this.instance.api) return this.codeOutput('El motor GPU no está disponible.', 'err');
      const progs = this.instance.programs();
      let ok = true;
      for (const p of progs) {
        const code = this.codeBuffers[p.name];
        if (code === undefined || code === p.code) continue;
        const r = this.instance.setProgram(p.name, code);
        if (!r.ok) { ok = false; for (const e of r.errors) this.codeOutput(`✖ ${e.program} (${e.type}):\n${e.log}`, 'err'); if (!r.errors.length) this.codeOutput(`✖ Error de compilación en ${p.label}`, 'err'); }
        else this.codeOutput(`✔ ${p.label}: compilado en la GPU`, 'ok');
      }
      if (ok) this.codeOutput('✔ Programas activos. Usa «Reiniciar simulación» para aplicar condiciones iniciales nuevas.', 'ok');
      this.refreshParams();
      return ok;
    }
    return this.script.run(this.codeBuffers.script ?? this.cm.getValue(), this.instance).ok;
  }
  resetCode() {
    if (this.instance.codeMode === 'glsl') {
      const d = this.instance.defaultPrograms();
      for (const [n, c] of Object.entries(d)) { this.codeBuffers[n] = c; this.instance.setProgram(n, c); }
      this.selectCodeTab(this.codeTab || 'inject');
      this.codeOutput('Programas restaurados a su versión original.', 'ok');
    } else { this.script.stop(this.instance); this.setupCodeForExperiment(); this.codeOutput('Script restaurado.', 'ok'); }
  }

  // ------------------------------------------------- captura y grabación
  activeCanvas() { return this.def.engine === 'volumetric' ? this.volumetric.canvas() : $('#scene-canvas'); }
  async screenshot() {
    const c = this.activeCanvas(); if (!c) return;
    if (this.def.engine === 'scene') this.viewport.render(0);
    const data = c.toDataURL('image/png').split(',')[1];
    const r = await host.saveFile({ title: 'Guardar captura', defaultPath: `zinarix-${this.def.id}-${stamp()}.png`, filters: [{ name: 'Imagen PNG', extensions: ['png'] }], data, encoding: 'base64' });
    if (!r.canceled) { toast('Captura guardada: ' + r.path, 'ok'); this.log('Captura guardada en ' + r.path, 'ok'); }
    return r;
  }
  async toggleRecord() {
    if (this.recorder.active) {
      const blob = await this.recorder.end();
      document.body.classList.remove('recording'); $('#rec-indicator').classList.add('hidden'); $('#rec-label').textContent = 'Grabar';
      if (!blob || !blob.size) { toast('La grabación está vacía', 'err'); return { canceled: true, reason: 'vacía (' + this.recorder.chunks.length + ' fragmentos)' }; }
      const data = await blobToBase64(blob);
      const r = await host.saveFile({ title: 'Guardar vídeo del experimento', defaultPath: `zinarix-${this.def.id}-${stamp()}.webm`, filters: [{ name: 'Vídeo WebM', extensions: ['webm'] }], data, encoding: 'base64' });
      if (!r.canceled) { toast(`Vídeo guardado (${(blob.size / 1e6).toFixed(1)} MB)`, 'ok'); this.log('Vídeo guardado en ' + r.path, 'ok'); }
      return r;
    }
    const c = this.activeCanvas();
    if (!c) return toast('No hay lienzo para grabar', 'err');
    try { this.recorder.begin(c, 60); } catch (e) { toast(e.message, 'err'); return { canceled: true, reason: e.message }; }
    document.body.classList.add('recording'); $('#rec-indicator').classList.remove('hidden'); $('#rec-label').textContent = 'Detener';
    this.log('Grabando vídeo (' + this.recorder.mimeType + ')', 'ok');
  }
  meta() {
    return { experimento: this.def.name, fecha: new Date().toISOString(), gravedad: `${this.gravity.x}, ${this.gravity.y}, ${this.gravity.z} m/s²`, escala_temporal: this.timeScale,
      nivel_grafico: this.tier, software: 'Zinarix Physics Studio 1.0.0' };
  }
  async exportCSV() {
    if (!this.rows.length) { toast('Aún no hay datos registrados', 'err'); return { canceled: true }; }
    const cols = [...new Set(this.rows.flatMap(r => Object.keys(r).filter(k => typeof r[k] === 'number')))];
    const csv = toCSV(this.rows, cols, this.meta());
    const r = await host.saveFile({ title: 'Exportar datos', defaultPath: `zinarix-${this.def.id}-${stamp()}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }], data: csv });
    if (!r.canceled) toast(`Datos exportados: ${this.rows.length} filas`, 'ok');
    return r;
  }
  async exportJSON() {
    const doc = { ...this.projectObject(), meta: this.meta(), samples: this.rows.map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => typeof v === 'number'))) };
    const r = await host.saveFile({ title: 'Exportar experimento', defaultPath: `zinarix-${this.def.id}-${stamp()}.json`, filters: [{ name: 'JSON', extensions: ['json'] }], data: JSON.stringify(doc, null, 1) });
    if (!r.canceled) toast('Experimento exportado', 'ok');
    return r;
  }

  // ------------------------------------------------------------ proyectos
  projectObject() {
    return makeProject({ experiment: this.def.id, state: this.instance.serialize ? this.instance.serialize() : null,
      camera: this.def.engine === 'scene' ? this.viewport.cameraState() : null, timeScale: this.timeScale, gravity: this.gravity,
      script: this.instance.codeMode === 'glsl' ? null : this.codeBuffers.script, glsl: this.instance.codeMode === 'glsl' ? { ...this.codeBuffers } : null,
      quality: $('#quality-select').value, name: this.def.name });
  }
  async saveProject(as = false) {
    const data = JSON.stringify(this.projectObject(), null, 1);
    let r;
    if (this.projectPath && !as && !SELFTEST) r = await host.saveFile({ defaultPath: this.projectPath, data, title: 'Guardar proyecto', filters: [{ name: 'Proyecto Zinarix', extensions: ['zinarix'] }] });
    else r = await host.saveFile({ title: 'Guardar proyecto', defaultPath: (this.projectPath || `proyecto-${this.def.id}.zinarix`), filters: [{ name: 'Proyecto Zinarix', extensions: ['zinarix'] }], data });
    if (r.canceled) return r;
    this.projectPath = r.path;
    try { localStorage.setItem('zinarix.autosave', data); } catch {}
    toast('Proyecto guardado', 'ok'); this.log('Proyecto guardado en ' + r.path, 'ok');
    this.refreshRecent(); this.updateStatus();
    return r;
  }
  async openProject(path) {
    const r = await host.openFile({ path, title: 'Abrir proyecto', filters: [{ name: 'Proyecto Zinarix', extensions: ['zinarix', 'json'] }] });
    if (r.canceled) return r;
    let p;
    try { p = parseProject(r.content); } catch (e) { toast(e.message, 'err'); this.log(e.message, 'err'); return { canceled: true, error: e }; }
    if (p.gravity) { this.gravity = p.gravity; this._updGravity(); }
    await this.loadExperiment(p.experiment, p.state);
    this.setTimeScale(p.timeScale || 1);
    if (p.camera) this.viewport.setCameraState(p.camera);
    if (p.script && this.instance.codeMode !== 'glsl') { this.codeBuffers.script = p.script; this.selectCodeTab('script'); }
    if (p.glsl && this.instance.codeMode === 'glsl') { Object.assign(this.codeBuffers, p.glsl); this.selectCodeTab('inject'); }
    this.projectPath = r.path;
    this.refreshRecent(); this.updateStatus();
    toast('Proyecto abierto: ' + p.name, 'ok');
    return r;
  }
  async newProject() {
    this.projectPath = null;
    this.gravity = { x: 0, y: -G0, z: 0 }; this._updGravity();
    this.setTimeScale(1);
    await this.loadExperiment('sandbox');
    this.instance.preset && this.instance.preset('torre');
    this.updateStatus();
    toast('Nuevo proyecto (editor de escenarios)', 'ok');
  }
  async refreshRecent() {
    const list = await host.recent();
    const box = $('#recent-list'); box.innerHTML = '';
    if (!list.length) box.append(el('div', { class: 'empty' }, 'Sin proyectos recientes'));
    for (const p of list) box.append(el('button', { 'data-recent': p, onclick: () => { this.closeMenus(); this.openProject(p); } }, p.split(/[\\/]/).pop()));
  }

  // --------------------------------------------------------- presentación
  async togglePresentation(on = !document.body.classList.contains('presentation')) {
    document.body.classList.toggle('presentation', on);
    $('#presentation-overlay').classList.toggle('hidden', !on);
    if (on) { $('#pres-title').textContent = this.def.name; $('#pres-eq').textContent = this.def.presentation || ''; }
    await host.setFullscreen(on);
    setTimeout(() => this.viewport.resize(), 120);
    this.updateHud();
  }
  async cycleExperiment(dir) {
    const i = EXPERIMENTS.findIndex(e => e.id === this.def.id);
    const next = EXPERIMENTS[(i + dir + EXPERIMENTS.length) % EXPERIMENTS.length];
    await this.loadExperiment(next.id);
    if (document.body.classList.contains('presentation')) { $('#pres-title').textContent = this.def.name; $('#pres-eq').textContent = this.def.presentation || ''; }
  }

  // -------------------------------------------------------------- modales
  showShortcuts() {
    openModal('Atajos y controles', `
      <h3>Cámara (visor 3D)</h3><table>
      <tr><td>Botón izquierdo + arrastrar</td><td>Orbitar alrededor del objetivo</td></tr>
      <tr><td>Botón derecho mantenido + W A S D / Q E</td><td>Vuelo libre (como en editores profesionales); Mayús = rápido</td></tr>
      <tr><td>W A S D / Q E (visor activo)</td><td>Desplazar la cámara</td></tr>
      <tr><td>Botón central / rueda</td><td>Desplazar / zoom</td></tr>
      <tr><td>F · Inicio</td><td>Encuadrar selección · restablecer cámara</td></tr></table>
      <h3>Simulación</h3><table>
      <tr><td>Espacio</td><td>Reproducir / pausar</td></tr><tr><td>.</td><td>Avanzar un paso</td></tr>
      <tr><td>R</td><td>Reiniciar experimento</td></tr><tr><td>L</td><td>Cámara lenta (×0.25)</td></tr><tr><td>G</td><td>Rejilla</td></tr></table>
      <h3>Aplicación</h3><table>
      <tr><td>Ctrl+N / Ctrl+O / Ctrl+S / Ctrl+Mayús+S</td><td>Nuevo / abrir / guardar / guardar como</td></tr>
      <tr><td>Ctrl+R</td><td>Grabar / detener vídeo</td></tr><tr><td>F12</td><td>Captura PNG</td></tr>
      <tr><td>F5</td><td>Modo de presentación (← → cambia de experimento, Esc sale)</td></tr><tr><td>F11</td><td>Pantalla completa</td></tr>
      <tr><td>Ctrl+1 / 2 / 3</td><td>Paneles de escena / propiedades / inferior</td></tr><tr><td>Ctrl+Enter</td><td>Ejecutar el código del editor</td></tr></table>`);
  }
  showEquations() {
    const d = this.def;
    openModal('Ecuaciones — ' + d.name, `<p>${d.description}. Estas son las ecuaciones que resuelve este experimento:</p>` + d.equations.map(e => `<div class="eq">${e}</div>`).join('') +
      '<p class="muted small">Documentación completa con derivaciones y referencias: Ayuda → Documentación de ecuaciones físicas.</p>');
  }
  async showDoc(file, title) {
    try {
      const md = await (await fetch(new URL('../../docs/' + file, location.href))).text();
      openModal(title, mdToHtml(md));
    } catch (e) { openModal(title, `<p>No se pudo abrir ${file}: ${e.message}</p>`); }
  }
  showHardware() {
    const h = this.hw, i = this.hostInfo;
    openModal('Diagnóstico del equipo', `
      <table><tr><th>Elemento</th><th>Detectado</th></tr>
      <tr><td>GPU</td><td>${h.gpuName || '—'} (${h.vendor || ''})<br>Clase: ${h.gpuClass}</td></tr>
      <tr><td>Aceleración GPU</td><td>${h.hwAccel ? '✔ activa (WebGL2 por hardware)' : '✖ no disponible (renderizado por software)'}</td></tr>
      <tr><td>Cálculo GPU (texturas float)</td><td>${h.floatRT ? '✔ EXT_color_buffer_float' : '✖ no soportado'} · textura máx. ${h.maxTex}</td></tr>
      <tr><td>CPU</td><td>${h.cpuModel || '—'} · ${h.cores} hilos · microprueba ${h.benchMs} ms</td></tr>
      <tr><td>Memoria</td><td>${h.memGB} GB</td></tr>
      <tr><td>Puntuación</td><td>${h.score} → nivel recomendado <b>${TIER_LABEL[h.tier]}</b> (activo: ${TIER_LABEL[this.tier]})</td></tr>
      <tr><td>Plataforma</td><td>${i.platform || ''} ${i.arch || ''} · Electron ${i.electron || ''} · Chromium ${i.chrome || ''}</td></tr>
      <tr><td>Estado GPU de Chromium</td><td><pre>${JSON.stringify(i.gpuFeatures || {}, null, 1)}</pre></td></tr></table>
      <h3>Niveles gráficos</h3><table><tr><th>Nivel</th><th>Resolución</th><th>Sombras</th><th>Partículas de líquido</th><th>Cuerpos máx.</th></tr>
      ${Object.entries(TIER_SETTINGS).map(([k, s]) => `<tr><td>${TIER_LABEL[k]}</td><td>×${s.pixelRatio}</td><td>${s.shadows ? s.shadowMap + ' px' : 'no'}</td><td>${s.fluidParticles}</td><td>${s.maxRigid}</td></tr>`).join('')}</table>`);
  }
  async showCredits() {
    const libs = [
      ['Trinity', 'Jamie Portsmouth (2020)', 'MIT', 'https://github.com/portsmouth/Trinity', 'Trinity-LICENSE.txt', 'Solver Navier–Stokes en GPU y renderizado volumétrico (motor de fuego, humo, tornado y túnel de viento).'],
      ['Fable5PhysicsSandbox', 'l2icks0r! (2026)', 'MIT', 'https://github.com/l2icks0r/Fable5PhysicsSandbox', 'Fable5PhysicsSandbox-LICENSE.txt', 'Detección de colisiones SAT y solver de impulsos secuenciales (base del motor de cuerpos rígidos).'],
      ['three.js', 'mrdoob y colaboradores', 'MIT', 'https://threejs.org', 'three.js-LICENSE.txt', 'Renderizado 3D WebGL2 del visor principal.'],
      ['CodeMirror 5', 'Marijn Haverbeke y otros', 'MIT', 'https://codemirror.net/5/', 'CodeMirror-LICENSE.txt', 'Editor de programación integrado (y editor interno de Trinity).'],
      ['jQuery 3.3.1 / jQuery UI 1.12.1', 'OpenJS Foundation', 'MIT', 'https://jquery.com', 'jQuery-LICENSE.txt', 'Dependencia interna de Trinity.'],
      ['three.js r79 (copia de Trinity)', 'mrdoob y colaboradores', 'MIT', 'https://threejs.org', 'three.js-LICENSE.txt', 'Cámara del motor volumétrico.'],
      ['dat.GUI', 'Data Arts Team, Google Creative Lab', 'Apache-2.0', 'https://github.com/dataarts/dat.gui', 'dat.gui-LICENSE.txt', 'Dependencia interna de Trinity (oculta).'],
      ['Electron', 'OpenJS Foundation y colaboradores', 'MIT (+ licencias de Chromium)', 'https://www.electronjs.org', 'Electron-LICENSE.txt', 'Aplicación de escritorio multiplataforma.']
    ];
    const box = el('div', {});
    box.innerHTML = `<div class="about-hero"><img src="./assets/logo.svg" alt=""><div><h2 style="margin:0">Créditos y licencias</h2>
      Zinarix Physics Studio es software libre bajo licencia MIT. Se apoya en los siguientes proyectos de código abierto, cuyas licencias y avisos de copyright se conservan íntegros.</div></div>
      <table><tr><th>Proyecto</th><th>Autoría</th><th>Licencia</th><th>Uso en Zinarix</th></tr>
      ${libs.map(l => `<tr><td><a href="${l[3]}" target="_blank">${l[0]}</a></td><td>${l[1]}</td><td>${l[2]}</td><td>${l[5]}</td></tr>`).join('')}</table>
      <h3>Datos científicos</h3><p>Elementos orbitales J2000: E. M. Standish, JPL/NASA (dominio público). Gravedades superficiales: NASA Planetary Fact Sheet. Propiedades de materiales y líquidos: valores de referencia de manuales de ingeniería.</p>
      <h3>Textos completos de las licencias</h3><div class="lic-btns"></div><pre id="lic-text" class="muted">Selecciona una licencia para ver su texto completo.</pre>`;
    const btns = box.querySelector('.lic-btns');
    for (const f of ['Zinarix-LICENSE.txt', ...new Set(libs.map(l => l[4]))]) btns.append(el('button', { class: 'chip', 'data-license': f, onclick: async () => { box.querySelector('#lic-text').textContent = (await host.readLicense(f)) || 'No encontrado: ' + f; } }, f.replace('-LICENSE.txt', '')));
    openModal('Créditos y licencias', box);
  }
  showAbout() {
    const i = this.hostInfo;
    openModal('Acerca de', `<div class="about-hero"><img src="./assets/logo.svg" alt=""><div><h2 style="margin:0">Zinarix Physics Studio</h2>
      Versión ${i.version || '1.0.0'} · Electron ${i.electron || '—'} · Chromium ${i.chrome || '—'}<br>Estudio de simulación física 3D, 100 % de código abierto (MIT), sin servicios de pago y funcionando sin conexión.</div></div>
      <h3>Motores</h3><ul><li>Fluidos lagrangianos PBF/SPH (CPU) con viscosidad física y acoplamiento con sólidos.</li><li>Navier–Stokes en GPU (Trinity) para fuego, humo, tornado y túnel de viento.</li>
      <li>Cuerpos rígidos con SAT e impulsos secuenciales (derivado de Fable5PhysicsSandbox).</li><li>Estructuras XPBD con rotura por tensión y pandeo de Euler.</li><li>Mecánica celeste N-cuerpos simpléctica (Yoshida 4.º orden).</li></ul>`);
  }

  // ------------------------------------------------------------- acciones
  actions() {
    return {
      'project-new': () => this.newProject(), 'project-open': () => this.openProject(), 'project-save': () => this.saveProject(false), 'project-save-as': () => this.saveProject(true),
      'export-csv': () => this.exportCSV(), 'export-json': () => this.exportJSON(), 'export-png': () => this.screenshot(), 'record-toggle': () => this.toggleRecord(),
      'sim-play': () => this.setPlaying(!this.playing), 'sim-step': () => this.stepOnce(), 'sim-reset': () => this.reset(),
      'slowmo-toggle': () => this.setTimeScale(this.slowmo ? 1 : 0.25),
      'gravity-earth': () => this.setGravity({ x: 0, y: -G0, z: 0 }), 'gravity-moon': () => this.setGravity({ x: 0, y: -1.62, z: 0 }),
      'gravity-mars': () => this.setGravity({ x: 0, y: -3.71, z: 0 }), 'gravity-zero': () => this.setGravity({ x: 0, y: 0, z: 0 }),
      'view-presentation': () => this.togglePresentation(), 'view-fullscreen': async () => { this._fs = !this._fs; await host.setFullscreen(this._fs); },
      'view-reset-camera': () => { if (this.def.engine === 'volumetric') this.instance.api && this.instance.api.resetCamera(); else this.viewport.resetCamera(); },
      'view-toggle-left': () => { document.body.classList.toggle('hide-left'); setTimeout(() => this.viewport.resize(), 30); },
      'view-toggle-right': () => { document.body.classList.toggle('hide-right'); setTimeout(() => this.viewport.resize(), 30); },
      'view-toggle-dock': () => { document.body.classList.toggle('hide-dock'); setTimeout(() => this.viewport.resize(), 30); },
      'view-grid': () => { this.viewport.grid.visible = !this.viewport.grid.visible; },
      'view-stats': () => document.body.classList.toggle('hide-stats'),
      'help-shortcuts': () => this.showShortcuts(), 'help-equations': () => this.showEquations(),
      'help-docs': () => this.showDoc('ECUACIONES.md', 'Documentación de ecuaciones físicas'),
      'help-contributions': () => this.showDoc('APORTACIONES_ZINARIX.md', 'Aportaciones originales de Zinarix'),
      'help-hardware': () => this.showHardware(), 'help-credits': () => this.showCredits(), 'help-about': () => this.showAbout(),
      'charts-pause': () => { this.chartsPaused = !this.chartsPaused; $('#btn-charts-pause').classList.toggle('on', this.chartsPaused); $('#btn-charts-pause').textContent = this.chartsPaused ? 'Reanudar gráficas' : 'Pausar gráficas'; },
      'charts-clear': () => { for (const c of this.charts.values()) c.clear(); this.rows = []; },
      'editor-run': () => this.runCode(), 'editor-stop': () => { this.script.stop(this.instance); this.codeOutput('Script detenido.', 'ok'); }, 'editor-reset': () => this.resetCode(),
      'console-clear': () => { $('#console').innerHTML = ''; }, 'modal-close': () => closeModal()
    };
  }
  closeMenus() { $$('.menu').forEach(m => m.classList.remove('open')); }
  bindActions() {
    const acts = this.actions();
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) { this.closeMenus(); const fn = acts[btn.dataset.action]; if (fn) Promise.resolve(fn()).catch(err => this.recordError(err.message)); else this.recordError('Acción sin implementar: ' + btn.dataset.action); return; }
      const mb = e.target.closest('.menu-btn');
      if (mb) { const m = mb.parentElement; const was = m.classList.contains('open'); this.closeMenus(); if (!was) m.classList.add('open'); return; }
      if (!e.target.closest('.menu-pop')) this.closeMenus();
    });
    $$('.menu-btn').forEach(b => b.addEventListener('mouseenter', () => { if ($$('.menu.open').length) { this.closeMenus(); b.parentElement.classList.add('open'); } }));
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  }
  bindKeys() {
    window.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.closest && e.target.closest('.CodeMirror');
      const A = this.actions();
      const k = e.key;
      if (e.ctrlKey || e.metaKey) {
        const map = { n: 'project-new', o: 'project-open', r: 'record-toggle', '1': 'view-toggle-left', '2': 'view-toggle-right', '3': 'view-toggle-dock' };
        if (k.toLowerCase() === 's') { e.preventDefault(); return A[e.shiftKey ? 'project-save-as' : 'project-save'](); }
        if (k === 'Enter') { e.preventDefault(); return A['editor-run'](); }
        if (map[k.toLowerCase()]) { e.preventDefault(); return A[map[k.toLowerCase()]](); }
        return;
      }
      if (k === 'Escape') { if (modalOpen()) return closeModal(); if (document.body.classList.contains('presentation')) return this.togglePresentation(false); this.closeMenus(); return; }
      if (k === 'F1') { e.preventDefault(); return A['help-shortcuts'](); }
      if (k === 'F5') { e.preventDefault(); return A['view-presentation'](); }
      if (k === 'F11') { e.preventDefault(); return A['view-fullscreen'](); }
      if (k === 'F12') { e.preventDefault(); return A['export-png'](); }
      if (typing || modalOpen()) return;
      if (document.body.classList.contains('presentation') && (k === 'ArrowRight' || k === 'ArrowLeft')) return this.cycleExperiment(k === 'ArrowRight' ? 1 : -1);
      if (k === ' ') { e.preventDefault(); return A['sim-play'](); }
      if (k === '.') return A['sim-step']();
      if (k === 'r' || k === 'R') return A['sim-reset']();
      if (k === 'l' || k === 'L') return A['slowmo-toggle']();
      if (k === 'g' || k === 'G') return A['view-grid']();
      if (k === 'Home') return A['view-reset-camera']();
      if ((k === 'f' || k === 'F') && this.instance && this.instance.selected && this.instance.renderer) { const m = this.instance.renderer.meshOf(this.instance.selected); if (m) this.viewport.focus(m); }
    });
  }

  // Captura diagnóstica: carga un experimento, espera y guarda imagen (y vídeo si «:rec»)
  async shot(spec, wait) {
    const [id, extra] = spec.split(':');
    const tq = extra && extra.match(/tier=(\w+)/);
    if (tq) { $('#quality-select').value = tq[1]; this.tier = tq[1]; this.viewport.applySettings(TIER_SETTINGS[this.tier]); }
    await this.loadExperiment(id);
    if (extra && this.instance.setParam) for (const kv of extra.split(',')) { const [k, v] = kv.split('='); if (k === 'rec' || k === 'tier') continue; if (k === 'noread') { this.instance.frame = () => {}; continue; } if (k === 'preset') this.instance.preset(v); else if (k === 'truck') this.instance.launchTruck(); else this.instance.setParam(k, isNaN(+v) ? v : +v); }
    const rec = extra && extra.includes('rec');
    if (rec) await this.toggleRecord();
    await new Promise(r => setTimeout(r, wait));
    let recRes = null;
    if (rec) recRes = await this.toggleRecord();
    this.showTab('charts');
    await new Promise(r => setTimeout(r, 300));
    const s = await this.screenshot();
    await host.selftestDone({ ok: !this.errors.length, total: 1, passed: this.errors.length ? 0 : 1, failures: this.errors, checks: [{ name: 'shot', ok: true, detail: JSON.stringify({ shot: s && s.path, rec: recRes, hud: this.instance.hud() }) }] });
  }

  // ------------------------------------------------------------ autoprueba
  async selftest() {
    const checks = []; const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); this.log(`${ok ? '✔' : '✖'} ${name} ${detail}`, ok ? 'ok' : 'err'); };
    const frames = (n) => new Promise(r => { let c = 0; const f = () => (++c >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
    check('Detección de hardware', this.hw && this.hw.tier, `${this.hw.gpuName} → ${this.hw.tier}, GPU ${this.hw.hwAccel}`);
    for (const def of EXPERIMENTS) {
      const errs0 = this.errors.length;
      await this.loadExperiment(def.id);
      this.setPlaying(true);
      const t0 = this.instance.time;
      await wait(def.engine === 'volumetric' ? 3500 : 2500);
      await frames(5);
      const t1 = this.instance.time;
      check(`Experimento «${def.name}» avanza`, t1 > t0, `t: ${t0} → ${t1}`);
      const s = this.rows[this.rows.length - 1] || {};
      const nums = Object.values(s).filter(v => typeof v === 'number');
      check(`Experimento «${def.name}» produce medidas finitas`, nums.length > 0 && nums.every(Number.isFinite), `${this.rows.length} muestras, ${nums.length} magnitudes`);
      // controles de parámetros: se pulsan todos los botones del panel
      const btns = $$('#properties [data-param-button]').filter(b => !/rebuild|clear|j2000|vol-restart|repeat/.test(b.dataset.paramButton));
      for (const b of btns) { b.click(); await frames(2); }
      // controles deslizantes y selectores: se mueve cada uno y se restaura
      for (const inp of $$('#properties input[type=range]')) { const v = inp.value; inp.value = (Number(inp.min) + Number(inp.max)) / 2; inp.dispatchEvent(new Event('input')); await frames(1); inp.value = v; inp.dispatchEvent(new Event('input')); }
      check(`Controles de «${def.name}» (${btns.length} botones)`, this.errors.length === errs0, this.errors.slice(errs0).join(' | '));
      for (const tb of $$('#scene-tools button')) { tb.click(); await frames(1); }
      if (def.engine === 'volumetric') {
        const r = this.runCode();
        check(`Compilación GLSL «${def.name}»`, r !== false);
      } else {
        const r = this.runCode();
        check(`Zinarix Script en «${def.name}»`, r !== false);
        this.script.stop(this.instance);
      }
      const shot = await this.screenshot();
      check(`Captura PNG «${def.name}»`, shot && !shot.canceled);
    }
    await this.loadExperiment('sandbox');
    this.instance.preset('muro'); this.instance.wreckingBall();
    const r0 = await this.toggleRecord(); await wait(3000); await frames(10);
    const rec = await this.toggleRecord();
    check('Grabación de vídeo WebM', rec && !rec.canceled && rec.bytes > 1000, JSON.stringify({ inicio: r0 || null, fin: rec || null }));
    const csv = await this.exportCSV(); check('Exportación CSV', csv && !csv.canceled && csv.bytes > 100, csv ? `${csv.bytes} bytes` : '');
    const js = await this.exportJSON(); check('Exportación JSON', js && !js.canceled);
    const sv = await this.saveProject(true); check('Guardado de proyecto local', sv && !sv.canceled, sv ? sv.path : '');
    if (sv && sv.path) { const op = await this.openProject(sv.path); check('Apertura de proyecto guardado', op && !op.canceled && this.def.id === 'sandbox' && this.instance.world.bodies.length > 0, `${this.instance.world.bodies.length} cuerpos`); }
    // todos los botones de la interfaz con data-action
    const errs0 = this.errors.length;
    const skip = new Set(['project-open', 'record-toggle', 'view-fullscreen', 'view-presentation']);
    const acts = [...new Set($$('[data-action]').map(b => b.dataset.action))];
    for (const a of acts) { if (skip.has(a)) continue; const b = $(`[data-action="${a}"]`); b.click(); await frames(2); if (modalOpen()) closeModal(); }
    await this.togglePresentation(true); await frames(10); await this.cycleExperiment(1); await frames(10); await this.togglePresentation(false);
    const missing = acts.filter(a => !this.actions()[a]);
    check(`Todos los botones de menú y barra (${acts.length} acciones)`, missing.length === 0 && this.errors.length === errs0, missing.join(',') + ' ' + this.errors.slice(errs0).join(' | '));
    for (const q of ['bajo', 'ultra']) { $('#quality-select').value = q; await this.setQuality(q); await frames(10); check(`Nivel gráfico «${q}»`, this.tier === q); }
    $('#quality-select').value = 'auto'; await this.setQuality('auto');
    check('Sin errores de ejecución no capturados', this.errors.length === 0, this.errors.join(' | '));
    const failures = checks.filter(c => !c.ok).map(c => `${c.name}: ${c.detail}`);
    await host.selftestDone({ ok: failures.length === 0, total: checks.length, passed: checks.length - failures.length, failures, checks, hardware: this.hw });
  }
}

function stamp() { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }

const app = new App();
window.zinarixApp = app;
app.boot().catch(e => { console.error(e); const s = document.getElementById('splash-status'); if (s) s.textContent = 'Error al iniciar: ' + e.message; });
