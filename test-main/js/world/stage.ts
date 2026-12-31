// The contract between the director and a view of the world. The 3D world and the low-power map view both
// implement it, so every rule (timing, order, tokens) lives in one place: the director and the controller.

import type { GameState } from '../game/controller';
import type { Route } from '../game/route';
import type { ShotPlan } from '../game/rope';
import type { Seq } from '../game/sequence';
import type { Teaching } from '../game/teaching';
import type { Line } from '../ui/captions';
import type { StoryEvent } from '../game/script';

export interface StageEnv {
  /** Queue a captioned line. */
  say(line: Line): void;
  /** Play a sound cue. */
  sfx(name: string, opts?: { pan?: number; gain?: number; rate?: number }): void;
  /** Continuous sound, keyed: start, update and stop. */
  loop(name: string, on: boolean, opts?: { gain?: number; rate?: number; pan?: number }): void;
  /** Story overlays (team panel, jump count, safe count, the three paths): drawn by the director. */
  story?(ev: StoryEvent): void;
}

/**
 * The still pictures the map view shows (rendered from the 3D game; assets/images/story/<name>.jpg): the home
 * scene, the seven story shots, and the boat that picks Sagar up after a fall.
 */
export type Still = 'home' | 'shot1' | 'shot2' | 'shot3' | 'shot4' | 'shot5' | 'shot6' | 'shot7' | 'boat' | 'finale';

/** The script's winter weather: a sunny morning (Palm Ridge), a rain shower (Kite Point), late sun and snow (Twin Steps). */
export type Weather = 'clear' | 'rain' | 'snow';

/** How the sky and sea look this frame. There is no tide and no timer: nothing here depends on thinking time. */
export interface TideView {
  /** 0..1 per pickup island (index = pickup order); always 0 (no rising water). */
  flood: number[];
  /** 0..1 daylight towards evening, fixed per mission. */
  day: number;
  weather: Weather;
  collected: readonly string[];
  lost: readonly string[];
}

/** The light and weather each mission plays in (index = mission). */
export const MISSION_SKY: { day: number; weather: Weather }[] = [
  { day: 0.12, weather: 'clear' },
  { day: 0.45, weather: 'rain' },
  { day: 0.92, weather: 'snow' },
];

export interface Stage {
  readonly kind: '3d' | 'map';
  setMission(route: Route, teaching: Teaching, index: number): void;
  /** Called every frame with real seconds (0 while paused). */
  update(dt: number, st: Readonly<GameState>, tide: TideView): void;
  resize(): void;

  titleView(): void;
  /**
   * Map view only: a still picture behind the interface (the home scene, a story shot, the boat), or none.
   * The 3D view draws the real scene instead and does not implement it.
   */
  backdrop?(still: Still | null): void;
  /** One opening-story beat (S01-S11, js/game/script.ts STORY), self-contained so Back and Replay are coherent. */
  storyBeat(i: number): Seq;
  /** Leave the story (Skip or its end): clear its props. */
  storyEnd(): void;
  /** Meet the team: the camera visits each diver (flare, "Help!", name tag), then rises to the map. */
  briefSeq(): Seq;
  transitionSeq(index: number, replay?: boolean): Seq;
  finaleSeq(): Seq;
  /** Frame the chart: orthographic, north up, matching the chart's screen rectangle. */
  surveyView(rect: DOMRect | null, instant: boolean): Seq;
  /** Ease to the aim for the next leg; the sequence ends when Fire may be enabled. */
  aimSeq(st: Readonly<GameState>): Seq;
  /** Rope flight; calls latch() at the catch or failed() at the end of a failed shot. */
  flightSeq(st: Readonly<GameState>, shot: ShotPlan, latch: () => void, failed: () => void): Seq;
  /** One leg on the slider; joiner clips in at the end. */
  slideSeq(st: Readonly<GameState>, shot: ShotPlan, riders: string[], joiner: string | null): Seq;
  /** The fall: too short (no rope left, whoosh, splash) or too long (deep sag, zip, slide whistle, splash); he floats. */
  shotFailSeq(st: Readonly<GameState>, shot: ShotPlan): Seq;
  /** About 4 s, tap to skip: the boat's horn, Sagar climbs in ("Phew!"), the boat carries him to Base. */
  boatSeq(st: Readonly<GameState>, shot: ShotPlan): Seq;
  successSeq(st: Readonly<GameState>): Seq;
  /** Reset people, anchors, ropes and tide to the mission's ready state. */
  resetAttempt(st: Readonly<GameState>): void;
  dispose(): void;
}
