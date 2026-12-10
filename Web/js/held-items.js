import * as THREE from 'three/webgpu';

// What the player holds in Build Mode: a pickaxe, or a paintball gun in the colour of the one selected. They're not
// rigged to the arms (the pedestrian rig has no general "hold this"): each is a small model set at the right hand's
// place from the player's position, as fishing-play.js sets its rod, and animated by itself: the pickaxe swings about
// the wrist, the gun kicks back. The gun points where the crosshair does.

const HAND = [-0.28, 1.0, 0.25];   // in the player's own frame: across (the right hand is negative), up, ahead
const SWING = 0.25, KICK = 0.1;    // s
const REST = 0.6;                  // rad, the pickaxe held up and forward

export class HeldItems {
  constructor(scene) {
    // the scene outlives a change to the code: take away what a previous run left in it
    for (const old of scene.children.filter((c) => c.name === 'HeldItems')) scene.remove(old);
    const mat = (color, rough = 0.7, metal = 0) => new THREE.MeshStandardNodeMaterial({ color, roughness: rough, metalness: metal });
    this.group = new THREE.Group();
    this.group.name = 'HeldItems';
    this.group.visible = false;
    scene.add(this.group);
    this.hand = new THREE.Group(); // at the hand, turned with the player
    this.group.add(this.hand);

    // a pickaxe, its grip at the origin, standing up along +y
    this.pickaxe = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.75, 0.035), mat(0x8a5a2b, 0.85));
    handle.position.y = 0.28;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.045, 0.05), mat(0x9aa0a6, 0.4, 0.8));
    head.position.y = 0.66;
    for (const s of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 6), mat(0x9aa0a6, 0.4, 0.8));
      tip.rotation.z = -s * Math.PI / 2;
      tip.position.set(s * 0.26, 0.66, 0);
      this.pickaxe.add(tip);
    }
    this.pickaxe.add(handle, head);
    this.hand.add(this.pickaxe);

    // a paintball gun, its grip at the origin, pointing along +z: a body in the gun's colour, a barrel, a hopper on top
    this.gun = new THREE.Group();   // at the hand, turned to where the camera looks
    this.gunInner = new THREE.Group(); // what kicks back along the barrel
    this.gun.add(this.gunInner);
    this.gunMat = mat(0xFFCB05, 0.4);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.13, 0.3), this.gunMat);
    body.position.z = 0.1;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 10), mat(0x22252a, 0.5, 0.6));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.035, 0.38);
    const hopper = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), mat(0x2a2f36, 0.3));
    hopper.position.set(0, 0.12, 0.06);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.05), mat(0x22252a, 0.7));
    grip.position.set(0, -0.12, 0);
    this.gunInner.add(body, barrel, hopper, grip);
    this.hand.add(this.gun);
    this.gun.position.set(HAND[0], HAND[1], HAND[2]);
    this.pickaxe.position.set(HAND[0], HAND[1], HAND[2]);

    this.swingT = Infinity;
    this.kickT = Infinity;
    this._d = new THREE.Vector3();
  }

  swing() { this.swingT = 0; }
  kick() { this.kickT = 0; }

  // each frame: `on` whether to show anything, `tool` 'gun' | 'pickaxe' | other, `color` the gun's, `camera` to aim by
  update(dt, player, on, tool, color, camera) {
    const show = on && (tool === 'gun' || tool === 'pickaxe');
    this.group.visible = show;
    if (!show) { this.swingT = this.kickT = Infinity; return; }
    this.swingT += dt; this.kickT += dt;
    this.group.position.copy(player.position);
    this.hand.rotation.set(0, player.heading, 0); // (the body's way: the hand's place turns with it)
    this.pickaxe.visible = tool === 'pickaxe';
    this.gun.visible = tool === 'gun';
    if (tool === 'gun') {
      this.gunMat.color.copy(color);
      // pointed where the camera looks, yaw and pitch, whichever way the body faces
      const d = camera.getWorldDirection(this._d);
      this.gun.rotation.set(-Math.asin(Math.max(-1, Math.min(1, d.y))) * 0.7, Math.atan2(d.x, d.z) - player.heading, 0, 'YXZ');
      const k = this.kickT < KICK ? Math.sin(this.kickT / KICK * Math.PI) : 0;
      this.gunInner.position.z = -0.07 * k;
      this.gunInner.rotation.x = -0.18 * k;
    } else {
      const s = this.swingT < SWING ? Math.sin(this.swingT / SWING * Math.PI) : 0;
      // up and forward at rest, over and down through the swing
      this.pickaxe.rotation.set(REST + 1.5 * s, 0, 0);
    }
    // (the scene doesn't update its children's world matrices itself, scene.matrixWorldAutoUpdate being off: this group's)
    this.group.updateMatrixWorld(true);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  }
}
