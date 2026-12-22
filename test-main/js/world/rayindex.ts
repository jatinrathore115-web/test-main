// A line-of-sight test for the island scenery that answers in microseconds instead of milliseconds.
//
// The camera searches (home screen vantage, landing shot, aim poses) ask "is anything between these two points?"
// thousands of times. three's Raycaster tests every triangle of every mesh the ray's bounding spheres touch, and
// the atoll is ~350k triangles with no spatial index, so one ray costs ~2-5 ms and a search froze the page for
// seconds. Here the static meshes are baked once into world-space triangles binned on a 2D (x, z) grid, and a
// segment only tests the triangles in the cells it crosses. The triangle test is the same one three uses
// (same winding and face culling per material side), so the answers match Raycaster.intersectObject exactly.
// Anything that is not a plain static mesh (sprites, lines, skinned or morphing meshes, and any mesh that is seen
// to move after the bake) is still raycast by three.

import * as THREE from 'three';

const MIN_TRIS = 48;          // smaller meshes are cheap for three: leave them to it
const MAX_CELLS_PER_TRI = 1024; // a triangle spanning more cells than this is tested on every query instead
const EPS = 1e-9;

interface Entry {
  obj: THREE.Mesh;
  matrix: Float64Array;
  inst: number;
  pos: number;
}

export class RayIndex {
  /** world-space triangles, 9 floats each */
  private tri = new Float32Array(0);
  /** 1: cull back faces (as three does for FrontSide and BackSide materials) */
  private cull = new Uint8Array(0);
  private stamp = new Uint32Array(0);
  private query = 0;
  private cellStart = new Int32Array(1);
  private cellItems = new Int32Array(0);
  private big: number[] = [];
  private x0 = 0; private z0 = 0; private cs = 1; private nx = 1; private nz = 1;
  private entries: Entry[] = [];
  private rest: THREE.Object3D[] = [];
  private dynamic = new Set<THREE.Object3D>();
  private built = false;

  constructor(readonly root: THREE.Object3D) {}

  /** True when nothing under `root` lies on the segment from `a` along unit `dir` within `far` (and on `ray`). */
  clear(ray: THREE.Raycaster, a: THREE.Vector3, dir: THREE.Vector3, far: number): boolean {
    if (!this.built || this.moved()) this.build(ray);
    if (this.rest.length && ray.intersectObjects(this.rest, false).length) return false;
    return !this.hitGrid(a, dir, far);
  }

  /** Bake now (the first query would otherwise do it). */
  prepare(ray: THREE.Raycaster): void {
    if (!this.built || this.moved()) this.build(ray);
  }

  // ------------------------------------------------------------------ bake

