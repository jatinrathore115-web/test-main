// The map view stage: the whole rescue played on the chart (low-power fallback, failed WebGL, and the legs under
// reduced motion). People slide on the actual line as harness markers, with the same choreography as the 3D view.

import type { GameState } from '../game/controller';
import { planRide, riderDistance, type RidePlan } from '../game/choreo';
import { flightSeconds, type ShotPlan } from '../game/rope';
import { METRES_PER_UNIT, type Route } from '../game/route';
import { Seq } from '../game/sequence';
import { Timeline, type Cue, type Shot } from '../game/beats';
import { FINALE_CUES, FLARE_AT, INTRO_CUES, meetCues, rescuedKey, transitionCues } from '../game/script';
import { lineSeconds } from './captions';
import type { Teaching } from '../game/teaching';
import type { Stage, StageEnv, Still, TideView } from '../world/stage';
import type { Desk } from './desk';
import type { RiderMark } from './chart';
import { lerp2 } from '../game/geometry';
import { h } from './dom';
import { fadeIn } from './motion';

const STILLS: Still[] = ['home', 'shot1', 'shot2', 'shot3', 'shot4', 'shot5', 'shot6', 'shot7', 'boat', 'finale'];
const stillSrc = (name: Still) => `assets/images/story/${name}.jpg`;
/** Story clock times where each shot's picture comes in (the same seven shots as the 3D film). */
const STORY_STILLS: [number, Still][] = [[0, 'shot1'], [3.2, 'shot2'], [7.9, 'shot3'], [9.6, 'shot4'], [11.4, 'shot5'], [12.8, 'shot6'], [14.0, 'shot7']];

export class MapStage implements Stage {
  readonly kind = 'map' as const;
  private route: Route | null = null;
  private marks: RiderMark[] = [];
  /** Where each person currently stands (vertex index); riders on a line are animated by the slide sequence. */
  private at = new Map<string, number>();

  constructor(private desk: Desk, private env: StageEnv) {}

  setMission(route: Route, _t: Teaching, _i: number): void {
    this.route = route;
    this.marks = [];
  }

  update(_dt: number, _st: Readonly<GameState>, _tide: TideView): void {
    // Animation is driven by sequences; nothing continuous here.
  }

  resize(): void {
    this.desk.chart.layout();
  }

  riders(): RiderMark[] {
    return this.marks;
  }

  titleView(): void {
    this.marks = [];
  }

  private still: { el: HTMLElement } | null = null;

  /**
   * Without the 3D view there is still a picture: the home scene behind the title, and one still per story beat
   * (the same frames the reduced-motion 3D story shows). The whole picture is always in view (contained), over a
   * blurred copy that fills the screen at any shape. Under reduced motion the pictures change with a cut.
   */
  backdrop(name: Still | null): void {
    if (!name) {
      if (this.still) { this.still.el.hidden = true; this.still.el.dataset.beat = ''; }
      return;
    }
    if (!this.still) {
      const el = h('div', { class: 'map-still', 'aria-hidden': 'true', 'data-testid': 'story-still', hidden: true });
      const app = document.getElementById('app');
      const layer = document.getElementById('chart-layer');
      if (app && layer?.parentElement === app) app.insertBefore(el, layer); else (app ?? document.body).append(el);
      this.still = { el };
      // fetch every picture now, so each beat is ready when it comes in
      for (const n of STILLS) { const img = new Image(); img.src = stillSrc(n); }
    }
    const s = this.still;
    if (s.el.dataset.beat === name && !s.el.hidden) return;
    s.el.dataset.beat = name;
    s.el.hidden = false;
    // Decode the new picture first and swap it in whole, so a still never changes in two steps.
    const back = h('img', { class: 'map-still__back', alt: '', src: stillSrc(name) });
    const front = h('img', { class: 'map-still__front', alt: '', src: stillSrc(name) });
    void Promise.all([back.decode(), front.decode()]).catch(() => undefined).then(() => {
      if (this.still !== s || s.el.dataset.beat !== name || s.el.hidden) return; // replaced meanwhile
      s.el.replaceChildren(back, front);
      fadeIn(front); // a short fade; a cut under reduced motion (the helper's duration collapses to 0)
    });
  }

