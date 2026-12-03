// Zinarix Physics Studio — formato de proyecto .zinarix (JSON) (c) 2026 Zinarix, MIT
export const PROJECT_FORMAT = 'zinarix-physics-project';
export const PROJECT_VERSION = 1;

export function makeProject({ experiment, params, state, camera, timeScale, gravity, script, glsl, quality, name }) {
  return {
    format: PROJECT_FORMAT, version: PROJECT_VERSION, app: 'Zinarix Physics Studio',
    name: name || 'Proyecto', savedAt: new Date().toISOString(),
    experiment, params: params || {}, state: state ?? null, camera: camera || null,
    timeScale: timeScale ?? 1, gravity: gravity || null, script: script ?? null, glsl: glsl || null, quality: quality || 'auto'
  };
}

export function parseProject(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { throw new Error('El archivo no es JSON válido: ' + e.message); }
  if (!obj || obj.format !== PROJECT_FORMAT) throw new Error('El archivo no es un proyecto de Zinarix Physics Studio.');
  if (typeof obj.version !== 'number' || obj.version > PROJECT_VERSION) throw new Error('Versión de proyecto no compatible: ' + obj.version);
  if (typeof obj.experiment !== 'string') throw new Error('El proyecto no indica el experimento.');
  return obj;
}

/** Convierte una tabla de muestras [{t, a, b...}] en CSV (separador coma, punto decimal). */
export function toCSV(rows, columns, meta = {}) {
  const cols = columns || [...new Set(rows.flatMap(r => Object.keys(r)))];
  const head = Object.entries(meta).map(([k, v]) => `# ${k}: ${String(v).replace(/\n/g, ' ')}`);
  const esc = (v) => (v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v))) ? '' :
    typeof v === 'number' ? String(+v.toPrecision(10)) : '"' + String(v).replace(/"/g, '""') + '"';
  return [...head, cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n';
}
