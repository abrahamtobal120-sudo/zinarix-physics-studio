// =============================================================================
// Zinarix Physics Studio — Detección automática de capacidades y niveles gráficos
// (c) 2026 Zinarix, MIT
// Se combinan: GPU (nombre del adaptador WebGL), extensiones de coma flotante,
// tamaño máximo de textura, núcleos de CPU, memoria y una microprueba de CPU
// real (integración N-cuerpos medida con performance.now()).
// =============================================================================

export const TIERS = ['bajo', 'medio', 'alto', 'ultra'];
export const TIER_LABEL = { bajo: 'Bajo', medio: 'Medio', alto: 'Alto', ultra: 'Ultra' };

/** Parámetros de cada nivel gráfico (usados por todos los experimentos). */
export const TIER_SETTINGS = {
  bajo:  { pixelRatio: 0.75, shadows: false, antialias: false, volScale: 0.5,  fluidParticles: 1800,  sphereSegs: 8,  rigidSolverIters: 8,  maxRigid: 400,  trails: 300,  shadowMap: 512 },
  medio: { pixelRatio: 1.0,  shadows: true,  antialias: true,  volScale: 0.6,  fluidParticles: 3500,  sphereSegs: 12, rigidSolverIters: 10, maxRigid: 900,  trails: 800,  shadowMap: 1024 },
  alto:  { pixelRatio: 1.25, shadows: true,  antialias: true,  volScale: 0.75, fluidParticles: 6000,  sphereSegs: 16, rigidSolverIters: 12, maxRigid: 1600, trails: 1500, shadowMap: 2048 },
  ultra: { pixelRatio: 2.0,  shadows: true,  antialias: true,  volScale: 1.0,  fluidParticles: 9000,  sphereSegs: 24, rigidSolverIters: 14, maxRigid: 2500, trails: 3000, shadowMap: 4096 }
};

/** Clasifica el adaptador gráfico por su nombre (heurística transparente). */
export function gpuClass(name = '') {
  const n = name.toLowerCase().replace(/\((tm|r)\)/g, '').replace(/\s+/g, ' ');
  if (!n) return { cls: 'desconocida', score: 1.5, software: false };
  if (/swiftshader|llvmpipe|softpipe|basic render|microsoft basic|software/.test(n)) return { cls: 'software', score: 0, software: true };
  if (/rtx\s*(40|50)\d{2}|rx\s*(7|9)\d{3}|radeon pro w7|apple m[2-9] (max|ultra)|h100|a100|rtx\s*a[4-6]000/.test(n)) return { cls: 'gama alta', score: 4, software: false };
  if (/rtx\s*30\d{2}|rx\s*6[7-9]\d{2}|apple m[1-9] (pro|max)|arc a7/.test(n)) return { cls: 'gama alta', score: 3.5, software: false };
  if (/rtx\s*20\d{2}|gtx\s*16\d{2}|gtx\s*10[7-8]0|rx\s*(5[5-7]|6[4-6])\d{2}|arc a5|apple m[1-9]/.test(n)) return { cls: 'gama media-alta', score: 3, software: false };
  if (/arc a3/.test(n)) return { cls: 'dedicada básica', score: 2, software: false };
  if (/gtx|rx\s*\d{3,4}|radeon|quadro|geforce|nvidia/.test(n)) return { cls: 'dedicada', score: 2.5, software: false };
  if (/iris xe|radeon(tm)? graphics|780m|680m|arc/.test(n)) return { cls: 'integrada moderna', score: 2, software: false };
  if (/intel|uhd|hd graphics|mali|adreno|powervr/.test(n)) return { cls: 'integrada', score: 1, software: false };
  return { cls: 'desconocida', score: 1.5, software: false };
}

/** Puntuación total → nivel. Función pura (probada en test/hardware.test.mjs). */
export function scoreHardware({ cores = 4, memGB = 8, gpuName = '', floatRT = true, maxTex = 8192, benchMs = 20, webgl2 = true }) {
  const gpu = gpuClass(gpuName);
  let score = gpu.score;                                     // 0 … 4
  score += Math.min(1.5, Math.max(0, (cores - 2) / 8));      // 0 … 1.5
  score += memGB >= 32 ? 0.75 : memGB >= 16 ? 0.5 : memGB >= 8 ? 0.25 : 0;
  score += benchMs < 6 ? 1 : benchMs < 12 ? 0.6 : benchMs < 25 ? 0.25 : 0;   // CPU real
  if (maxTex >= 16384) score += 0.25;
  let tier = score >= 5.5 ? 'ultra' : score >= 4 ? 'alto' : score >= 2.5 ? 'medio' : 'bajo';
  // La GPU limita el nivel máximo: una CPU potente no compensa una GPU modesta
  const cap = gpu.score >= 3.5 ? 'ultra' : gpu.score >= 3 ? 'alto' : gpu.score >= 2 ? 'medio' : 'bajo';
  if (TIERS.indexOf(tier) > TIERS.indexOf(cap)) tier = cap;
  if (!webgl2 || gpu.software) tier = 'bajo';
  const gpuCompute = webgl2 && floatRT && !gpu.software;
  return { score: Math.round(score * 100) / 100, tier, gpuClass: gpu.cls, gpuCompute };
}

/** Microprueba de CPU: 200 pasos de un sistema de 64 cuerpos. Devuelve ms. */
export function cpuBenchmark() {
  const n = 64, p = new Float64Array(n * 3), v = new Float64Array(n * 3);
  let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n * 3; i++) p[i] = rnd() * 10;
  const t0 = performance.now();
  for (let s = 0; s < 200; s++) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = p[j * 3] - p[i * 3], dy = p[j * 3 + 1] - p[i * 3 + 1], dz = p[j * 3 + 2] - p[i * 3 + 2];
      const r2 = dx * dx + dy * dy + dz * dz + 0.01, f = 1e-3 / (r2 * Math.sqrt(r2));
      v[i * 3] += f * dx; v[i * 3 + 1] += f * dy; v[i * 3 + 2] += f * dz;
      v[j * 3] -= f * dx; v[j * 3 + 1] -= f * dy; v[j * 3 + 2] -= f * dz;
    }
    for (let i = 0; i < n * 3; i++) p[i] += v[i] * 0.01;
  }
  return performance.now() - t0;
}

/** Detección en el navegador (proceso de interfaz). */
export function detectHardware(hostInfo = {}) {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  let gpuName = '', vendor = '', maxTex = 0, floatRT = false, webgl2 = !!gl;
  if (gl) {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpuName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    floatRT = !!gl.getExtension('EXT_color_buffer_float');
    const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
  }
  const cores = hostInfo.cpus || navigator.hardwareConcurrency || 4;
  const memGB = hostInfo.totalMemGB || navigator.deviceMemory || 8;
  const benchMs = Math.min(cpuBenchmark(), cpuBenchmark());
  const r = scoreHardware({ cores, memGB, gpuName, floatRT, maxTex, benchMs, webgl2 });
  const gpuFeatures = hostInfo.gpuFeatures || {};
  const hwAccel = gpuFeatures.webgl2 ? /enabled/.test(gpuFeatures.webgl2) && !r.gpuClass.includes('software') : r.gpuCompute;
  return { ...r, gpuName, vendor, maxTex, floatRT, webgl2, cores, memGB, benchMs: Math.round(benchMs * 10) / 10,
           cpuModel: hostInfo.cpuModel || '', gpuFeatures, hwAccel, platform: hostInfo.platform || navigator.platform };
}