  /** The same lines as the 3D cinematics, on the same clock, over the chart. */
  private spoken(name: string, shots: Shot[], cues: Cue[]): { q: Seq; tl: Timeline } {
    const q = new Seq(name);
    const tl = new Timeline(shots, cues, lineSeconds, 0.3);
    tl.speak(q, (c) => this.env.say({ speaker: c.speaker, key: c.key, who: c.who }), (c) => { if (c.speaker === 'spkPilot') this.env.sfx('radioChirp'); });
    return { q, tl };
  }

  introSeq(): Seq {
    // the seven story shots on the same story clock as the 3D film, each with its own picture
    const shots: Shot[] = [{ to: 3.2, min: 3 }, { to: 7.9, min: 3.2 }, { to: 9.6, min: 3 }, { to: 11.4, min: 2.6 },
      ...FLARE_AT.map((_t, k) => ({ to: FLARE_AT[k + 1] ?? 12.8, min: 1.0 })), { to: 14.0, min: 2.6 }, { to: 15.5, min: 3.4 }, { to: 17, min: 1 }];
    const { q, tl } = this.spoken('map-intro', shots, INTRO_CUES);
    tl.at(q, 3.4, () => this.env.sfx('doorOpen'));
    tl.at(q, 7.9, () => this.env.sfx('fabricSnap'));
    tl.at(q, 8.0, () => this.env.sfx('whoosh'));
    tl.at(q, 11.05, () => this.env.sfx('sandScuff'));
    tl.at(q, 12.8, () => this.env.sfx('beacon'));
    tl.at(q, 14.45, () => this.env.sfx('latchClick'));
    for (const [at, name] of STORY_STILLS) tl.at(q, at, () => this.backdrop(name));
    return q;
  }

  /** Meet the team on the map: each diver's island lights in turn as they call "Help!", then the clue follows. */
  briefSeq(): Seq {
    const r = this.route as Route;
    const divers = r.pickups.map((p) => p.name as string);
    const shots = [...divers.map((_, k) => ({ to: k + 1, min: 1.3 })), { to: divers.length + 1, min: 0.6 }];
    const { q, tl } = this.spoken('map-brief', shots, meetCues(divers, (k) => k + 0.05));
    divers.forEach((_, k) => tl.at(q, k, () => {
      this.env.sfx('pop', { gain: 0.4, rate: 1 + k * 0.08 });
      this.desk.chart.setProgress({ revealed: [], done: 0, safe: divers.slice(0, k + 1), flooded: [], next: r.pickups[k].index });
    }));
    tl.at(q, divers.length + 1, () => this.desk.chart.setProgress({ revealed: [], done: 0, safe: [], flooded: [], next: null }));
    return q;
  }

  transitionSeq(index: number, replay = false): Seq {
    return this.spoken('map-transition', [{ to: 2, min: 2 }], transitionCues(index, replay)).q;
  }

  finaleSeq(): Seq {
    const { q, tl } = this.spoken('map-finale', [{ to: 4, min: 4 }], FINALE_CUES);
    tl.at(q, 0, () => this.backdrop('finale'));
    tl.at(q, 0.3, () => this.env.sfx('cheer'));
    q.onEnd(() => this.backdrop(null));
    tl.at(q, 0.2, () => this.env.sfx('beacon', { rate: 1 }));
    tl.at(q, 0.7, () => this.env.sfx('beacon', { rate: 1.26 }));
    tl.at(q, 1.2, () => this.env.sfx('beacon', { rate: 1.5 }));
    tl.at(q, 1.6, () => this.env.sfx('resolution'));
    return q;
  }

  surveyView(_rect: DOMRect | null, _instant: boolean): Seq {
    return new Seq('map-survey');
  }

  aimSeq(st: Readonly<GameState>): Seq {
    this.placeAll(st);
    return new Seq('map-aim').at(0.2, () => undefined);
  }

  /** Everyone at their posts for the current state: crew at the current post, waiting divers at theirs. */
  private placeAll(st: Readonly<GameState>): void {
    const r = this.route;
    if (!r) return;
    const here = st.phase === 'success' ? 0 : r.edges[Math.min(st.edgeIndex, r.edges.length - 1)].from;
    this.at.set('op', here);
    for (const id of st.collectedIds) this.at.set(id, here);
    this.marks = [{ id: 'op', pos: r.posts[here].point, op: true }];
  }

