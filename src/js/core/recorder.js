// Zinarix Physics Studio — grabación de vídeo del lienzo (MediaRecorder, WebM)
// (c) 2026 Zinarix, MIT
export class CanvasRecorder {
  constructor() { this.rec = null; this.chunks = []; this.start = 0; }
  get active() { return !!this.rec && this.rec.state === 'recording'; }
  static mime() {
    const cands = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    return cands.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  begin(canvas, fps = 60) {
    const mime = CanvasRecorder.mime();
    if (!mime) throw new Error('Este sistema no admite la grabación de vídeo WebM.');
    const stream = canvas.captureStream(fps);
    this.chunks = [];
    this.rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.rec.start(250);
    this.start = performance.now();
    this.mimeType = mime;
  }
  end() {
    return new Promise((resolve) => {
      if (!this.rec) return resolve(null);
      const r = this.rec;
      r.onstop = () => {
        const blob = new Blob(this.chunks, { type: 'video/webm' });
        this.rec = null;
        r.stream && r.stream.getTracks().forEach(t => t.stop());
        resolve(blob);
      };
      try { r.requestData(); } catch (e) { /* sin datos pendientes */ }
      r.stop();
    });
  }
  elapsed() { return this.active ? (performance.now() - this.start) / 1000 : 0; }
}
