// The script's winter weather, drawn in two calls from fixed pools: a rain shower (Kite Point), drifting snow (Twin
// Steps) and the story's gust (wind streaks that push the parachutes apart). Everything lives in a box that follows
// the camera, so it costs the same anywhere. Nothing is allocated after start-up. Hidden in the top-down map view
// (the side numbers must stay clear) and under reduced motion.

import * as THREE from 'three';
import { WIND } from './layout';

export type WeatherKind = 'clear' | 'rain' | 'snow' | 'gust';

const BOX = { x: 70, y: 46, z: 70 };

export class Weather {
  readonly group = new THREE.Group();
  private streaks: THREE.LineSegments;
  private flakes: THREE.Points;
  private sPos: Float32Array;
  private fPos: Float32Array;
  private seeds: Float32Array;
  private nS: number;
  private nF: number;
  private kind: WeatherKind = 'clear';
  private amount = 0;
  private target = 0;
  private sMat: THREE.LineBasicMaterial;
  private fMat: THREE.PointsMaterial;
  private seed = 9157;
  private origin = new THREE.Vector3();

  constructor(tier: 'high' | 'low') {
    this.nS = tier === 'high' ? 1600 : 700;
    this.nF = tier === 'high' ? 1400 : 600;
    this.sPos = new Float32Array(this.nS * 6);
    this.fPos = new Float32Array(this.nF * 3);
    this.seeds = new Float32Array(Math.max(this.nS, this.nF));
    for (let i = 0; i < this.seeds.length; i++) this.seeds[i] = this.rnd();
    for (let i = 0; i < this.nS; i++) this.placeStreak(i, this.rnd() * BOX.y);
    for (let i = 0; i < this.nF; i++) this.placeFlake(i, this.rnd() * BOX.y);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.sMat = new THREE.LineBasicMaterial({ color: 0xd9e4ee, transparent: true, opacity: 0, depthWrite: false, fog: true });
    this.streaks = new THREE.LineSegments(sg, this.sMat);
    this.streaks.frustumCulled = false;
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(this.fPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.fMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.16, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, map: flakeTexture(), alphaTest: 0.02 });
    this.flakes = new THREE.Points(fg, this.fMat);
    this.flakes.frustumCulled = false;
    this.group.add(this.streaks, this.flakes);
    this.group.renderOrder = 3;
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private placeStreak(i: number, y: number): void {
    const x = (this.rnd() - 0.5) * BOX.x, z = (this.rnd() - 0.5) * BOX.z;
    this.sPos.set([x, y, z, x, y + 0.9, z], i * 6);
  }

  private placeFlake(i: number, y: number): void {
    this.fPos.set([(this.rnd() - 0.5) * BOX.x, y, (this.rnd() - 0.5) * BOX.z], i * 3);
  }

  /** Change the weather; the new kind fades in, the old one fades out. */
  set(kind: WeatherKind): void {
    if (kind === this.kind) return;
    this.kind = kind;
    this.target = kind === 'clear' ? 0 : 1;
  }

  get current(): WeatherKind {
    return this.kind;
  }

  update(dt: number, camera: THREE.Camera, visible: boolean): void {
    dt = Math.min(0.1, dt);
    this.amount += (this.target - this.amount) * Math.min(1, dt * 1.5);
    const on = visible && this.amount > 0.01 && this.kind !== 'clear';
    this.group.visible = on;
    if (!on) return;
    // the box follows the camera, a little ahead of it
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    this.origin.copy(camera.position).addScaledVector(fwd, 22);
    this.group.position.set(this.origin.x, this.origin.y - BOX.y * 0.55, this.origin.z);
    const rain = this.kind === 'rain', gust = this.kind === 'gust', snow = this.kind === 'snow';
    this.streaks.visible = rain || gust;
    this.flakes.visible = snow;
    this.sMat.opacity = (rain ? 0.42 : 0.3) * this.amount;
    this.fMat.opacity = 0.95 * this.amount;
    if (rain || gust) {
      // rain falls fast with a slant; the gust is long, nearly flat streaks racing downwind
      const vy = rain ? -24 : -1.5, w = rain ? 4 : 38;
      const len = rain ? 0.035 : 0.06;
      const p = this.sPos;
      for (let i = 0; i < this.nS; i++) {
        const o = i * 6;
        const k = 0.75 + this.seeds[i] * 0.5;
        const dx = WIND.x * w * k * dt, dz = WIND.z * w * k * dt, dy = vy * k * dt;
        p[o] += dx; p[o + 1] += dy; p[o + 2] += dz;
        // the tail trails behind the head along the velocity
        p[o + 3] = p[o] - WIND.x * w * k * len; p[o + 4] = p[o + 1] - vy * k * len + (gust ? 0.05 : 0); p[o + 5] = p[o + 2] - WIND.z * w * k * len;
        if (p[o + 1] < 0 || Math.abs(p[o]) > BOX.x / 2 || Math.abs(p[o + 2]) > BOX.z / 2) {
          if (gust) {
            // re-enter upwind
            p[o] = -WIND.x * BOX.x * 0.5 + (this.rnd() - 0.5) * 8; p[o + 2] = -WIND.z * BOX.z * 0.5 + (this.rnd() - 0.5) * BOX.z;
            p[o + 1] = this.rnd() * BOX.y;
          } else this.placeStreak(i, BOX.y);
          p[o + 3] = p[o]; p[o + 4] = p[o + 1]; p[o + 5] = p[o + 2];
        }
      }
      (this.streaks.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }
    if (snow) {
      const p = this.fPos;
      const t = performance.now() / 1000;
      for (let i = 0; i < this.nF; i++) {
        const o = i * 3, s = this.seeds[i];
        p[o] += (WIND.x * 1.2 + Math.sin(t * 0.9 + s * 20) * 0.5) * dt;
        p[o + 1] -= (0.9 + s * 0.9) * dt;
        p[o + 2] += (WIND.z * 1.2 + Math.cos(t * 0.7 + s * 17) * 0.5) * dt;
        if (p[o + 1] < 0 || Math.abs(p[o]) > BOX.x / 2 || Math.abs(p[o + 2]) > BOX.z / 2) this.placeFlake(i, BOX.y);
      }
      (this.flakes.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.streaks.geometry.dispose();
    this.flakes.geometry.dispose();
    this.sMat.dispose();
    this.fMat.map?.dispose();
    this.fMat.dispose();
  }
}

function flakeTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.85)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
