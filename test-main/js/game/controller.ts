// The one finite-state controller. Inputs dispatch events; views render state. Every asynchronous completion carries
// the transition token it was started with, and a stale token is ignored. Nothing here reads animation frames or text.
//
// The flow follows the game script (Last Light Rescue complete game script, pp. 2-9):
//   title -> intro (seven-shot story; Skip lands on How to play) -> howto (rope rule + four steps, every new game)
//   -> brief (meet the team, the map, the clue) -> plan (question, keypad, Load Rope)
//   -> target -> flight -> slide ... (one FIRE per side) -> success (sum, perimeter, stars)
//   -> transition (the Pilot on the radio) -> brief ... -> finale -> recap.
// A short or sagging rope plays shotFail (fall, splash, boat), then retry (the hint on the map, Try Again).
// There is no timer anywhere: thinking time never changes the map, the input, the stars or the difficulty.

import { GameClock, type Now } from './clock';
import { planShot, type ShotPlan } from './rope';
import type { Route } from './route';
import { recordBest, starsFor } from './scoring';
import { type Progress, type SaveFile, type Settings, type Store, DEFAULT_SETTINGS, SAVE_VERSION, emptyProgress, parseSave } from './save';
import { type Diagnosis, type Teaching, diagnose, helpLevel } from './teaching';

export type Phase =
  | 'boot' | 'title' | 'intro' | 'howto' | 'brief' | 'plan' | 'target' | 'flight' | 'slide'
  | 'shotFail' | 'retry' | 'success' | 'transition' | 'finale' | 'recap';

export type FailKind = 'short' | 'empty' | 'slack';

export interface Failure {
  kind: FailKind;
  /** The shot that failed. */
  shot: ShotPlan | null;
  /** The script's message for the number that was loaded. */
  diagnosis: Diagnosis;
  /** Help level after this miss: 1 the hint on the island picture, 2 it also stays above the question. */
  level: 0 | 1 | 2;
  /** The number that was loaded (kept privately to choose the hint; never shown as an error amount). */
  entry: number;
}

export interface GameState {
  missionIndex: number;
  missionId: string;
  attemptId: number;
  phase: Phase;
  edgeIndex: number;
  entered: string;
  loaded: number;
  remaining: number;
  collectedIds: string[];
  /** Failed tries in this mission (it sets the stars and the help level). */
  misses: number;
  revealedEdges: number[];
  speed: 1 | 2;
  /** 2x appears after the first real rescue of a run and stays until the player turns it off. */
  speedUnlocked: boolean;
  settings: Settings;
  // ---- supporting fields
  token: number;
  shot: ShotPlan | null;
  failure: Failure | null;
  paused: boolean;
  mode: 'campaign' | 'replay';
  progress: Progress;
  /** Diver who joined on the latest completed leg. */
  joined: string | null;
  /** Stars earned on the latest success. */
  earned: number;
  /** Stars awarded in this run, one slot per mission (the recap's "Stars: n out of 9"). */
  runStars: Record<string, number>;
  /** The save could not be read and was reset. */
  saveCorrupt: boolean;
  /** The story is being watched again from Settings (it returns to the title when it ends). */
  storyOnly: boolean;
}

export type GameEvent =
  | { type: 'BOOTED' }
  | { type: 'START' }
  | { type: 'WATCH_STORY' }
  | { type: 'INTRO_DONE'; token: number }
  | { type: 'HOWTO_DONE' }
  | { type: 'BRIEF_DONE'; token: number }
  | { type: 'KEY'; digit: number }
  | { type: 'ERASE' }
  | { type: 'CLEAR' }
  | { type: 'LOAD'; skipToLast?: boolean }
  | { type: 'FIRE' }
  | { type: 'LATCH'; token: number }
  | { type: 'FLIGHT_FAILED'; token: number }
  | { type: 'SLIDE_DONE'; token: number }
  | { type: 'FAIL_DONE'; token: number }
  | { type: 'RETRY' }
  | { type: 'NEXT' }
  | { type: 'TRANSITION_DONE'; token: number }
  | { type: 'FINISH' }
  | { type: 'FINALE_DONE'; token: number }
  | { type: 'REPLAY'; missionIndex: number }
  | { type: 'PLAY_AGAIN' }
  | { type: 'HOME' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'RESTART_MISSION' }
  | { type: 'SPEED' }
  | { type: 'SETTINGS'; patch: Partial<Settings> };

export type Cue = { type: 'saved' };

