import * as THREE from 'three/webgpu';
import { random } from '../lamp-game.js';
import { uv, smoothstep, attribute, float, vec2, sin, cos } from 'three/tsl';
import { roofHeightAt } from './controllers.js';

// Paintball (Build Mode's gun): where a shot lands, and the paint it leaves.
//
// The game has no mesh raycasting (the city is merged, instanced and culled into chunks), so a shot is found from the
// game's own data: it marches along the ray in short steps, and is stopped by the ground (cm.getGroundHeight) or by a
// static collider (cm.nearColliders: a building's outline up to its roof, as roofHeightAt gives it), then bisects back
// to where it crossed. Trees, signs, poles, cars and people aren't in that data: shots go through them for now.
// The paint is one instanced mesh of quads, a ring of the newest MAX_SPLATS, each its own colour, size and turn.

export const MAX_RANGE = 120; // m, how far a shot flies
const STEP = 0.5;             // m between the points a shot is tried at
const BISECT = 6;             // halvings of that to find the crossing (about 1 cm)
export const MAX_SPLATS = 400;
const LIFT = 0.02;            // m, how far off the surface a splat lies (more at a distance), so it never flickers

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

// Where a ray from `origin` along `dir` (unit) first meets the world, from `minDist` out to `maxDist` metres, as
// { point, normal, kind: 'ground' | 'wall' | 'roof', dist }, or null if it meets nothing.
export function castWorldRay(cm, origin, dir, maxDist = MAX_RANGE, minDist = 0) {
  const end = _b.copy(dir).multiplyScalar(maxDist).add(origin);
  // the colliders the ray passes near, gathered once (nearColliders reuses its list, so it's copied)
  const mx = (origin.x + end.x) / 2, mz = (origin.z + end.z) / 2;
  const reach = Math.hypot(end.x - origin.x, end.z - origin.z) / 2 + 2;
  const lo = Math.min(origin.x, end.x) - 1, hi = Math.max(origin.x, end.x) + 1;
  const lz = Math.min(origin.z, end.z) - 1, hz = Math.max(origin.z, end.z) + 1;
  const near = cm.nearColliders(mx, mz, reach)
    .filter((c) => !c.stadium && c.maxX >= lo && c.minX <= hi && c.maxZ >= lz && c.minZ <= hz);

  const inside = (c, x, y, z) => y >= (c.minY ?? -Infinity) && y <= roofHeightAt(c, x, z);
  const solid = (x, y, z) => { for (const c of near) if (inside(c, x, y, z)) return c; return null; };
  const ground = (x, z) => cm.getGroundHeight(x, z, 'person');
  // what stops a point on the ray: 'ground', a collider, or nothing
  const blocked = (t) => {
    const x = origin.x + dir.x * t, y = origin.y + dir.y * t, z = origin.z + dir.z * t;
    if (y < ground(x, z)) return 'ground';
    return solid(x, y, z);
  };

  let t0 = minDist, found = null;
  for (let t = minDist; t <= maxDist; t += STEP) {
    const b = blocked(t);
    if (b) { found = b; break; }
    t0 = t;
  }
  if (!found) return null;
  // the crossing lies between t0 (clear) and t1 (stopped)
  let t1 = Math.min(maxDist, t0 + STEP);
  for (let i = 0; i < BISECT; i++) {
    const m = (t0 + t1) / 2;
    if (blocked(m)) t1 = m; else t0 = m;
  }
  const hit = blocked(t1) || found;
  const point = new THREE.Vector3(origin.x + dir.x * t1, origin.y + dir.y * t1, origin.z + dir.z * t1);

  if (hit === 'ground') {
    const h = (x, z) => ground(x, z);
    const normal = new THREE.Vector3(h(point.x - 1, point.z) - h(point.x + 1, point.z), 2, h(point.x, point.z - 1) - h(point.x, point.z + 1)).normalize();
    return { point, normal, kind: 'ground', dist: t1 };
  }
  const c = hit;
  const top = roofHeightAt(c, point.x, point.z);
  if (point.y >= top - 0.35) {
    // a roof, flat or pitched: its slope from its height round about
    const h = (x, z) => roofHeightAt(c, x, z);
    const gx = h(point.x - 0.5, point.z), gx2 = h(point.x + 0.5, point.z), gz = h(point.x, point.z - 0.5), gz2 = h(point.x, point.z + 0.5);
    const ok = [gx, gx2, gz, gz2].every(Number.isFinite);
    const normal = ok ? new THREE.Vector3(gx - gx2, 1, gz - gz2).normalize() : new THREE.Vector3(0, 1, 0);
    return { point, normal, kind: 'roof', dist: t1 };
  }
  // a wall: its outward side is away from the solid round the point, tried at eight places about it
  const n = _a.set(0, 0, 0);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, sx = point.x + Math.cos(a) * 0.35, sz = point.z + Math.sin(a) * 0.35;
    if (inside(c, sx, point.y, sz)) { n.x += Math.cos(a); n.z += Math.sin(a); }
  }
  const normal = new THREE.Vector3(-n.x, 0, -n.z);
  // (a corner or a thin wall that gives nothing, or one that faces away from the shot, is turned to face it)
  if (normal.lengthSq() < 1e-6 || normal.dot(dir) > 0) normal.set(-dir.x, 0, -dir.z);
  if (normal.lengthSq() < 1e-6) normal.set(0, 1, 0);
  normal.normalize();
  return { point, normal, kind: 'wall', dist: t1 };
}

