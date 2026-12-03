// =============================================================================
// Zinarix Physics Studio — Puente con el motor volumétrico GPU (Trinity)
// (c) 2026 Zinarix, MIT. Trinity (c) 2020 Jamie Portsmouth, MIT.
// El solver corre en un iframe del mismo origen (zinarix://app) con su propio
// contexto WebGL2; aquí se controla su estado y se leen sus campos.
// =============================================================================
export class VolumetricEngine {
  constructor(iframe) {
    this.iframe = iframe;
    this.api = null;
    this.loading = null;
  }
  ensure() {
    if (this.api && this.api.ready) return Promise.resolve(this.api);
    if (this.loading) return this.loading;
    this.loading = new Promise((resolve, reject) => {
      const t0 = performance.now();
      this.iframe.src = './engines/trinity/embed.html';
      const poll = () => {
        const w = this.iframe.contentWindow;
        const api = w && w.ZinarixTrinity;
        if (api && api.ready) { this.api = api; this.loading = null; try { w.trinity.resize(); } catch (e) { /* noop */ } return resolve(api); }
        if (api && api.error) { this.loading = null; return reject(new Error(api.error)); }
        if (performance.now() - t0 > 20000) { this.loading = null; return reject(new Error('El motor volumétrico no respondió (tiempo agotado).')); }
        setTimeout(poll, 50);
      };
      poll();
    });
    return this.loading;
  }
  show(on) {
    this.iframe.classList.toggle('hidden', !on);
    if (on && this.api) requestAnimationFrame(() => { try { this.iframe.contentWindow.trinity.resize(); } catch (e) { /* aún cargando */ } });
  }
  async load(state) {
    const api = await this.ensure();
    const ok = api.loadState(state);
    return { ok, errors: api.compileErrors.slice() };
  }
  canvas() { return this.api ? this.api.canvas() : null; }
  focus() { try { this.iframe.contentWindow.focus(); } catch {} }
}
