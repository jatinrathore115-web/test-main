// The 3D stage: one renderer and one continuous scene. Sequences here are pure presentation; every rule (what a shot
// does, who joins, when time runs) comes from the controller. Skipping a sequence lands on its exact end state.

import * as THREE from 'three';
import type { GameState } from '../game/controller';
import { planRide, riderDistance, CLEAR_S, type RidePlan } from '../game/choreo';
import { allDiverIds, crewLook, OPERATOR_ID } from '../game/crew';
import { flightSeconds, spanSag, type ShotPlan } from '../game/rope';
import { METRES_PER_UNIT, type Route } from '../game/route';
import { easeIn, easeInOut, easeOut, Seq } from '../game/sequence';
import { Timeline } from '../game/beats';
import { RayIndex } from './rayindex';
import { FINALE_CUES, JUMP_EXIT, JUMP_GAP, STORY, TEAM1, TEAM_COLORS, meetCues, rescuedKey, scheduleBeat, transitionCues } from '../game/script';
import type { Teaching } from '../game/teaching';
import { CameraRig, lookQuat } from '../camera/rig';
import type { Chart, RiderMark } from '../ui/chart';
import { isReduced } from '../ui/motion';
import { lineSeconds } from '../ui/captions';
import { Env } from './env';
import { buildIslands, type IslandWorld } from './islands';
import { CABLE_H, DECK_H, HANG_H, STOP_BEFORE_RING, WIND, cablePoint, cableTangent, landingSpots, outwardWorld, ringWorld } from './layout';
import { SpriteKit, SpritePerson as Person, type ActionName } from './sprites';
import { Plane } from './plane';
import { basePixelRatio, createRenderer, QUALITY, type Quality, type QualitySpec, type Tier } from './renderer';
import { PostFX } from './post';
import { Particles } from './particles';
import { LOOK, LOOK_ON } from './look';
import { Ropes, sagPoint } from './ropes';
import { Boat } from './boat';
import { Weather, type WeatherKind } from './weather';
import { Sea } from './sea';
import type { Stage, StageEnv, TideView } from './stage';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const yawOf = (d: THREE.Vector3) => Math.atan2(d.x, d.z);

/** Home-scene framing, relative to the lighthouse and the islands (metres, degrees). */
/** On a tall screen the home view widens upward so it still sees as far across as a square one (capped at 80). */
function titleFov(aspect: number): number {
  if (aspect >= 1) return TITLE_FRAME.fov;
  const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(TITLE_FRAME.fov / 2)) / aspect);
  return Math.min(80, THREE.MathUtils.radToDeg(2 * half));
}

// opScale: the rescuer stands on the terrace far behind the lighthouse's foot, so he is drawn larger to read as the
// hero in front (feedback: "the lighthouse and rescuer large on the right"); the divers far out use the same scale.
const TITLE_FRAME = { radii: [22, 30, 40] as number[], h: 4, lhX: 0.48, pitch: 3, ly: 2, fov: 46, diverScale: 2.4, opScale: 2.4 };
/** The sea stays at one calm level: there is no tide. */
const SEA_LEVEL = 0.22;
/** A point on the quadratic curve a → b with control point c. */
const bez = (a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, u: number) =>
  a.clone().multiplyScalar((1 - u) * (1 - u)).addScaledVector(c, 2 * u * (1 - u)).addScaledVector(b, u * u);
const SAGAR = 'spkSagar';
type Cam = { pos: THREE.Vector3; look: THREE.Vector3; fov: number };

interface Walk { from: THREE.Vector3; to: THREE.Vector3; yaw: number; t: number; dur: number; after: ActionName }
interface Swing { a: number; v: number; lastS: number; lastV: number }

export class WorldStage implements Stage {
  readonly kind = '3d' as const;
  readonly ready: Promise<void>;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly rig: CameraRig;
  chart: Chart | null = null;
  onContext: ((lost: boolean) => void) | null = null;
  private env!: Env;
  private sea!: Sea;
  private islands: IslandWorld | null = null;
  private kit!: SpriteKit;
  private people = new Map<string, Person>();
  private plane!: Plane;
  private ropes = new Ropes();
  private route: Route | null = null;
  private index = -1;
  private time = 0;
  private spec: QualitySpec;
  private tier: Tier;
  private post: PostFX | null = null;
  private fx: Particles | null = null;
  /** Adaptive resolution: a scale on the base pixel ratio, stepped down when frames run long and back up when not. */
  private res = { scale: 1, ema: 16.7, slow: 0, fast: 0, last: 0, fps: 0, warm: 0 };
  private readonly adaptive = !/[?&]adaptive=0\b/.test(location.search);
  /** The upgraded look is drawn (see look.ts): the default on the high tier, off with ?look=classic. */
  private protoOn = false;
  private mode: 'title' | 'mission' = 'title';
  private walks = new Map<string, Walk>();
  private tmpColor = new THREE.Color();
  private riding = new Set<string>();
  private swing = new Map<string, Swing>();
  private dayOverride: number | null = null;
  private floodOverride: number[] | null = null;
  private planeFly: ((dt: number) => void) | null = null;
  private targetMark: THREE.Group;
  private labels: { el: HTMLElement; at: THREE.Vector3; left: number; age?: number; pop?: boolean; center?: boolean }[] = [];
  private dipEl: HTMLElement;
  private lost = false;
  private stageEnv: StageEnv;
  private finaleCrowd = false;
  private disposed = false;
  private weather!: Weather;
  private boat!: Boat;
  /** Hand flares the divers wave ("Help!"): a hot core and a red glow per diver. */
  private flares = new Map<string, { core: THREE.Sprite; glow: THREE.Sprite }>();
  private flareTex: THREE.Texture | null = null;
  private skyWeather: WeatherKind = 'clear';
  private weatherOverride: WeatherKind | null = null;
  private gloomOverride: number | null = null;

  /**
   * `first` is the mission the title opens on: its islands are built and its crew loaded during the boot screen,
   * so the title is ready the moment it shows. Everyone else's sprite sheet follows in the background.
   */
  constructor(private canvas: HTMLCanvasElement, quality: Quality, env: StageEnv, private overlay: HTMLElement, progress: (p: number) => Promise<void>,
    private first?: { route: Route; teaching: Teaching; index: number }) {
    this.stageEnv = env;
    this.spec = { ...QUALITY[quality] };
    // QA switches to measure each effect on its own: ?post=0, ?particles=0, ?msaa=0..4
    const q = location.search;
    if (/[?&]post=0\b/.test(q)) this.spec.post = false;
    if (/[?&]particles=0\b/.test(q)) this.spec.particles = 0;
    const ms = /[?&]msaa=(\d)\b/.exec(q);
    if (ms) this.spec.samples = +ms[1];
    this.tier = this.spec.tier;
    // With the upgraded look every frame goes through the multisampled post target, so the canvas does not pay
    // for antialiasing a second time.
    const viaPost = LOOK_ON && this.spec.post && this.spec.tier === 'high';
    this.renderer = createRenderer(canvas, this.spec, !viaPost);
    if (viaPost) this.post = new PostFX(this.renderer, this.spec.samples);
    this.rig = new CameraRig(canvas.clientWidth / Math.max(1, canvas.clientHeight));
    this.targetMark = this.makeTargetMark();
    this.dipEl = document.createElement('div');
    this.dipEl.className = 'dipcut';
    this.dipEl.setAttribute('aria-hidden', 'true');
    overlay.appendChild(this.dipEl);
    canvas.addEventListener('webglcontextlost', this.onLost, false);
    canvas.addEventListener('webglcontextrestored', this.onRestored, false);
    this.ready = this.build(progress);
  }

  setEnv(env: StageEnv): void {
    this.stageEnv = env;
  }

  private async build(progress: (p: number) => Promise<void>): Promise<void> {
    this.env = new Env(this.scene, this.tier);
    if (this.spec.shadowMap === 0) this.env.sun.castShadow = false;
    if (this.spec.particles > 0 && LOOK_ON) {
      this.fx = new Particles(this.spec.particles);
      this.scene.add(this.fx.points);
    }
    this.sea = new Sea(this.tier);
    this.scene.add(this.sea.mesh, this.ropes.group, this.targetMark);
    await progress(0.15);
    // The crew are Figma AI pixel-art sprites (HD-2D) on camera-facing cards.
    this.kit = new SpriteKit(this.renderer.capabilities.getMaxAnisotropy());
    const ids = [OPERATOR_ID, ...allDiverIds()];
    const now = this.first ? [OPERATOR_ID, ...this.first.route.pickups.map((p) => p.name as string)] : ids;
    await this.kit.load(now, (f) => void progress(0.15 + 0.3 * f));
    for (const id of ids) {
      const p = new Person(crewLook(id), this.kit);
      p.setVisible(false);
      this.people.set(id, p);
      this.scene.add(p.root);
    }
    this.plane = new Plane();
    this.plane.group.visible = false;
    this.scene.add(this.plane.group);
    this.weather = new Weather(this.tier);
    this.boat = new Boat();
    this.scene.add(this.weather.group, this.boat.group);
    await progress(0.45);
    this.resize();
    await progress(0.55);
    if (this.first) {
      this.buildMission(this.first.route, this.first.teaching, this.first.index);
      await progress(0.8);
      // the title's camera search casts its view rays against these islands: index them now, not on the title
      const index = new RayIndex((this.islands as IslandWorld).group);
      index.prepare(this.ray);
      this.rayIndex = index;
    }
    await progress(0.9);
    await this.warm(true);
    await progress(1);
    void this.loadRest(ids.filter((id) => !now.includes(id)));
  }

  /** The rest of the crew, after the title is up: each person moves onto their own sheet as it arrives. */
  private async loadRest(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const had = new Set(this.kit.loaded());
    try { await this.kit.load(ids); } catch { return; /* they keep the lead rescuer's sheet */ }
    if (this.disposed) return;
    for (const tex of this.kit.loaded()) {
      if (had.has(tex)) continue;
      // one upload per frame, so the title never hitches
      await new Promise((r) => requestAnimationFrame(r));
      if (this.disposed) return;
      try { this.renderer.initTexture(tex); } catch { /* uploads on first draw */ }
    }
    for (const p of this.people.values()) p.rebind();
  }