type Listener = (s: Readonly<GameState>, prev: Readonly<GameState>, ev: GameEvent) => void;
type CueListener = (c: Cue) => void;

/** Phases whose panel slides in before input is accepted (the 'settle' hold). */
const SETTLE_PHASES: Phase[] = ['plan', 'target'];
const INPUT_WHILE_PAUSED = new Set<GameEvent['type']>(['RESUME', 'RESTART_MISSION', 'HOME', 'SETTINGS', 'PAUSE']);
/** Phases inside a mission where "Start again" makes sense. */
const RESTARTABLE: Phase[] = ['plan', 'target', 'flight', 'slide', 'shotFail', 'retry'];

export interface ControllerOptions {
  routes: Route[];
  teaching: Teaching[];
  store: Store;
  now?: Now;
}

export class GameController {
  readonly routes: Route[];
  readonly teaching: Teaching[];
  /** Holds only (settling panels, pause, hidden tab): there is no countdown. */
  readonly clock: GameClock;
  private readonly store: Store;
  private s: GameState;
  private listeners = new Set<Listener>();
  private cueListeners = new Set<CueListener>();
  private dispatching = false;
  private queue: GameEvent[] = [];

  constructor(opts: ControllerOptions) {
    this.routes = opts.routes;
    this.teaching = opts.teaching;
    this.store = opts.store;
    this.clock = new GameClock(opts.now);
    const loaded = parseSave(opts.store.read(), this.routes);
    this.s = {
      missionIndex: 0, missionId: this.routes[0].id, attemptId: 0, phase: 'boot', edgeIndex: 0, entered: '', loaded: 0, remaining: 0,
      collectedIds: [], misses: 0, revealedEdges: [], speed: 1, speedUnlocked: false, settings: loaded.file.settings,
      token: 1, shot: null, failure: null, paused: false, mode: 'campaign',
      progress: loaded.file.progress, joined: null, earned: 0, runStars: {}, saveCorrupt: loaded.corrupt, storyOnly: false,
    };
  }

  get state(): Readonly<GameState> {
    return this.s;
  }

  get route(): Route {
    return this.routes[this.s.missionIndex];
  }

  get teach(): Teaching {
    return this.teaching[this.s.missionIndex];
  }

