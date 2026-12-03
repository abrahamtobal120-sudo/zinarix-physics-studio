// Zinarix Physics Studio — utilidades de escena compartidas (c) 2026 Zinarix, MIT
import { THREE } from '../engines/viewport.js';

export const COLORS = { accent: 0x1f8fff, accent2: 0x00c8ff, white: 0xeef2f7, graphite: 0x1b1f26, ground: 0x15181d };

export function makeGround(size = 80, color = 0x14171c) {
  const g = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0.05 }));
  g.rotation.x = -Math.PI / 2;
  g.receiveShadow = true;
  g.name = 'Suelo';
  return g;
}

export function tetraGeometry(edge) {
  const t = edge / (2 * Math.SQRT2);
  const v = [[t, t, t], [t, -t, -t], [-t, t, -t], [-t, -t, t]];
  const faces = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]];
  const pos = [];
  for (const f of faces) {
    let [a, b, c] = f.map(i => new THREE.Vector3(...v[i]));
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (n.dot(a) < 0) [b, c] = [c, b];
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const MATERIAL_COLORS = { madera: 0xb0794a, acero: 0x9aa4b1, hormigon: 0x8d8a85, goma: 0x2b2f36, hielo: 0xbfe6ff, plastico: 0x1f8fff, plumon: 0xf4f1ea };

/** Sincroniza mallas de three.js con los cuerpos de un RigidWorld. */
export class RigidRenderer {
  constructor(group, segs = 16) {
    this.group = group; this.segs = segs;
    this.meshes = new Map();
    this.geoCache = new Map();
    this.selected = null;
  }
  geometry(b) {
    const key = b.shape.name + ':' + b.size;
    if (this.geoCache.has(key)) return this.geoCache.get(key);
    let g;
    if (b.shape.name === 'cube') g = new THREE.BoxGeometry(b.size, b.size, b.size);
    else if (b.shape.name === 'sphere') g = new THREE.SphereGeometry(b.size / 2, this.segs * 2, this.segs);
    else g = tetraGeometry(b.size);
    this.geoCache.set(key, g);
    return g;
  }
  colorOf(b) {
    if (b.color) return new THREE.Color(b.color);
    if (b.material && MATERIAL_COLORS[b.material]) return new THREE.Color(MATERIAL_COLORS[b.material]);
    return new THREE.Color().setHSL((b.id * 0.137) % 1, 0.55, 0.55);
  }
  sync(bodies) {
    const alive = new Set();
    for (const b of bodies) {
      alive.add(b.id);
      let m = this.meshes.get(b.id);
      if (!m || m.userData.geoKey !== b.shape.name + ':' + b.size) {
        if (m) { this.group.remove(m); m.material.dispose(); }
        m = new THREE.Mesh(this.geometry(b), new THREE.MeshStandardMaterial({ color: this.colorOf(b), roughness: b.material === 'acero' ? 0.35 : 0.6, metalness: b.material === 'acero' ? 0.7 : 0.05 }));
        m.castShadow = true; m.receiveShadow = true;
        m.userData = { body: b, geoKey: b.shape.name + ':' + b.size };
        this.meshes.set(b.id, m);
        this.group.add(m);
      }
      if (m.userData.colorKey !== (b.color || b.material)) { m.material.color.copy(this.colorOf(b)); m.userData.colorKey = b.color || b.material; }
      m.position.set(b.pos.x, b.pos.y, b.pos.z);
      m.quaternion.set(b.q.x, b.q.y, b.q.z, b.q.w);
      m.material.emissive.setHex(this.selected === b ? 0x0a3a7a : 0x000000);
    }
    for (const [id, m] of this.meshes) if (!alive.has(id)) { this.group.remove(m); m.material.dispose(); this.meshes.delete(id); }
  }
  meshOf(b) { return this.meshes.get(b.id) || null; }
  pickables() { return [...this.meshes.values()]; }
  dispose() { for (const m of this.meshes.values()) { this.group.remove(m); m.material.dispose(); } this.meshes.clear(); for (const g of this.geoCache.values()) g.dispose(); this.geoCache.clear(); }
}

/** Línea dinámica (trayectorias, estelas orbitales) con búfer circular. */
export class Trail {
  constructor(group, color, max = 1000, opacity = 0.8) {
    this.max = max; this.n = 0;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setDrawRange(0, 0);
    this.line = new THREE.Line(this.geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
    this.line.frustumCulled = false;
    group.add(this.line);
  }
  push(x, y, z) {
    if (this.n >= this.max) { this.pos.copyWithin(0, 3); this.n = this.max - 1; }
    this.pos[this.n * 3] = x; this.pos[this.n * 3 + 1] = y; this.pos[this.n * 3 + 2] = z; this.n++;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.setDrawRange(0, this.n);
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
}

/** Etiquetas HTML proyectadas sobre el visor. */
export class Labels {
  constructor(viewport) {
    this.vp = viewport;
    this.root = document.createElement('div');
    Object.assign(this.root.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden' });
    viewport.canvas.parentElement.append(this.root);
    this.items = new Map();
  }
  set(key, text, pos, color = '#eef2f7') {
    let e = this.items.get(key);
    if (!e) {
      e = document.createElement('div');
      Object.assign(e.style, { position: 'absolute', font: '11px Segoe UI, sans-serif', color, textShadow: '0 1px 3px #000', whiteSpace: 'nowrap', transform: 'translate(8px,-50%)' });
      this.root.append(e); this.items.set(key, e);
    }
    e.textContent = text;
    const v = new THREE.Vector3(pos.x, pos.y, pos.z).project(this.vp.camera);
    const w = this.vp.canvas.clientWidth, h = this.vp.canvas.clientHeight;
    const vis = v.z < 1 && v.z > -1;
    e.style.display = vis ? 'block' : 'none';
    e.style.left = ((v.x + 1) / 2 * w) + 'px'; e.style.top = ((1 - v.y) / 2 * h) + 'px';
  }
  remove(key) { const e = this.items.get(key); if (e) { e.remove(); this.items.delete(key); } }
  clear() { for (const e of this.items.values()) e.remove(); this.items.clear(); }
  dispose() { this.clear(); this.root.remove(); }
}

export const vec = (x, y, z) => ({ x, y, z });
export const fmtTime = (t) => t.toFixed(3) + ' s';
