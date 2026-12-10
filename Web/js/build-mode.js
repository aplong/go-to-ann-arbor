// Build Mode: a sandbox mode toggled on foot (Y in main.js). Step 1 is the shell only: a crosshair at the centre of the
// screen, a bar of tools (the mouse wheel cycles them), and a wood and metal count. Nothing is fired, harvested or
// built yet (step 2: a click with the Gun fires a paintball, paintball.js). Unlike golf and fishing it doesn't hold the player: they walk and the camera orbits as ever. It ends
// itself when the player is no longer free on foot (main.js passes `blocked` to `update`). Nothing is saved.
import * as THREE from 'three/webgpu';
import { log } from '../lamp-game.js';
import { castWorldRay, SplatPool, MAX_RANGE, MAIZE } from './paintball.js';

export const TOOLS = [
  { id: 'gun', name: 'Gun' },
  { id: 'pickaxe', name: 'Pickaxe' },
  { id: 'build', name: 'Build' }
];
// a mouse wheel's notch reads 100 (a trackpad sends many small ones): one tool step per notch's worth
const NOTCH = 100;
// a press and release is a shot only if the mouse hardly moved (else it was a drag turning the camera) and quickly
const CLICK_MOVE = 5, CLICK_MS = 300;
const FIRE_GAP = 250; // ms between shots

export class BuildMode {
  constructor({ scene, cm, cameraSystem, onChange, canScroll }) {
    this.cm = cm;
    this.cameraSystem = cameraSystem;
    this.onChange = onChange;
    this.canScroll = canScroll;
    this.active = false;
    this.tool = 0;
    this.inventory = { wood: 0, metal: 0 };
    this.scroll = 0;
    this.hud = document.getElementById('build-hud');
    this.toolEls = this.hud ? [...this.hud.querySelectorAll('[data-tool]')] : [];
    this.woodEl = this.hud?.querySelector('[data-count="wood"]');
    this.metalEl = this.hud?.querySelector('[data-count="metal"]');
    this.splats = new SplatPool(scene);
    this.lastShot = -Infinity;
    // (the paint outlives the mode: it stays until the page is reloaded)
    this.press = null;
    this.onDown = (e) => { if (e.button === 0 && e.pointerType !== 'touch') this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() }; else this.press = null; };
    this.onUp = (e) => {
      const p = this.press;
      if (!p || p.id !== e.pointerId) return;
      this.press = null;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < CLICK_MOVE && performance.now() - p.t < CLICK_MS) this.click();
    };
    this.onCancel = () => { this.press = null; };
    // (in the capture phase and never stopped: the camera's own drag handling goes on as it was)
    const canvas = cameraSystem.domElement;
    canvas.addEventListener('pointerdown', this.onDown, true);
    canvas.addEventListener('pointerup', this.onUp, true);
    canvas.addEventListener('pointercancel', this.onCancel, true);
    this.canvas = canvas;
    this.onWheel = (e) => this.wheel(e);
    // (in the capture phase, so the wheel changes the tool and no longer also zooms the camera: cameras.js has its own
    // wheel handler on the canvas, which stopPropagation here keeps from running)
    window.addEventListener('wheel', this.onWheel, { passive: false, capture: true });
  }

  get toolId() { return TOOLS[this.tool].id; }

  start() {
    if (this.active) return;
    this.active = true;
    this.tool = 0;
    this.scroll = 0;
    this.inventory = { wood: 0, metal: 0 };
    this.draw();
    this.hud?.classList.add('show');
    log('[build] build mode on');
    this.onChange?.();
  }

  quit() {
    if (!this.active) return;
    this.active = false;
    this.hud?.classList.remove('show');
    log('[build] build mode off');
    this.onChange?.();
  }

  // the player is no longer free on foot (in a vehicle, seated, golfing...): the mode ends with it
  update(dt, blocked) {
    if (this.active && blocked) this.quit();
  }

  wheel(e) {
    if (!this.active || (this.canScroll && !this.canScroll())) return;
    e.preventDefault();
    e.stopPropagation();
    // deltaMode 1 is lines (about 40 px each), 2 pages
    this.scroll += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1);
    const steps = Math.trunc(this.scroll / NOTCH);
    if (!steps) return;
    this.scroll -= steps * NOTCH;
    this.tool = ((this.tool + steps) % TOOLS.length + TOOLS.length) % TOOLS.length;
    this.draw();
  }

  // a click: a shot, with the Gun and no more often than FIRE_GAP
  click() {
    if (!this.active || this.toolId !== 'gun' || (this.canScroll && !this.canScroll())) return;
    const now = performance.now();
    if (now - this.lastShot < FIRE_GAP) return;
    this.lastShot = now;
    this.fire();
  }

  // a paintball along the crosshair, from the player outward (the camera is behind them, and what's between is theirs)
  fire() {
    const t0 = performance.now();
    const ray = this.aimRay();
    const behind = ray.origin.distanceTo(this.cm.entities.person.position);
    const hit = castWorldRay(this.cm, ray.origin, ray.direction, MAX_RANGE, behind);
    if (hit) this.splats.add(hit, MAIZE);
    log(`[build] shot ${hit ? `${hit.kind} at ${hit.dist.toFixed(1)} m` : 'hit nothing'}, ${(performance.now() - t0).toFixed(2)} ms, ${this.splats.count} splats`);
  }

  // a ray from the camera through the crosshair at the middle of the screen, for the steps that aim
  aimRay() {
    const camera = this.cameraSystem.camera;
    const origin = camera.getWorldPosition(new THREE.Vector3());
    const direction = camera.getWorldDirection(new THREE.Vector3());
    return new THREE.Ray(origin, direction);
  }

  draw() {
    this.toolEls.forEach((el, i) => el.classList.toggle('active', i === this.tool));
    if (this.woodEl) this.woodEl.textContent = this.inventory.wood;
    if (this.metalEl) this.metalEl.textContent = this.inventory.metal;
  }

  dispose() {
    window.removeEventListener('wheel', this.onWheel, { capture: true });
    this.canvas.removeEventListener('pointerdown', this.onDown, true);
    this.canvas.removeEventListener('pointerup', this.onUp, true);
    this.canvas.removeEventListener('pointercancel', this.onCancel, true);
    this.splats.dispose();
    this.quit();
  }
}
