// Genera build/icon.png (512) y build/icon.ico (16–256) desde src/assets/logo.svg
// Uso: electron tools/make-icons.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(ROOT, 'src/assets/logo.svg'), 'utf8');
  const win = new BrowserWindow({ show: false, width: 600, height: 600, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<body style="margin:0;background:transparent"></body>');
  const sizes = [512, 256, 128, 64, 48, 32, 16];
  const pngs = {};
  for (const s of sizes) {
    const b64 = await win.webContents.executeJavaScript(`new Promise(r => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = ${s}; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, ${s}, ${s}); r(c.toDataURL('image/png').split(',')[1]); }; i.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'; })`);
    pngs[s] = Buffer.from(b64, 'base64');
  }
  fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'build/icon.png'), pngs[512]);
  // ICO con imágenes PNG embebidas
  const list = [256, 128, 64, 48, 32, 16];
  const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(list.length, 4);
  const dir = Buffer.alloc(16 * list.length); let offset = 6 + 16 * list.length;
  list.forEach((s, i) => { const d = pngs[s]; dir.writeUInt8(s === 256 ? 0 : s, i * 16); dir.writeUInt8(s === 256 ? 0 : s, i * 16 + 1); dir.writeUInt16LE(1, i * 16 + 4); dir.writeUInt16LE(32, i * 16 + 6); dir.writeUInt32LE(d.length, i * 16 + 8); dir.writeUInt32LE(offset, i * 16 + 12); offset += d.length; });
  fs.writeFileSync(path.join(ROOT, 'build/icon.ico'), Buffer.concat([header, dir, ...list.map(s => pngs[s])]));
  console.log('Iconos generados');
  app.quit();
});