  /** The next post this leg aims at, derived from state. */
  target(s: Readonly<GameState> = this.s): { edgeIndex: number; to: Route['posts'][number] } {
    const e = this.route.edges[s.edgeIndex];
    return { edgeIndex: s.edgeIndex, to: this.route.posts[e.to] };
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onCue(fn: CueListener): () => void {
    this.cueListeners.add(fn);
    return () => this.cueListeners.delete(fn);
  }

  // ------------------------------------------------------------------ dispatch
  dispatch(ev: GameEvent): boolean {
    if (this.dispatching) {
      this.queue.push(ev);
      return true;
    }
    this.dispatching = true;
    let accepted = false;
    try {
      accepted = this.apply(ev);
      while (this.queue.length) this.apply(this.queue.shift()!);
    } finally {
      this.dispatching = false;
    }
    return accepted;
  }

  /** Kept for the host loop; there is no clock to advance. */
  tick(): void { /* no timer */ }

  private apply(ev: GameEvent): boolean {
    const s = this.s;
    if (s.paused && !INPUT_WHILE_PAUSED.has(ev.type)) return false;
    if ('token' in ev && ev.token !== s.token) return false; // stale callback
    // Like Fire, the keypad works only once the planning panel has settled (typing during its slide-in costs nothing).
    if (s.phase === 'plan' && ['KEY', 'ERASE', 'CLEAR', 'LOAD'].includes(ev.type) && this.clock.isHeld('settle')) return false;
    switch (ev.type) {
      case 'BOOTED':
        if (s.phase !== 'boot') return false;
        return this.go({ ...s, phase: 'title' }, ev);
      case 'START':
        // The first START opens the story; after it has been seen once, START goes to How to Play and the title
        // also offers "Watch story" (the script, page 2).
        if (s.phase !== 'title') return false;
        return this.newGame(ev, s.progress.storySeen ? 'howto' : 'intro');
      case 'PLAY_AGAIN':
        // An immediate replay leaves out the long opening but always shows How to play.
        if (s.phase !== 'recap') return false;
        return this.newGame(ev, 'howto');
      case 'WATCH_STORY':
        // the full opening again, then How to Play and the missions, as on the first START
        if (s.phase !== 'title') return false;
        return this.newGame(ev, 'intro');
      case 'INTRO_DONE': {
        if (s.phase !== 'intro') return false;
        const progress = { ...s.progress, storySeen: true };
        const ok = this.go({ ...s, phase: s.storyOnly ? 'title' : 'howto', storyOnly: false, progress }, ev);
        this.persist();
        return ok;
      }
      case 'HOWTO_DONE':
        if (s.phase !== 'howto') return false;
        return this.go({ ...s, phase: 'brief' }, ev);
      case 'BRIEF_DONE':
        if (s.phase !== 'brief') return false;
        return this.go({ ...s, phase: 'plan' }, ev);
      case 'KEY': {
        if (s.phase !== 'plan' || !Number.isInteger(ev.digit) || ev.digit < 0 || ev.digit > 9) return false;
        let entered = (s.entered + String(ev.digit)).replace(/^0+/, '');
        if (entered.length > 3) return false;
        if (entered === '' && ev.digit === 0) entered = '0';
        return this.commit({ ...s, entered }, ev);
      }
      case 'ERASE':
        if (s.phase !== 'plan' || s.entered === '') return false;
        return this.commit({ ...s, entered: s.entered.slice(0, -1) }, ev);
      case 'CLEAR':
        if (s.phase !== 'plan' || s.entered === '') return false;
        return this.commit({ ...s, entered: '' }, ev);
      case 'LOAD': {
        // Any whole number from 0 to 999 is a real attempt (0, 4 and 100 included); a blank box cannot load.
        if (s.phase !== 'plan' || !/^\d{1,3}$/.test(s.entered)) return false;
        const n = Number(s.entered);
        // "Skip to the last side" (retries only): the earlier sides are worked through with the same rules, so Sagar
        // waits before the last FIRE, or before the first side the new rope cannot reach.
        if (ev.skipToLast) return s.misses > 0 ? this.go({ ...s, ...skipAhead(this.route, n), phase: 'target', loaded: n }, ev) : false;
        return this.go({ ...s, phase: 'target', loaded: n, remaining: n }, ev);
      }
      case 'FIRE':
        return this.fire(ev);
      case 'LATCH': {
        if (s.phase !== 'flight' || !s.shot || s.shot.outcome !== 'ok') return false;
        // A hidden side stays "? km" through the whole rescue: it is revealed, with its reasoning, on the win.
        return this.go({ ...s, phase: 'slide', remaining: s.shot.after }, ev);
      }
      case 'FLIGHT_FAILED': {
        if (s.phase !== 'flight' || !s.shot || s.shot.outcome === 'ok') return false;
        return this.go({ ...s, phase: 'shotFail', remaining: s.shot.after }, ev);
      }
      case 'SLIDE_DONE':
        return this.slideDone(ev);
      case 'FAIL_DONE':
        // the fall, the splash and the boat (watched or tapped away): the map returns with the hint
        if (s.phase !== 'shotFail') return false;
        return this.go({ ...s, phase: 'retry' }, ev);
      case 'RETRY':
        if (s.phase !== 'retry') return false;
        return this.freshAttempt(ev, true);
      case 'NEXT':
        if (s.phase !== 'success' || s.mode !== 'campaign' || s.missionIndex >= this.routes.length - 1) return false;
        return this.enterMission(s.missionIndex + 1, 'transition', 'campaign', ev);
      case 'TRANSITION_DONE':
        if (s.phase !== 'transition') return false;
        return this.go({ ...s, phase: 'brief' }, ev);
      case 'FINISH': {
        if (s.phase !== 'success') return false;
        const last = s.missionIndex === this.routes.length - 1;
        if (s.mode === 'campaign' && !last) return false;
        return this.go({ ...s, phase: s.mode === 'campaign' ? 'finale' : 'recap' }, ev);
      }
      case 'FINALE_DONE':
        if (s.phase !== 'finale') return false;
        return this.go({ ...s, phase: 'recap' }, ev);
      case 'REPLAY':
        // a single mission again from the recap: secondary, and it never changes this run's stars
        if (s.phase !== 'recap' || !Number.isInteger(ev.missionIndex) || !this.routes[ev.missionIndex]) return false;
        return this.enterMission(ev.missionIndex, 'transition', 'replay', ev);
      case 'HOME':
        if (s.phase === 'boot' || s.phase === 'title') return false;
        return this.go({ ...s, phase: 'title', paused: false, storyOnly: false }, ev);
      case 'PAUSE':
        if (s.paused || ['boot', 'title'].includes(s.phase)) return false;
        return this.commit({ ...s, paused: true }, ev);
      case 'RESUME':
        if (!s.paused) return false;
        return this.commit({ ...s, paused: false }, ev);
      case 'RESTART_MISSION':
        // "Start again": this mission from Base with a blank answer. No new mistake is charged; earlier failed tries
        // and completed missions are kept.
        if (!RESTARTABLE.includes(s.phase)) return false;
        return this.freshAttempt(ev, false);
      case 'SPEED':
        if (!s.speedUnlocked) return false;
        return this.commit({ ...s, speed: s.speed === 1 ? 2 : 1 }, ev);
      case 'SETTINGS': {
        const settings = { ...s.settings, ...ev.patch };
        const ok = this.commit({ ...s, settings }, ev);
        this.persist();
        return ok;
      }
    }
    return false;
  }

  private fire(ev: GameEvent): boolean {
    const s = this.s;
    if (s.phase !== 'target') return false;
    if (this.clock.isHeld('settle')) return false; // Fire is enabled only once the view has settled
    const shot = planShot(this.route, s.edgeIndex, s.remaining);
    if (shot.outcome === 'ok') return this.go({ ...s, phase: 'flight', shot, joined: null }, ev);
    // Too short (or nothing left) on this side, or too long on the way back: one failed try, decided now.
    const misses = s.misses + 1;
    const failure: Failure = { kind: shot.outcome as FailKind, shot, diagnosis: diagnose(this.route, this.teach, s.loaded), level: helpLevel(misses), entry: s.loaded };
    return this.go({ ...s, phase: 'flight', shot, misses, failure, joined: null }, ev);
  }

  private slideDone(ev: GameEvent): boolean {
    const s = this.s;
    if (s.phase !== 'slide' || !s.shot) return false;
    const route = this.route;
    const e = route.edges[s.shot.edgeIndex];
    const to = route.posts[e.to];
    let collectedIds = s.collectedIds;
    let joined: string | null = null;
    if (to.kind === 'diver' && to.name && !collectedIds.includes(to.name)) {
      collectedIds = [...collectedIds, to.name];
      joined = to.name;
    }
    // the speed button appears after the first real rescue and stays for the rest of the run
    const speedUnlocked = s.speedUnlocked || joined !== null;
    if (s.shot.final) {
      // Only a closed route with nothing left and all five aboard is a win (five portraits alone are not).
      const won = s.remaining === 0 && collectedIds.length === route.pickups.length;
      if (!won) return false;
      const earned = starsFor(s.misses);
      const { table } = recordBest(s.progress.best, route.id, s.misses);
      const runStars = s.mode === 'campaign' ? { ...s.runStars, [route.id]: earned } : s.runStars;
      const revealedEdges = route.edges.filter((x) => x.hidden).map((x) => x.number);
      const ok = this.go({ ...s, phase: 'success', collectedIds, edgeIndex: e.index, joined, earned, runStars, speedUnlocked, revealedEdges, progress: { ...s.progress, best: table }, shot: null }, ev);
      this.persist();
      return ok;
    }
    return this.go({ ...s, phase: 'target', edgeIndex: s.edgeIndex + 1, collectedIds, joined, speedUnlocked, shot: null }, ev);
  }

  /** A new game: the run, its stars and the speed reset; settings and best results stay. */
  private newGame(ev: GameEvent, first: 'intro' | 'howto'): boolean {
    this.s = { ...this.s, runStars: {}, speed: 1, speedUnlocked: false, storyOnly: false };
    return this.enterMission(0, first, 'campaign', ev);
  }

  private enterMission(index: number, phase: Phase, mode: 'campaign' | 'replay', ev: GameEvent): boolean {
    const s = this.s;
    return this.go({
      ...s, missionIndex: index, missionId: this.routes[index].id, attemptId: s.attemptId + 1, phase, edgeIndex: 0, entered: '', loaded: 0,
      remaining: 0, collectedIds: [], misses: 0, revealedEdges: [], shot: null, failure: null, paused: false, mode, joined: null, earned: 0,
    }, ev);
  }

  /**
   * Back to the question with an empty box, from the first side. Try Again keeps the failure (it chooses the help);
   * Start again clears it. Hidden sides are hidden again, even if a crossing showed them.
   */
  private freshAttempt(ev: GameEvent, keepFailure: boolean): boolean {
    const s = this.s;
    return this.go({
      ...s, attemptId: s.attemptId + 1, phase: 'plan', edgeIndex: 0, entered: '', loaded: 0, remaining: 0, collectedIds: [],
      revealedEdges: [], shot: null, failure: keepFailure ? s.failure : null, paused: false, joined: null,
    }, ev);
  }

  // ------------------------------------------------------------------ state plumbing
  /** Phase change: new transition token. */
  private go(next: GameState, ev: GameEvent): boolean {
    next = { ...next, token: this.s.token + 1 };
    if (SETTLE_PHASES.includes(next.phase) && next.phase !== this.s.phase) this.clock.hold('settle', true);
    return this.commit(next, ev);
  }

  /** Same phase, new values (keypad entry, pause, settings). */
  private commit(next: GameState, ev: GameEvent): boolean {
    const prev = this.s;
    this.s = next;
    this.clock.hold('paused', next.paused);
    if (!SETTLE_PHASES.includes(next.phase)) this.clock.hold('settle', false);
    for (const fn of this.listeners) fn(this.s, prev, ev);
    return true;
  }

  /** The view reports that a panel has settled and input is usable. */
  settled(): void {
    this.clock.hold('settle', false);
  }

  /** Block input for a host reason (hidden tab, resize, context loss, blocking overlay). */
  hold(reason: string, on: boolean): void {
    this.clock.hold(reason, on);
  }

  private persist(): void {
    const file: SaveFile = { v: SAVE_VERSION, settings: this.s.settings, progress: this.s.progress };
    this.store.write(JSON.stringify(file));
    for (const fn of this.cueListeners) fn({ type: 'saved' });
  }
}

/**
 * Where "Skip to the last side" leaves Sagar: every side before the last is crossed with the same rules as FIRE, so
 * he waits before the last side, or before the first earlier side the rope cannot reach (that FIRE then fails as
 * usual). Friends on the way are picked up once.
 */
export function skipAhead(route: Route, loaded: number): Pick<GameState, 'edgeIndex' | 'remaining' | 'collectedIds'> {
  let remaining = loaded;
  const collectedIds: string[] = [];
  const last = route.edges.length - 1;
  for (let i = 0; i < last; i++) {
    const e = route.edges[i];
    if (remaining < e.length) return { edgeIndex: i, remaining, collectedIds };
    remaining -= e.length;
    const to = route.posts[e.to];
    if (to.kind === 'diver' && to.name && !collectedIds.includes(to.name)) collectedIds.push(to.name);
  }
  return { edgeIndex: last, remaining, collectedIds };
}

/** Friends safe across the whole game: five for each team already home, plus this team's pickups (never over 15). */
export function safeTotal(s: Readonly<GameState>, teamSize = 5, teams = 3): number {
  // a team counts once it is home: from its win screen on (the next mission's index already counts it)
  const home = s.phase === 'finale' || s.phase === 'recap' ? teams : s.phase === 'success' ? s.missionIndex + 1 : s.missionIndex;
  const now = ['plan', 'target', 'flight', 'slide', 'shotFail', 'retry'].includes(s.phase) ? s.collectedIds.length : 0;
  return Math.min(teams * teamSize, home * teamSize + now);
}

/**
 * From the first unknown side on, the balance is hidden: "Rope left ? km" (script p. 16). It stays hidden through
 * the rest of the rescue, a fall and the boat; the win shows everything.
 */
export function ropeMasked(route: Route, s: Readonly<GameState>): boolean {
  const first = route.edges.findIndex((e) => e.hidden);
  if (first < 0 || s.phase === 'success') return false;
  if ((s.phase === 'slide' || s.phase === 'shotFail') && s.shot) return s.shot.edgeIndex >= first;
  return ['target', 'flight', 'shotFail'].includes(s.phase) && s.edgeIndex > first;
}

/**
 * The subtraction under "Rope left" after a side: "54 − 5 = 49 km" before the first unknown side, then masked:
 * "21 km − ? km = ? km" on it, "? km − 16 km = ? km" on a later known side and "? km − ? km = ? km" on a later unknown.
 */
export function legEquation(route: Route, edgeIndex: number, before: number, after: number, km: string): string {
  const first = route.edges.findIndex((e) => e.hidden);
  const e = route.edges[edgeIndex];
  if (first < 0 || edgeIndex < first) return `${before} − ${e.length} = ${after} ${km}`;
  const b = edgeIndex === first ? `${before} ${km}` : `? ${km}`;
  const len = e.hidden ? `? ${km}` : `${e.length} ${km}`;
  return `${b} − ${len} = ? ${km}`;
}

export { DEFAULT_SETTINGS, emptyProgress };