  private build(ray: THREE.Raycaster): void {
    this.root.updateMatrixWorld(true);
    this.entries = [];
    this.rest = [];
    const meshes: THREE.Mesh[] = [];
    this.root.traverse((o) => {
      if (!o.layers.test(ray.layers)) return;
      const m = o as THREE.Mesh;
      const plain = m.isMesh && !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh && !m.morphTargetInfluences?.length
        && !!m.geometry?.attributes.position && m.material !== undefined && !this.dynamic.has(o);
      if (plain && triCount(m) >= MIN_TRIS) meshes.push(m);
      else if (o.raycast !== THREE.Object3D.prototype.raycast) this.rest.push(o);
    });

    const plan = meshes.map((m) => ({ m, spans: spansOf(m) }));
    let total = 0;
    for (const { m, spans } of plan) {
      const count = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
      for (const [s, e] of spans) total += Math.max(0, Math.ceil((e - s) / 3)) * count;
    }
    const tri = new Float32Array(total * 9);
    const cull = new Uint8Array(total);
    let n = 0;
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    const im = new THREE.Matrix4(), wm = new THREE.Matrix4();
    for (const { m, spans } of plan) {
      const geo = m.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const index = geo.index;
      const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh) : null;
      const count = inst ? inst.count : 1;
      for (let k = 0; k < count; k++) {
        if (inst) { inst.getMatrixAt(k, im); wm.multiplyMatrices(m.matrixWorld, im); } else wm.copy(m.matrixWorld);
        const flip = wm.determinant() < 0;
        for (const [s, e, mat] of spans) {
          const side = mat.side;
          for (let i = s; i + 2 < e; i += 3) {
            const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
            va.fromBufferAttribute(pos, ia).applyMatrix4(wm);
            vb.fromBufferAttribute(pos, ib).applyMatrix4(wm);
            vc.fromBufferAttribute(pos, ic).applyMatrix4(wm);
            // three tests (a, b, c) for FrontSide, (c, b, a) for BackSide, both culling back faces; a mirrored
            // world matrix turns the winding over, which three never sees because it tests in local space
            let back = side === THREE.BackSide;
            if (flip) back = !back;
            const o = n * 9;
            const p = back ? [vc, vb, va] : [va, vb, vc];
            for (let j = 0; j < 3; j++) { tri[o + j * 3] = p[j].x; tri[o + j * 3 + 1] = p[j].y; tri[o + j * 3 + 2] = p[j].z; }
            cull[n] = side === THREE.DoubleSide ? 0 : 1;
            n++;
          }
        }
      }
      this.entries.push({
        obj: m,
        matrix: Float64Array.from(m.matrixWorld.elements),
        inst: inst ? inst.instanceMatrix.version : -1,
        pos: pos.version,
      });
    }
    this.tri = tri.subarray(0, n * 9);
    this.cull = cull.subarray(0, n);
    this.stamp = new Uint32Array(n);
    this.query = 0;
    this.bin(n);
    this.sig = this.signature();
    this.built = true;
  }

  private sig = '';
  /** Which objects are in the tree: something added or taken away means a fresh bake. */
  private signature(): string {
    let count = 0, ids = 0;
    this.root.traverse((o) => { count++; ids = (ids + o.id * 2654435761) % 4294967296; });
    return count + ':' + ids;
  }

  private bin(n: number): void {
    const t = this.tri;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < n * 9; i += 3) {
      const x = t[i], z = t[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    if (!n) { minX = minZ = 0; maxX = maxZ = 1; }
    const ext = Math.max(maxX - minX, maxZ - minZ, 1e-3);
    // ~ a cell for every few triangles' footprint, capped so the table stays small
    const dim = Math.max(8, Math.min(256, Math.round(Math.sqrt(n / 6))));
    this.cs = ext / dim + 1e-4;
    this.x0 = minX; this.z0 = minZ;
    this.nx = Math.max(1, Math.ceil((maxX - minX) / this.cs) + 1);
    this.nz = Math.max(1, Math.ceil((maxZ - minZ) / this.cs) + 1);
    const cells = this.nx * this.nz;
    const counts = new Int32Array(cells + 1);
    const range = new Int32Array(n * 4);
    this.big = [];
    for (let k = 0; k < n; k++) {
      const o = k * 9;
      const ax = Math.min(t[o], t[o + 3], t[o + 6]), bx = Math.max(t[o], t[o + 3], t[o + 6]);
      const az = Math.min(t[o + 2], t[o + 5], t[o + 8]), bz = Math.max(t[o + 2], t[o + 5], t[o + 8]);
      const i0 = this.cx(ax), i1 = this.cx(bx), j0 = this.cz(az), j1 = this.cz(bz);
      range[k * 4] = i0; range[k * 4 + 1] = i1; range[k * 4 + 2] = j0; range[k * 4 + 3] = j1;
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CELLS_PER_TRI) { this.big.push(k); range[k * 4] = -1; continue; }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) counts[j * this.nx + i + 1]++;
    }
    for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
    const items = new Int32Array(counts[cells]);
    const fill = counts.slice(0, cells);
    for (let k = 0; k < n; k++) {
      const i0 = range[k * 4];
      if (i0 < 0) continue;
      const i1 = range[k * 4 + 1], j0 = range[k * 4 + 2], j1 = range[k * 4 + 3];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) items[fill[j * this.nx + i]++] = k;
    }
    this.cellStart = counts;
    this.cellItems = items;
  }

  private cx(x: number): number { return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cs))); }
  private cz(z: number): number { return Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.z0) / this.cs))); }

  /** A baked mesh that has moved since is handed back to three from now on (and the grid is rebuilt once). */
  private moved(): boolean {
    let any = this.signature() !== this.sig;
    for (const e of this.entries) {
      const m = e.obj;
      const el = m.matrixWorld.elements;
      let changed = e.pos !== (m.geometry.attributes.position as THREE.BufferAttribute).version;
      if (e.inst >= 0 && (m as THREE.InstancedMesh).instanceMatrix.version !== e.inst) changed = true;
      for (let i = 0; i < 16 && !changed; i++) if (Math.abs(el[i] - e.matrix[i]) > 1e-6) changed = true;
      if (changed) { this.dynamic.add(m); any = true; }
    }
    return any;
  }

  // ------------------------------------------------------------------ query

  private hitGrid(a: THREE.Vector3, d: THREE.Vector3, far: number): boolean {
    if (++this.query === 0xffffffff) { this.stamp.fill(0); this.query = 1; }
    for (const k of this.big) if (this.test(k, a, d, far)) return true;
    // clip the segment's (x, z) shadow to the grid
    const gx1 = this.x0 + this.nx * this.cs, gz1 = this.z0 + this.nz * this.cs;
    let t0 = 0, t1 = far;
    for (const [o, dd, lo, hi] of [[a.x, d.x, this.x0, gx1], [a.z, d.z, this.z0, gz1]] as const) {
      if (Math.abs(dd) < EPS) { if (o < lo || o > hi) return false; continue; }
      let ta = (lo - o) / dd, tb = (hi - o) / dd;
      if (ta > tb) { const s = ta; ta = tb; tb = s; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) return false;
    }
    // walk the cells the shadow crosses (Amanatides & Woo)
    const sx = a.x + d.x * t0, sz = a.z + d.z * t0;
    let i = this.cx(sx), j = this.cz(sz);
    const stepI = d.x > 0 ? 1 : -1, stepJ = d.z > 0 ? 1 : -1;
    const ddx = Math.abs(d.x) < EPS ? Infinity : this.cs / Math.abs(d.x);
    const ddz = Math.abs(d.z) < EPS ? Infinity : this.cs / Math.abs(d.z);
    const nextX = this.x0 + (i + (stepI > 0 ? 1 : 0)) * this.cs;
    const nextZ = this.z0 + (j + (stepJ > 0 ? 1 : 0)) * this.cs;
    let tx = Math.abs(d.x) < EPS ? Infinity : t0 + (nextX - sx) / d.x;
    let tz = Math.abs(d.z) < EPS ? Infinity : t0 + (nextZ - sz) / d.z;
    for (let guard = 0; guard < 4 * (this.nx + this.nz) + 4; guard++) {
      const c = j * this.nx + i;
      for (let p = this.cellStart[c], e = this.cellStart[c + 1]; p < e; p++) {
        if (this.test(this.cellItems[p], a, d, far)) return true;
      }
      const tNext = Math.min(tx, tz);
      if (tNext > t1) break;
      if (tx < tz) { i += stepI; tx += ddx; if (i < 0 || i >= this.nx) break; }
      else { j += stepJ; tz += ddz; if (j < 0 || j >= this.nz) break; }
    }
    return false;
  }

  /** three r187's watertight Ray.intersectTriangle (Woop, Benthin, Wald 2013), then Mesh.raycast's far check. */
  private test(k: number, a: THREE.Vector3, d: THREE.Vector3, far: number): boolean {
    if (this.stamp[k] === this.query) return false;
    this.stamp[k] = this.query;
    const t = this.tri, o = k * 9;
    const aox = t[o] - a.x, aoy = t[o + 1] - a.y, aoz = t[o + 2] - a.z;
    const box = t[o + 3] - a.x, boy = t[o + 4] - a.y, boz = t[o + 5] - a.z;
    const cox = t[o + 6] - a.x, coy = t[o + 7] - a.y, coz = t[o + 8] - a.z;
    const dx = d.x, dy = d.y, dz = d.z;
    const adx = Math.abs(dx), ady = Math.abs(dy), adz = Math.abs(dz);
    let dkx, dky, dkz, akx, aky, akz, bkx, bky, bkz, ckx, cky, ckz;
    if (adx >= ady && adx >= adz) {
      dkz = dx; akz = aox; bkz = box; ckz = cox;
      if (dx >= 0) { dkx = dy; dky = dz; akx = aoy; aky = aoz; bkx = boy; bky = boz; ckx = coy; cky = coz; }
      else { dkx = dz; dky = dy; akx = aoz; aky = aoy; bkx = boz; bky = boy; ckx = coz; cky = coy; }
    } else if (ady >= adz) {
      dkz = dy; akz = aoy; bkz = boy; ckz = coy;
      if (dy >= 0) { dkx = dz; dky = dx; akx = aoz; aky = aox; bkx = boz; bky = box; ckx = coz; cky = cox; }
      else { dkx = dx; dky = dz; akx = aox; aky = aoz; bkx = box; bky = boz; ckx = cox; cky = coz; }
    } else {
      dkz = dz; akz = aoz; bkz = boz; ckz = coz;
      if (dz >= 0) { dkx = dx; dky = dy; akx = aox; aky = aoy; bkx = box; bky = boy; ckx = cox; cky = coy; }
      else { dkx = dy; dky = dx; akx = aoy; aky = aox; bkx = boy; bky = box; ckx = coy; cky = cox; }
    }
    if (dkz === 0) return false;
    const sx = dkx / dkz, sy = dky / dkz, sz = 1 / dkz;
    const ax = akx - sx * akz, ay = aky - sy * akz;
    const bx = bkx - sx * bkz, by = bky - sy * bkz;
    const cx = ckx - sx * ckz, cy = cky - sy * ckz;
    const u = cx * by - cy * bx;
    const v = ax * cy - ay * cx;
    const w = bx * ay - by * ax;
    if (this.cull[k]) { if (u < 0 || v < 0 || w < 0) return false; }
    else if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) return false;
    const det = u + v + w;
    if (det === 0) return false;
    const tScaled = sz * (u * akz + v * bkz + w * ckz);
    if (det > 0 ? tScaled < 0 : tScaled > 0) return false;
    return tScaled / det <= far;
  }
}

/** The (start, end, material) spans three's Mesh._computeIntersections walks. */
function spansOf(m: THREE.Mesh): [number, number, THREE.Material][] {
  const geo = m.geometry;
  const vcount = geo.index ? geo.index.count : geo.attributes.position.count;
  const ds = geo.drawRange.start, de = Math.min(vcount, geo.drawRange.start + geo.drawRange.count);
  const spans: [number, number, THREE.Material][] = [];
  if (Array.isArray(m.material)) {
    for (const g of geo.groups) {
      const mat = m.material[g.materialIndex ?? 0];
      if (mat) spans.push([Math.max(g.start, ds), Math.min(g.start + g.count, de), mat]);
    }
  } else {
    spans.push([Math.max(0, ds), de, m.material]); // one material: three walks the whole draw range
  }
  return spans;
}

function triCount(m: THREE.Mesh): number {
  const g = m.geometry;
  const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
  return Math.floor(n) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
}
