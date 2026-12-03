// Zinarix Physics Studio — registro de experimentos (c) 2026 Zinarix, MIT
import { sandboxExperiment } from './sandbox.js';
import { damBreakExperiment } from './dam-break.js';
import { bridgeExperiment } from './bridge.js';
import { solarExperiment } from './solar.js';
import { lunarExperiment } from './lunar.js';
import { volumetricExperiments } from './volumetric.js';

const [fire, tornado, wind, trinity] = volumetricExperiments;

export const EXPERIMENTS = [damBreakExperiment, bridgeExperiment, tornado, solarExperiment, lunarExperiment, wind, fire, sandboxExperiment, trinity];
export const CATEGORY_ORDER = ['Fluidos', 'Estructuras', 'Astrofísica', 'Mecánica', 'Laboratorio'];
export const getExperiment = (id) => EXPERIMENTS.find(e => e.id === id);
