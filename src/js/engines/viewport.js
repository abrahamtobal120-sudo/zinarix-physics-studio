// =============================================================================
// Zinarix Physics Studio — Visor 3D (three.js, WebGL2 acelerado por GPU)
// (c) 2026 Zinarix, MIT. three.js (c) mrdoob y colaboradores, MIT.
// Controles de cámara (inspirados en editores profesionales):
//   · Botón izquierdo: orbitar   · Rueda: zoom   · Botón central / Mayús+izq.: desplazar
//   · Botón derecho mantenido + W A S D / Q E: vuelo libre (Mayús = rápido)
//   · F: encuadrar la selección   · Inicio: restablecer cámara
// =============================================================================
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

export class Viewport {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.antialias, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090b0f);
    this.scene.fog = new THREE.Fog(0x090b0f, 120, 600);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 5000);
    this.camera.position.set(12, 9, 16);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
    this.controls.screenSpacePanning = true;
    this.homePos = new THREE.Vector3(12, 9, 16);
    this.homeTarget = new THREE.Vector3(0, 1, 0);
    this.lights();
    this.grid = new THREE.GridHelper(80, 80, 0x1f8fff, 0x1a2230);
    this.grid.material.transparent = true; this.grid.material.opacity = 0.35;
    this.scene.add(this.grid);
    this.root = new THREE.Group();           // contenedor del experimento activo
    this.scene.add(this.root);
    this.pickables = [];
    this.keys = {};
    this.flying = false;
    this.yaw = 0; this.pitch = 0;
    this.onPick = null;
    this.onTransform = null;
    this.raycaster = new THREE.Raycaster();
    this.transform = new TransformControls(this.camera, canvas);
    this.transform.setSize(0.8);
    this.transformHelper = this.transform.getHelper ? this.transform.getHelper() : this.transform;
    this.scene.add(this.transformHelper);
    this.transform.addEventListener('dragging-changed', (e) => { this.controls.enabled = !e.value; this.draggingGizmo = e.value; });
    this.transform.addEventListener('objectChange', () => this.onTransform && this.onTransform(this.transform.object));
    this.bindInput();
    this.applySettings(settings);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
  }

  lights() {
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x1a1f27, 0.95);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.position.set(30, 50, 20);
    this.sun.shadow.camera.left = -40; this.sun.shadow.camera.right = 40;
    this.sun.shadow.camera.top = 40; this.sun.shadow.camera.bottom = -40;
    this.sun.shadow.camera.far = 200;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun);
    const rim = new THREE.DirectionalLight(0x1f8fff, 0.6);
    rim.position.set(-30, 12, -25);
    this.scene.add(rim);
  }

  applySettings(s) {
    this.settings = s;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * s.pixelRatio);
    this.renderer.shadowMap.enabled = s.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.castShadow = s.shadows;
    this.sun.shadow.mapSize.set(s.shadowMap, s.shadowMap);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    this.resize();
  }

  setShadowArea(half, height = 80) {
    const c = this.sun.shadow.camera;
    c.left = -half; c.right = half; c.top = half; c.bottom = -half; c.far = height * 4;
    this.sun.position.set(half * 0.75, height, half * 0.5);
    c.updateProjectionMatrix();
  }

  resize() {
    const p = this.canvas.parentElement;
    const w = Math.max(1, p.clientWidth), h = Math.max(1, p.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setHome(pos, target) {
    this.homePos.copy(pos); this.homeTarget.copy(target);
    this.resetCamera();
  }
  resetCamera() {
    this.camera.position.copy(this.homePos);
    this.controls.target.copy(this.homeTarget);
    this.controls.update();
  }
  focus(obj) {
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() * 0.5 + 0.5;
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize();
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(dir, r * 2.6);
  }

  clearScene() {
    this.transform.detach();
    for (const ch of [...this.root.children]) { this.root.remove(ch); disposeTree(ch); }
    this.pickables = [];
  }

  bindInput() {
    const cv = this.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => {
      cv.focus();
      if (e.button === 2) {
        this.flying = true; cv.setPointerCapture(e.pointerId);
        const d = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).normalize();
        this.yaw = Math.atan2(d.x, d.z); this.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
        this.controls.enabled = false;
        { const cm = document.getElementById('cam-mode'); if (cm) cm.textContent = 'Vuelo libre'; }
      }
      this.downX = e.clientX; this.downY = e.clientY;
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.flying) return;
      this.yaw -= e.movementX * 0.0035;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - e.movementY * 0.0035));
      const dist = this.camera.position.distanceTo(this.controls.target) || 10;
      const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
      this.controls.target.copy(this.camera.position).addScaledVector(dir, dist);
      this.camera.lookAt(this.controls.target);
    });
    cv.addEventListener('pointerup', (e) => {
      if (e.button === 2 && this.flying) {
        this.flying = false; this.controls.enabled = true;
        { const cm = document.getElementById('cam-mode'); if (cm) cm.textContent = 'Órbita'; }
      }
      if (e.button === 0 && !this.draggingGizmo && Math.hypot(e.clientX - this.downX, e.clientY - this.downY) < 4) this.pick(e);
    });
    window.addEventListener('keydown', (e) => { if (e.target === cv || e.target === document.body) this.keys[e.code] = true; });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    window.addEventListener('blur', () => { this.keys = {}; });
  }

  pick(e) {
    if (!this.onPick) return;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, true);
    this.onPick(hits[0] || null, this.raycaster.ray, e);
  }

  /** Movimiento de vuelo libre: W A S D (adelante/lado), Q E (bajar/subir). */
  updateFly(dt) {
    const k = this.keys;
    let f = 0, r = 0, u = 0;
    if (k.KeyW) f += 1; if (k.KeyS) f -= 1; if (k.KeyD) r += 1; if (k.KeyA) r -= 1; if (k.KeyE) u += 1; if (k.KeyQ) u -= 1;
    if (!(f || r || u) || k.ControlLeft || k.ControlRight) return false;
    const dist = Math.max(2, this.camera.position.distanceTo(this.controls.target));
    const speed = dist * 0.9 * dt * (k.ShiftLeft || k.ShiftRight ? 3 : 1);
    const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd);
    const right = new THREE.Vector3().crossVectors(fwd, this.camera.up).normalize();
    const mv = new THREE.Vector3().addScaledVector(fwd, f * speed).addScaledVector(right, r * speed).addScaledVector(this.camera.up, u * speed);
    this.camera.position.add(mv); this.controls.target.add(mv);
    return true;
  }

  render(dt) {
    this.updateFly(dt);
    if (!this.flying) this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  cameraState() { return { pos: this.camera.position.toArray(), target: this.controls.target.toArray() }; }
  setCameraState(s) { if (!s) return; this.camera.position.fromArray(s.pos); this.controls.target.fromArray(s.target); this.controls.update(); }
}

export function disposeTree(o) {
  o.traverse && o.traverse((c) => {
    if (c.geometry) c.geometry.dispose();
    if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => { for (const v of Object.values(m)) if (v && v.isTexture) v.dispose(); m.dispose(); });
  });
}

export { THREE };
