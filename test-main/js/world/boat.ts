// The rescue boat that picks Sagar up after every fall (game script p. 5): a small orange rigid-inflatable with a
// white deck, a steering console, an outboard and a mast light, plus a foam wake that grows with speed. Built from
// primitives at start-up (no files); about 20 draw calls, shown only during the boat scene.

import * as THREE from 'three';

export class Boat {
  readonly group = new THREE.Group();
  /** Where a person stands on the deck, in boat space (feet). */
  readonly deckSpot = new THREE.Vector3(0, 0.46, -0.9);
  private hull = new THREE.Group();
  private wake: THREE.Mesh;
  private wakeMat: THREE.MeshBasicMaterial;
  private lamp: THREE.MeshStandardMaterial;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private speed = 0;

  constructor() {
    const std = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...extra });
      this.mats.push(m);
      return m;
    };
    const tubeM = std('#ee5a24', { roughness: 0.42 });
    const stripeM = std('#f4f1ea', { roughness: 0.5 });
    const hullM = std('#2c3e50', { roughness: 0.6 });
    const deckM = std('#e9ecef', { roughness: 0.7 });
    const darkM = std('#1d232a', { roughness: 0.45, metalness: 0.2 });
    const glassM = std('#8fc3e0', { roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.55 });
    this.lamp = std('#fff3c4', { emissive: new THREE.Color('#ffcf5a'), emissiveIntensity: 1.6 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      this.geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      this.hull.add(mesh);
      return mesh;
    };
    // the two side tubes, joined round the bow by a half torus (the boat points along +z)
    const R = 0.34, L = 4.2;
    for (const sx of [-1, 1]) {
      add(new THREE.CapsuleGeometry(R, L, 6, 14), tubeM, sx * 0.98, 0.38, -0.2, Math.PI / 2);
      add(new THREE.CylinderGeometry(R + 0.012, R + 0.012, 1.6, 14, 1, true), stripeM, sx * 0.98, 0.38, 0.5, Math.PI / 2);
    }
    add(new THREE.TorusGeometry(0.98, R, 12, 20, Math.PI), tubeM, 0, 0.38, 1.9, -Math.PI / 2, 0, 0);
    // a deep-V hull under the tubes, and the deck
    const hullShape = new THREE.Shape();
    hullShape.moveTo(-0.9, 0); hullShape.lineTo(0.9, 0); hullShape.lineTo(0.25, -0.42); hullShape.lineTo(-0.25, -0.42); hullShape.closePath();
    const hullG = new THREE.ExtrudeGeometry(hullShape, { depth: 4.4, bevelEnabled: false });
    add(hullG, hullM, 0, 0.32, -2.4);
    add(new THREE.BoxGeometry(1.7, 0.06, 4.3), deckM, 0, 0.42, -0.15);
    // the steering console with its windscreen, a seat, the outboard and a mast with a light
    add(new THREE.BoxGeometry(0.72, 0.82, 0.62), stripeM, 0, 0.84, 0.45);
    add(new THREE.PlaneGeometry(0.7, 0.42), glassM, 0, 1.42, 0.62, -0.5);
    add(new THREE.BoxGeometry(0.9, 0.38, 0.5), darkM, 0, 0.62, -0.45);
    add(new THREE.BoxGeometry(0.42, 0.78, 0.5), darkM, 0, 0.62, -2.62);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 8), darkM, 0, 0.1, -2.7);
    add(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 8), darkM, 0, 1.6, -1.6);
    add(new THREE.SphereGeometry(0.09, 10, 8), this.lamp, 0, 2.45, -1.6);
    this.group.add(this.hull);
    // the foam wake behind the boat (a soft streak that fades out with distance)
    this.wakeMat = new THREE.MeshBasicMaterial({ map: wakeTexture(), transparent: true, opacity: 0, depthWrite: false });
    this.mats.push(this.wakeMat);
    const wg = new THREE.PlaneGeometry(3.2, 12);
    this.geos.push(wg);
    this.wake = new THREE.Mesh(wg, this.wakeMat);
    this.wake.rotation.x = -Math.PI / 2;
    this.wake.position.set(0, 0.05, -8);
    this.group.add(this.wake);
    this.group.visible = false;
  }

  /** Put the boat on the water at `pos` (sea level), heading `yaw` (radians, +z forward), moving at `speed` m/s. */
  place(pos: THREE.Vector3, yaw: number, speed: number): void {
    this.group.position.copy(pos);
    this.group.rotation.set(0, yaw, 0);
    this.speed = speed;
  }

  /** Bobbing on the swell; the bow lifts and the wake shows when moving. */
  update(time: number): void {
    if (!this.group.visible) return;
    const s = Math.min(1, this.speed / 8);
    this.hull.position.y = 0.06 * Math.sin(time * 2.1) - 0.05;
    this.hull.rotation.x = -0.07 * s + 0.025 * Math.sin(time * 1.7);
    this.hull.rotation.z = 0.035 * Math.sin(time * 1.3 + 0.8);
    this.wakeMat.opacity = 0.85 * s;
    this.lamp.emissiveIntensity = 1.2 + 0.8 * (Math.sin(time * 6) > 0 ? 1 : 0);
  }

  /** The deck spot in world space (feet of someone standing aboard). */
  deckWorld(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    return out.copy(this.deckSpot).add(new THREE.Vector3(0, this.hull.position.y, 0)).applyMatrix4(this.group.matrixWorld);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose(); }
    this.group.removeFromParent();
  }
}

function wakeTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  // white foam: bright and narrow at the stern (top of the texture), wider and fading behind
  for (let y = 0; y < 256; y++) {
    const u = y / 255;
    const half = 10 + 22 * (1 - u);
    const a = Math.pow(1 - u, 0.0) * u * 1.3;
    const grd = g.createLinearGradient(32 - half, 0, 32 + half, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.5, `rgba(255,255,255,${Math.min(1, a).toFixed(3)})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, y, 64, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
