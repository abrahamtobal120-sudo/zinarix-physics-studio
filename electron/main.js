// Zinarix Physics Studio — proceso principal de Electron.
// Copyright (c) 2026 Zinarix. Licencia MIT (ver LICENSE).
//
// Responsabilidades:
//  * Servir la aplicación desde un protocolo local seguro (zinarix://app/...)
//    para que todo funcione sin internet y los módulos ES / iframes compartan origen.
//  * Habilitar la aceleración por GPU (WebGL2) incluso en GPUs de la lista negra.
//  * Diálogos nativos para guardar/abrir proyectos y exportar experimentos.
//  * Modo de autoprueba (--selftest) que ejecuta todos los experimentos y botones.
'use strict';
const { app, BrowserWindow, protocol, net, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const SHOT = (process.argv.find(a => a.startsWith('--shot=')) || '').slice(7);
const SHOT_WAIT = (process.argv.find(a => a.startsWith('--wait=')) || '').slice(7);
const SELFTEST = process.argv.includes('--selftest') || !!SHOT;
const SELFTEST_DIR = path.join(os.tmpdir(), 'zinarix-selftest');

// --- GPU: pedir aceleración siempre que exista hardware compatible -------------
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('force_high_performance_gpu');

protocol.registerSchemesAsPrivileged([
  { scheme: 'zinarix', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let mainWindow = null;
let pendingOpenFile = process.argv.find(a => a.toLowerCase().endsWith('.zinarix')) || null;

const recentFile = () => path.join(app.getPath('userData'), 'recientes.json');
function readRecent() {
  try { return JSON.parse(fs.readFileSync(recentFile(), 'utf8')); } catch { return []; }
}
function pushRecent(p) {
  const list = [p, ...readRecent().filter(x => x !== p)].slice(0, 10);
  try { fs.mkdirSync(path.dirname(recentFile()), { recursive: true }); fs.writeFileSync(recentFile(), JSON.stringify(list, null, 2)); } catch {}
  return list;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700,
    backgroundColor: '#07080a',
    title: 'Zinarix Physics Studio',
    icon: path.join(ROOT, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  Menu.setApplicationMenu(null);
  mainWindow.once('ready-to-show', () => { mainWindow.show(); if (SELFTEST) mainWindow.setSize(1500, 900); });
  mainWindow.loadURL('zinarix://app/src/index.html' + (SHOT ? `?shot=${encodeURIComponent(SHOT)}&wait=${SHOT_WAIT || 8000}` : SELFTEST ? '?selftest=1' : ''));
  // Nunca navegar fuera de la app; enlaces externos al navegador del sistema.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('zinarix://')) e.preventDefault(); });
  if (SELFTEST) {
    mainWindow.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) process.stdout.write(`[renderer] ${message}\n`);
    });
    setTimeout(() => { process.stdout.write('SELFTEST TIMEOUT\n'); app.exit(3); }, 8 * 60 * 1000);
  }
}

app.whenReady().then(() => {
  protocol.handle('zinarix', (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const abs = path.normalize(path.join(ROOT, rel));
    if (!abs.startsWith(ROOT)) return new Response('Prohibido', { status: 403 });
    if (!fs.existsSync(abs)) { if (SELFTEST) console.log('[404] ' + rel); return new Response('No encontrado', { status: 404 }); }
    return net.fetch(pathToFileURL(abs).toString());
  });

  // ---------------------------- IPC -----------------------------------------
  ipcMain.handle('app:info', async () => {
    let gpuInfo = null;
    try { gpuInfo = await app.getGPUInfo('basic'); } catch {}
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model || '',
      totalMemGB: Math.round(os.totalmem() / 1073741824 * 10) / 10,
      gpuFeatures: app.getGPUFeatureStatus(),
      gpuDevices: gpuInfo?.gpuDevice || [],
      selftest: SELFTEST,
      openFile: pendingOpenFile
    };
  });

  ipcMain.handle('file:save', async (_e, opts) => {
    let target;
    if (SELFTEST) {
      fs.mkdirSync(SELFTEST_DIR, { recursive: true });
      target = path.join(SELFTEST_DIR, path.basename(opts.defaultPath || 'archivo'));
    } else {
      const r = await dialog.showSaveDialog(mainWindow, {
        title: opts.title || 'Guardar', defaultPath: opts.defaultPath, filters: opts.filters || []
      });
      if (r.canceled || !r.filePath) return { canceled: true };
      target = r.filePath;
    }
    const buf = opts.encoding === 'base64' ? Buffer.from(opts.data, 'base64') : Buffer.from(opts.data, 'utf8');
    fs.writeFileSync(target, buf);
    if (target.toLowerCase().endsWith('.zinarix')) pushRecent(target);
    return { canceled: false, path: target, bytes: buf.length };
  });

  ipcMain.handle('file:open', async (_e, opts) => {
    let p = opts && opts.path;
    if (!p) {
      if (SELFTEST) return { canceled: true };
      const r = await dialog.showOpenDialog(mainWindow, {
        title: opts?.title || 'Abrir', filters: opts?.filters || [], properties: ['openFile']
      });
      if (r.canceled || !r.filePaths.length) return { canceled: true };
      p = r.filePaths[0];
    }
    const content = fs.readFileSync(p, 'utf8');
    if (p.toLowerCase().endsWith('.zinarix')) pushRecent(p);
    return { canceled: false, path: p, content };
  });

  ipcMain.handle('file:recent', () => readRecent().filter(p => fs.existsSync(p)));
  ipcMain.handle('file:readLicense', (_e, name) => {
    const safe = path.basename(name);
    const p = path.join(ROOT, 'THIRD_PARTY_LICENSES', safe);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  });
  ipcMain.handle('win:fullscreen', (_e, on) => { mainWindow.setFullScreen(!!on); return mainWindow.isFullScreen(); });
  ipcMain.handle('win:showItem', (_e, p) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); });

  ipcMain.handle('selftest:done', async (_e, report) => {
    fs.mkdirSync(SELFTEST_DIR, { recursive: true });
    try { const img = await mainWindow.webContents.capturePage(); fs.writeFileSync(path.join(SELFTEST_DIR, 'ventana.png'), img.toPNG()); } catch {}
    const out = path.join(SELFTEST_DIR, 'informe-autoprueba.json');
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    process.stdout.write(`SELFTEST ${report.ok ? 'OK' : 'FALLÓ'} — ${report.passed}/${report.total} verificaciones. Informe: ${out}\n`);
    for (const f of report.failures || []) process.stdout.write(`  ✗ ${f}\n`);
    setTimeout(() => app.exit(report.ok ? 0 : 1), 200);
  });

  createWindow();
});

app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
app.on('window-all-closed', () => app.quit());
