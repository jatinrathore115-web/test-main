// Ambient particles from one fixed pool, drawn in a single call: sea mist drifting low over the water, leaves
// blown on the wind, and spray puffs where a rope or a landing hits the sea. Nothing is allocated after start-up:
// dead slots are reused. The pool is empty on the low preset and hidden under reduced motion.

import * as THREE from 'three';
import { WIND } from './layout';

const enum Kind { Mist = 0, Leaf = 1, Spray = 2 }

const VERT = /* glsl */ `
attribute float aKind;
attribute float aAlpha;
attribute float aSize;
attribute float aSpin;
varying float vKind;
varying float vAlpha;
varying float vSpin;
uniform float uScale;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 1.0, 256.0);
  vKind = aKind;
  vAlpha = aAlpha;
  vSpin = aSpin;
}`;

const FRAG = /* glsl */ `
varying float vKind;
varying float vAlpha;
varying float vSpin;
uniform vec3 uMist;
uniform vec3 uLeafA;
uniform vec3 uLeafB;
uniform vec3 uSpray;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float a;
  vec3 col;
  if (vKind < 0.5) {
    // mist: a very soft round puff
    float d = dot(p, p);
    a = (1.0 - smoothstep(0.0, 1.0, d)) * 0.22;
    col = uMist;
  } else if (vKind < 1.5) {
    // leaf: a turning almond shape, two greens
    float c = cos(vSpin), s = sin(vSpin);
    vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    float d = q.x * q.x / 0.85 + q.y * q.y / 0.18;
    a = 1.0 - smoothstep(0.7, 1.0, d);
    col = mix(uLeafA, uLeafB, step(0.0, sin(vSpin * 3.0)));
  } else {
    // spray: a bright droplet puff
    float d = dot(p, p);
    a = (1.0 - smoothstep(0.15, 1.0, d)) * 0.85;
    col = uSpray;
  }
  a *= vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, a);
}`;

export class Particles {
  readonly points: THREE.Points;
  private n: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private kind: Float32Array;
  private alpha: Float32Array;
  private size: Float32Array;
  private spin: Float32Array;
  private spinRate: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  private seed = 0x2f6e2b1;
  private spawnAcc = 0;
  private next = 0;
  private tmp = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  /** Low sea mist in the ambient mix (off in gameplay: it hid the islands players aim at). */
  mist = false;

  constructor(count: number) {
    this.n = Math.max(1, count);
    const n = this.n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n).fill(1);
    this.kind = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.size = new Float32Array(n);
    this.spin = new Float32Array(n);
    this.spinRate = new Float32Array(n);
    this.geo = new THREE.BufferGeometry();
    const dyn = (a: Float32Array, k: number) => new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', dyn(this.pos, 3));
    this.geo.setAttribute('aKind', new THREE.BufferAttribute(this.kind, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', dyn(this.alpha, 1));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSpin', dyn(this.spin, 1));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uScale: { value: 400 },
        uMist: { value: new THREE.Color(0xeaf4fb) },
        uLeafA: { value: new THREE.Color(0x5f9a3c) },
        uLeafB: { value: new THREE.Color(0x9cbf4a) },
        uSpray: { value: new THREE.Color(0xffffff) },
      },
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  private rnd(): number {
    // deterministic LCG: the same seed gives the same drift every run
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private take(): number {
    // first dead slot after the cursor, else recycle the oldest-placed one
    for (let k = 0; k < this.n; k++) {
      const i = (this.next + k) % this.n;
      if (this.life[i] >= this.maxLife[i]) { this.next = (i + 1) % this.n; return i; }
    }
    const i = this.next;
    this.next = (i + 1) % this.n;
    return i;
  }

  private spawn(kind: Kind, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number): void {
    const i = this.take();
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.kind[i] = kind;
    this.life[i] = 0;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.spin[i] = this.rnd() * 6.28;
    this.spinRate[i] = (this.rnd() - 0.5) * 6;
  }

  /** Spray puffs where something meets the water. */
  splash(x: number, z: number, sea: number): void {
    const k = Math.min(14, Math.max(4, this.n >> 4));
    for (let j = 0; j < k; j++) {
      const a = this.rnd() * 6.283, s = 1.2 + this.rnd() * 2.2;
      this.spawn(Kind.Spray, x, sea + 0.15, z, Math.cos(a) * s, 2.5 + this.rnd() * 3, Math.sin(a) * s, 0.7 + this.rnd() * 0.5, 0.9 + this.rnd() * 0.9);
    }
  }

  /** Spawn ambient mist and leaves in a box ahead of the camera, then advance every live particle. */
  update(dt: number, camera: THREE.Camera, sea: number, pixelHeight: number, fovDeg: number): void {
    dt = Math.min(dt, 0.1);
    this.mat.uniforms.uScale.value = pixelHeight / (2 * Math.tan((fovDeg * Math.PI) / 360));
    const cam = camera.position;
    camera.getWorldDirection(this.fwd);
    // high cameras (the chart, the flight) see no ground haze or leaves
    const low = cam.y < 60;
    this.spawnAcc += dt * (low ? this.n / 12 : 0);
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const ahead = 12 + this.rnd() * 55;
      const c = this.tmp.copy(cam).addScaledVector(this.fwd, ahead);
      const x = c.x + (this.rnd() - 0.5) * ahead * 1.2, z = c.z + (this.rnd() - 0.5) * ahead * 1.2;
      // Mist is off: drifting between the camera and an island it washed out the rope's target (review of the
      // Mission 1 prototype review). Leaves and spray stay.
      if (this.mist && this.rnd() < 0.62) {
        this.spawn(Kind.Mist, x, sea + 0.3 + this.rnd() * 1.4, z, WIND.x * 0.6, 0.02, WIND.z * 0.6, 6 + this.rnd() * 5, 16 + this.rnd() * 18);
      } else {
        this.spawn(Kind.Leaf, x, sea + 2 + this.rnd() * 7, z, WIND.x * 2.4 + (this.rnd() - 0.5), -0.25, WIND.z * 2.4 + (this.rnd() - 0.5), 4 + this.rnd() * 3, 0.55 + this.rnd() * 0.35);
      }
    }
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] >= this.maxLife[i]) { this.alpha[i] = 0; continue; }
      this.life[i] += dt;
      const u = this.life[i] / this.maxLife[i];
      const o = i * 3;
      if (this.kind[i] === Kind.Spray) this.vel[o + 1] -= 9.8 * dt;
      if (this.kind[i] === Kind.Leaf) this.vel[o + 1] = -0.25 + 0.35 * Math.sin(this.life[i] * 2.3 + i);
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] = Math.max(sea, this.pos[o + 1] + this.vel[o + 1] * dt);
      this.pos[o + 2] += this.vel[o + 2] * dt;
      this.spin[i] += this.spinRate[i] * dt;
      // fade in and out so nothing pops
      this.alpha[i] = Math.min(1, u * 5) * Math.min(1, (1 - u) * 3);
    }
    for (const k of ['position', 'aAlpha', 'aSpin', 'aKind', 'aSize']) (this.geo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