// The newest MAX_SPLATS splats of paint, as one instanced mesh (one draw, whatever the count)
export class SplatPool {
  constructor(scene, max = MAX_SPLATS) {
    this.max = max;
    this.cursor = 0;
    this.total = 0;
    // the scene outlives a change to the code: take away the paint a previous run left in it
    for (const old of scene.children.filter((c) => c.name === 'Splats')) scene.remove(old);

    const geo = new THREE.PlaneGeometry(1, 1);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.seed = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    this.tint.setUsage(THREE.DynamicDrawUsage);
    this.seed.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('tint', this.tint);
    geo.setAttribute('seed', this.seed);

    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.colorNode = attribute('tint', 'vec3');
    {
      // a splat is a handful of overlapping discs: a main blob, lobes round it, and a few small drops flung further out,
      // all placed by the splat's own seed, so no two look alike
      const p = uv().sub(0.5).mul(2);
      const seed = attribute('seed', 'float');
      const disc = (angle, dist, radius) => {
        const centre = vec2(cos(angle), sin(angle)).mul(dist);
        return smoothstep(radius + 0.03, radius - 0.03, p.sub(centre).length());
      };
      let alpha = disc(float(0), float(0), 0.4);
      for (let k = 0; k < 5; k++) alpha = alpha.max(disc(seed.mul(6.2832).add(k * 1.2566), float(0.26 + 0.05 * (k % 2)), 0.2 + 0.04 * (k % 3)));
      for (let k = 0; k < 5; k++) alpha = alpha.max(disc(seed.mul(19.7).add(k * 1.2566 + 0.6), float(0.62 + 0.07 * (k % 3)), 0.05 + 0.025 * (k % 2)));
      mat.opacityNode = alpha.mul(0.95);
    }
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.name = 'Splats';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.scene = scene;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._spin = new THREE.Quaternion();
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
  }

  get count() { return this.mesh.count; }

  // paint at `hit` (castWorldRay's result), `size` m across, in `color`
  add(hit, color, size = 0.6 + random() * 0.4) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.total++;
    this.mesh.count = Math.min(this.max, this.mesh.count + 1);
    const lift = LIFT + hit.dist * 0.0003;
    this._p.copy(hit.normal).multiplyScalar(lift).add(hit.point);
    // the quad faces +z: turned to face along the surface's normal, then spun about it
    this._q.setFromUnitVectors(_a.set(0, 0, 1), hit.normal);
    this._spin.setFromAxisAngle(_b.set(0, 0, 1), random() * Math.PI * 2);
    this._q.multiply(this._spin);
    this.mesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s.set(size, size, 1)));
    this.tint.setXYZ(i, color.r, color.g, color.b);
    this.seed.setX(i, random());
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tint.needsUpdate = true;
    this.seed.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export const MAIZE = new THREE.Color(0xFFCB05);
