// The director: renders controller state. It mounts the right screens, runs stage sequences with the transition
// token they were started under, routes input (touch, mouse and keyboard share one action path), and holds the
// clock for anything that blocks input: pause, hidden tabs, resizing, context loss and settling panels.

import { Audio } from './audio/audio';
import type { GameController, GameEvent, GameState, Phase } from './game/controller';
import type { Route } from './game/route';
import type { Seq } from './game/sequence';
import { secondsLeft, urgentFor } from './game/tide';
import { totalStars } from './game/scoring';
import { Captions, lineSeconds, type Line } from './ui/captions';
import { cardLineKey, cardVoiceKey, failKey } from './game/script';
import { Desk, postLabel, targetLabel } from './ui/desk';
import { h, Scope } from './ui/dom';
import { Hud } from './ui/hud';
import { isReduced, setReducedMotion } from './ui/motion';
import { Dialogs, MissionCard, Practice, Recap, showToast, SkipButton, TitleScreen } from './ui/screens';
import type { Stage, StageEnv, TideView } from './world/stage';

const ACTIVE: Phase[] = ['intro', 'brief', 'practice', 'plan', 'target', 'flight', 'slide', 'shotFail', 'tideFail', 'retry', 'success', 'transition', 'finale'];
const SKIPPABLE: Phase[] = ['intro', 'transition', 'finale'];
const SPEED_SCALED: Phase[] = ['flight', 'slide'];
/** Cinematic phases that pause when the window loses focus. */
const CINEMATIC: Phase[] = ['intro', 'brief', 'transition', 'finale'];
/** How long the mission card stays up before moving on by itself (unpaused, visible time). */
const CARD_SECONDS = 3.6;

export interface DirectorOptions {
  app: HTMLElement;
  ui: HTMLElement;
  ctrl: GameController;
  /** The 3D stage, or null in map view. */
  world: Stage | null;
  /** The chart stage (map view, and reduced motion during legs). */
  makeMap: (desk: Desk, env: StageEnv) => Stage;
  audio: Audio;
  live: HTMLElement;
  alert: HTMLElement;
}

export class Director {
  readonly ctrl: GameController;
  readonly desk: Desk;
  readonly hud: Hud;
  readonly captions: Captions;
  private title: TitleScreen;
  private skip: SkipButton;
  private dialogs: Dialogs;
  private practice: Practice | null = null;
  private card: MissionCard | null = null;
  private voiceClip: HTMLAudioElement | null = null;
  /** A practice line waiting for the current clip to end. */
  private voiceNext: string | null = null;
  private recap: Recap | null = null;
  private world: Stage | null;
  private map: Stage;
  private audio: Audio;
  private scope = new Scope();
  private seq: Seq | null = null;
  private seqPhase: Phase | null = null;
  private seqStage: Stage | null = null;
  private lastFrame = 0;
  private raf = 0;
  private equation = '';
  private lost: string[] = [];
  private resizeTimer = 0;
  private inputBlocked = false;
  private routeIndex = -1;
  private env: StageEnv;
  private running = false;
  private titleNotice: string | null = null;
  private ctxLost = false;
  private muteSay = false;
  private ctxNote: HTMLElement | null = null;
  /** For tests: frames rendered and sequences started. */
  readonly stats = { frames: 0, seqs: 0, toasts: 0 };

  constructor(private o: DirectorOptions) {
    this.ctrl = o.ctrl;
    this.world = o.world;
    this.audio = o.audio;
    const dispatch = (ev: GameEvent) => this.dispatch(ev);
    this.env = {
      say: (line) => this.say(line),
      sfx: (name, opts) => this.audio.play(name, opts),
      loop: (name, on, opts) => this.audio.loop(name, on, opts),
    };
    this.captions = new Captions(o.ui, {
      play: (key) => {
        if (!this.ctrl.state.settings.sound || !I18n.voice(key)) return null;
        const a = I18n.say(key);
        if (a) a.volume = this.audio.speechVolume();
        return a;
      },
      duck: (on) => this.audio.duck(on),
    });
    this.desk = new Desk(o.ui, {
      dispatch,
      pause: () => this.pause(),
      closeInspect: () => this.closeInspect(),
      settled: () => { if (this.ctrl.state.phase === 'plan') this.ctrl.settled(); },
    });
    this.hud = new Hud(o.ui, { dispatch, pause: () => this.pause(), openChart: () => this.openInspect() });
    this.title = new TitleScreen(o.ui, {
      start: () => this.startPressed(),
      continue: () => { this.audio.unlock(); this.dispatch({ type: 'CONTINUE' }); },
      settings: () => this.openSettings(),
      sound: () => {
        this.audio.unlock();
        const on = !this.ctrl.state.settings.sound;
        this.dispatch({ type: 'SETTINGS', patch: { sound: on } });
        this.title.setSound(on);
      },
    });
    this.skip = new SkipButton(o.ui);
    this.dialogs = new Dialogs(o.ui);
    this.map = o.makeMap(this.desk, this.env);
    this.ctrl.subscribe((s, prev, ev) => this.onState(s, prev, ev));
    this.ctrl.onCue((c) => {
      if (c.type === 'rising') {
        const text = c.urgent.kind === 'base' ? T('risingBase') : T('risingAt', { name: c.urgent.name as string });
        showToast(this.o.ui, text, true, 2.2);
        this.stats.toasts++;
        this.announce(text);
        if (['target', 'flight', 'slide'].includes(this.ctrl.state.phase)) this.say({ speaker: 'spkBase', key: 'voRising' });
      } else if (c.type === 'pulse') this.audio.play('tidePulse');
    });
    this.bindInput();
    this.applySettings(this.ctrl.state.settings);
  }