  flightSeq(st: Readonly<GameState>, shot: ShotPlan, latch: () => void, failed: () => void): Seq {
    const r = this.route as Route;
    const chart = this.desk.chart;
    const span = r.edges[shot.edgeIndex].length * METRES_PER_UNIT;
    const dur = shot.outcome === 'empty' ? 0.35 : flightSeconds(span) * Math.max(0.3, shot.tipFraction);
    const q = new Seq('map-flight');
    this.placeAll(st);
    if (shot.outcome === 'empty') {
      q.at(0.05, () => this.env.sfx('emptyTicks'));
    } else {
      q.at(0, () => this.env.sfx('airRelease'));
      q.span(0, dur, (u) => chart.setLive(shot.edgeIndex, u * shot.tipFraction, 'live'));
    }
    if (shot.outcome === 'ok') {
      q.at(dur, () => { this.env.sfx('latchClick'); chart.setLive(null); latch(); });
    } else {
      q.at(dur, () => {
        if (shot.outcome === 'short') this.env.sfx('shortStop');
        if (shot.outcome === 'slack') this.env.sfx('slackSplash');
        chart.setLive(shot.edgeIndex, shot.tipFraction, shot.outcome === 'slack' ? 'slack' : 'live');
      });
      q.at(dur + 0.7, () => { chart.setLive(null); failed(); });
    }
    return q;
  }

  slideSeq(st: Readonly<GameState>, shot: ShotPlan, riders: string[], joiner: string | null): Seq {
    const r = this.route as Route;
    const e = r.edges[shot.edgeIndex];
    const plan: RidePlan = planRide(e.length * METRES_PER_UNIT, riders, joiner);
    const q = new Seq('map-slide');
    const chart = this.desk.chart;
    chart.setProgress({ revealed: st.revealedEdges, done: shot.edgeIndex + 1, safe: st.collectedIds, flooded: [], next: e.to });
    const update = (t: number) => {
      this.marks = plan.riders.map((slot, k) => {
        const d = riderDistance(plan, slot, t) / plan.span;
        return { id: slot.id, pos: lerp2(e.a, e.b, d), op: k === 0 };
      });
      if (joiner && plan.joinAt !== null && t >= plan.joinAt) this.marks.push({ id: joiner, pos: e.b, op: false });
    };
    q.span(0, plan.total, (_u, _dt) => update(q.t));
    plan.riders.forEach((slot) => {
      q.at(slot.clip, () => this.env.sfx('harnessClick'));
      q.at(slot.arrive, () => this.env.sfx('boot'));
    });
    if (joiner && plan.joinAt !== null) q.at(plan.joinAt, () => this.env.say({ speaker: 'spkSagar', key: rescuedKey(joiner) }));
    q.at(plan.total, () => { update(plan.total); for (const id of riders) this.at.set(id, e.to); });
    return q;
  }

  /** The fall on the map: the rope's mistake stays drawn, then whoosh (or zip and slide whistle) and a splash. */
  shotFailSeq(_st: Readonly<GameState>, shot: ShotPlan): Seq {
    this.desk.chart.showFail(shot);
    const q = new Seq('map-fail');
    if (shot.outcome === 'slack') { q.at(0.5, () => this.env.sfx('zip')); q.at(1.0, () => this.env.sfx('slideWhistle')); q.at(1.9, () => this.env.sfx('splash')); q.at(2.6, () => undefined); }
    else { q.at(0.5, () => this.env.sfx('whoosh')); q.at(1.1, () => this.env.sfx('splash')); q.at(1.9, () => undefined); }
    return q;
  }

  /** The boat scene as a designed picture: the horn, "Phew! Thank you! Let's fix that rope.", the trip to Base. */
  boatSeq(_st: Readonly<GameState>, _shot: ShotPlan): Seq {
    const q = new Seq('map-boat');
    q.at(0, () => { this.backdrop('boat'); this.env.loop('boat', true, { gain: 0.6 }); });
    q.at(0.25, () => this.env.sfx('boatHorn'));
    q.at(1.45, () => this.env.say({ speaker: 'spkSagar', key: 'phew' }));
    q.at(4.0, () => { this.env.loop('boat', false); this.backdrop(null); });
    return q;
  }

  successSeq(_st: Readonly<GameState>): Seq {
    const q = new Seq('map-success');
    q.at(0, () => this.desk.chart.setGold(true)).at(1.2, () => undefined);
    return q;
  }

  resetAttempt(_st: Readonly<GameState>): void {
    this.marks = [];
    this.at.clear();
    this.desk.chart.setLive(null);
  }

  dispose(): void {
    this.marks = [];
    this.still?.el.remove();
    this.still = null;
  }
}