  /**
   * Compile every shader and upload every texture now, hidden things included (people, the aircraft, canopies,
   * the islands just built), so nothing stalls a frame the first time a camera sees it.
   */
  private warm(): void;
  private warm(async: true): Promise<void>;
  private warm(async = false): Promise<void> | void {
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    // During boot nothing is drawn yet, so the shaders can link in parallel while the main thread stays free.
    if (async) {
      return this.renderer.compileAsync(this.scene, this.rig.persp).catch(() => undefined).then(() => {
        for (const o of hidden) o.visible = false;
        this.warm();
      });
    }
    try {
      this.renderer.compile(this.scene, this.rig.persp);
      const seen = new Set<THREE.Texture>();
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
          for (const v of Object.values(mat as unknown as Record<string, unknown>)) {
            if (v instanceof THREE.Texture && !seen.has(v)) { seen.add(v); this.renderer.initTexture(v); }
          }
        }
      });
    } catch { /* compile lazily */ }
    for (const o of hidden) o.visible = false;
  }

  // ------------------------------------------------------------------ mission
  setMission(route: Route, teaching: Teaching, index: number): void {
    if (this.buildMission(route, teaching, index)) this.warm();
  }

  private buildMission(route: Route, teaching: Teaching, index: number): boolean {
    if (index === this.index && this.islands) return false;
    this.route = route;
    this.index = index;
    if (this.islands) {
      this.islands.group.removeFromParent();
      this.islands.dispose();
    }
    this.islands = buildIslands(route, teaching.theme, this.tier);
    this.scene.add(this.islands.group);
    this.sea.setShoreMap(this.islands.shoreMap, this.islands.shoreRect);
    this.ropes.clear();
    this.finaleCrowd = false;
    return true;
  }

  private get r(): Route {
    return this.route as Route;
  }

  private person(id: string): Person {
    return this.people.get(id) as Person;
  }

  private missionDivers(): string[] {
    return this.r.pickups.map((p) => p.name as string);
  }

  // ------------------------------------------------------------------ geometry helpers
  private legGeom(edgeIndex: number) {
    const e = this.r.edges[edgeIndex];
    const A = ringWorld(this.r, e.from), B = ringWorld(this.r, e.to);
    const span = A.distanceTo(B);
    const sag = spanSag(span);
    const dir = V().subVectors(B, A).setY(0).normalize();
    const side = V(-dir.z, 0, dir.x);
    // The axle runs from just past ring A to STOP_BEFORE_RING before ring B.
    const u0 = 0.9 / span, u1 = 1 - STOP_BEFORE_RING / span;
    return { e, A, B, span, sag, dir, side, u0, u1, yaw: yawOf(dir) };
  }

  /** Where the lead rescuer stands to fire from a post: beside the ring, facing the outgoing cable. */
  private fireStance(edgeIndex: number): { feet: THREE.Vector3; yaw: number } {
    const g = this.legGeom(edgeIndex);
    const feet = g.A.clone().addScaledVector(g.dir, -1.1).addScaledVector(g.side, 0.75).setY(DECK_H);
    return { feet, yaw: g.yaw };
  }

  private clipFeet(edgeIndex: number): THREE.Vector3 {
    const g = this.legGeom(edgeIndex);
    const axle = cablePoint(g.A, g.B, g.sag, g.u0);
    return axle.setY(axle.y - HANG_H);
  }

  private arriveFeet(edgeIndex: number): THREE.Vector3 {
    const g = this.legGeom(edgeIndex);
    const axle = cablePoint(g.A, g.B, g.sag, g.u1);
    return V(axle.x, DECK_H, axle.z);
  }

  private stand(id: string, feet: THREE.Vector3, yaw: number, action: ActionName = 'idle'): void {
    const p = this.person(id);
    p.setVisible(true);
    p.setClipped(false);
    p.setCanopy(null);
    p.root.scale.set(1, 1, 1); // a comic reaction cut short never leaves anyone squashed
    p.standAt(feet, yaw);
    p.setAction(action, 0.15);
    this.walks.delete(id);
    this.riding.delete(id);
  }

  private walkTo(id: string, to: THREE.Vector3, yaw: number, dur: number, after: ActionName = 'idle'): void {
    const p = this.person(id);
    const from = p.root.position.clone();
    if (from.distanceTo(to) < 0.05 || dur <= 0) { this.stand(id, to, yaw, after); return; }
    p.setAction('walk', 0.12);
    this.walks.set(id, { from, to: to.clone(), yaw, t: 0, dur, after });
  }

  /** Everyone in their rest places for a state (between legs, after reset or restore). */
  private placeAll(st: Readonly<GameState>): void {
    if (!this.route) return;
    for (const p of this.people.values()) p.setVisible(false);
    this.walks.clear();
    this.riding.clear();
    const r = this.r;
    const edge = Math.min(st.edgeIndex, r.edges.length - 1);
    const done = st.phase === 'success';
    const cur = done ? 0 : r.edges[edge].from;
    if (done) {
      const spots = landingSpots(r, 0);
      this.stand(OPERATOR_ID, spots[0], 0);
      st.collectedIds.forEach((id, k) => this.stand(id, spots[(k + 1) % spots.length], 0, 'cheer'));
    } else {
      const f = this.fireStance(edge);
      this.stand(OPERATOR_ID, f.feet, f.yaw, st.phase === 'target' ? 'aim' : 'idle');
      this.person(OPERATOR_ID).setLauncher(true);
      const spots = landingSpots(r, cur);
      st.collectedIds.forEach((id, k) => this.stand(id, spots[k + 1], f.yaw));
    }
    // Divers still waiting stand on their own decks, facing the way the rescuer will come.
    const nextName = r.pickups.find((p) => !st.collectedIds.includes(p.name as string))?.name ?? null;
    for (const p of r.pickups) {
      const name = p.name as string;
      if (st.collectedIds.includes(name)) continue;
      const inE = r.edges[(p.index - 1 + r.edges.length) % r.edges.length];
      const g = this.legGeom(inE.index);
      const spot = landingSpots(r, p.index)[2];
      this.stand(name, spot, g.yaw + Math.PI, name === nextName ? 'waveBig' : 'wave');
    }
    this.updateTargetMark(st);
  }

  private makeTargetMark(): THREE.Group {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.07, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffbf47, transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = Math.PI / 2;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.2, 6), new THREE.MeshStandardMaterial({ color: 0x2b3a44, roughness: 0.6 }));
    pole.position.y = 1.1;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55), new THREE.MeshStandardMaterial({ color: 0xffbf47, emissive: 0xc77a00, emissiveIntensity: 0.5, side: THREE.DoubleSide }));
    flag.position.set(0.45, 1.95, 0);
    g.add(ring, pole, flag);
    g.visible = false;
    return g;
  }

  private updateTargetMark(st: Readonly<GameState>): void {
    const show = st.phase === 'target' || st.phase === 'flight';
    this.targetMark.visible = show && !!this.route;
    if (!this.targetMark.visible) return;
    const e = this.r.edges[Math.min(st.edgeIndex, this.r.edges.length - 1)];
    const B = ringWorld(this.r, e.to);
    this.targetMark.position.copy(B).setY(CABLE_H + 0.9);
    // The target pennant holds steady against the water (it does not flap).
    const out = outwardWorld(this.r, e.to);
    this.targetMark.rotation.y = yawOf(out) - Math.PI / 2;
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, st: Readonly<GameState>, tide: TideView): void {
    if (!this.env) return;
    this.time += dt;
    const reduced = isReduced();
    const day = this.dayOverride ?? (this.mode === 'title' ? 0.15 : Math.min(1, tide.day));
    this.skyWeather = this.mode === 'title' ? 'clear' : tide.weather;
    const wx = this.weatherOverride ?? this.skyWeather;
    this.env.setGloom(this.gloomOverride ?? (wx === 'rain' ? 0.55 : wx === 'snow' ? 0.12 : 0));
    this.env.setDay(day);
    const level = SEA_LEVEL;
    this.sea.setTide(level);
    if (this.islands) {
      this.islands.setFlood(this.floodOverride ?? tide.flood, level);
      this.islands.update(dt, this.time, day);
    }
    if (this.mode === 'title') this.titleCamera(dt);
    if (this.planeFly) this.planeFly(dt);
    if (this.plane.group.visible) this.plane.update(dt);
    for (const [id, w] of this.walks) {
      w.t += dt;
      const u = Math.min(1, w.t / w.dur);
      const p = this.person(id);
      const pos = V().lerpVectors(w.from, w.to, easeInOut(u));
      const heading = V().subVectors(w.to, w.from).setY(0);
      p.standAt(pos, heading.lengthSq() > 1e-4 && u < 0.85 ? yawOf(heading) : w.yaw);
      if (u >= 1) { this.walks.delete(id); p.setAction(w.after, 0.2); }
    }
    this.rig.update(dt, reduced);
    const focus = this.route ? ringWorld(this.r, this.r.edges[Math.min(st.edgeIndex, this.r.edges.length - 1)].from) : V();
    this.env.focusShadow(this.rig.isOrtho ? V() : focus, this.rig.isOrtho ? 160 : 70);
    this.env.update(dt, this.time, this.rig.active);
    // Sprites face this frame's camera (after the rig moved) and take the sun and sky light on their cards.
    this.kit.camera = this.rig.active;
    this.kit.sunDir.copy(this.env.sunDir);
    const L = this.kit.light.copy(this.env.sun.color).multiplyScalar((0.72 * this.env.sun.intensity) / 3.1);
    L.add(this.tmpColor.copy(this.env.hemi.color).multiplyScalar((0.38 * this.env.hemi.intensity) / 1.15));
    L.setRGB(Math.min(1.04, L.r), Math.min(1.04, L.g), Math.min(1.04, L.b));
    for (const p of this.people.values()) if (p.root.visible) { p.setLight(L); p.update(dt, this.time); }
    this.sea.update(this.time, { sunDir: this.env.sunDir, skyColor: this.env.skyColor, fogColor: this.env.fogColor, day }, this.rig.active);
    this.updateLabels(dt);
    this.updateFlares();
    this.boat.update(this.time);
    this.weather.set(wx);
    this.weather.update(dt, this.rig.active, !reduced && !this.rig.isOrtho);
    // a reduced-motion story still is drawn once and then held
    this.setProto(LOOK_ON && this.tier === 'high');
    LOOK.uSea.value = level;
    if (this.fx) {
      const on = this.protoOn && !reduced && !this.rig.isOrtho;
      this.fx.points.visible = on;
      if (on) this.fx.update(dt, this.rig.active, level, this.renderer.domElement.height, this.rig.pose.fov);
    }
    if (!this.lost) this.draw();
    else this.res.last = 0;
  }

  /** One frame: the post pass when the preset has it, else straight to the screen. Counts calls across both. */
  private draw(): void {
    this.renderer.info.reset();
    if (this.post) this.post.render(this.scene, this.rig.active, this.protoOn);
    else this.renderer.render(this.scene, this.rig.active);
    // A held reduced-motion still is drawn once: never time it or change resolution under it (that would redraw it).
    if (this.protoOn) this.adapt();
    else this.res.last = 0;
  }

  /**
   * Switch the upgraded look on or off: shader branches (LOOK.uProto), soft shadows, warmer light, the bloom and
   * grade pass, particles and adaptive resolution. Off, every one of them is back to the classic setting.
   */
  private setProto(on: boolean): void {
    if (on === this.protoOn) return;
    this.protoOn = on;
    LOOK.uProto.value = on ? 1 : 0;
    this.env.proto = on;
    this.env.sun.shadow.radius = on ? this.spec.shadowRadius : 1;
    if (!on) {
      Object.assign(this.res, { slow: 0, fast: 0, last: 0, warm: 0 });
      if (this.res.scale !== 1) { this.res.scale = 1; this.resize(); }
    }
  }

  /**
   * Adaptive resolution with hysteresis. After 4 s of warm-up, a frame-time average over 19 ms (under about 52 fps) for
   * 3 s steps the pixel ratio down by 15 %; holding the display rate (under 17.5 ms) for 5 s steps it back up. The floor is 60 % of
   * the base ratio; at the floor the bloom pass goes too, and it is the first thing to come back. Held stills are
   * not timed.
   */
  private adapt(): void {
    const now = performance.now();
    const ms = this.res.last ? now - this.res.last : 0;
    this.res.last = now;
    if (!ms || ms > 1000) return;
    const r = this.res;
    // A single long frame (a shader compile, a new scene loading) stays out of the average, so a fast device is
    // never stepped down for it; once the average itself is slow, long frames count toward the slow time.
    const t = Math.min(ms, 250);
    r.warm += t;
    if (ms <= 100) r.ema += (ms - r.ema) * 0.05;
    r.fps = 1000 / r.ema;
    if (!this.adaptive || r.warm < 4000) return;
    // (a 60 Hz display caps frames at 16.7 ms, so "fast" means holding the display rate)
    if (r.ema > 19) { r.slow += t; r.fast = 0; } else if (r.ema < 17.5) { r.fast += t; r.slow = 0; } else { r.slow = 0; r.fast = 0; }
    if (r.slow > 3000) {
      r.slow = 0;
      if (r.scale > 0.6) { r.scale = Math.max(0.6, r.scale - 0.15); this.resize(); }
      else if (this.post) { this.post.dispose(); this.post = null; }
    } else if (r.fast > 5000) {
      r.fast = 0;
      if (!this.post && this.spec.post && LOOK_ON) { this.post = new PostFX(this.renderer, this.spec.samples); this.resize(); }
      else if (r.scale < 1) { r.scale = Math.min(1, r.scale + 0.15); this.resize(); }
    }
  }

  /** Render statistics for QA and the debug overlay. */
  stats(): { quality: Quality; post: boolean; pixelRatio: number; scale: number; fps: number; calls: number; triangles: number; geometries: number; textures: number; programs: number } {
    const i = this.renderer.info;
    return { quality: this.spec.quality, post: !!this.post, pixelRatio: this.renderer.getPixelRatio(), scale: this.res.scale, fps: Math.round(this.res.fps),
      calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0 };
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(basePixelRatio() * this.res.scale);
    this.renderer.setSize(w, h, false);
    const buf = this.renderer.domElement;
    this.post?.setSize(buf.width, buf.height);
    this.rig.setAspect(w / Math.max(1, h));
  }

  riders(): RiderMark[] {
    if (!this.route || this.mode !== 'mission') return [];
    const out: RiderMark[] = [];
    const c = this.r.centre;
    const add = (id: string) => {
      const p = this.people.get(id);
      if (!p || !p.root.visible) return;
      const pos = p.root.position;
      out.push({ id, pos: [pos.x / 10 + c[0], -pos.z / 10 + c[1]], op: id === OPERATOR_ID });
    };
    add(OPERATOR_ID);
    for (const id of this.riding) if (id !== OPERATOR_ID) add(id);
    return out;
  }

  // ------------------------------------------------------------------ labels anchored in the world
  private label(text: string, at: THREE.Vector3, seconds = 1.8): void {
    const el = document.createElement('div');
    el.className = 'pill num world-label';
    el.textContent = text;
    this.overlay.appendChild(el);
    this.labels.push({ el, at: at.clone(), left: seconds, age: 0, pop: false });
  }

  /** A comic burst over someone's head: a glyph (?!, !!, …), never words. Pops in with overshoot and floats up. */
  private burst(glyph: string, at: THREE.Vector3, tone: 'warn' | 'good' = 'warn', seconds = 1.6): void {
    const el = document.createElement('div');
    el.className = `world-burst world-burst--${tone}`;
    el.setAttribute('aria-hidden', 'true');
    el.textContent = glyph;
    this.overlay.appendChild(el);
    this.labels.push({ el, at: at.clone(), left: seconds, age: 0, pop: true });
    this.stageEnv.sfx('pop');
  }

  private updateLabels(dt: number): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const L = this.labels[i];
      L.left -= dt;
      L.age = (L.age ?? 0) + dt;
      const p = L.at.clone().project(this.rig.active);
      const vis = p.z < 1 && L.left > 0;
      L.el.style.opacity = vis ? String(Math.min(1, L.left * 3)) : '0';
      let extra = '';
      if (L.pop) {
        // back-out overshoot in 0.3 s, a slow float and a little wobble
        const u = Math.min(1, L.age / 0.3), c = 2.2;
        const sc = isReduced() ? 1 : 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2);
        const rot = isReduced() ? 0 : Math.sin(L.age * 9) * 6 * Math.exp(-L.age * 2.5);
        extra = ` translateY(${(-L.age * 14).toFixed(1)}px) scale(${sc.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
      }
      L.el.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, ${L.center ? '-50%' : '-140%'})${extra}`;
      if (L.left <= 0) { L.el.remove(); this.labels.splice(i, 1); }
    }
  }

  private clearLabels(): void {
    for (const L of this.labels) L.el.remove();
    this.labels = [];
  }

  /** Drone orbit pose: around `c` at radius R and height H, at angle `ang` (radians), looking at c lifted by lookY. */
  private orbit(c: THREE.Vector3, R: number, H: number, ang: number, lookY = 0): { pos: THREE.Vector3; look: THREE.Vector3 } {
    return { pos: c.clone().add(V(Math.cos(ang) * R, H, Math.sin(ang) * R)), look: c.clone().add(V(0, lookY, 0)) };
  }

  /** The atoll's centre and size (world metres). */
  private atoll(): { c: THREE.Vector3; size: number } {
    const b = this.r.bounds;
    return { c: V(0, 0, 0), size: Math.max(b.maxX - b.minX, b.maxY - b.minY) * METRES_PER_UNIT };
  }

  /** A soft dip at a cut (opacity only): eases dark over 0.2 s up to the cut, then clears over 0.3 s. */
  private dip(q: Seq, at: number): void {
    if (isReduced()) return;
    q.span(Math.max(0, at - 0.2), at, (u) => { this.dipEl.style.opacity = String(0.8 * u); }, easeIn);
    q.span(at, at + 0.3, (u) => { this.dipEl.style.opacity = String(0.8 * (1 - u)); }, easeOut);
  }

  /**
   * A drone straight over the atoll (tilted a little so it still reads as 3D, north up) high enough that every
   * island fits the frame in any aspect; k drifts it gently in (0 = whole atoll, 1 = 5% closer, still every island).
   */
  private topView(k: number, fov = 50): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } {
    // Fit the real coastline (not just the rope posts) with a margin of reef and water all round.
    const L = (this.islands as IslandWorld).landRect;
    const c = V((L.minX + L.maxX) / 2, 0, (L.minZ + L.maxZ) / 2);
    const halfW = (L.maxX - L.minX) / 2 + 60, halfD = (L.maxZ - L.minZ) / 2 + 60;
    const tan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const h = Math.max(halfD / tan, halfW / (tan * this.rig.persp.aspect)) * 1.1 * (1 - 0.05 * k);
    return { pos: c.clone().add(V(0, h, h * 0.12)), look: c.clone(), fov };
  }

  // ------------------------------------------------------------------ title (S02)
  /**
   * The home scene at sunset: the lighthouse and the rescuer large on the right, three islands with a diver each
   * out on the water, and a glowing rope loop that draws itself once from the lighthouse round the three and back.
   * The beam sweeps every few seconds, the rescuer breathes and looks out at the islands, a diver waves now and
   * then, and the camera drifts so slightly it reads as breathing. Reduced motion: the same picture, still.
   */
  titleView(): void {
    this.mode = 'title';
    this.clearLabels();
    this.dayOverride = 1.18;
    this.floodOverride = null;
    for (const p of this.people.values()) p.setVisible(false);
    this.targetMark.visible = false;
    this.ropes.clear();
    this.ropes.hideGold();
    this.planeFly = null;
    this.plane.group.visible = false;
    this.title = null;
    if (!this.route || !this.islands) return;
    const isl = this.islands;
    const reduced = isReduced();
    this.env.setCloudLayer(false);
    this.env.setClearAir(false);
    isl.setBeamRate(reduced ? 0 : Math.PI / 7); // two opposite shafts: one passes every ~7 s
    isl.setBeacons(0);
    isl.setGateShut(0);
    const r = this.r;
    const lantern = isl.lanternWorld(V());
    const footY = lantern.y - 16.4;
    const foot = lantern.clone().setY(footY);
    const base = ringWorld(r, 0);
    const pickRings = r.pickups.map((p) => ringWorld(r, p.index));
    const centre = pickRings.reduce((a, b) => a.add(b), V()).multiplyScalar(1 / pickRings.length);
    const k = TITLE_FRAME;
    const cam = this.rig.persp;
    const fov = titleFov(cam.aspect);
    const hfov = Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * cam.aspect);
    const theta = Math.atan(k.lhX * Math.tan(hfov)); // turn left so the lighthouse sits right of centre
    const mid = foot.clone().add(V(0, 8, 0));
    // Search a ring of vantages round the lighthouse for the clearest picture: lighthouse and rescuer unblocked on
    // the right, three diver islands in view across the open left and middle, the camera in open air.
    let best: { score: number; pos: THREE.Vector3; look: THREE.Vector3; spot: THREE.Vector3; picks: number[] } | null = null;
    const spots = isl.terraceSpots();
    for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2;
      for (const R of k.radii) for (const hh of [k.h, k.h + 6]) {
        const pos = foot.clone().add(V(Math.cos(ang) * R, hh, Math.sin(ang) * R));
        if (!this.clearView(pos.clone().add(V(0, 60, 0)), pos)) continue;
        const toL = V().subVectors(mid, pos).setY(0).normalize();
        const right = V(-toL.z, 0, toL.x);
        const f = toL.clone().multiplyScalar(Math.cos(theta)).addScaledVector(right, -Math.sin(theta));
        const look = pos.clone().addScaledVector(f, 100).add(V(0, -100 * Math.tan(THREE.MathUtils.degToRad(k.pitch)) + (footY + k.ly - pos.y) * 0.3, 0));
        this.rig.cut(pos, look, fov);
        cam.updateMatrixWorld(true);
        let score = 0;
        if (this.clearView(pos, lantern)) score += 4;
        if (this.clearView(pos, mid)) score += 3;
        // the nearest terrace spot to this vantage, in view
        const spot = spots.slice().sort((p, q) => p.distanceTo(pos) - q.distanceTo(pos))[0] ?? foot.clone();
        const ss = spot.clone().add(V(0, 1, 0)).project(cam);
        if (this.clearBody(pos, spot) && Math.abs(ss.x) < 0.95 && Math.abs(ss.y) < 0.9) score += 4 + (ss.x > 0.2 ? 2 : 0);
        const ls = mid.clone().project(cam);
        if (ls.z < 1 && ls.x > 0.15 && ls.x < 0.85) score += 2;
        const vis = pickRings.map((p, j) => {
          const s = p.clone().project(cam);
          const ok = s.z < 1 && s.x > -0.92 && s.x < 0.3 && s.y > -0.75 && s.y < 0.55 && this.clearView(pos, p.clone().add(V(0, -1, 0)));
          return { j, ok, d: Math.abs(s.x + 0.3) };
        }).filter((v) => v.ok).sort((p, q) => p.d - q.d).slice(0, 3);
        score += vis.length * 3;
        if (!best || score > best.score) best = { score, pos, look, spot, picks: vis.map((v) => v.j) };
      }
    }
    const pick = best as NonNullable<typeof best>;
    const pos = pick.pos, look = pick.look;
    this.rig.cut(pos, look, fov);
    const toL = V().subVectors(mid, pos).setY(0).normalize();
    const right = V(-toL.z, 0, toL.x);
    let chosen = pick.picks.slice();
    for (let j = 0; chosen.length < 3 && j < r.pickups.length; j++) if (!chosen.includes(j)) chosen.push(j);
    chosen = chosen.sort((p, q) => r.pickups[p].index - r.pickups[q].index);
    const scored = chosen.map((i) => ({ p: r.pickups[i], i }));
    const divers = scored.map((x) => x.p.name as string);
    // No rope on the title: the brief asks for no completed circuit before the player has worked it out.
    void base;
    const spot = pick.spot;
    // the rescuer on the terrace by the lighthouse, looking out at the islands
    this.stand(OPERATOR_ID, spot, yawOf(V().subVectors(centre, spot).setY(0)), 'idle');
    this.person(OPERATOR_ID).setLauncher(true);
    this.person(OPERATOR_ID).root.scale.setScalar(TITLE_FRAME.opScale);
    divers.forEach((id) => {
      const p = r.pickups.find((x) => x.name === id) as Route['pickups'][number];
      const at = landingSpots(r, p.index)[2];
      this.stand(id, at, yawOf(V().subVectors(spot, at).setY(0)), 'idle');
      // far out on the water: drawn a little larger so each one still reads as a person waiting
      this.person(id).root.scale.setScalar(TITLE_FRAME.diverScale);
    });
    this.title = { t: 0, pos, look, right, divers, wave: 1.2, waver: 0, spot, centre };
  }

  private title: {
    t: number; pos: THREE.Vector3; look: THREE.Vector3; right: THREE.Vector3; divers: string[];
    wave: number; waver: number; spot: THREE.Vector3; centre: THREE.Vector3;
  } | null = null;

  private titleCamera(dt: number): void {
    const T0 = this.title;
    if (!T0) return;
    T0.t += dt;
    if (isReduced()) return;
    // a breath of camera movement: a few metres over half a minute, never a pan
    const sway = Math.sin((T0.t / 30) * Math.PI * 2), bob = Math.sin((T0.t / 11) * Math.PI * 2);
    const pos = T0.pos.clone().addScaledVector(T0.right, 2.2 * sway).add(V(0, 0.5 * bob, 0));
    this.rig.cut(pos, T0.look.clone().addScaledVector(T0.right, 1.2 * sway), titleFov(this.rig.persp.aspect));
    // now and then one diver waves (in turn), then settles back to waiting
    T0.wave -= dt;
    if (T0.wave <= 0 && T0.divers.length) {
      const id = T0.divers[T0.waver % T0.divers.length];
      T0.waver++;
      this.person(id).setAction('waveBig', 0.15);
      window.setTimeout(() => { if (this.title === T0 && this.mode === 'title') this.person(id).setAction('idle', 0.3); }, 1800);
      T0.wave = 3.4;
    }
    // the rescuer's gaze drifts from island to island
    const op = this.person(OPERATOR_ID);
    const look = T0.centre.clone().addScaledVector(T0.right, 40 * Math.sin(T0.t / 5));
    op.standAt(T0.spot, yawOf(V().subVectors(look, T0.spot).setY(0)));
  }

  // ------------------------------------------------------------------ intro S03-S05
  // ------------------------------------------------------------------ the opening story (S01-S11)
  /**
   * One story beat as its own sequence. Each beat sets up its whole picture at its start (who is where, the light,
   * the camera), so Back and Replay land on a coherent state, and its end pose is where the next beat begins.
   * Lines and overlay events come from STORY (js/game/script.ts); the map view tells the same beats with stills.
   * Nothing here changes the game state: the rope demonstration in S10 is presentation only.
   */
  storyBeat(i: number): Seq {
    const beat = STORY[Math.max(0, Math.min(STORY.length - 1, i))];
    const q = new Seq(`story-${beat.id}`);
    const fromTitle = this.mode === 'title' && !!this.title;
    const from = this.camNow();
    this.mode = 'mission';
    this.title = null;
    this.targetMark.visible = false;
    this.clearLabels();
    this.dipEl.style.opacity = '0';
    for (const id of this.flares.keys()) this.flare(id, false);
    this.safeRing(false);
    this.plane.group.visible = false;
    this.planeFly = null;
    this.rig.setClip();
    this.env.setCloudLayer(false);
    this.env.setClearAir(true);
    this.gloomOverride = 0;
    this.weatherOverride = 'clear';
    this.dayOverride = null;
    this.islands?.setBeamRate(0.7);
    this.islands?.setBeacons(0);
    this.ropes.clear();
    this.ropes.hideGold();
    this.walks.clear();
    this.riding.clear();
    for (const p of this.people.values()) { p.setVisible(false); p.root.scale.set(1, 1, 1); p.setClipped(false); p.setCanopy(null); }
    const ids = allDiverIds();
    ids.forEach((id, g) => this.person(id).setCanopyColor(TEAM_COLORS[Math.floor(g / 5) % 3]));
    if (!['S02', 'S03', 'S04'].includes(beat.id)) { this.stageEnv.loop('engine', false); }
    if (!['S04', 'S06', 'S07'].includes(beat.id)) this.stageEnv.loop('wind', false);
    const { lines, end } = scheduleBeat(q, beat, lineSeconds,
      (c) => { if (c.speaker === 'spkPilot') this.stageEnv.sfx('radioChirp'); this.stageEnv.say({ speaker: c.speaker, key: c.key, who: c.who }); },
      (ev) => this.stageEnv.story?.(ev));
    const L = (k: number) => lines[Math.min(k, lines.length - 1)].t;
    const builders: Record<string, (q: Seq, L: (k: number) => number, end: number, from: Cam, fromTitle: boolean) => number> = {
      S01: this.beatS01, S02: this.beatS02, S03: this.beatS03, S04: this.beatS04, S05: this.beatS05, S06: this.beatS06,
      S07: this.beatS07, S08: this.beatS08, S09: this.beatS09, S10: this.beatS10, S11: this.beatS11,
    };
    const build = builders[beat.id];
    const visualEnd = build.call(this, q, L, end, from, fromTitle);
    q.at(Math.max(end, visualEnd) + 0.2, () => undefined);
    return q;
  }

  private camNow(): Cam {
    return { pos: this.rig.pose.pos.clone(), look: this.rig.pose.pos.clone().add(V(0, 0, -80).applyQuaternion(this.rig.pose.quat)), fov: this.rig.pose.fov };
  }

  /** An eased camera move from `a` (or wherever the camera is when it starts) to `b`; a cut under reduced motion. */
  private glide(q: Seq, t0: number, t1: number, a: Cam | null, b: Cam | (() => Cam)): void {
    let f: Cam | null = null;
    q.span(t0, t1, (u) => {
      f ??= a ?? this.camNow();
      const to = typeof b === 'function' ? b() : b;
      const k = isReduced() ? 1 : easeInOut(u);
      this.rig.cut(f.pos.clone().lerp(to.pos, k), f.look.clone().lerp(to.look, k), f.fov + (to.fov - f.fov) * k);
    });
  }

  private storyRing: THREE.Mesh | null = null;
  /** The yellow safe-landing ring on Base (S03, S05). */
  private safeRing(on: boolean): void {
    if (!on && !this.storyRing) return;
    if (!this.storyRing) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, fog: false });
      this.storyRing = new THREE.Mesh(new THREE.RingGeometry(10, 13, 56), m);
      this.storyRing.rotation.x = -Math.PI / 2;
      this.storyRing.renderOrder = 3;
      this.scene.add(this.storyRing);
    }
    const b = ringWorld(this.r, 0);
    this.storyRing.position.set(b.x, DECK_H + 0.6, b.z);
    this.storyRing.visible = on;
  }

  /** A dotted path of glowing dots from `a` to `b`, drawn dot by dot over `dur` seconds from t0. */
  private dots(q: Seq, t0: number, dur: number, a: () => THREE.Vector3, b: THREE.Vector3, n = 16): void {
    for (let k = 1; k < n; k++) {
      q.at(t0 + (dur * k) / n, () => {
        const u = k / n;
        const p = a().lerp(b, u);
        p.y += Math.sin(Math.PI * u) * 18;
        const el = document.createElement('div');
        el.className = 'world-dot';
        el.setAttribute('aria-hidden', 'true');
        this.overlay.appendChild(el);
        this.labels.push({ el, at: p, left: 600, age: 0, pop: false, center: true });
      });
    }
  }

  /** The plane's straight course over the sea towards the islands (story seconds). */
  private course() {
    const D = V(1, 0, -0.55).normalize();
    const side = V(-D.z, 0, D.x);
    const start = V().addScaledVector(D, -620).setY(330);
    const at = (t: number) => start.clone().addScaledVector(D, 62 * t);
    return { D, side, at };
  }

  private flyPlane(t: number): THREE.Vector3 {
    const c = this.course();
    const P = c.at(t);
    this.plane.group.visible = true;
    this.plane.group.position.copy(P);
    this.plane.group.lookAt(P.clone().add(c.D));
    this.plane.group.rotateZ(0.02 * Math.sin(t));
    this.plane.group.updateMatrixWorld(true);
    return P;
  }

  private sagarSpot() {
    const f = this.fireStance(0);
    const centre = this.r.pickups.map((p) => ringWorld(this.r, p.index)).reduce((a, b) => a.add(b), V()).multiplyScalar(1 / this.r.pickups.length);
    const out = V().subVectors(centre, f.feet).setY(0).normalize();
    const side = V(-out.z, 0, out.x);
    return { feet: f.feet, out, side, chest: f.feet.clone().add(V(0, 1.45, 0)) };
  }

  /** S01 Meet Sagar: wide on the safe island, in to Sagar (label), up to the lighthouse, back out to Base (label). */
  private beatS01(q: Seq, L: (k: number) => number, end: number, from: Cam, fromTitle: boolean): number {
    const isl = this.islands as IslandWorld;
    const s = this.sagarSpot();
    const base = ringWorld(this.r, 0);
    const lantern = isl.lanternWorld(V());
    const wide: Cam = { pos: base.clone().addScaledVector(s.out, 95).addScaledVector(s.side, 34).add(V(0, 42, 0)), look: base.clone().add(V(0, 6, 0)), fov: 48 };
    const close: Cam = { pos: s.chest.clone().addScaledVector(s.out, 6).addScaledVector(s.side, -2).add(V(0, 0.5, 0)), look: s.chest.clone(), fov: 44 };
    const tower: Cam = { pos: s.chest.clone().addScaledVector(s.out, 26).addScaledVector(s.side, -6).add(V(0, 3, 0)), look: lantern.clone().lerp(s.chest, 0.35), fov: 50 };
    const island: Cam = { pos: base.clone().addScaledVector(s.out, 62).addScaledVector(s.side, 22).add(V(0, 30, 0)), look: base.clone().add(V(0, 4, 0)), fov: 48 };
    q.at(0, () => {
      const camYaw = yawOf(V().subVectors(close.pos, s.feet).setY(0));
      this.stand(OPERATOR_ID, s.feet, camYaw, 'idle');
      this.person(OPERATOR_ID).setLauncher(false);
      if (!fromTitle) this.rig.cut(wide.pos, wide.look, wide.fov);
    });
    this.glide(q, 0, 1.0, fromTitle ? from : wide, wide);
    this.glide(q, 1.0, Math.max(2.6, L(0)), wide, close);
    q.at(L(0), () => { this.label(T('lblSagar'), s.feet.clone().add(V(0, 2.6, 0)), 600); this.person(OPERATOR_ID).setAction('wave', 0.2); });
    this.glide(q, L(1) - 0.2, L(1) + 1.8, null, tower);
    q.at(L(1) + 0.4, () => { this.beacon(lantern, 600); isl.setBeacons(0.9); });
    this.glide(q, L(2) - 0.2, L(2) + 1.8, null, island);
    q.at(L(2) + 0.3, () => this.label(T('lblBase'), base.clone().add(V(0, 7, 0)), 600));
    q.at(L(3), () => this.person(OPERATOR_ID).setAction('greet', 0.2));
    return Math.max(end, L(2) + 1.9);
  }

  /** S02 Three teams: beside the plane, then in through its open door; the panel lights three groups of five. */
  private beatS02(q: Seq, L: (k: number) => number, end: number): number {
    const c = this.course();
    const team1 = TEAM1;
    const inside = Math.max(L(1) - 0.15, 2.2);
    q.at(0, () => {
      this.plane.setDoor(0.85);
      this.plane.setGearUp();
      this.plane.setCabinLight(false);
      this.stageEnv.loop('engine', true, { gain: 0.6, rate: 1 });
    });
    q.span(0, inside, (u) => {
      const t = u * 3.0;
      const P = this.flyPlane(t);
      const cam = P.clone().addScaledVector(c.D, -26 + 10 * u).addScaledVector(c.side, 9 - 3 * u).add(V(0, 5 - 2 * u, 0));
      const look = P.clone().addScaledVector(c.D, 6);
      if (!isReduced() || u > 0.99 || u < 0.01) this.rig.cut(cam, look, 48);
    });
    this.dip(q, inside);
    q.at(inside, () => {
      this.plane.setCabinLight(true);
      this.rig.setClip(0.05, 4000);
      this.stageEnv.loop('engine', true, { gain: 0.75 });
    });
    q.span(inside, end + 0.4, (u) => {
      const t = 3.0 + u * 1.2;
      this.flyPlane(t);
      const pos = V(), look = V();
      team1.forEach((id, k) => {
        const p = this.person(id);
        this.plane.cabinSpot(k, pos);
        p.setVisible(true);
        p.standAt(pos, yawOf(c.side.clone().negate()));
        if (p.action !== 'idle') p.setAction('idle', 0.1);
      });
      this.plane.cabinCamera(pos, look);
      if (!isReduced()) pos.lerp(look, 0.08 * u);
      this.rig.cut(pos, look, 62);
    });
    return end + 0.4;
  }

  /** S03 The plan: from behind the plane, the yellow ring on Lighthouse Island and a dotted path down to it. */
  private beatS03(q: Seq, L: (k: number) => number, end: number): number {
    const c = this.course();
    const base = ringWorld(this.r, 0);
    const tP = (u: number) => 4.2 + u * 1.2;
    q.at(0, () => {
      this.plane.setDoor(0.85);
      this.plane.setCabinLight(false);
      this.stageEnv.loop('engine', true, { gain: 0.55 });
    });
    const shot = (u: number): Cam => {
      const P = c.at(tP(u));
      return { pos: P.clone().addScaledVector(c.D, -46).add(V(0, 26, 0)).addScaledVector(c.side, 6), look: P.clone().lerp(base, 0.75), fov: 52 };
    };
    q.span(0, end + 0.5, (u) => {
      this.flyPlane(tP(u));
      const v = shot(isReduced() ? 0.5 : u);
      this.rig.cut(v.pos, v.look, v.fov);
    });
    q.at(Math.max(0.6, L(0) - 0.6), () => { this.safeRing(true); this.label(T('lblSafeLanding'), base.clone().add(V(0, 34, 0)), 600); this.stageEnv.sfx('reveal', { gain: 0.5 }); });
    this.dots(q, L(0), 1.4, () => c.at(tP(0.5)).add(V(0, -6, 0)), base.clone().setY(DECK_H + 2));
    return end + 0.5;
  }

  /** S04 The jump: outside the door, each team jumps on the Pilot's call; the camera follows Team 1 down. */
  private beatS04(q: Seq, L: (k: number) => number, end: number): number {
    const c = this.course();
    const ids = allDiverIds();
    const up = V(0, 1, 0);
    const t0 = 6.0; // plane seconds at the start of the beat
    const G = 3.4, DRAG = 0.55, PUSH = 2.2;
    const exitAt = ids.map((_id, g) => L(Math.floor(g / 5)) + JUMP_EXIT + (g % 5) * JUMP_GAP);
    const teamIn = [0, L(1) - 0.6, L(2) - 0.6];
    const door = V(), outV = V();
    const geo = () => {
      const P = c.at(t0);
      this.plane.group.position.copy(P);
      this.plane.group.lookAt(P.clone().add(c.D));
      this.plane.group.updateMatrixWorld(true);
      this.plane.doorWorld(door).sub(P);
      this.plane.doorOutward(outV).setY(0).normalize();
    };
    const place = (time: number) => {
      const tPlane = t0 + time;
      const P = c.at(tPlane);
      const pos = V();
      ids.forEach((id, g) => {
        const team = Math.floor(g / 5), k = g % 5;
        const p = this.person(id);
        if (time < teamIn[team]) { p.setVisible(false); return; }
        p.setVisible(true);
        if (time < exitAt[g]) {
          // queued in the cabin, shuffling towards the door
          let slot = k;
          for (let j = team * 5; j < g; j++) slot -= Math.min(1, Math.max(0, (time - exitAt[j]) / 0.25));
          this.plane.cabinSpot(Math.max(0, Math.round(slot)), pos);
          p.standAt(pos, yawOf(outV));
          if (p.action !== 'crouchExit') p.setAction('crouchExit', 0.1);
          return;
        }
        const tau = time - exitAt[g];
        pos.copy(c.at(t0 + exitAt[g])).add(door)
          .addScaledVector(c.D, (62 * (1 - Math.exp(-DRAG * tau))) / DRAG)
          .addScaledVector(outV, PUSH * tau)
          .addScaledVector(up, -0.5 * G * tau * tau);
        p.standAt(pos, tau < 0.3 ? yawOf(outV) : yawOf(c.D));
        const act = tau < 0.3 ? 'crouchExit' : 'skydive';
        if (p.action !== act) p.setAction(act, 0.12);
      });
      return P;
    };
    q.at(0, () => {
      geo();
      this.plane.setDoor(1);
      this.plane.setCabinLight(false);
      this.stageEnv.loop('engine', true, { gain: 0.5 });
      this.stageEnv.loop('wind', true, { gain: 0.5, rate: 0.9 });
    });
    ids.forEach((_id, g) => q.at(exitAt[g], () => this.stageEnv.sfx('harnessClick', { gain: 0.45 })));
    const chaseAt = Math.max(L(3) - 0.4, exitAt[14] + 0.3);
    q.span(0, chaseAt, (u, _dt) => {
      const time = u * chaseAt;
      this.flyPlane(t0 + time);
      const P = place(time);
      const base = P.clone().add(door);
      const pos = base.clone().addScaledVector(outV, 15).addScaledVector(c.D, -2).addScaledVector(up, -2);
      const look = base.clone().addScaledVector(c.D, -5).addScaledVector(up, -3);
      this.rig.cut(pos, look, 56);
    });
    // follow Team 1 down (Jatin's line)
    const fin = Math.max(end, chaseAt + 2.2);
    q.span(chaseAt, fin, (u) => {
      const time = chaseAt + u * (fin - chaseAt);
      this.flyPlane(t0 + time);
      place(time);
      const a = this.person(ids[0]).root.position.clone();
      const pos = a.clone().addScaledVector(up, 5 - u).addScaledVector(outV, 3).addScaledVector(c.D, -6);
      this.rig.cut(pos, a.clone().addScaledVector(up, -4).addScaledVector(c.D, 2), 55);
      this.stageEnv.loop('engine', true, { gain: Math.max(0, 0.5 - u) });
    });
    return fin;
  }

  /** Where the fifteen canopies hang over the water upwind of Base before the gust (team rows). */
  private canopyAt(g: number, lift = 0): THREE.Vector3 {
    const base = ringWorld(this.r, 0);
    const across = V(-WIND.z, 0, WIND.x);
    const team = Math.floor(g / 5), k = g % 5;
    return base.clone().addScaledVector(WIND, -40 - team * 16).addScaledVector(across, (k - 2) * 7 + (team - 1) * 3).add(V(0, 64 + team * 6 + k * 1.5 - lift, 0));
  }

  private canopies(lift: number, sway: number): void {
    allDiverIds().forEach((id, g) => {
      const p = this.person(id);
      p.setVisible(true);
      const pos = this.canopyAt(g, lift);
      pos.x += Math.sin(this.time * 0.8 + g) * 0.6 * sway;
      p.standAt(pos, yawOf(WIND) + 0.25 * sway * Math.sin(this.time * 2 + g));
      if (p.action !== 'canopy') p.setAction('canopy', 0.1);
      p.setCanopy(1, 0);
    });
  }

  /** S05 On course: a wide rear view of the open canopies, the lighthouse ahead and the yellow ring restored. */
  private beatS05(q: Seq, _L: (k: number) => number, end: number): number {
    const base = ringWorld(this.r, 0);
    q.at(0, () => { this.safeRing(true); this.stageEnv.sfx('fabricSnap'); });
    q.span(0, end + 0.4, (u) => {
      this.canopies(8 * u, 0.4);
      const mid = this.canopyAt(7, 8 * u);
      const pos = mid.clone().addScaledVector(WIND, -48).add(V(0, 16, 0));
      this.rig.cut(isReduced() ? pos : pos.addScaledVector(WIND, 8 * u), mid.clone().lerp(base, 0.55), 54);
    });
    return end + 0.4;
  }

  /** S06 The gust: close on Karan, the sky greys, wind streaks, one whoosh, a tilt and one gentle shake. */
  private beatS06(q: Seq, L: (k: number) => number, end: number): number {
    const across = V(-WIND.z, 0, WIND.x);
    q.at(L(0), () => { this.stageEnv.sfx('whoosh', { gain: 0.9 }); if (!isReduced()) this.rig.addShake(0.5); });
    q.span(0, end + 0.4, (u) => {
      const g = Math.min(1, u * 2.2);
      this.gloomOverride = 0.75 * easeInOut(g);
      this.weatherOverride = u > 0.1 ? 'gust' : 'clear';
      this.canopies(8 + 4 * u, 0.4 + 2.4 * g);
      const k = this.person('Karan').root.position.clone();
      const tilt = isReduced() ? 0 : Math.sin(u * 9) * 1.4 * g;
      const pos = k.clone().addScaledVector(WIND, -7).addScaledVector(across, 4 + tilt).add(V(0, 1.6, 0));
      this.rig.cut(pos, k.clone().add(V(0, 1.2 + 0.4 * tilt, 0)), 50);
      this.stageEnv.loop('wind', true, { gain: 0.3 + 0.7 * g, rate: 1.3 });
    });
    return end + 0.4;
  }

  /** S07 Three paths: rise from Karan to a high view; the gust blows each team away from Base (paths drawn over). */
  private beatS07(q: Seq, _L: (k: number) => number, end: number): number {
    const ids = allDiverIds();
    const landing = (k: number) => (this.islands as IslandWorld).sandLanding(k);
    const away = [V(0, 0, 0), V(-1, 0, 0.4).normalize(), V(0.3, 0, 1).normalize()];
    const dur = Math.max(end, 3.4);
    q.at(0, () => { this.gloomOverride = 0.7; this.weatherOverride = 'gust'; });
    let start: THREE.Vector3[] = [];
    q.span(0, dur, (u) => {
      if (!start.length) start = ids.map((_id, g) => this.canopyAt(g, 12));
      const push = easeInOut(Math.min(1, u * 1.1));
      ids.forEach((id, g) => {
        const team = Math.floor(g / 5), k = g % 5;
        const p = this.person(id);
        p.setVisible(true);
        const to = team === 0 ? landing(k).add(V(0, 30 + k * 2, 0)) : start[g].clone().addScaledVector(away[team], 420).add(V(0, -20, 0));
        p.standAt(start[g].clone().lerp(to, push), yawOf(WIND));
        if (p.action !== 'canopy') p.setAction('canopy', 0.1);
        p.setCanopy(1, 0);
      });
      this.stageEnv.loop('wind', true, { gain: 0.7 * (1 - u) + 0.2, rate: 1.2 });
    });
    const karan = () => { const k = this.person('Karan').root.position.clone(); return { pos: k.clone().addScaledVector(WIND, -9).add(V(0, 3, 0)), look: k, fov: 50 } as Cam; };
    const top = () => { const v = this.topView(0); return { pos: v.pos, look: v.look, fov: v.fov } as Cam; };
    q.at(0, () => { const k = karan(); this.rig.cut(k.pos, k.look, k.fov); });
    this.glide(q, 0.2, 3.2, null, top);
    q.span(3.2, dur, () => { const v = top(); this.rig.cut(v.pos, v.look, v.fov); });
    return dur;
  }

  /** S08 Landing: a low beach view of Jatin landing, then one landing after another; one friend on each island. */
  private beatS08(q: Seq, _L: (k: number) => number, end: number): number {
    const landing = (k: number) => (this.islands as IslandWorld).sandLanding(k);
    const base = ringWorld(this.r, 0);
    // low on the beach, the lighthouse far behind the friend, with an open line to them (never through a rock)
    const beach = (k: number): Cam => {
      const L = landing(k);
      const chest = L.clone().add(V(0, 1.3, 0));
      const away = V().subVectors(L, base).setY(0).normalize();
      // the whole body (knees to head, both sides) and the drop above it must be in view: one chest ray can slip
      // past the edge of a rock that still hides the friend
      for (const up of [0.6, 2.6, 5]) {
        for (const d of [9, 12, 7]) {
          for (const a of [0.35, -0.35, 0.8, -0.8, 1.3, -1.3, 0, 2, -2, 2.6, -2.6]) {
            const pos = chest.clone().addScaledVector(away.clone().applyAxisAngle(V(0, 1, 0), a), d).add(V(0, up, 0));
            if (this.clearView(pos.clone().add(V(0, 40, 0)), pos) && this.clearBody(pos, L) && this.clearView(pos, chest.clone().add(V(0, 6, 0))) && this.clearView(pos, chest.clone().add(V(0, 12, 0)))) {
              return { pos, look: chest.clone().add(V(0, 2 - up * 0.25, 0)), fov: 54 };
            }
          }
        }
      }
      // nothing low is open: look down on the beach from above the sea
      return { pos: chest.clone().addScaledVector(away, 12).add(V(0, 11, 0)), look: chest.clone().add(V(0, 1, 0)), fov: 54 };
    };
    q.at(0, () => { this.gloomOverride = 0.4; this.weatherOverride = 'clear'; });
    const order = [0, 1, 2, 3, 4];
    const slots = [2.4, 1.2, 1.2, 1.2, 1.4];
    const starts = slots.map((_s, n) => 0.2 + slots.slice(0, n).reduce((x, y) => x + y, 0));
    order.forEach((k, n) => {
      const slot = slots[n];
      const a = starts[n], b = a + slot;
      q.at(a, () => {
        const v = beach(k);
        if (n > 0) this.dipEl.style.opacity = '0';
        this.rig.cut(v.pos, v.look, v.fov);
        for (let j = 0; j < n; j++) { this.stand(TEAM1[order[j]], landing(order[j]), yawOf(WIND), 'idle'); this.person(TEAM1[order[j]]).setCanopy(null); }
      });
      q.span(a, a + slot * 0.6, (u) => {
        const L = landing(k);
        const p = this.person(TEAM1[k]);
        p.setVisible(true);
        p.standAt(L.clone().add(V(0, 14 * (1 - easeOut(u)), 0)), yawOf(WIND));
        if (p.action !== 'canopy') p.setAction('canopy', 0.1);
        p.setCanopy(1, Math.min(1, u * 1.4));
      });
      q.at(a + slot * 0.6, () => { this.stand(TEAM1[k], landing(k), yawOf(WIND), 'touchdown'); this.person(TEAM1[k]).setCanopy(0.3, 1, 1); this.stageEnv.sfx('sandScuff', { gain: 0.6 }); });
      if (n < order.length - 1) this.dip(q, b);
    });
    return Math.max(end, starts[4] + slots[4]);
  }

  /** S09 Stranded: close on Aman with a flare, then pull back to show deep water all round. */
  private beatS09(q: Seq, L: (k: number) => number, end: number): number {
    const landing = (k: number) => (this.islands as IslandWorld).sandLanding(k);
    const k = 3, spot = landing(k);
    const close = this.closeVantage(spot);
    q.at(0, () => {
      this.gloomOverride = 0.35;
      TEAM1.forEach((id, j) => this.stand(id, landing(j), yawOf(WIND), 'idle'));
      this.person(TEAM1[k]).standAt(spot, yawOf(V().subVectors(close.pos, spot).setY(0)));
      this.person(TEAM1[k]).setAction('frantic', 0.1);
      TEAM1.forEach((id) => this.flare(id, true));
      this.rig.cut(close.pos, close.look, 46);
      this.label(T('lblHelp'), spot.clone().add(V(0, 2.9, 0)), 600);
      this.stageEnv.sfx('airRelease', { gain: 0.3 });
    });
    const wide = (): Cam => {
      const away = V().subVectors(spot, ringWorld(this.r, 0)).setY(0).normalize();
      return { pos: spot.clone().addScaledVector(away, 70).add(V(0, 46, 0)), look: spot.clone().addScaledVector(away, -20), fov: 52 };
    };
    this.glide(q, Math.max(1.2, L(1) - 0.6), Math.max(1.2, L(1) - 0.6) + 2.6, { pos: close.pos, look: close.look, fov: 46 }, wide);
    return Math.max(end, L(1) + 2.1);
  }

  /** S10 The rope: a side view across one gap; the rope stretches, turns yellow and Sagar slides across. */
  private beatS10(q: Seq, L: (k: number) => number, end: number): number {
    const g = this.legGeom(0);
    const op = this.person(OPERATOR_ID);
    const mid = g.A.clone().lerp(g.B, 0.5);
    const cands = [mid.clone().addScaledVector(g.side, g.span * 0.8).add(V(0, g.span * 0.22, 0)), mid.clone().addScaledVector(g.side, -g.span * 0.8).add(V(0, g.span * 0.22, 0))];
    const cam = this.openCam(cands, [g.A, g.B]);
    const span = { a: g.A, b: g.B, sag: g.sag };
    const r0 = L(0) + 0.3, r1 = r0 + 1.3, s0 = r1 + 0.4, s1 = s0 + Math.max(2.4, g.span / 9);
    q.at(0, () => {
      this.gloomOverride = 0.2;
      this.placeAll({ ...this.blankState(), phase: 'brief' });
      op.setLauncher(false);
      this.stand(OPERATOR_ID, this.clipFeet(0), g.yaw, 'idle');
      this.rig.cut(cam, mid.clone().add(V(0, -1, 0)), 50);
    });
    q.at(r0, () => this.stageEnv.sfx('spoolWind', { gain: 0.5 }));
    q.span(r0, r1, (u) => this.ropes.goldSpan(0, span, Math.max(0.01, u)), easeOut);
    q.at(r1, () => { this.stageEnv.sfx('latchClick', { gain: 0.6 }); op.setClipped(true); op.setAction('hang', 0.12); });
    q.span(s0, s1, (u) => {
      const axle = cablePoint(g.A, g.B, g.sag, g.u0 + (g.u1 - g.u0) * easeInOut(u));
      op.hangFrom(axle, g.yaw, 0);
      this.stageEnv.loop('pulley', true, { gain: 0.5 * Math.sin(Math.PI * u) });
    });
    q.at(s1, () => {
      this.stageEnv.loop('pulley', false);
      op.setClipped(false);
      this.stand(OPERATOR_ID, this.arriveFeet(0), g.yaw, 'land');
      this.stageEnv.sfx('brake', { gain: 0.5 });
      this.person(TEAM1[0]).setAction('waveBig', 0.2);
    });
    return Math.max(end, s1 + 0.6);
  }

  /** S11 One team: Base and the islands from above; Team 1's flares light up (the panel shows all three teams). */
  private beatS11(q: Seq, L: (k: number) => number, end: number): number {
    q.at(0, () => {
      this.gloomOverride = null;
      this.weatherOverride = null;
      this.placeAll({ ...this.blankState(), phase: 'brief' });
      const v = this.topView(0);
      this.rig.cut(v.pos, v.look, v.fov);
    });
    q.at(L(1), () => {
      TEAM1.forEach((id) => this.flare(id, true));
      this.missionDivers().forEach((_id, k) => this.beacon((this.islands as IslandWorld).sandLanding(k).add(V(0, 2.4, 0)), 600, 'flare'));
    });
    return end;
  }

  /** Leave the story (Skip or its end): drop the story props so the next screen starts clean. */
  storyEnd(): void {
    this.clearLabels();
    this.safeRing(false);
    this.plane.group.visible = false;
    for (const id of this.flares.keys()) this.flare(id, false);
    for (const p of this.people.values()) p.setCanopy(null);
    this.ropes.clear();
    this.ropes.hideGold();
    this.gloomOverride = null;
    this.weatherOverride = null;
    this.rig.setClip();
    this.stageEnv.loop('engine', false);
    this.stageEnv.loop('wind', false);
    this.stageEnv.loop('pulley', false);
    this.placeAll({ ...this.blankState(), phase: 'brief' });
    const v = this.topView(0);
    this.rig.cut(v.pos, v.look, v.fov);
  }

  private blankState(): GameState {
    return { edgeIndex: 0, collectedIds: [], phase: 'plan' } as unknown as GameState;
  }

  // ------------------------------------------------------------------ meet the team (every mission)
  /**
   * The camera visits each diver in turn: they wave a flare and call "Help!", with their name tag. Then the camera
   * rises over the islands, which the map takes over (unknown sides show ?), and Sagar gives the clue.
   */
  briefSeq(): Seq {
    this.mode = 'mission';
    const q = new Seq('brief');
    const r = this.r;
    const divers = this.missionDivers();
    const n = divers.length;
    // about 2 s per friend in Mission 1 and 1.5 s in Missions 2 and 3 (script pp. 7, 10, 13)
    const shots = [...divers.map((_, k) => ({ to: k + 1, min: this.index === 0 ? 2.0 : 1.5 })), { to: n + 1, min: 2.0 }];
    const tl = new Timeline(shots, meetCues(divers, (k) => k + 0.08), lineSeconds, 0.15);
    tl.speak(q, (c) => this.stageEnv.say({ speaker: c.speaker, key: c.key, who: c.who }));
    for (let k = 1; k < n; k++) this.dip(q, tl.real(k));
    const spotOf = (name: string) => {
      const p = r.pickups.find((x) => x.name === name) as Route['pickups'][number];
      return landingSpots(r, p.index)[2];
    };
    tl.at(q, 0, () => {
      this.ropes.clear();
      this.ropes.hideGold();
      this.clearLabels();
      this.weatherOverride = null;
      this.gloomOverride = null;
      this.dayOverride = null;
      this.placeAll({ ...this.blankState(), phase: 'brief' });
    });
    // five angles: close front, side tracking along the beach, low from the water, from behind with the distant
    // lighthouse, and overhead rising straight into the map
    const base = ringWorld(r, 0);
    const vantage = (k: number, L: THREE.Vector3, u: number): { pos: THREE.Vector3; look: THREE.Vector3 } => {
      const close = this.closeVantage(L);
      const away = V().subVectors(L, base).setY(0).normalize();
      const side = V(-away.z, 0, away.x);
      const chest = L.clone().add(V(0, 1.3, 0));
      switch (k % 5) {
        case 1: return { pos: chest.clone().addScaledVector(side, 6).addScaledVector(away, -3 + 6 * u).add(V(0, 0.3, 0)), look: chest };
        case 2: return { pos: L.clone().addScaledVector(away, 9).add(V(0, 0.35, 0)), look: chest.clone().add(V(0, 0.8, 0)) };
        case 3: return { pos: chest.clone().addScaledVector(away, 5).add(V(0, 1.2, 0)), look: base.clone().add(V(0, 8, 0)) };
        case 4: return { pos: L.clone().addScaledVector(away, 2).add(V(0, 8 + 10 * u, 0)), look: L.clone() };
        default: return { pos: close.pos.clone().lerp(L.clone().add(V(0, 1.6, 0)), 0.1 * u), look: close.look };
      }
    };
    const vantageOf = (k: number, L: THREE.Vector3, u: number) => {
      const v = vantage(k, L, u);
      const chest = L.clone().add(V(0, 1.3, 0));
      // an angle with a rock or a tree in the way falls back to the open close-up
      return k % 5 === 0 || (this.clearView(v.pos, chest) && this.clearView(v.pos.clone().add(V(0, 40, 0)), v.pos)) ? v : vantage(0, L, u);
    };
    divers.forEach((id, k) => {
      tl.at(q, k, () => {
        const L = spotOf(id);
        const cam = vantageOf(k, L, 0);
        this.person(id).standAt(L, yawOf(V().subVectors(cam.pos, L).setY(0)));
        this.person(id).setAction('frantic', 0.1); // "Help!": waving for help, not cheering
        this.flare(id, true);
        this.stageEnv.sfx('airRelease', { gain: 0.22 });
        this.nameTag(id, L.clone().add(V(0, 2.9, 0)), Math.max(1, tl.real(k + 1) - tl.real(k)));
        this.rig.cut(cam.pos, cam.look, 46);
      });
      tl.span(q, k, k + 1, (u) => {
        if (isReduced()) return;
        const cam = vantageOf(k, spotOf(id), u);
        this.rig.cut(cam.pos, cam.look, 46);
      });
    });
    tl.at(q, n, () => { this.weatherOverride = 'clear'; }); // the rain stops as the top view begins
    let from: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
    tl.span(q, n, n + 1, (u) => {
      from ??= { pos: this.rig.pose.pos.clone(), look: this.rig.pose.pos.clone().add(V(0, 0, -30).applyQuaternion(this.rig.pose.quat)) };
      const v = this.topView(0);
      const k = isReduced() ? 1 : easeInOut(u);
      this.rig.cut(from.pos.clone().lerp(v.pos, k), from.look.clone().lerp(v.look, k), 46 + (v.fov - 46) * k);
    });
    tl.at(q, n + 0.7, () => { for (const id of divers) this.flare(id, false); });
    tl.at(q, n + 1, () => this.placeAll({ ...this.blankState(), phase: 'brief' }));
    return q;
  }

  /** A close camera on someone standing at `feet`: open sky above it, a clear line to them, chest height. */
  private closeVantage(feet: THREE.Vector3): { pos: THREE.Vector3; look: THREE.Vector3 } {
    const chest = feet.clone().add(V(0, 1.35, 0));
    const { c } = this.atoll();
    const away = V(feet.x - c.x, 0, feet.z - c.z);
    if (away.lengthSq() < 1e-4) away.set(0, 0, 1);
    away.normalize();
    let best: THREE.Vector3 | null = null;
    for (const a of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.4, -2.4, Math.PI]) {
      const dir = away.clone().applyAxisAngle(V(0, 1, 0), a);
      for (const d of [7.5, 6, 9.5]) {
        const pos = chest.clone().addScaledVector(dir, d).add(V(0, 1.1, 0));
        if (this.clearView(pos.clone().add(V(0, 50, 0)), pos) && this.clearView(pos, chest)) { best = pos; break; }
      }
      if (best) break;
    }
    best ??= chest.clone().addScaledVector(away, 8).add(V(0, 2, 0));
    return { pos: best, look: chest.clone().add(V(0, 0.25, 0)) };
  }

  /** A diver's name, floating over them in the world. */
  private nameTag(name: string, at: THREE.Vector3, seconds: number): void {
    const el = document.createElement('div');
    el.className = 'world-label world-name';
    el.setAttribute('data-testid', 'name-tag');
    el.textContent = name;
    this.overlay.appendChild(el);
    this.labels.push({ el, at: at.clone(), left: seconds, age: 0, pop: false });
  }

  /** Light or put out a diver's hand flare. */
  private flare(id: string, on: boolean): void {
    let fl = this.flares.get(id);
    if (!on) { if (fl) { fl.core.visible = false; fl.glow.visible = false; } return; }
    if (!fl) {
      this.flareTex ??= glowTexture();
      const mk = (color: string, opacity: number) => {
        const m = new THREE.SpriteMaterial({ map: this.flareTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
        const sp = new THREE.Sprite(m);
        sp.renderOrder = 4;
        this.scene.add(sp);
        return sp;
      };
      fl = { core: mk('#fff2d0', 1), glow: mk('#ff3b1f', 0.9) };
      this.flares.set(id, fl);
    }
    fl.core.visible = true;
    fl.glow.visible = true;
  }

  private updateFlares(): void {
    if (!this.flares.size) return;
    const right = V(1, 0, 0).applyQuaternion(this.rig.active.quaternion);
    for (const [id, fl] of this.flares) {
      if (!fl.core.visible) continue;
      const p = this.person(id);
      if (!p.root.visible) { fl.core.visible = fl.glow.visible = false; continue; }
      const s = p.root.scale.y;
      const at = p.root.position.clone().add(V(0, 2.05 * s, 0)).addScaledVector(right, 0.42 * s);
      const flick = 1 + 0.18 * Math.sin(this.time * 31 + id.length) + 0.1 * Math.sin(this.time * 47);
      fl.core.position.copy(at);
      fl.glow.position.copy(at);
      const big = this.index === 2 ? 1.5 : 1; // brighter against the evening light
      fl.core.scale.setScalar(0.45 * s * flick * big);
      fl.glow.scale.setScalar(2.2 * s * flick * big);
    }
  }

  /** A soft light that comes on over a spot in the world (DOM glow anchored to it, like the labels). */
  private beacon(at: THREE.Vector3, seconds: number, tone: 'light' | 'flare' = 'light'): void {
    const el = document.createElement('div');
    el.className = tone === 'flare' ? 'world-beacon world-beacon--flare' : 'world-beacon';
    el.setAttribute('aria-hidden', 'true');
    el.appendChild(document.createElement('i'));
    this.overlay.appendChild(el);
    this.labels.push({ el, at: at.clone(), left: seconds, age: 0, pop: false, center: true });
  }

  // ------------------------------------------------------------------ S17/S18 transitions
  /**
   * Between missions (script pp. 10, 13): the teams already home stand at Base with Sagar while the Pilot speaks;
   * before Kite Point a two-second memory of Team 2 in the wind, before Twin Steps the lighthouse comes on under an
   * orange sky; Sagar answers, and the camera glides to the next islands from above, where the new team's flares
   * show. The director then waits for Next. No jump is repeated.
   */
  transitionSeq(index: number, replay = false): Seq {
    this.mode = 'mission';
    const q = new Seq('transition');
    const isl = this.islands as IslandWorld;
    const tl = new Timeline([{ to: 1, min: 3.2 }, { to: 2, min: index === 1 ? 2.0 : 1.8 }, { to: 3, min: 3.6 }], transitionCues(index, replay), lineSeconds, 0.3);
    tl.speak(q, (c) => this.stageEnv.say({ speaker: c.speaker, key: c.key, who: c.who }), (c) => { if (c.speaker === 'spkPilot') this.stageEnv.sfx('radioChirp'); });
    this.dip(q, tl.real(1));
    this.dip(q, tl.real(2));
    const divers = this.missionDivers();
    const home = allDiverIds().slice(0, index * 5);
    const evening = index === 2;
    for (const p of this.people.values()) { p.setVisible(false); p.setCanopy(null); }
    this.ropes.clear();
    this.plane.group.visible = false;
    this.clearLabels();
    const spots = isl.terraceSpots();
    const hook = isl.hookWorld(V());
    const opSpot = spots[0].clone();
    tl.at(q, 0, () => {
      this.gloomOverride = evening ? 0 : 0.15;
      this.weatherOverride = 'clear';
      this.dayOverride = evening ? 0.95 : null;
      isl.setBeacons(evening ? 0.4 : 0);
      this.stand(OPERATOR_ID, opSpot, yawOf(V().subVectors(hook, opSpot).setY(0)), 'idle');
      this.person(OPERATOR_ID).setLauncher(false);
      home.forEach((id, k) => { const sp = spots[(k + 1) % spots.length]; this.stand(id, sp, yawOf(V().subVectors(hook, sp).setY(0)), k % 2 ? 'cheer' : 'wave'); });
    });
    // shot 1: the friends already home, with Sagar, at Base
    tl.span(q, 0, 1, (u) => {
      const c = opSpot.clone();
      const o = this.orbit(c, 9 + 3 * u, 3.2 + u, 0.7 + (isReduced() ? 0 : 0.25 * u), 1.4);
      this.rig.cut(o.pos, o.look, 50);
    });
    if (index === 1) {
      // shot 2: a two-second memory of Team 2 in the wind
      const across = V(-WIND.z, 0, WIND.x);
      const air = (k: number) => isl.sandLanding(k).addScaledVector(WIND, -18).add(V(0, 24 + k * 2, 0));
      tl.at(q, 1, () => {
        this.gloomOverride = 0.7;
        this.weatherOverride = 'gust';
        home.forEach((id) => this.person(id).setVisible(false));
        this.person(OPERATOR_ID).setVisible(false);
        divers.forEach((id, k) => { this.stand(id, air(k), yawOf(WIND), 'canopy'); this.person(id).setCanopy(1, 0); });
        this.stageEnv.sfx('whoosh', { gain: 0.6 });
      });
      tl.span(q, 1, 2, (u) => {
        divers.forEach((id, k) => this.person(id).standAt(air(k).addScaledVector(WIND, 10 * u).addScaledVector(across, Math.sin(u * 6 + k) * 2), yawOf(WIND) + 0.3 * Math.sin(u * 8 + k)));
        const m = air(2).addScaledVector(WIND, 10 * u);
        this.rig.cut(m.clone().addScaledVector(WIND, -22).add(V(0, 4, 0)), m, 52);
        this.stageEnv.loop('wind', true, { gain: 0.6 });
      });
    } else {
      // shot 2: the lighthouse comes on as the sky turns orange
      const lantern = isl.lanternWorld(V());
      tl.span(q, 1, 2, (u) => {
        isl.setBeacons(0.4 + 0.6 * u);
        const o = this.orbit(lantern.clone().setY(0), 70, 24 + 6 * u, 0.9 + (isReduced() ? 0 : 0.2 * u), lantern.y * 0.7);
        this.rig.cut(o.pos, o.look, 50);
      });
      tl.at(q, 1.05, () => this.stageEnv.sfx('beacon', { gain: 0.5 }));
    }
    // shot 3: Sagar answers at Base, then the glide to the next islands from above, the new team's flares lit
    tl.at(q, 2, () => {
      this.stageEnv.loop('wind', false);
      this.gloomOverride = evening ? 0 : 0.2;
      this.weatherOverride = 'clear';
      divers.forEach((id) => this.person(id).setVisible(false));
      this.stand(OPERATOR_ID, opSpot, yawOf(V().subVectors(hook, opSpot).setY(0)), 'greet');
      home.forEach((id, k) => { const sp = spots[(k + 1) % spots.length]; this.stand(id, sp, yawOf(V().subVectors(hook, sp).setY(0)), 'wave'); });
      const c = opSpot.clone().add(V(0, 1.4, 0));
      this.rig.cut(c.clone().add(V(4, 1.2, 4.5)), c, 46);
    });
    tl.at(q, 2.45, () => {
      this.placeAll({ ...this.blankState(), phase: 'brief' });
      divers.forEach((id) => this.flare(id, true));
      divers.forEach((_id, k) => this.beacon(isl.sandLanding(k).add(V(0, 2.4, 0)), 60, 'flare'));
    });
    let from: Cam | null = null;
    tl.span(q, 2.45, 3, (u) => {
      from ??= this.camNow();
      const v = this.topView(0);
      const k = isReduced() ? 1 : easeInOut(u);
      this.rig.cut(from.pos.clone().lerp(v.pos, k), from.look.clone().lerp(v.look, k), from.fov + (v.fov - from.fov) * k);
    });
    tl.at(q, 3, () => undefined);
    return q;
  }

  // ------------------------------------------------------------------ S19 finale
  finaleSeq(): Seq {
    this.mode = 'mission';
    const q = new Seq('finale');
    const isl = this.islands as IslandWorld;
    // All 15 jump and cheer around Sagar at the lighthouse ("Hooray!"); Sagar smiles at the group; the sun sets and
    // the lamp's beam sweeps the sea while the Pilot thanks the Lighthouse.
    const tl = new Timeline([{ to: 0.9, min: 2.4 }, { to: 2.2, min: 2.6 }, { to: 4, min: 7 }], FINALE_CUES, lineSeconds, 0.6);
    tl.speak(q, (c) => this.stageEnv.say({ speaker: c.speaker, key: c.key, who: c.who }), (c) => { if (c.speaker === 'spkPilot') this.stageEnv.sfx('radioChirp'); });
    tl.at(q, 0, () => {
      this.finaleCrowd = true;
      this.dayOverride = 1.35;
      this.ropes.hideGold();
      for (const p of this.people.values()) p.setVisible(false);
      const spots = isl.terraceSpots();
      const hook = isl.hookWorld(V());
      allDiverIds().forEach((id, k) => {
        const spot = spots[(k + 1) % spots.length];
        this.stand(id, spot, yawOf(V().subVectors(hook, spot).setY(0)), 'cheer');
      });
      const opSpot = spots[0].clone();
      this.stand(OPERATOR_ID, opSpot, yawOf(V().subVectors(hook, opSpot).setY(0)), 'victory');
      this.person(OPERATOR_ID).setLauncher(false);
      this.rig.cut(opSpot.clone().add(V(5.5, 2.6, 6.5)), opSpot.clone().add(V(0, 1.4, 0)), 50);
      this.plane.group.visible = true;
      this.gloomOverride = 0;
      this.weatherOverride = 'clear';
      this.islands?.setBeamRate(isReduced() ? 0 : Math.PI / 6);
    });
    tl.at(q, 0.3, () => this.stageEnv.sfx('cheer'));
    allDiverIds().forEach((id, k) => { tl.at(q, 0.2 + (k % 5) * 0.06, () => this.person(id).setAction(k % 3 === 0 ? 'victory' : 'cheer', 0.1)); this.react(q, id, tl.real(0.2 + (k % 5) * 0.06), 'hop'); });
    tl.at(q, 1.2, () => this.person(OPERATOR_ID).setAction('laugh', 0.2));
    [0.6, 1.2, 1.8].forEach((t, i) => tl.at(q, t, () => this.stageEnv.sfx('beacon', { rate: [1, 1.26, 1.5][i] })));
    tl.span(q, 0.5, 2.2, (u) => isl.setBeacons(u));
    tl.at(q, 1.6, () => this.stageEnv.sfx('resolution'));
    // Ending A waits for Next here (the director holds the sequence); Ending B is the pull-back and the Pilot.
    tl.at(q, 2.2, () => this.stageEnv.story?.({ kind: 'hold' }));
    tl.span(q, 0.2, 4, (u) => {
      const spots = isl.terraceSpots();
      const c = spots[0];
      // Ending A close on the group; Ending B a slow rise into a drone orbit round the lighthouse, beam sweeping
      const st = 0.2 + u * 3.8;
      const k = st < 2.2 ? 0.04 * easeInOut((st - 0.2) / 2) : 0.04 + 0.96 * easeInOut((st - 2.2) / 1.8);
      const o = this.orbit(c, 6.4 + 70 * k, 2.2 + 46 * k, Math.atan2(5, 4) + (isReduced() ? 0 : Math.PI * 2 * k), 1.4 + 6 * k);
      this.rig.cut(o.pos, o.look, 46 + 8 * u);
      const P = c.clone().add(V(-220 + 440 * u, 90 + 10 * Math.sin(u * 3), -260));
      this.plane.group.position.copy(P);
      this.plane.group.lookAt(P.clone().add(V(1, 0, 0)));
      this.plane.group.rotateZ(-0.45); // banking across the sunset
      this.plane.update(0.016);
    });
    tl.at(q, 4, () => undefined);
    return q;
  }

  // ------------------------------------------------------------------ S08/S09 chart framing
  surveyView(rect: DOMRect | null, instant: boolean): Seq {
    this.mode = 'mission';
    const q = new Seq('survey');
    if (!rect || !this.chart || !this.route) return q;
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const f = this.rig.orthoFor(this.r, rect, this.chart.mapping, W, H);
    this.targetMark.visible = false;
    this.rig.toChart(f, instant || isReduced() ? 0 : 1.4);
    return q;
  }

  // ------------------------------------------------------------------ S10 aim
  aimSeq(st: Readonly<GameState>): Seq {
    this.mode = 'mission';
    const q = new Seq('aim');
    const edge = st.edgeIndex;
    const g = this.legGeom(edge);
    const f = this.fireStance(edge);
    const op = this.person(OPERATOR_ID);
    const wasOrtho = this.rig.isOrtho;
    q.at(0, () => {
      // The lead rescuer carries the launcher to the firing spot and aligns it with the next post.
      if (op.root.visible && op.root.position.distanceTo(f.feet) < 6) this.walkTo(OPERATOR_ID, f.feet, f.yaw, 0.45, 'aim');
      else this.stand(OPERATOR_ID, f.feet, f.yaw, 'aim');
      op.setLauncher(true);
      this.updateTargetMark(st);
      const pose = this.aimPose(edge);
      if (wasOrtho) this.rig.leaveOrtho();
      this.rig.moveToPose(pose, isReduced() ? 0 : 0.9);
      this.stageEnv.sfx('spoolWind', { gain: 0.5 });
    });
    q.at(isReduced() ? 0.12 : 0.95, () => { this.rig.settle(); op.setAction('aim'); });
    void g;
    return q;
  }

  /**
   * Three-quarter side view of the rescuer firing: the people are drawn side-on, so the camera stands off to the
   * side of the line, a little behind, and looks ahead along it. The rescuer sits in one third of the frame, the line
   * runs across and away to the next anchor, which stays in the picture. Vantages are tried on both sides at a few
   * distances; the first with nothing (rock, palms, rails) between the lens and the rescuer, the line ahead and the
   * next anchor wins.
   */
  private aimPose(edge: number) {
    const g = this.legGeom(edge);
    const f = this.fireStance(edge);
    // look just ahead of the rescuer: they sit about a third in, the line leads the eye across and away. On an
    // upright phone the picture is narrow, so the look point moves back onto the rescuer and the lens widens:
    // the whole of Sagar is always in the frame (game script checklist).
    const asp = this.rig.persp.aspect;
    const lead = 4.5 * THREE.MathUtils.clamp((asp - 0.45) / 0.8, 0.1, 1);
    const look = f.feet.clone().addScaledVector(g.dir, lead).add(V(0, 1.0, 0));
    const hHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(26)) * asp);
    const fov = hHalf >= THREE.MathUtils.degToRad(20) ? 52 : Math.min(74, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(20)) / asp)));
    const ahead = cablePoint(g.A, g.B, g.sag, Math.min(0.5, 14 / g.span));
    const far = g.B.clone().add(V(0, -0.5, 0));
    const tries: [number, number, number][] = [[4.5, 8, 2.6], [6, 10, 3.6], [3, 11.5, 4.4], [8, 12, 6], [2, 14, 7.5]];
    const at = (sgn: number, [back, across, up]: [number, number, number]) =>
      f.feet.clone().addScaledVector(g.dir, -back).addScaledVector(g.side, sgn * across).add(V(0, up, 0));
    // prefer the side the previous leg is not on, so the arrival line doesn't cross the frame
    const prev = this.r.edges[(edge - 1 + this.r.edges.length) % this.r.edges.length];
    const pg = this.legGeom(prev.index);
    const first = pg.dir.dot(g.side) > 0 ? 1 : -1;
    let pos: THREE.Vector3 | null = null;
    for (const t of tries) {
      for (const sgn of [first, -first]) {
        const p = at(sgn, t);
        if (this.clearBody(p, f.feet) && this.clearView(p, ahead) && this.clearView(p, far)) { pos = p; break; }
      }
      if (pos) break;
    }
    pos ??= at(first, tries[tries.length - 1]);
    return { pos, quat: lookQuat(pos, look), fov };
  }

  private ray = new THREE.Raycaster();

  /**
   * True when the whole figure standing at `feet` is in view from `cam`, not just one point: a single chest ray can
   * slip past the edge of a rock that still hides most of the body. Samples knees to head, centre and both sides.
   */
  private clearBody(cam: THREE.Vector3, feet: THREE.Vector3): boolean {
    const across = V().subVectors(feet, cam).setY(0);
    if (across.lengthSq() < 1e-6) return this.clearView(cam, feet.clone().add(V(0, 1.2, 0)));
    across.normalize().cross(V(0, 1, 0)).multiplyScalar(0.3);
    for (const y of [0.5, 1.2, 1.7]) {
      const c = feet.clone().add(V(0, y, 0));
      for (const s of [0, 1, -1]) {
        if (!this.clearView(cam, c.clone().addScaledVector(across, s))) return false;
      }
    }
    return true;
  }

  /** True when nothing of the island scenery stands between two points. */
  private clearView(a: THREE.Vector3, b: THREE.Vector3): boolean {
    if (!this.islands) return true;
    const d = V().subVectors(b, a);
    const len = d.length();
    this.ray.set(a, d.divideScalar(len));
    this.ray.far = Math.max(0, len - 0.5);
    this.ray.camera = this.rig.active; // sprites in the group need a camera to raycast
    // the scenery is baked once into a grid (three alone tests every triangle: seconds for a camera search)
    if (this.rayIndex?.root !== this.islands.group) this.rayIndex = new RayIndex(this.islands.group);
    return this.rayIndex.clear(this.ray, a, this.ray.ray.direction, this.ray.far);
  }
  private rayIndex: RayIndex | null = null;

  /** The first point along `dir` from `from` with open water below it (nothing of the island under it), plus a margin. */
  private openWaterAlong(from: THREE.Vector3, dir: THREE.Vector3, reach = 60): THREE.Vector3 | null {
    for (let d = 2; d <= reach; d += 0.75) {
      const p = from.clone().addScaledVector(dir, d);
      if (this.clearView(V(p.x, from.y + 30, p.z), V(p.x, SEA_LEVEL + 0.5, p.z))) return from.clone().addScaledVector(dir, d + 1.2);
    }
    return null;
  }

  /**
   * The first camera position that is in open air (nothing of the scenery above it) and sees every target; the
   * last candidate, raised high, when none does.
   */
  private openCam(candidates: THREE.Vector3[], targets: THREE.Vector3[]): THREE.Vector3 {
    for (const c of candidates) {
      if (!this.clearView(c.clone().add(V(0, 60, 0)), c)) continue;
      if (targets.every((t) => this.clearView(c, t))) return c;
    }
    return candidates[candidates.length - 1].clone().add(V(0, 14, 0));
  }

  // ------------------------------------------------------------------ S11 rope flight
  flightSeq(st: Readonly<GameState>, shot: ShotPlan, latch: () => void, failed: () => void): Seq {
    const q = new Seq('flight');
    const g = this.legGeom(shot.edgeIndex);
    const op = this.person(OPERATOR_ID);
    const muzzle = V();
    const dur = Math.max(0.25, flightSeconds(g.span) * Math.max(0.25, shot.tipFraction));
    const reduced = isReduced();
    q.at(0, () => {
      op.setAction('fire', 0.06);
      op.muzzleWorld(muzzle);
      this.rig.settle();
      if (shot.outcome === 'empty') this.stageEnv.sfx('emptyTicks');
      else { this.stageEnv.sfx('airRelease'); if (!reduced) this.rig.addShake(0.35); }
    });
    if (shot.outcome === 'empty') {
      q.span(0, 0.5, (u) => op.setSpool(u * 9));
      q.at(0.7, () => failed());
      return q;
    }
    // Reel ticks spaced by line speed.
    const ticks = Math.max(4, Math.round(dur / 0.06));
    for (let i = 1; i < ticks; i++) q.at((dur * i) / ticks, () => this.stageEnv.sfx('reelTick', { gain: 0.6 }));
    const arc = Math.min(6, g.span * 0.04);
    q.span(0, dur, (u) => {
      op.muzzleWorld(muzzle);
      this.ropes.setLive(muzzle, g.A, g.B, u * shot.tipFraction, arc * (1 - u * 0.6));
      op.setSpool(u * 40);
    });
    if (shot.outcome === 'ok') {
      q.at(dur, () => {
        this.stageEnv.sfx('latchClick');
        // Seat the line in the departure anchor; the span is now pinned and taut.
        this.ropes.hideLive();
        this.ropes.pin({ a: g.A, b: g.B, sag: g.sag });
        const mid = cablePoint(g.A, g.B, g.sag, 0.5).add(V(0, 1.2, 0));
        this.label(String(g.e.length), mid, 1.8);
      });
      q.at(dur + 0.25, () => latch());
      return q;
    }
    if (shot.outcome === 'short') {
      const tip = V();
      q.at(dur, () => {
        this.stageEnv.sfx('shortStop');
        tip.copy(this.ropes.hook.position);
      });
      q.span(dur + 0.15, dur + 0.65, (u) => {
        op.muzzleWorld(muzzle);
        this.ropes.setShort(muzzle, tip, u, 0);
      }, easeOut);
      q.at(dur + 0.6, () => {
        const h = this.ropes.hook.position;
        this.splash(h.x, h.z);
        this.stageEnv.sfx('splashRing');
        // Ease back to show the gap.
        const p = this.rig.pose.pos.clone().addScaledVector(g.dir, -7).add(V(0, 4, 0));
        this.rig.moveTo(p, cablePoint(g.A, g.B, g.sag, shot.tipFraction * 0.8), reduced ? 0 : 0.9, 46);
      });
      q.at(dur + 0.7, () => failed());
      return q;
    }
    // too long: the rope reaches Base, then the extra length lets it sink into a deep curve
    q.at(dur, () => { this.stageEnv.sfx('latchClick', { gain: 0.5 }); this.stageEnv.sfx('ropeSlack'); });
    const depth = this.sagDepth(g.A, g.B, shot.excess);
    q.span(dur + 0.05, dur + 0.8, (u) => this.ropes.setSag(g.A, g.B, depth, u), easeOut);
    q.at(dur + 0.3, () => {
      const mid = g.A.clone().lerp(g.B, 0.5);
      const low = mid.clone().add(V(0, -depth * 0.6, 0));
      // side-on to the whole span, a little above the posts: the deep curve reads against the sea
      const top = Math.max(g.A.y, g.B.y);
      const cands = [0.5, 0.65, 0.85].flatMap((d) => [1, -1].map((k) => mid.clone().setY(top + 2 + g.span * 0.06).addScaledVector(g.side, g.span * d * k)));
      this.rig.moveTo(this.openCam(cands, [low.clone().add(V(0, 0.5, 0))]), mid.clone().setY((low.y + top) / 2 - 1), reduced ? 0 : 0.8, 50);
    });
    q.at(dur + 0.9, () => failed());
    void st;
    return q;
  }

  // ------------------------------------------------------------------ S12 rope slide
  slideSeq(st: Readonly<GameState>, shot: ShotPlan, riders: string[], joiner: string | null): Seq {
    const q = new Seq('slide');
    const g = this.legGeom(shot.edgeIndex);
    const plan: RidePlan = planRide(g.span, riders, joiner);
    const pre = 0.45;
    const reduced = isReduced();
    const arrival = landingSpots(this.r, g.e.to);
    const clipFeet = this.clipFeet(shot.edgeIndex);
    const arriveFeet = this.arriveFeet(shot.edgeIndex);
    const lead = plan.riders[0];
    const final = shot.final;
    // The waiting diver keeps the far spot clear of the landing.
    const joinerSpot = arrival[5];
    if (joiner) this.walkTo(joiner, joinerSpot, g.yaw + Math.PI, 0.3, 'waveBig');
    this.targetMark.visible = false;

    const axleAt = (slot: RidePlan['riders'][number], t: number) => {
      const d = riderDistance(plan, slot, t) / plan.span;
      return cablePoint(g.A, g.B, g.sag, g.u0 + (g.u1 - g.u0) * d);
    };

    plan.riders.forEach((slot, k) => {
      const id = slot.id;
      const p = this.person(id);
      // Walk to the clip point just before your turn (the next rider waits on the platform).
      q.at(Math.max(0, pre + slot.clip - 0.5), () => this.walkTo(id, clipFeet, g.yaw, Math.min(0.5, pre + slot.clip), 'idle'));
      q.at(pre + slot.clip, () => {
        this.stand(id, clipFeet, g.yaw, 'clip');
        p.setClipped(true);
        if (id === OPERATOR_ID) p.setLauncher(false);
        this.stageEnv.sfx('harnessClick', { gain: k === 0 ? 1 : 0.5 });
      });
      q.at(pre + slot.depart, () => {
        this.riding.add(id);
        p.setAction('hang', 0.12);
        this.swing.set(id, { a: 0, v: 0, lastS: 0, lastV: 0 });
      });
      q.span(pre + slot.depart, pre + slot.arrive, (_u, dt) => {
        const t = q.t - pre;
        const axle = axleAt(slot, t);
        const s = riderDistance(plan, slot, t);
        const sw = this.swing.get(id) as Swing;
        // Damped swing driven by acceleration: back at launch, forward when braking.
        if (dt > 0) {
          const v = (s - sw.lastS) / dt;
          const a = (v - sw.lastV) / dt;
          sw.lastS = s; sw.lastV = v;
          const target = THREE.MathUtils.clamp(Math.atan2(a, 9.81), -0.35, 0.35);
          sw.v += (-(sw.a - target) * 30 - sw.v * 5.5) * dt;
          sw.a += sw.v * dt;
        }
        const tangent = cableTangent(g.A, g.B, g.sag, 0.5);
        p.hangFrom(axle, g.yaw, reduced ? 0 : sw.a);
        p.setWheelSpin(s / p.wheelRadius);
        const frac = s / plan.span;
        if (frac > 0.8 && p.action === 'hang') { p.setAction('brake', 0.2); if (k === 0 || k === plan.riders.length - 1) this.stageEnv.sfx('brake', { gain: 0.6 }); }
        if (k === 0 || id === this.camRider) {
          const speedMs = Math.abs(sw.lastV);
          this.stageEnv.loop('pulley', true, { gain: Math.min(1, speedMs / 8), rate: Math.min(1.5, speedMs / 10) });
        }
        void tangent;
      });
      q.at(pre + slot.arrive, () => {
        this.riding.delete(id);
        this.stand(id, arriveFeet, g.yaw, 'land');
        p.setClipped(true);
        this.stageEnv.sfx('boot', { gain: k === 0 ? 1 : 0.6 });
        if (k === plan.riders.length - 1) this.stageEnv.loop('pulley', false);
      });
      q.at(pre + slot.unclipped, () => {
        p.setClipped(false);
        p.setAction('stepOff', 0.1);
      });
      // Clear the landing into a marked standing spot.
      q.at(pre + slot.unclipped + 0.05, () => this.walkTo(id, arrival[Math.min(k, 4)], g.yaw, CLEAR_S, final ? 'cheer' : 'idle'));
    });

    // Camera: three-quarter behind the lead rider, wider to reveal followers, a side-on look on long spans, then a
    // steady receiving view as boots touch. The camera never crosses the line of travel.
    this.camRider = lead.id;
    // Pick the side and height that keep the riders in clear view along the whole span (no rock, palms or rails
    // between the lens and the rider at any sampled point), then follow on that side only.
    const followers = plan.riders.length > 1;
    let sgn = 1, lift = 0;
    {
      let best = -1;
      for (const [sg, lf] of [[1, 0], [-1, 0], [1, 2.5], [-1, 2.5], [1, 5], [-1, 5]] as [number, number][]) {
        let score = 0;
        for (const fr of [0.03, 0.2, 0.4, 0.6, 0.8, 0.95]) {
          const axle = cablePoint(g.A, g.B, g.sag, g.u0 + (g.u1 - g.u0) * fr);
          const wide = followers ? THREE.MathUtils.smoothstep(fr, 0.4, 0.75) : 0;
          const cam = axle.clone().addScaledVector(g.dir, -(6.5 + 6 * wide)).addScaledVector(g.side, sg * (4 + 3.5 * wide)).add(V(0, 1 + lf + 2.2 * wide, 0));
          if (this.clearView(cam, axle.clone().add(V(0, -1.2, 0)))) score++;
        }
        if (score > best) { best = score; sgn = sg; lift = lf; }
        if (score === 6) break;
      }
    }
    const behind = (axle: THREE.Vector3, wide: number) => {
      const pos = axle.clone().addScaledVector(g.dir, -(6.5 + 6 * wide)).addScaledVector(g.side, sgn * (4 + 3.5 * wide)).add(V(0, 1 + lift + 2.2 * wide, 0));
      const look = axle.clone().addScaledVector(g.dir, 9).add(V(0, -1.6, 0));
      return { pos, quat: lookQuat(pos, look), fov: 46 + 4 * wide };
    };
    const startPose = behind(cablePoint(g.A, g.B, g.sag, g.u0), 0);
    q.at(0, () => this.rig.moveToPose(startPose, reduced ? 0 : 0.6));
    const sideOn = g.span > 120 && !reduced;
    const receiveAt = pre + lead.arrive - 0.35;
    q.at(pre + lead.depart, () => {
      this.rig.setFollow(() => {
        const t = q.t - pre;
        const axle = axleAt(lead, t);
        const frac = riderDistance(plan, lead, t) / plan.span;
        const wide = followers ? THREE.MathUtils.smoothstep(frac, 0.4, 0.75) : 0;
        return behind(axle, wide);
      }, reduced ? 50 : 4.5);
    });
    if (sideOn) {
      const t0 = pre + lead.depart + plan.rideTime * 0.32, t1 = pre + lead.depart + plan.rideTime * 0.55;
      q.at(t0, () => {
        const mid = cablePoint(g.A, g.B, g.sag, 0.5);
        const pos = mid.clone().addScaledVector(g.side, sgn * g.span * 0.62).add(V(0, 6, 0));
        this.rig.moveTo(pos, mid.clone().add(V(0, -2, 0)), 1.1, 44);
      });
      q.at(t1, () => {
        this.rig.setFollow(() => {
          const axle = axleAt(lead, q.t - pre);
          return behind(axle, followers ? 0.8 : 0);
        }, 3.5);
      });
    }
    q.at(receiveAt, () => {
      // a steady view on the arrival ledge, from whichever side is clear
      const B = g.B;
      const look = B.clone().addScaledVector(g.dir, -10).setY(DECK_H + 1.2);
      let pos = B.clone().addScaledVector(g.dir, 2.5).addScaledVector(g.side, sgn * 4.2).setY(DECK_H + 2.1);
      for (const [fw, sd, up] of [[2.5, 4.2, 2.1], [2.5, -4.2, 2.1], [4, 6, 3.5], [4, -6, 3.5], [6, 3, 5], [6, -3, 5]] as [number, number, number][]) {
        const c = B.clone().addScaledVector(g.dir, fw).addScaledVector(g.side, sgn * sd).setY(DECK_H + up);
        if (this.clearView(c, B.clone().setY(DECK_H + 1)) && this.clearView(c, look)) { pos = c; break; }
      }
      this.rig.moveTo(pos, look, reduced ? 0 : 0.8, 50);
    });
    if (joiner && plan.joinAt !== null) {
      q.at(pre + plan.joinAt, () => {
        // The waiting diver greets the team and clips in.
        const opP = this.person(OPERATOR_ID).root.position;
        this.walkTo(joiner, opP.clone().addScaledVector(g.side, 1.1), yawOf(V().subVectors(opP, joinerSpot).setY(0)), 0.4, 'greet');
        this.person(OPERATOR_ID).setAction('greet', 0.15);
        this.stageEnv.say({ speaker: SAGAR, key: rescuedKey(joiner) });
        this.burst('★', this.headOf(joiner), 'good', 1.3);
      });
      this.react(q, joiner, pre + plan.joinAt + 0.05, 'hop');
      q.at(pre + plan.total, () => {
        this.person(joiner).setAction('idle', 0.3);
        this.person(OPERATOR_ID).setAction('idle', 0.3);
      });
    }
    q.at(pre + plan.total + 0.05, () => {
      this.rig.setFollow(null);
      this.stageEnv.loop('pulley', false);
    });
    void st;
    return q;
  }

  private camRider = OPERATOR_ID;

  // ------------------------------------------------------------------ S14 and S13
  /**
   * Cartoon squash and stretch on a person (transform only, a pure function of sequence time): 'oops' is a startled
   * squash then stretch with a wobble, 'hop' a little jump, 'slump' a sag. Ends exactly at rest.
   */
  private react(q: Seq, id: string, t0: number, kind: 'oops' | 'hop' | 'slump'): void {
    if (isReduced()) return;
    const p = this.person(id);
    const base = { y: 0, set: false };
    const dur = kind === 'slump' ? 1.1 : 0.9;
    q.span(t0, t0 + dur, (u) => {
      const t = u * dur;
      if (!base.set) { base.y = p.root.position.y; base.set = true; }
      let sy = 1, sx = 1, hop = 0;
      if (kind === 'oops') {
        if (t < 0.12) { const k = t / 0.12; sy = 1 - 0.22 * k; sx = 1 + 0.16 * k; }
        else { const k = t - 0.12; const w = Math.exp(-k * 5) * Math.cos(k * 18); sy = 1 + 0.2 * w; sx = 1 - 0.12 * w; hop = Math.max(0, Math.sin(Math.min(1, k / 0.35) * Math.PI)) * 0.35; }
      } else if (kind === 'hop') {
        const k = (t % 0.45) / 0.45;
        hop = Math.sin(k * Math.PI) * 0.45 * (t < 0.9 ? 1 : 0);
        sy = 1 + 0.12 * Math.sin(k * Math.PI * 2); sx = 2 - sy;
      } else {
        const k = Math.min(1, t / 0.4);
        sy = 1 - 0.1 * Math.sin(k * Math.PI / 2) * (u < 1 ? 1 : 0); sx = 1 + 0.06 * (1 - sy) / 0.1 * (u < 1 ? 1 : 0);
      }
      if (u >= 1) { sy = 1; sx = 1; hop = 0; }
      p.root.scale.set(sx, sy, sx);
      p.root.position.y = base.y + hop;
    });
  }

  /** Above a person's head, for bursts. */
  private headOf(id: string): THREE.Vector3 {
    return this.person(id).root.position.clone().add(V(0, 2.3, 0));
  }

  /** How deep a too-long rope hangs: deeper for more extra rope, never into the sea. */
  private sagDepth(A: THREE.Vector3, B: THREE.Vector3, excessKm: number): number {
    const lowest = Math.min(A.y, B.y);
    // a too-long rope hangs right down to just above the water: the extra length is plain to see
    return Math.max(3.5, lowest - SEA_LEVEL - 0.9 - Math.max(0, 6 - excessKm) * 0.25);
  }

  /**
   * The fall (game script p. 4-5). Too short or an empty reel: the loose rope pulls Sagar off the edge (whoosh)
   * and he splashes into the sea. Too long: he clips onto the sagging rope, slides to its lowest point (zip) and
   * drops off (slide whistle, splash). Either way he then floats in his life jacket. Everyone else stays put.
   */
  shotFailSeq(st: Readonly<GameState>, shot: ShotPlan): Seq {
    const q = new Seq('shotFail');
    const g = this.legGeom(shot.edgeIndex);
    const op = this.person(OPERATOR_ID);
    const reduced = isReduced();
    const sea = SEA_LEVEL;
    const start = this.fireStance(shot.edgeIndex).feet;
    let drop = V();
    let t1 = 0;
    if (shot.outcome === 'slack') {
      const depth = this.sagDepth(g.A, g.B, shot.excess);
      // he slides down the curve until his boots are just above the water, then lets go
      let low = 0.5;
      for (let u = g.u0; Math.abs(u - 0.5) > 0.005; u += Math.sign(0.5 - g.u0) * 0.01) {
        if (sagPoint(g.A, g.B, depth, u).y - HANG_H < sea + 0.5) { low = u; break; }
      }
      q.at(0.6, () => {
        this.stand(OPERATOR_ID, this.clipFeet(shot.edgeIndex), g.yaw, 'clip');
        op.setClipped(true);
        op.setLauncher(false);
        this.stageEnv.sfx('harnessClick');
      });
      q.at(0.9, () => { op.setAction('hang', 0.1); this.stageEnv.sfx('zip', { gain: 0.8 }); });
      q.span(0.9, 2.0, (u) => {
        const e = u * u; // gathers speed down the curve
        const axle = sagPoint(g.A, g.B, depth, g.u0 + (low - g.u0) * e);
        op.hangFrom(axle, g.yaw, reduced ? 0 : 0.25 * Math.sin(u * 8) * u, -0.4 * (1 - u));
        op.setWheelSpin(e * g.span * 0.5 / op.wheelRadius);
        this.stageEnv.loop('pulley', true, { gain: 0.8 * Math.sin(Math.PI * u), rate: 0.4 + u });
      });
      drop = sagPoint(g.A, g.B, depth, low).add(V(0, -HANG_H, 0));
      q.at(2.0, () => {
        this.stageEnv.loop('pulley', false);
        op.setClipped(false);
        op.setAction('surprised', 0.05);
        this.stageEnv.sfx('slideWhistle');
      });
      t1 = 2.0;
    } else {
      // the rope is gone: it tugs him along to the cliff edge and off it, into open water (never into the ground)
      const edge = this.openWaterAlong(start, g.dir) ?? start.clone().addScaledVector(g.dir, 4);
      drop = V(edge.x, start.y, edge.z);
      const tug = Math.min(1.1, 0.15 + start.distanceTo(drop) * 0.06);
      q.at(0.55, () => { op.setAction('oops', 0.05); this.stageEnv.sfx('whoosh'); this.burst('!', this.headOf(OPERATOR_ID)); });
      q.span(0.6, 0.6 + tug, (u) => op.standAt(start.clone().lerp(drop, u * u), g.yaw));
      q.at(0.6 + tug, () => { op.setAction('surprised', 0.05); op.setLauncher(false); });
      t1 = 0.6 + tug;
      // a side-on view of the edge and the water below
      q.at(0.05, () => {
        // from the open sea side if the island is in the way: never from inside a cliff
        const look = start.clone().addScaledVector(g.dir, 2.5).setY((start.y + sea) / 2);
        const wet = V(drop.x + g.dir.x * 0.8, sea + 0.3, drop.z + g.dir.z * 0.8);
        look.copy(start).lerp(drop, 0.6).setY((start.y + sea) / 2);
        const cands: THREE.Vector3[] = [];
        for (const h of [2.5, 6, 11]) {
          for (const sd of [1, -1]) cands.push(start.clone().addScaledVector(g.side, 11 * sd).addScaledVector(g.dir, 1.5).add(V(0, h, 0)));
          cands.push(start.clone().addScaledVector(g.dir, 13).addScaledVector(g.side, 6).add(V(0, h, 0)));
          cands.push(start.clone().addScaledVector(g.dir, 13).addScaledVector(g.side, -6).add(V(0, h, 0)));
        }
        const cam = this.openCam(cands, [start.clone().add(V(0, 1.2, 0)), wet]);
        this.rig.moveTo(cam, look, reduced ? 0 : 0.6, 50);
      });
    }
    // the fall: up a touch, then down into the sea
    const fallDur = 0.75;
    const water = V(drop.x + g.dir.x * 0.8, sea - 1.0, drop.z + g.dir.z * 0.8);
    q.span(t1, t1 + fallDur, (u) => {
      const p = drop.clone().lerp(water, u);
      p.y = drop.y + (water.y - drop.y) * u * u + (shot.outcome === 'slack' ? 0 : 1.2 * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u));
      op.standAt(p, g.yaw);
    });
    q.at(t1 + fallDur, () => {
      this.splash(water.x, water.z);
      this.splash(water.x + 0.6, water.z - 0.4);
      this.stageEnv.sfx('splash');
      if (!reduced) this.rig.addShake(0.15);
      op.setAction('nervous', 0.2);
      this.react(q, OPERATOR_ID, q.t, 'oops');
    });
    // floating in his life jacket, bobbing
    q.span(t1 + fallDur, t1 + fallDur + 1.3, (u) => {
      const bob = reduced ? 0 : 0.12 * Math.sin(u * 9);
      op.standAt(V(water.x, sea - 1.05 + bob, water.z), g.yaw + Math.PI * 0.5 * Math.min(1, u * 2));
    });
    // the team waiting further on looks worried
    const to = this.r.posts[g.e.to];
    const waiting = to.kind === 'diver' && to.name && !st.collectedIds.includes(to.name) ? to.name : null;
    if (waiting) q.at(0.4, () => this.person(waiting).setAction('frantic', 0.12));
    st.collectedIds.forEach((id, k) => q.at(t1 + 0.3 + k * 0.08, () => this.person(id).setAction(k % 2 ? 'nervous' : 'surprised', 0.15)));
    q.at(t1 + fallDur + 1.3, () => undefined);
    return q;
  }

  /**
   * The boat scene, about 4 s (tap to skip): the rescue boat arrives and sounds its horn; Sagar climbs in, dripping
   * ("Phew! Thank you! Let's fix that rope."); the boat carries him to Base. The divers go back to their islands.
   */
  boatSeq(st: Readonly<GameState>, shot: ShotPlan): Seq {
    const q = new Seq('boat');
    const op = this.person(OPERATOR_ID);
    const reduced = isReduced();
    const sea = SEA_LEVEL;
    const swimmer = op.root.position.clone().setY(sea);
    const { c, size } = this.atoll();
    // open water lies the way he fell: off the cliff along the rope for a short rope, away from the middle otherwise
    const away = shot.outcome === 'slack' ? V(swimmer.x - c.x, 0, swimmer.z - c.z) : this.legGeom(shot.edgeIndex).dir.clone().setY(0);
    if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
    away.normalize();
    const across = V(-away.z, 0, away.x);
    const from = swimmer.clone().addScaledVector(away, 30).addScaledVector(across, -22);
    const stop = swimmer.clone().addScaledVector(away, 2.6); // on his seaward side, never into the cliff
    const base = ringWorld(this.r, 0);
    const baseOut = outwardWorld(this.r, 0);
    // just off Base's shore, in open water: on the side facing him if that is water, else the nearest open side
    const toHim = V(swimmer.x - base.x, 0, swimmer.z - base.z).normalize();
    const flat = baseOut.clone().setY(0).normalize();
    const tries = [toHim, flat, toHim.clone().lerp(flat, 0.5).normalize(), V(-toHim.z, 0, toHim.x), V(toHim.z, 0, -toHim.x), flat.clone().negate()];
    let home = V(base.x, sea, base.z).addScaledVector(flat, Math.max(14, size * 0.12));
    for (const d of tries) {
      const w = this.openWaterAlong(base, d, 90);
      if (w) { home = w.addScaledVector(d, 4).setY(sea); break; }
    }
    const deck = V();
    // the approach camera sits out at sea on whichever side sees both Sagar and the boat's stop
    let sideK = 1, lift = 6.5;
    {
      const seen = [swimmer.clone().add(V(0, 1.3, 0)), stop.clone().add(V(0, 1.6, 0))];
      const cands: [number, number][] = [[1, 6.5], [-1, 6.5], [1, 12], [-1, 12], [1, 20]];
      const pick = cands.find(([k, h]) => {
        const c = swimmer.clone().addScaledVector(away, 16).addScaledVector(across, 9 * k).add(V(0, h, 0));
        return this.clearView(c.clone().add(V(0, 60, 0)), c) && seen.every((t) => this.clearView(c, t));
      }) ?? [1, 24];
      [sideK, lift] = pick;
    }
    const camAt = (target: THREE.Vector3, u: number) => target.clone().addScaledVector(away, 16 - 3 * u).addScaledVector(across, 9 * sideK).add(V(0, lift, 0));
    // the ride to Base curves around the outside of the islands: pushed out further until no point of it is over land
    const midRide = stop.clone().lerp(home, 0.5);
    const outMid = V(midRide.x - c.x, 0, midRide.z - c.z);
    if (outMid.lengthSq() < 1e-4) outMid.copy(away);
    outMid.normalize();
    const overWater = (p: THREE.Vector3) => this.clearView(V(p.x, 40, p.z), V(p.x, sea + 0.6, p.z));
    let ctrl = midRide.clone(), best = -1;
    for (const push of [0, 0.08, 0.18, 0.35, 0.6]) {
      const c0 = midRide.clone().addScaledVector(outMid, size * push);
      const wet = [0.25, 0.4, 0.55, 0.7, 0.85].filter((u) => overWater(bez(stop, c0, home, u))).length;
      if (wet > best) { best = wet; ctrl = c0; }
      if (wet === 5) break;
    }
    const ridePos = (u: number) => bez(stop, ctrl, home, u);
    const rideDir = (u: number) => V().subVectors(ridePos(Math.min(1, u + 0.02)), ridePos(Math.max(0, u - 0.02))).setY(0).normalize();
    // the ride camera follows behind the boat, raised wherever an island would block it
    const rideCam = (u: number, h: number, k: number) => {
      const p = ridePos(u), d = rideDir(u);
      return p.clone().addScaledVector(d, -5).addScaledVector(V(-d.z, 0, d.x), 13 * k).add(V(0, h, 0));
    };
    let rideH = 5, rideK = 1;
    {
      const ok = (h: number, k: number) => [0.1, 0.4, 0.7, 1].every((u) => { const cam = rideCam(u, h, k); return this.clearView(cam.clone().add(V(0, 60, 0)), cam) && this.clearView(cam, ridePos(u).add(V(0, 1.6, 0))); });
      const pick = ([[5, 1], [5, -1], [10, 1], [10, -1], [18, 1]] as [number, number][]).find(([h, k]) => ok(h, k)) ?? [26, 1];
      [rideH, rideK] = pick;
    }
    q.at(0, () => {
      this.boat.group.visible = true;
      this.boat.place(from, yawOf(V().subVectors(stop, from)), 9);
      this.stageEnv.loop('boat', true, { gain: 0.6, rate: 1.1 });
      this.rig.cut(camAt(swimmer, 0), swimmer.clone().add(V(0, 0.4, 0)), 50);
    });
    q.at(0.25, () => this.stageEnv.sfx('boatHorn'));
    q.span(0, 1.4, (u) => {
      const e = easeOut(u);
      const p = from.clone().lerp(stop, e);
      this.boat.place(p, yawOf(V().subVectors(stop, from)), 9 * (1 - e) + 0.3);
      if (!reduced) this.rig.cut(camAt(swimmer, u), swimmer.clone().lerp(p, 0.35).add(V(0, 0.4, 0)), 50);
      this.stageEnv.loop('boat', true, { gain: 0.6, rate: 1.1 - 0.4 * e });
    });
    // he climbs in, dripping
    q.at(1.45, () => {
      this.boat.deckWorld(deck);
      this.stand(OPERATOR_ID, deck, yawOf(V().subVectors(base, deck).setY(0)), 'idle');
      this.splash(deck.x, deck.z);
      this.stageEnv.sfx('splashRing', { gain: 0.6 });
      this.stageEnv.say({ speaker: SAGAR, key: 'phew' });
    });
    q.at(1.7, () => op.setAction('thumbsUp', 0.15));
    // to Base
    q.span(2.3, 4.0, (u) => {
      const e = easeInOut(u);
      const p = ridePos(e);
      const yaw = yawOf(rideDir(e));
      this.boat.place(p, yaw, 2 + 8 * Math.sin(Math.PI * u));
      this.boat.deckWorld(deck);
      op.standAt(deck, yaw);
      const look = p.clone().add(V(0, 1, 0));
      if (!reduced || u > 0.98) this.rig.cut(rideCam(e, rideH, rideK), look, 50);
      this.stageEnv.loop('boat', true, { gain: 0.7, rate: 0.9 + 0.5 * Math.sin(Math.PI * u) });
    });
    q.at(4.05, () => {
      // back at Base: the divers return to their islands for the new try
      this.stageEnv.loop('boat', false);
      this.boat.group.visible = false;
      this.ropes.clear();
      this.placeAll({ ...st, edgeIndex: 0, collectedIds: [], phase: 'plan' } as GameState);
    });
    return q;
  }

  // ------------------------------------------------------------------ S16 safe return
  successSeq(st: Readonly<GameState>): Seq {
    const q = new Seq('success');
    const r = this.r;
    const B = ringWorld(r, 0);
    const reduced = isReduced();
    const spans = r.edges.map((e) => {
      const a = ringWorld(r, e.from), b = ringWorld(r, e.to);
      return { a, b, sag: spanSag(a.distanceTo(b)) };
    });
    const startPos = this.rig.pose.pos.clone();
    const bb = r.bounds;
    const size = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) * METRES_PER_UNIT;
    const endPos = B.clone().multiplyScalar(0.4).add(V(0, size * 0.95, size * 0.75));
    q.at(0, () => this.stageEnv.loop('pulley', false));
    // Everyone home: the team celebrates on the terrace, each in their own way, a beat apart.
    const party: ActionName[] = ['victory', 'laugh', 'thumbsUp', 'victory', 'cheer'];
    [OPERATOR_ID, ...st.collectedIds].forEach((id, k) => {
      q.at(0.1 + k * 0.12, () => this.person(id).setAction(id === OPERATOR_ID ? 'victory' : party[k % party.length], 0.1));
      this.react(q, id, 0.1 + k * 0.12, 'hop');
    });
    // Crane up from Base into a slow half orbit round the atoll while a gold line traces the completed loop and
    // the empty islands sink at sunset; the orbit ends where the chart view takes over.
    const { c } = this.atoll();
    const a1 = Math.atan2(endPos.z - c.z, endPos.x - c.x);
    const R = Math.hypot(endPos.x - c.x, endPos.z - c.z), H = endPos.y;
    const dur = reduced ? 0.01 : 6;
    q.span(0, dur, (u) => {
      const o = this.orbit(c, R, H, a1 - Math.PI * (1 - easeInOut(u)));
      const up = easeInOut(Math.min(1, u / 0.25));
      this.rig.cut(startPos.clone().lerp(o.pos, up), B.clone().lerp(o.look, up), 50);
      this.dayOverride = 1 + 0.3 * Math.min(1, u * 3);
      this.floodOverride = r.pickups.map(() => 0.7 + 0.35 * Math.min(1, u * 3));
    });
    q.span(0, reduced ? 0.01 : 3, (u) => {
      const k = u * spans.length;
      spans.forEach((s, i) => this.ropes.goldSpan(i, s, THREE.MathUtils.clamp(k - i, 0, 1)));
    });
    q.at(dur + 0.2, () => undefined);
    return q;
  }

  // ------------------------------------------------------------------ resets
  resetAttempt(st: Readonly<GameState>): void {
    if (!this.route) return;
    this.mode = 'mission';
    this.clearLabels();
    this.ropes.clear();
    this.ropes.hideGold();
    this.dayOverride = null;
    this.floodOverride = null;
    this.planeFly = null;
    this.plane.group.visible = false;
    this.islands?.setGateShut(0);
    this.islands?.setBeacons(0);
    this.env.setCloudLayer(false);
    this.env.setClearAir(false);
    this.finaleCrowd = false;
    this.gloomOverride = null;
    this.weatherOverride = null;
    this.boat.group.visible = false;
    this.stageEnv.loop('boat', false);
    for (const id of this.flares.keys()) this.flare(id, false);
    this.placeAll({ ...st, edgeIndex: 0, collectedIds: [], phase: st.phase } as GameState);
  }

  /** A ripple ring on the sea plus a spray puff (the puff only where the preset has particles). */
  private splash(x: number, z: number): void {
    this.sea.addRing(x, z);
    if (this.protoOn && !isReduced()) this.fx?.splash(x, z, this.sea.level);
  }

  // ------------------------------------------------------------------ context loss
  private onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    this.onContext?.(true);
  };

  private onRestored = () => {
    this.lost = false;
    this.resize();
    this.onContext?.(false);
  };

  debugLoseContext(): void {
    this.renderer.forceContextLoss();
    setTimeout(() => this.renderer.forceContextRestore(), 800);
  }

  dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.clearLabels();
    for (const p of this.people.values()) p.dispose();
    this.kit?.dispose();
    this.plane?.dispose();
    this.islands?.dispose();
    this.sea?.dispose();
    this.env?.dispose();
    this.ropes.dispose();
    this.post?.dispose();
    this.fx?.dispose();
    this.weather?.dispose();
    this.boat?.dispose();
    for (const fl of this.flares.values()) { fl.core.material.dispose(); fl.glow.material.dispose(); }
    this.flareTex?.dispose();
    this.renderer.dispose();
    void this.finaleCrowd;
  }
}

/** A soft round glow (white centre, fading edge) for flares. */
function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