  get stage(): Stage {
    // Map view, or reduced motion during the legs: the chart carries the action over a still overhead world.
    if (!this.world) return this.map;
    const leg = ['target', 'flight', 'slide', 'shotFail'].includes(this.ctrl.state.phase);
    return leg && isReduced() ? this.map : this.world;
  }

  private get mapMode(): boolean {
    return this.stage === this.map;
  }

  get route(): Route {
    return this.ctrl.route;
  }

  dispatch(ev: GameEvent): boolean {
    if (this.inputBlocked && ['KEY', 'ERASE', 'CLEAR', 'LOAD', 'FIRE', 'READY', 'ACK', 'RETRY', 'RETRY_UNTIMED', 'NEXT', 'FINISH'].includes(ev.type)) return false;
    return this.ctrl.dispatch(ev);
  }

  start(): void {
    this.running = true;
    this.lastFrame = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
    if (this.ctrl.state.saveCorrupt) this.titleNotice = T('saveCorrupt');
    this.ctrl.dispatch({ type: 'BOOTED' });
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  // ------------------------------------------------------------------ frame
  private frame(now: number): void {
    const real = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const s = this.ctrl.state;
    const dt = s.paused || this.ctxLost ? 0 : real;
    this.stats.frames++;
    this.ctrl.tick();
    this.captions.update(dt);
    if (this.seq && !this.seq.done) {
      const k = this.seqPhase && SPEED_SCALED.includes(this.seqPhase) ? s.speed : 1;
      this.seq.update(dt * k);
    }
    const tide = this.tideView();
    this.world?.update(dt, s, tide);
    if (this.map !== this.world) this.map.update(dt, s, tide);
    this.audio.tick();
    this.refreshTimers(tide);
  }

  private tideView(): TideView {
    const s = this.ctrl.state, r = this.route;
    const timed = this.ctrl.timed;
    const elapsed = this.ctrl.clock.elapsed();
    const manual = Math.min(1, s.edgeIndex / r.edges.length);
    // One mission clock: every island's water rises together towards the one deadline (the tide comes in).
    const k = timed ? Math.min(1, elapsed / r.baseCutoff) : manual * 0.9;
    const flood = r.pickups.map(() => k * 0.85);
    for (const name of this.lost) { const p = r.pickups.find((x) => x.name === name); if (p) flood[p.pickup as number] = 1; }
    const day = k;
    return { elapsed, flood, day, collected: s.collectedIds, lost: this.lost };
  }

  private refreshTimers(tide: TideView): void {
    const s = this.ctrl.state, r = this.route;
    if (!this.desk.visible && !this.hud.visible) return;
    const timed = this.ctrl.timed;
    let name: string | null = null, seconds: number | null = null, urgent = false;
    const u = urgentFor(r, s.collectedIds);
    // During the rescue: the next diver's name and the one mission clock (it starts at the first Fire). No clock
    // when playing without a timer, and none on the planning screen.
    if (['target', 'flight', 'slide'].includes(s.phase)) {
      name = u.kind === 'base' ? T('hudNextBase') : T('hudNext', { name: u.name as string });
      if (timed) {
        seconds = secondsLeft(u.deadline, tide.elapsed);
        urgent = s.started && seconds <= 20;
      }
    }
    const note: string | null = null;
    if (this.desk.visible) this.desk.setTimer(this.desk.mode === 'map' ? name : null, this.desk.mode === 'map' ? seconds : null, note, urgent);
    if (this.hud.visible) {
      const busy = s.phase !== 'target' || this.ctrl.clock.isHeld('settle');
      const flood = timed && u.kind === 'pickup' ? tide.flood[u.index] : tide.day;
      this.hud.update(r, s, { name: name ?? '', seconds, note, urgent, flood }, busy);
    }
    if (this.desk.mode === 'map') this.desk.updateMap(r, s, null, s.phase !== 'target' || this.ctrl.clock.isHeld('settle'));
    const marks = (this.mapMode ? this.map : this.world ?? this.map) as Stage & { riders?: () => import('./ui/chart').RiderMark[] };
    if (marks.riders) {
      const list = marks.riders();
      this.hud.mini.setRiders(list);
      if (this.desk.visible && (this.desk.mode === 'inspect' || this.desk.mode === 'map')) this.desk.chart.setRiders(list);
    }
  }

  // ------------------------------------------------------------------ sequences
  private run(seq: Seq, phase: Phase, onEnd: (token: number) => void, stage: Stage = this.stage): void {
    this.seq?.cancel();
    const token = this.ctrl.state.token;
    this.seq = seq;
    this.seqPhase = phase;
    this.seqStage = stage;
    this.stats.seqs++;
    seq.onEnd(() => {
      // Lines from the skipped part are dropped; lines from whatever comes next play normally.
      this.muteSay = false;
      if (this.seq === seq) { this.seq = null; this.seqPhase = null; }
      if (this.ctrl.state.token === token) onEnd(token);
    });
    if (SKIPPABLE.includes(phase)) this.skip.show(() => this.skipNow());
    else this.skip.hide();
  }

  private skipNow(): void {
    const seq = this.seq;
    if (!seq || !this.seqPhase || !SKIPPABLE.includes(this.seqPhase)) return;
    this.captions.clear();
    this.audio.loop('engine', false);
    this.audio.loop('wind', false);
    this.muteSay = true;
    seq.skip();
    this.muteSay = false;
  }

  private cancelSeq(): void {
    this.seq?.cancel();
    this.seq = null;
    this.seqPhase = null;
    this.skip.hide();
  }

  // ------------------------------------------------------------------ state changes
  private onState(s: Readonly<GameState>, prev: Readonly<GameState>, ev: GameEvent | { type: 'TICK' }): void {
    if (s.settings !== prev.settings) this.applySettings(s.settings, prev.settings);
    if (s.paused !== prev.paused) this.onPause(s.paused);
    if (s.missionIndex !== this.routeIndex && s.phase !== 'boot' && s.phase !== 'title') this.setMission(s.missionIndex);
    if (s.phase !== prev.phase || s.token !== prev.token && ev.type !== 'TICK' && phaseChanged(ev)) this.enter(s, prev, ev);
    else this.refresh(s, prev, ev);
  }

  private setMission(i: number): void {
    this.routeIndex = i;
    const r = this.ctrl.routes[i], t = this.ctrl.teaching[i];
    this.desk.setMission(r, t, i);
    this.hud.setMission(r);
    this.world?.setMission(r, t, i);
    if (this.map !== this.world) this.map.setMission(r, t, i);
  }

  private refresh(s: Readonly<GameState>, prev: Readonly<GameState>, ev: GameEvent | { type: 'TICK' }): void {
    if (ev.type === 'KEY' || ev.type === 'ERASE' || ev.type === 'CLEAR') {
      this.desk.updateEntry(s.entered);
      this.audio.play(ev.type === 'KEY' ? 'key' : 'keyErase');
      if (ev.type === 'KEY') this.desk.pressKey(String(ev.digit));
    }
    if (s.speed !== prev.speed) this.audio.play('uiTap');
  }

  private enter(s: Readonly<GameState>, prev: Readonly<GameState>, ev: GameEvent | { type: 'TICK' }): void {
    const phase = s.phase;
    const keepSeq = (prev.phase === 'flight' && phase === 'slide');
    if (!keepSeq) this.cancelSeq();
    // A new screen stops the last one's lines (cinematic and gameplay lines carry on through the shot and slide).
    if (['title', 'retry', 'recap', 'transition', 'intro', 'brief', 'practice', 'finale'].includes(phase)) this.captions.clear();
    if (phase !== 'practice') { this.practice?.dispose(); this.practice = null; }
    if (phase !== 'brief') { this.card?.dispose(); this.card = null; }
    this.stopVoice();
    if (phase !== 'recap') { this.recap?.dispose(); this.recap = null; }
    if (phase !== 'title') this.title.hide();
    // map view: its still pictures belong to the home screen and the story only
    if (phase !== 'title' && phase !== 'intro') this.map.backdrop?.(null);
    const r = this.route;
    const tok = s.token;
    const disp = (e: GameEvent) => this.ctrl.dispatch(e);
    this.o.app.dataset.phase = phase;
    const inMission = !['boot', 'title', 'recap', 'finale', 'intro', 'practice'].includes(phase);
    if (!inMission) this.hud.hide();

    switch (phase) {
      case 'title': {
        this.desk.hide();
        this.audio.stopAll();
        // the home scene is built from a real mission's islands (the one a returning player continues)
        if (this.routeIndex < 0) this.setMission(s.continueMission ?? 0);
        this.world?.titleView();
        this.map.titleView();
        // without the 3D scene, the home screen shows a still picture of it
        if (!this.world) this.map.backdrop?.('home');
        this.lost = [];
        const ids = this.ctrl.routes.map((x) => x.id);
        this.title.show({
          canContinue: s.canContinue, mission: s.continueMission, stars: totalStars(s.progress.best, ids), of: ids.length * 3,
          sound: s.settings.sound, notice: this.titleNotice,
        });
        this.titleNotice = null;
        break;
      }
      case 'intro': {
        this.desk.hide();
        this.lost = [];
        this.stage.resetAttempt(s);
        this.audio.setMusic('off');
        this.run(this.stage.introSeq(), 'intro', (t) => disp({ type: 'INTRO_DONE', token: t }));
        break;
      }
      case 'brief': {
        // The mission card: "Mission N", its name, one line, the five divers. Lights come on over each diver's
        // island behind it; it moves on by itself after a few seconds, or at a tap. No clock, chart or keypad.
        this.desk.hide();
        if (prev.phase !== 'intro') { this.lost = []; this.stage.resetAttempt(s); }
        this.audio.setMusic('play');
        const lineKey = cardLineKey(s.missionIndex, this.ctrl.routes.length);
        const go = () => { if (this.ctrl.state.token === tok && this.ctrl.state.phase === 'brief' && !this.ctrl.state.paused) { this.seq?.skip(); disp({ type: 'BRIEF_DONE', token: tok }); } };
        this.card = new MissionCard(this.o.ui, { index: s.missionIndex, name: r.name, lineKey, divers: r.pickups.map((p) => p.name as string), onTap: go, onPause: () => this.pause() });
        this.announce(T('cardA11y', { mission: T('missionNo', { n: s.missionIndex + 1 }), line: T(lineKey) }));
        const voKey = cardVoiceKey(this.ctrl.teaching[s.missionIndex].theme);
        this.voice(voKey);
        this.run(this.stage.briefSeq(), 'brief', () => undefined);
        // Count only unpaused, visible time: an event sent while paused would be dropped and leave the card stuck.
        // 3.6 s, or long enough for the spoken line to finish (never past 4.5 s). Under reduced motion the card is a
        // still picture that waits for the child's tap (or Enter).
        if (isReduced()) break;
        const spoken = this.ctrl.state.settings.sound && I18n.voice(voKey) ? lineSeconds(voKey) + 0.35 : 0;
        const hold = Math.min(4.5, Math.max(CARD_SECONDS, spoken)) * 1000;
        let waited = 0;
        let last = performance.now();
        const tick = () => {
          if (this.ctrl.state.token !== tok || this.ctrl.state.phase !== 'brief') return;
          const now = performance.now();
          if (!this.ctrl.state.paused && document.visibilityState === 'visible') waited += now - last;
          last = now;
          this.card?.setProgress(waited / hold);
          if (waited >= hold) go();
          else setTimeout(tick, 50);
        };
        setTimeout(tick, 50);
        break;
      }
      case 'practice': {
        this.desk.hide();
        this.practice = new Practice(this.o.ui, () => disp({ type: 'PRACTICE_DONE' }), (n) => this.audio.play(n), (key) => this.voice(key, true));
        break;
      }
      case 'plan': {
        this.hud.hide();
        if (prev.phase === 'retry' || prev.phase === 'title') { this.lost = []; this.stage.resetAttempt(s); this.map.resetAttempt(s); }
        this.audio.setMusic('calc');
        this.equation = '';
        this.hud.setEquation('');
        // From the mission card (desk hidden): the islands become the chart, then the question and the keypad.
        this.showDesk('plan', s, !this.desk.visible);
        // the question is on the chart; its voice plays without a second copy in a caption box
        this.voice('planQuestion');
        break;
      }
      case 'target': {
        const call = this.nameCall(s);
        if (prev.phase === 'plan') {
          // the plan's lines give way to the shot (the diver's name first, then the first-shot coaching)
          if (s.edgeIndex === 0 && s.missionIndex === 0 && !this.firedOnce) {
            if (call) this.say(call, true);
            this.say({ speaker: 'spkBase', key: 'voFireFirst' }, !call);
          } else {
            this.captions.clear();
            if (call) this.say(call);
          }
          this.audio.play('spoolWind');
          this.audio.play('pinLock');
          this.announce(T('a11yLoaded', { n: s.loaded, target: targetLabel(r, s.edgeIndex) }));
        }
        if (prev.phase === 'slide') this.afterLeg(s, prev);
        if (prev.phase === 'slide' && r.edges[s.edgeIndex].to === 0) this.say({ speaker: 'spkBase', key: 'voLastLeg' });
        // after the last diver's line (queued, never over it), the Lighthouse calls out who to reach next
        if (call && (prev.phase === 'slide' || prev.phase === 'title')) this.say(call);
        if (prev.phase === 'title') { this.stage.restoreProgress(s); this.map.restoreProgress(s); }
        this.audio.setMusic('play');
        const stage = this.stage;
        if (this.mapMode) {
          this.showDesk('map', s);
          this.desk.updateMap(r, s, this.equation || null, true);
        } else {
          this.desk.hide();
          this.hud.show();
        }
        this.run(stage.aimSeq(s), 'target', () => {
          this.ctrl.settled();
          this.announce(T('a11yFireReady', { target: targetLabel(r, s.edgeIndex) }));
          if (this.mapMode) this.desk.focusPrimary(); else this.hud.fire.focus({ preventScroll: true });
        }, stage);
        break;
      }
      case 'flight': {
        this.firedOnce = true;
        const shot = s.shot!;
        const stage = this.stage;
        this.run(stage.flightSeq(s, shot,
          () => disp({ type: 'LATCH', token: tok }),
          () => disp({ type: 'FLIGHT_FAILED', token: tok })), 'flight', () => undefined, stage);
        break;
      }
      case 'slide': {
        const shot = prev.shot ?? s.shot;
        if (!shot) break;
        const before = shot.before, after = s.remaining;
        this.equation = `${before} − ${shot.required} = ${after} ${T('units')}`;
        this.hud.setEquation(this.equation);
        if (this.desk.mode === 'map') this.desk.updateMap(r, s, this.equation, true);
        this.announce(T('a11yLatched', { a: before, b: shot.required, c: after }));
        if (s.revealedEdges.length !== prev.revealedEdges.length) { this.desk.describe(s.revealedEdges); this.audio.play('reveal'); }
        const to = r.posts[r.edges[shot.edgeIndex].to];
        const joiner = to.kind === 'diver' && to.name && !s.collectedIds.includes(to.name) ? to.name : null;
        const riders = ['op', ...s.collectedIds];
        const stage = this.seqStage && this.seqPhase === null ? this.seqStage : this.stage;
        this.run(stage.slideSeq(s, shot, riders, joiner), 'slide', (t) => disp({ type: 'SLIDE_DONE', token: t }), stage);
        break;
      }
      case 'shotFail': {
        const shot = s.shot!;
        this.hud.hide();
        const stage = this.stage;
        this.audio.play('failMech');
        this.say({ speaker: 'spkBase', key: failKey(shot.outcome) }, true);
        this.run(stage.shotFailSeq(s, shot), 'shotFail', () => {
          this.showDesk('fail', this.ctrl.state);
          this.desk.chart.showFail(shot);
          // the check-style hint: its words are on the card, so it is spoken with no caption box repeating them
          const d = this.ctrl.state.failure?.diagnosis;
          if (d) this.voice(d.hintKey);
        }, stage);
        break;
      }
      case 'tideFail': {
        this.hud.hide();
        this.desk.hide();
        const f = s.failure!;
        if (f.kind === 'tideIsland' && f.name) this.lost = [...this.lost, f.name];
        this.audio.play(f.kind === 'tideBase' ? 'gateShut' : 'tideRush');
        this.announce(f.kind === 'tideBase' ? T('gateClosed') : T('tideReached', { name: f.name ?? '' }));
        this.say({ speaker: 'spkBase', key: f.kind === 'tideBase' ? 'voGateLost' : 'voTideLost' }, true);
        this.run(this.world ? this.world.tideFailSeq(s, f) : this.map.tideFailSeq(s, f), 'tideFail', (t) => disp({ type: 'TIDE_DONE', token: t }), this.world ?? this.map);
        break;
      }
      case 'retry': {
        this.hud.hide();
        this.audio.setMusic('calc');
        this.showDesk('retry', s);
        const f = s.failure;
        const chart = this.desk.chart;
        chart.clearMarks();
        if (f?.shot) chart.showFail(f.shot);
        if (f?.diagnosis) {
          if (f.diagnosis.highlightEdges.length) chart.highlight(f.diagnosis.highlightEdges);
          if (f.level === 2 || f.diagnosis.showLoop) chart.trace();
          if (f.level === 2) this.voice('traceNote'); // on the card too: voice only
        }
        if (f && (f.kind === 'tideIsland' || f.kind === 'tideBase')) {
          chart.setProgress({ revealed: [], done: 0, safe: [], flooded: f.name ? [f.name] : [], next: null });
        }
        break;
      }
      case 'success': {
        this.hud.hide();
        this.audio.play('returnCadence');
        this.announce(T('a11yHome'));
        this.say({ speaker: 'spkBase', key: 'voHome' }, true);
        this.audio.setMusic('play');
        const stage = this.world ?? this.map;
        this.run(stage.successSeq(s), 'success', () => {
          this.showDesk('success', this.ctrl.state);
          this.desk.chart.setGold(true);
        }, stage);
        break;
      }
      case 'transition': {
        this.desk.hide();
        this.lost = [];
        this.stage.resetAttempt(s);
        this.run(this.stage.transitionSeq(s.missionIndex, s.mode === 'replay'), 'transition', (t) => disp({ type: 'TRANSITION_DONE', token: t }));
        break;
      }
      case 'finale': {
        this.desk.hide();
        this.audio.setMusic('finale');
        this.run(this.stage.finaleSeq(), 'finale', (t) => disp({ type: 'FINALE_DONE', token: t }));
        break;
      }
      case 'recap': {
        this.desk.hide();
        this.audio.setMusic('title');
        this.say({ speaker: 'spkBase', key: 'voRecap' }, true);
        this.recap = new Recap(this.o.ui, this.ctrl.routes, this.ctrl.teaching, s.progress.best, {
          replay: (i) => disp({ type: 'REPLAY', missionIndex: i }),
          playAgain: () => this.confirmNewRun(() => disp({ type: 'PLAY_AGAIN' })),
          home: () => disp({ type: 'HOME' }),
        });
        break;
      }
      default:
        break;
    }
    void ev;
  }

  /** After a leg lands: one rescue, once, and the "[Name] joined!" note. */
  private afterLeg(s: Readonly<GameState>, prev: Readonly<GameState>): void {
    const r = this.route;
    if (s.joined) {
      showToast(this.o.ui, T('joined', { name: s.joined }));
      this.stats.toasts++;
      this.audio.play('joinNote');
      this.announce(T('a11yJoined', { name: s.joined, n: s.collectedIds.length }));
    } else {
      const reached = r.posts[r.edges[prev.edgeIndex].to];
      // the spoken caption says it; no second copy in a toast
      if (reached.kind === 'relay') { this.announce(T('a11yRelay')); this.say({ speaker: 'spkBase', key: 'relayTurn' }); }
    }
    this.syncChartProgress(s);
  }

  private syncChartProgress(s: Readonly<GameState>): void {
    const r = this.route;
    const p = {
      revealed: s.revealedEdges, done: s.phase === 'success' ? r.edges.length : s.edgeIndex, safe: s.collectedIds,
      flooded: this.lost, next: s.phase === 'target' ? r.edges[s.edgeIndex].to : null,
    };
    this.desk.chart.setProgress(p);
    this.hud.mini.setProgress(p);
  }

  private showDesk(mode: Parameters<Desk['setMode']>[0], s: Readonly<GameState>, reveal = false): void {
    const wasHidden = !this.desk.visible;
    this.desk.show();
    if (mode === 'plan' || (mode === 'retry' && s.failure?.kind !== 'tideIsland')) this.desk.chart.clearMarks();
    this.syncChartProgress(s);
    this.desk.describe(s.revealedEdges);
    this.desk.setMode(mode, s, reveal);
    this.frameChart(!wasHidden || isReduced());
  }

  /** Point the 3D camera so the islands sit exactly under the chart (orthographic, north up). */
  private frameChart(instant: boolean): void {
    if (!this.world) return;
    const host = this.desk.chart.svg.parentElement as HTMLElement;
    const rect = host.getBoundingClientRect();
    const seq = this.world.surveyView(rect, instant);
    if (!this.seq) { this.seq = seq; this.seqPhase = null; }
  }

  private openInspect(): void {
    const s = this.ctrl.state;
    if (!['target', 'flight', 'slide'].includes(s.phase) || this.mapMode) return;
    this.hud.hide();
    this.desk.show();
    this.syncChartProgress(s);
    this.desk.setMode('inspect', s);
  }

  private closeInspect(): void {
    if (this.desk.mode !== 'inspect') return;
    this.desk.hide();
    if (['target', 'flight', 'slide'].includes(this.ctrl.state.phase)) this.hud.show();
  }

  // ------------------------------------------------------------------ captions, a11y
  /** Speak a line (caption, and the clip when one exists). Silent while a skipped sequence fast-forwards. */
  say(line: Line, interrupt = false): void {
    if (this.muteSay) return;
    this.captions.say(line, undefined, interrupt);
  }

  /**
   * A line whose words are already on screen (the mission card, the practice instruction, the planning question):
   * its recorded voice plays when there is one, with no caption box repeating the text.
   */
  private voice(key: string, afterCurrent = false): void {
    // Practice lines wait for the one still being spoken instead of cutting it off (only the newest one waits).
    const cur = this.voiceClip;
    if (afterCurrent && cur && !cur.paused && !cur.ended) {
      this.voiceNext = key;
      cur.addEventListener('ended', () => {
        if (this.voiceClip === cur && this.voiceNext === key) { this.voiceNext = null; this.voice(key); }
      }, { once: true });
      return;
    }
    this.stopVoice();
    if (this.muteSay || !this.ctrl.state.settings.sound || !I18n.voice(key)) return;
    const a = I18n.say(key);
    if (!a) return;
    a.volume = this.audio.speechVolume();
    this.voiceClip = a;
  }

  private stopVoice(): void {
    this.voiceNext = null;
    if (!this.voiceClip) return;
    try { this.voiceClip.pause(); } catch { /* already stopped */ }
    this.voiceClip = null;
  }

  /**
   * The Lighthouse calling the diver this rope must reach ("Reach Tarun!"), so players hear each name as well as
   * read it. Voice only (the name is on the HUD); none for a relay or Base, with sound off, or without a recording.
   */
  private nameCall(s: Readonly<GameState>): Line | null {
    const post = this.route.posts[this.route.edges[s.edgeIndex].to];
    if (post.kind !== 'diver' || !post.name || !this.ctrl.state.settings.sound) return null;
    const key = `call${post.name}`;
    return I18n.voice(key) ? { speaker: 'spkBase', key, quiet: true } : null;
  }

  /** Whether the player has fired a rope yet this run (the first shot is coached). */
  private firedOnce = false;

  announce(text: string): void {
    const el = this.o.live;
    el.textContent = '';
    requestAnimationFrame(() => { el.textContent = text; });
  }

  // ------------------------------------------------------------------ title, pause, settings
  private startPressed(): void {
    this.audio.unlock();
    this.confirmNewRun(() => this.dispatch({ type: 'START' }));
  }

  private confirmNewRun(go: () => void): void {
    if (!this.ctrl.state.canContinue && this.ctrl.state.phase !== 'recap') { go(); return; }
    if (this.ctrl.state.phase === 'recap') { go(); return; }
    this.dialogs.confirm('confirmNewTitle', 'confirmNewBody', 'btnStartOver', () => { this.dialogs.close(); go(); }, () => this.dialogs.close());
  }

  private openSettings(): void {
    this.dialogs.showSettings(this.ctrl.state.settings, {
      close: () => { this.dialogs.close(); this.title.setSound(this.ctrl.state.settings.sound); },
      change: (patch) => this.dispatch({ type: 'SETTINGS', patch }),
      // the opening story plays only the first time; it can be watched again from here
      watchStory: this.ctrl.state.phase === 'title' ? () => { this.dialogs.close(); this.audio.unlock(); this.dispatch({ type: 'WATCH_STORY' }); } : undefined,
      // the home screen has one Start button; replacing saved progress is here, behind a confirmation
      startOver: this.ctrl.state.phase === 'title' && this.ctrl.state.canContinue ? () => { this.audio.unlock(); this.confirmNewRun(() => this.dispatch({ type: 'START' })); } : undefined,
    });
  }

  pause(): void {
    const s = this.ctrl.state;
    if (!ACTIVE.includes(s.phase) || s.paused) return;
    this.ctrl.dispatch({ type: 'PAUSE' });
  }

  private onPause(paused: boolean): void {
    this.audio.pause(paused);
    this.captions.pauseAudio(paused);
    if (this.voiceClip) { if (paused) this.voiceClip.pause(); else void this.voiceClip.play().catch(() => undefined); }
    if (paused) {
      const s = this.ctrl.state;
      this.dialogs.showPause(s.settings, {
        canRestart: !['intro', 'brief', 'practice', 'finale', 'recap'].includes(s.phase),
        resume: () => this.resume(),
        restart: () => this.dialogs.confirm('confirmRestartTitle', 'confirmRestartBody', 'btnRestartConfirm', () => {
          this.dialogs.close();
          this.lost = [];
          this.dispatch({ type: 'RESTART_MISSION' });
          this.ctrl.dispatch({ type: 'RESUME' });
        }, () => this.onPause(true)),
        home: () => {
          const active = ['plan', 'target', 'flight', 'slide'].includes(this.ctrl.state.phase);
          const go = () => { this.dialogs.close(); this.ctrl.dispatch({ type: 'HOME' }); };
          if (active) this.dialogs.confirm('confirmHomeTitle', 'confirmHomeBody', 'btnLeave', go, () => this.onPause(true));
          else go();
        },
        change: (patch) => this.dispatch({ type: 'SETTINGS', patch }),
      });
    } else if (this.dialogs.isOpen) {
      this.dialogs.close();
    }
  }

  private resume(): void {
    // Input comes back only once focus has returned to the page.
    this.ctrl.hold('resume', true);
    this.dialogs.close();
    this.ctrl.dispatch({ type: 'RESUME' });
    const release = () => {
      if (document.hasFocus() || document.visibilityState === 'visible') this.ctrl.hold('resume', false);
      else window.addEventListener('focus', () => this.ctrl.hold('resume', false), { once: true });
    };
    requestAnimationFrame(() => requestAnimationFrame(release));
  }

  private applySettings(st: GameState['settings'], prev?: GameState['settings']): void {
    this.audio.apply(st);
    this.captions.setVisible(st.captions);
    setReducedMotion(st.reducedMotion);
    this.o.app.classList.toggle('reduce-motion', st.reducedMotion);
    if (prev && prev.reducedMotion !== st.reducedMotion && this.ctrl.state.phase === 'target') {
      // The leg view changes between the 3D follow and the chart; re-enter the aim cleanly.
      const s = this.ctrl.state;
      if (this.mapMode) { this.hud.hide(); this.showDesk('map', s); } else { this.desk.hide(); this.hud.show(); }
    }
  }

  // ------------------------------------------------------------------ input
  private bindInput(): void {
    // Held keys never repeat an action.
    this.scope.on(window, 'keydown', (e) => {
      const k = e as KeyboardEvent;
      if (k.repeat && (k.key === 'Enter' || k.key === ' ')) { k.preventDefault(); k.stopPropagation(); }
    }, { capture: true });
    this.scope.on(window, 'keydown', (e) => this.onKey(e as KeyboardEvent));
    this.scope.on(document, 'visibilitychange', () => {
      const hidden = document.visibilityState === 'hidden';
      this.ctrl.hold('hidden', hidden);
      if (hidden) {
        this.ctrl.saveClock();
        if (['plan', 'target', 'flight', 'slide', 'intro', 'brief', 'transition', 'finale'].includes(this.ctrl.state.phase)) this.pause();
      }
    });
    // A cinematic waits for the player: leaving the window pauses the story, the card and the cut-scenes.
    this.scope.on(window, 'blur', () => {
      if (CINEMATIC.includes(this.ctrl.state.phase) && !this.dialogs.isOpen) this.pause();
    });
    const onResize = () => {
      this.ctrl.hold('resize', true);
      this.inputBlocked = true;
      clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.world?.resize();
        this.desk.chart.layout();
        this.hud.mini.layout();
        if (this.desk.visible) this.frameChart(true);
        this.inputBlocked = false;
        this.ctrl.hold('resize', false);
      }, 320);
    };
    // Closing or reloading the page keeps the tide where it was.
    this.scope.on(window, 'pagehide', () => this.ctrl.saveClock());
    this.scope.on(window, 'resize', onResize);
    this.scope.on(window, 'orientationchange', onResize);
    // Background canvas clicks do nothing (no tap-through into the world).
    this.scope.on(this.o.app.querySelector('#world') as HTMLElement, 'pointerdown', (e) => e.preventDefault());
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    const s = this.ctrl.state;
    if (this.dialogs.isOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.dialogs.kind === 'pause') this.resume();
        else if (this.dialogs.kind === 'confirm' && s.paused) this.onPause(true);
        else this.dialogs.close();
      }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); this.pause(); return; }
    if (this.inputBlocked || s.paused) return;
    const active = document.activeElement as HTMLElement | null;
    const onButton = !!active && (active.tagName === 'BUTTON' || active.getAttribute('role') === 'button' || active.tagName === 'INPUT');
    const digit = /^[0-9]$/.test(e.key) ? Number(e.key) : null;
    if (s.phase === 'practice') {
      if (this.practice?.onKey(e, onButton)) e.preventDefault();
      return;
    }
    if (s.phase === 'brief' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.card?.el.dispatchEvent(new Event('pointerdown')); return; }
    if (s.phase === 'plan' && this.desk.revealing) { this.desk.finishReveal(); if (digit === null) { e.preventDefault(); return; } }
    if (s.phase === 'plan') {
      if (digit !== null) { e.preventDefault(); this.dispatch({ type: 'KEY', digit }); return; }
      if (e.key === 'Backspace') { e.preventDefault(); this.dispatch({ type: 'ERASE' }); return; }
      if (e.key === 'Delete') { e.preventDefault(); this.dispatch({ type: 'CLEAR' }); return; }
      if (e.key === 'Enter' && (!onButton || active?.classList.contains('key'))) { e.preventDefault(); this.dispatch({ type: 'LOAD' }); return; }
    }
    if (s.phase === 'target' && e.key === ' ') {
      const fireFocused = active?.getAttribute('data-testid') === 'fire';
      if (!onButton || fireFocused) { e.preventDefault(); this.dispatch({ type: 'FIRE' }); }
    }
  }

  /** The 3D context was lost or restored: freeze time and input until it is back (the clock holds 'context'). */
  contextLost(lost: boolean): void {
    if (lost === this.ctxLost) return;
    this.ctxLost = lost;
    this.ctrl.hold('context', lost);
    this.inputBlocked = lost;
    if (lost) {
      this.ctxNote = h('div', { class: 'ctx-lost', role: 'status', 'data-testid': 'ctx-lost' }, T('ctxLost'));
      this.o.ui.appendChild(this.ctxNote);
      this.announce(T('ctxLost'));
    } else {
      this.ctxNote?.remove();
      this.ctxNote = null;
      if (this.desk.visible) this.frameChart(true);
    }
  }

  /** Test hook: number of listeners held by long-lived scopes (to catch duplicates across restarts). */
  listenerCount(): number {
    return this.scope.size;
  }

  dispose(): void {
    this.stop();
    this.scope.dispose();
    this.desk.dispose();
    this.hud.dispose();
    this.dialogs.dispose();
    this.practice?.dispose();
    this.recap?.dispose();
  }

  /** The tiny DOM element used for world-anchored labels. */
  static floatLayer(parent: HTMLElement): HTMLElement {
    const el = h('div', { class: 'layer', 'aria-hidden': 'true' });
    parent.appendChild(el);
    return el;
  }
}

function phaseChanged(ev: GameEvent | { type: 'TICK' }): boolean {
  return ['RETRY', 'RETRY_UNTIMED', 'RESTART_MISSION', 'CONTINUE', 'START', 'PLAY_AGAIN', 'REPLAY'].includes(ev.type);
}

export { postLabel };
