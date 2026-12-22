import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RayIndex } from '../../js/world/rayindex';

// The camera searches ask "is anything between these two points?" thousands of times; the grid index must give
// exactly the answer three's Raycaster gives, only faster.

function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function scene(seed: number): THREE.Group {
  const r = rng(seed);
  const root = new THREE.Group();
  const sides = [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide];
  for (let i = 0; i < 14; i++) {
    const geo = i % 3 === 0 ? new THREE.SphereGeometry(2 + r() * 4, 12, 8) : i % 3 === 1 ? new THREE.BoxGeometry(3, 6, 3, 3, 3, 3) : new THREE.PlaneGeometry(12, 12, 6, 6);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: sides[i % 3] }));
    m.position.set((r() - 0.5) * 120, (r() - 0.5) * 10, (r() - 0.5) * 120);
    m.rotation.set(r() * 3, r() * 3, r() * 3);
    m.scale.set(0.5 + r(), 0.5 + r(), i === 4 ? -1 : 0.5 + r()); // one mirrored mesh
    root.add(m);
  }
  // instanced palms, some mirrored
  const inst = new THREE.InstancedMesh(new THREE.ConeGeometry(1.2, 6, 8), new THREE.MeshBasicMaterial(), 40);
  const M = new THREE.Matrix4();
  for (let k = 0; k < 40; k++) {
    M.compose(new THREE.Vector3((r() - 0.5) * 120, 0, (r() - 0.5) * 120), new THREE.Quaternion().setFromEuler(new THREE.Euler(r(), r() * 6, 0)),
      new THREE.Vector3(k % 5 === 0 ? -1 : 1, 1 + r(), 1));
    inst.setMatrixAt(k, M);
  }
  root.add(inst);
  // two materials over grouped geometry
  const box = new THREE.BoxGeometry(8, 8, 8, 2, 2, 2);
  const multi = new THREE.Mesh(box, [0, 1, 2, 0, 1, 2].map((k) => new THREE.MeshBasicMaterial({ side: sides[k] }))); // a box has six groups
  multi.position.set(10, 2, -15);
  root.add(multi);
  // a small mesh three handles itself
  const tiny = new THREE.Mesh(new THREE.TetrahedronGeometry(2), new THREE.MeshBasicMaterial());
  tiny.position.set(-20, 1, 20);
  root.add(tiny);
  root.updateMatrixWorld(true);
  return root;
}

function compare(root: THREE.Object3D, index: RayIndex, seed: number, n: number) {
  const r = rng(seed);
  const ray = new THREE.Raycaster();
  let blocked = 0, mismatches = 0;
  for (let i = 0; i < n; i++) {
    const a = new THREE.Vector3((r() - 0.5) * 140, (r() - 0.5) * 30, (r() - 0.5) * 140);
    const b = i % 3 === 0 ? a.clone().add(new THREE.Vector3(0, -40, 0.001)) : new THREE.Vector3((r() - 0.5) * 140, (r() - 0.5) * 30, (r() - 0.5) * 140);
    const d = b.clone().sub(a);
    const len = d.length();
    ray.set(a, d.divideScalar(len));
    ray.far = Math.max(0, len - 0.5);
    const three = ray.intersectObject(root, true).length === 0;
    const ours = index.clear(ray, a, ray.ray.direction, ray.far);
    if (!three) blocked++;
    if (three !== ours) mismatches++;
  }
  return { blocked, mismatches };
}

describe('RayIndex', () => {
  it('answers exactly as three.Raycaster does', () => {
    for (const seed of [3, 11, 29]) {
      const root = scene(seed);
      const { blocked, mismatches } = compare(root, new RayIndex(root), seed * 7, 1500);
      expect(blocked).toBeGreaterThan(30); // the scenes do get in the way
      expect(mismatches).toBe(0);
    }
  });

  it('follows a mesh that moves after the bake, and one added later', () => {
    const root = scene(5);
    const index = new RayIndex(root);
    compare(root, index, 1, 50); // bake
    root.children[0].position.x += 30;
    root.children[3].rotation.y += 1;
    const late = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20, 4, 4, 4), new THREE.MeshBasicMaterial());
    root.add(late);
    root.updateMatrixWorld(true);
    expect(compare(root, index, 2, 1500).mismatches).toBe(0);
  });
});
