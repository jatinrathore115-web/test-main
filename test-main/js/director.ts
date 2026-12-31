// The director: renders controller state. It mounts the right screens, runs stage sequences with the transition
// token they were started under, routes input (touch, mouse and keyboard share one action path), and holds the
// clock for anything that blocks input: pause, hidden tabs, resizing, context loss and settling panels.
//
// It follows the game script: title -> the story (S01-S11, one beat per page) -> How to play (paged) -> the Help
// shots -> three map steps (Next) -> the question -> one FIRE per side -> (a fall, the boat, the hint, Try Again)
// -> the win with its reasoning -> the radio link (Next) -> ... -> the ending (two beats) -> What you learnt (paged).

import { Audio } from './audio/audio';
import { legEquation, ropeMasked, type GameController, type GameEvent, type GameState, type Phase } from './game/controller';
import type { Route } from './game/route';
import type { Seq } from './game/sequence';
import { Captions, lineSeconds, type Line } from './ui/captions';
import { STORY, failKey, rescueNowKey, type StoryEvent } from './game/script';
import { Desk, postLabel, targetLabel } from './ui/desk';
import { h, Scope } from './ui/dom';
import { Hud } from './ui/hud';
import { HowTo } from './ui/howto';
import { Pager, StoryOverlay } from './ui/pager';
import { isReduced, setReducedMotion } from './ui/motion';
import { Dialogs, LEARN_KEYS, Recap, SkipButton, TitleScreen } from './ui/screens';
import { MISSION_SKY, type Stage, type StageEnv, type TideView } from './world/stage';

const ACTIVE: Phase[] = ['intro', 'howto', 'brief', 'plan', 'target', 'flight', 'slide', 'shotFail', 'retry', 'success', 'transition', 'finale'];
const SKIPPABLE: Phase[] = ['transition', 'finale'];
const SPEED_SCALED: Phase[] = ['flight', 'slide'];
/** Cinematic phases that pause when the window loses focus. */
const CINEMATIC: Phase[] = ['intro', 'brief', 'transition', 'finale'];
const SAGAR = 'spkSagar';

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
  private howto: HowTo | null = null;
  private voiceClip: HTMLAudioElement | null = null;
  private recap: Recap | null = null;
  private world: Stage | null;
  private map: Stage;
  private audio: Audio;
  private scope = new Scope();
  private seq: Seq | null = null;
  private seqPhase: Phase | null = null;
  private seqStage: Stage | null = null;
  /** The boat scene after a fall: it can be tapped (or skipped) away. */
  private howtoFrames = 0;
  private boatSkippable = false;
  private lastFrame = 0;
  private raf = 0;
  private equation = '';
  private resizeTimer = 0;
  private inputBlocked = false;
  private routeIndex = -1;
  private env: StageEnv;
  private running = false;
  private titleNotice: string | null = null;
  private ctxLost = false;
  private muteSay = false;
  private ctxNote: HTMLElement | null = null;
  private timers: number[] = [];
  /** Page controls of the current screen (story, map steps, cut-scenes, recap); replaced on every screen change. */
  private pager: Pager | null = null;
  private overlay: StoryOverlay | null = null;
  private beat = 0;
  /** The map step being shown (0-2), or -1 once the question is up. */
  private surveyAt = -1;
  /** A cut-scene waiting for Next at a hold point (its sequence is not fed time meanwhile). */
  private held: (() => void) | null = null;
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
      story: (ev) => this.storyEvent(ev),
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
      watch: () => { this.audio.unlock(); this.dispatch({ type: 'WATCH_STORY' }); },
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
    this.bindInput();
    this.applySettings(this.ctrl.state.settings);
  }

  get stage(): Stage {
    // Map view, or reduced motion during the legs: the chart carries the action over a still overhead world.
    if (!this.world) return this.map;
    const leg = ['target', 'flight', 'slide'].includes(this.ctrl.state.phase);
    return leg && isReduced() ? this.map : this.world;
  }

  private get mapMode(): boolean {
    return this.stage === this.map;
  }

  get route(): Route {
    return this.ctrl.route;
  }

  dispatch(ev: GameEvent): boolean {
    if (this.inputBlocked && ['KEY', 'ERASE', 'CLEAR', 'LOAD', 'FIRE', 'RETRY', 'NEXT', 'FINISH', 'HOWTO_DONE'].includes(ev.type)) return false;
    // the map steps come before the question: no answer can be typed or loaded until it is up
    if (this.surveyAt >= 0 && ['KEY', 'ERASE', 'CLEAR', 'LOAD'].includes(ev.type)) return false;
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
    if (this.seq && !this.seq.done && !this.held) {
      const k = this.seqPhase && SPEED_SCALED.includes(this.seqPhase) ? s.speed : 1;
      this.seq.update(dt * k);
    }
    const sky = this.skyView();
    // How to play covers the 3D view with its own card: after a few frames the world holds its last picture, so a
    // slow device spends every frame on the lesson's own timeline instead of drawing a scene nobody can see
    this.howtoFrames = s.phase === 'howto' ? this.howtoFrames + 1 : 0;
    if (this.howtoFrames < 20) this.world?.update(dt, s, sky);
    if (this.map !== this.world) this.map.update(dt, s, sky);
    this.audio.tick();
    this.refreshPanels(dt);
  }

  /** The mission's fixed light and weather. No tide, no clock: nothing changes with thinking time. */
  private skyView(): TideView {
    const s = this.ctrl.state, r = this.route;
    const sky = MISSION_SKY[Math.min(MISSION_SKY.length - 1, Math.max(0, s.missionIndex))];
    return { flood: r.pickups.map(() => 0), day: sky.day, weather: sky.weather, collected: s.collectedIds, lost: [] };
  }

  private refreshPanels(dt: number): void {
    const s = this.ctrl.state, r = this.route;
    if (!this.desk.visible && !this.hud.visible) return;
    const busy = s.phase !== 'target' || this.ctrl.clock.isHeld('settle');
    if (this.hud.visible) this.hud.update(r, s, busy, s.paused ? 0 : dt);
    if (this.desk.mode === 'map') this.desk.updateMap(r, s, this.equation || null, busy, s.paused ? 0 : dt);
    const marks = (this.mapMode ? this.map : this.world ?? this.map) as Stage & { riders?: () => import('./ui/chart').RiderMark[] };
    if (marks.riders) {
      const list = marks.riders();
      this.hud.mini.setRiders(list);
      if (this.desk.visible && (this.desk.mode === 'inspect' || this.desk.mode === 'map')) this.desk.chart.setRiders(list);
    }
  }

  // ------------------------------------------------------------------ sequences
  private run(seq: Seq, phase: Phase, onEnd: (token: number) => void, stage: Stage = this.stage, skippable = SKIPPABLE.includes(phase)): void {
    this.seq?.cancel();
    const token = this.ctrl.state.token;
    this.seq = seq;
    this.seqPhase = phase;
    this.seqStage = stage;
    this.boatSkippable = phase === 'shotFail' && skippable;
    this.stats.seqs++;
    seq.onEnd(() => {
      // Lines from the skipped part are dropped; lines from whatever comes next play normally.
      this.muteSay = false;
      if (this.seq === seq) { this.seq = null; this.seqPhase = null; this.boatSkippable = false; }
      if (this.ctrl.state.token === token) onEnd(token);
    });
    if (skippable) this.skip.show(() => this.skipNow());
    else this.skip.hide();
  }

  private skipNow(): void {
    const seq = this.seq;
    if (!seq || !this.seqPhase) return;
    if (!SKIPPABLE.includes(this.seqPhase) && !this.boatSkippable) return;
    this.captions.clear();
    this.audio.loop('engine', false);
    this.audio.loop('wind', false);
    this.audio.loop('boat', false);
    this.muteSay = true;
    seq.skip();
    this.muteSay = false;
  }

  private cancelSeq(): void {
    this.seq?.cancel();
    this.seq = null;
    this.seqPhase = null;
    this.boatSkippable = false;
    this.skip.hide();
  }

  /** A timeout that only fires while this state token is current (cleared on every screen change). */
  private later(ms: number, fn: () => void): void {
    const tok = this.ctrl.state.token;
    this.timers.push(window.setTimeout(() => { if (this.ctrl.state.token === tok) fn(); }, ms));
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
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

  private setEquation(text: string): void {
    this.equation = text;
    this.hud.setEquation(text);
  }

  private enter(s: Readonly<GameState>, prev: Readonly<GameState>, ev: GameEvent | { type: 'TICK' }): void {
    const phase = s.phase;
    const keepSeq = (prev.phase === 'flight' && phase === 'slide');
    if (!keepSeq) this.cancelSeq();
    this.clearTimers();
    // A new screen stops the last one's lines (cinematic and gameplay lines carry on through the shot and slide).
    if (['title', 'howto', 'retry', 'recap', 'transition', 'intro', 'brief', 'finale', 'plan'].includes(phase)) this.captions.clear();
    if (phase !== 'howto') { this.howto?.dispose(); this.howto = null; }
    this.pager?.dispose();
    this.pager = null;
    this.held = null;
    this.surveyAt = -1;
    delete this.o.app.dataset.beat;
    if (prev.phase === 'intro' && phase !== 'intro') (this.world ?? this.map).storyEnd();
    if (!['intro', 'transition', 'finale'].includes(phase)) { this.overlay?.dispose(); this.overlay = null; } else this.overlay?.clear();
    this.stopVoice();
    if (phase !== 'recap') { this.recap?.dispose(); this.recap = null; }
    if (phase !== 'title') this.title.hide();
    // map view: its still pictures belong to the home screen, the story and the boat only
    if (!['title', 'intro', 'brief', 'shotFail'].includes(phase)) this.map.backdrop?.(null);
    // the subtraction belongs to one try of one mission
    if (!['target', 'flight', 'slide', 'shotFail'].includes(phase)) this.setEquation('');
    const r = this.route;
    const disp = (e: GameEvent) => this.ctrl.dispatch(e);
    this.o.app.dataset.phase = phase;
    const inMission = ['plan', 'target', 'flight', 'slide', 'shotFail', 'retry', 'success'].includes(phase);
    if (!inMission) this.hud.hide();

    switch (phase) {
      case 'title': {
        this.desk.hide();
        this.audio.stopAll();
        // the home scene is built from Mission 1's islands
        if (this.routeIndex !== 0) this.setMission(0);
        this.world?.titleView();
        this.map.titleView();
        // without the 3D scene, the home screen shows a still picture of it
        if (!this.world) this.map.backdrop?.('home');
        this.title.show({ sound: s.settings.sound, notice: this.titleNotice, storySeen: s.progress.storySeen });
        this.titleNotice = null;
        break;
      }
      case 'intro': {
        this.desk.hide();
        this.stage.resetAttempt(s);
        this.audio.setMusic('off');
        // the story, one beat per page (S01-S11): Next, Back, Replay, dots, and Skip at the top right
        this.ensureOverlay();
        this.pager = new Pager(this.o.ui, {
          back: () => this.playBeat(this.beat - 1),
          replay: () => this.playBeat(this.beat),
          next: () => (this.beat < STORY.length - 1 ? this.playBeat(this.beat + 1) : this.endStory()),
          blocked: () => this.dialogs.isOpen || this.ctrl.state.paused,
        }, 'pager--story');
        this.playBeat(0);
        break;
      }
      case 'howto': {
        // S09/S10 on every new game, Play Again included. It waits for "Let's Rescue!".
        this.desk.hide();
        this.audio.setMusic('calc');
        // Skip goes to the last page (the star rule and "Let's Rescue!"): the rule is always shown once
        const showSkip = () => this.skip.show(() => { this.captions.clear(); this.howto?.skipToEnd(); this.skip.hide(); });
        this.howto = new HowTo(this.o.ui, {
          say: (key) => this.say({ speaker: SAGAR, key, quiet: true }, true),
          sfx: (name, opts) => this.audio.play(name, opts),
          done: () => this.dispatch({ type: 'HOWTO_DONE' }),
          blocked: () => this.dialogs.isOpen || this.ctrl.state.paused,
          // Skip is not offered on the last page (it already is the end)
          onPage: (i, n) => { if (i === n - 1) this.skip.hide(); else showSkip(); },
        });
        break;
      }
      case 'brief': {
        // Meet the team: the camera visits each diver (flare, "Help!", name tag), then rises to the map.
        this.desk.hide();
        this.stage.resetAttempt(s);
        this.map.resetAttempt(s);
        this.audio.setMusic('play');
        // map view: a designed picture of the team waving their flares (never a caption on an empty background)
        if (!this.world) this.map.backdrop?.('shot5');
        const stage = this.world ?? this.map;
        this.run(stage.briefSeq(), 'brief', (t) => disp({ type: 'BRIEF_DONE', token: t }), stage);
        break;
      }
      case 'plan': {
        this.hud.hide();
        if (prev.phase === 'retry' || prev.phase === 'title') { this.stage.resetAttempt(s); this.map.resetAttempt(s); }
        this.audio.setMusic('calc');
        if (prev.phase === 'brief') {
          // three map steps over the same view, each with Sagar's line and Next; then the question (a retry goes
          // straight to the question and never replays them)
          this.showDesk('survey', s);
          this.pager = new Pager(this.desk.surveyNav ?? this.o.ui, {
            back: () => this.surveyStep(this.surveyAt - 1),
            replay: () => this.surveyStep(this.surveyAt),
            next: () => (this.surveyAt < 2 ? this.surveyStep(this.surveyAt + 1) : this.askQuestion()),
            blocked: () => this.dialogs.isOpen || this.ctrl.state.paused,
          }, 'pager--survey');
          this.surveyStep(0);
        } else this.askQuestion();
        break;
      }
      case 'target': {
        if (prev.phase === 'plan') {
          this.captions.clear();
          this.audio.play('spoolWind');
          this.audio.play('pinLock');
          this.announce(T('a11yLoaded', { n: s.loaded, target: targetLabel(r, s.edgeIndex) }));
          this.desk.clearTally();
        }
        if (prev.phase === 'slide') this.afterLeg(s, prev);
        if (prev.phase === 'plan' && s.edgeIndex > 0) this.setEquation(''); // Skip to the last side: the earlier sides were checked already
        // Before each side: "Let's rescue [name] now!", "No one is here…", or "Everyone is with me…"
        this.say(this.legLine(s));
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
        const shot = s.shot!;
        const stage = this.stage;
        this.run(stage.flightSeq(s, shot,
          () => disp({ type: 'LATCH', token: s.token }),
          () => disp({ type: 'FLIGHT_FAILED', token: s.token })), 'flight', () => undefined, stage);
        break;
      }
      case 'slide': {
        const shot = prev.shot ?? s.shot;
        if (!shot) break;
        const before = shot.before, after = s.remaining;
        // "Rope left" drops and the subtraction shows: 54 − 5 = 49 km before the first unknown side, masked from it on
        this.setEquation(legEquation(r, shot.edgeIndex, before, after, T('km')));
        if (this.desk.mode === 'map') this.desk.updateMap(r, s, this.equation, true);
        this.announce(ropeMasked(r, s) ? T('a11yMasked') : T('a11yLatched', { a: before, b: shot.required, c: after }));
        if (s.revealedEdges.length !== prev.revealedEdges.length) { this.desk.describe(s.revealedEdges); this.audio.play('reveal'); }
        const to = r.posts[r.edges[shot.edgeIndex].to];
        const joiner = to.kind === 'diver' && to.name && !s.collectedIds.includes(to.name) ? to.name : null;
        const riders = ['op', ...s.collectedIds];
        const stage = this.seqStage && this.seqPhase === null ? this.seqStage : this.stage;
        this.run(stage.slideSeq(s, shot, riders, joiner), 'slide', (t) => disp({ type: 'SLIDE_DONE', token: t }), stage);
        break;
      }
      case 'shotFail': {
        // The rope shows the mistake: the fall (Rope left 0 km in red when it ran out), the splash, then the boat.
        const shot = s.shot!;
        const stage = this.world ?? this.map;
        this.setEquation(''); // the last subtraction belongs to the previous side: this FIRE did not land
        if (this.mapMode && this.desk.mode === 'map') this.desk.updateMap(r, s, this.equation || null, true);
        this.say({ speaker: SAGAR, key: failKey(shot.outcome) }, true);
        this.run(stage.shotFailSeq(s, shot), 'shotFail', (tok) => {
          if (this.ctrl.state.token !== tok) return;
          this.hud.hide();
          if (this.desk.mode === 'map') this.desk.hide();
          this.run(stage.boatSeq(this.ctrl.state, shot), 'shotFail', (t2) => disp({ type: 'FAIL_DONE', token: t2 }), stage, true);
        }, stage, false);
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
        // the message is on the map: Sagar reads it with no caption box repeating it
        if (f) this.later(450, () => this.say({ speaker: SAGAR, key: f.diagnosis.hintKey, quiet: true }));
        break;
      }
      case 'success': {
        this.hud.hide();
        this.audio.play('returnCadence');
        this.announce(T('a11yHome'));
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
        this.stage.resetAttempt(s);
        if (s.mode !== 'replay') { this.ensureOverlay(); this.overlay?.show({ kind: 'safe', n: s.missionIndex * 5 }); }
        // the radio link, then Next (Skip jumps to its end; it still waits for Next)
        this.pager = this.cutPager(() => disp({ type: 'TRANSITION_DONE', token: this.ctrl.state.token }));
        this.run(this.stage.transitionSeq(s.missionIndex, s.mode === 'replay'), 'transition', () => { this.skip.hide(); this.pager?.ready(); });
        break;
      }
      case 'finale': {
        this.desk.hide();
        this.audio.setMusic('finale');
        // Ending A (everyone home, 15 / 15 safe) waits for Next at its hold point; Ending B then waits for Next
        this.ensureOverlay();
        this.overlay?.show({ kind: 'safe', n: 15 });
        this.pager = this.cutPager(() => {
          if (this.held) { this.held = null; this.pager?.set(1, 2, { canBack: false, canReplay: false }); this.skip.show(() => this.skipNow()); return; }
          disp({ type: 'FINALE_DONE', token: this.ctrl.state.token });
        }, 2);
        this.run(this.stage.finaleSeq(), 'finale', () => { this.held = null; this.skip.hide(); this.pager?.set(1, 2, { canBack: false, canReplay: false }); this.pager?.ready(); });
        break;
      }
      case 'recap': {
        this.desk.hide();
        this.audio.setMusic('title');
        const recap = new Recap(this.o.ui, this.ctrl.routes, s.runStars, {
          playAgain: () => disp({ type: 'PLAY_AGAIN' }),
          home: () => disp({ type: 'HOME' }),
        });
        this.recap = recap;
        // one shape and its lesson per page (Sagar reads it), then the stars, Play Again and Home
        let page = 0;
        const showPage = (i: number) => {
          page = Math.max(0, Math.min(3, i));
          this.clearTimers();
          this.captions.clear();
          recap.page(page);
          this.pager?.set(page, 4, { canBack: page > 0, canReplay: page < 3 });
          if (page < 3) {
            const key = LEARN_KEYS[page];
            this.later(400, () => this.say({ speaker: SAGAR, key, quiet: true }));
            this.later(400 + lineSeconds(key) * 1000, () => this.pager?.ready());
          }
        };
        this.pager = new Pager(recap.el, {
          back: () => showPage(page - 1), replay: () => showPage(page), next: () => showPage(page + 1),
          blocked: () => this.dialogs.isOpen,
        }, 'pager--recap');
        showPage(0);
        break;
      }
      default:
        break;
    }
    void ev;
  }

  // ------------------------------------------------------------------ the story, the map steps, cut-scene pages
  private ensureOverlay(): void {
    this.overlay ??= new StoryOverlay(this.o.ui, this.ctrl.routes.map((r) => r.name));
  }

  /** Story overlays and cut-scene holds raised by either view. */
  storyEvent(ev: StoryEvent): void {
    if (ev.kind === 'hold') {
      // the cut-scene stops here until Next
      this.held = () => undefined;
      // Next takes Skip's place while the scene waits
      this.skip.hide();
      this.pager?.ready();
      return;
    }
    if (this.muteSay) return;
    this.ensureOverlay();
    this.overlay?.show(ev);
  }

  /** One story beat (Back and Replay rebuild it from its start; no game state changes). */
  private playBeat(i: number): void {
    if (this.ctrl.state.phase !== 'intro') return;
    i = Math.max(0, Math.min(STORY.length - 1, i));
    this.beat = i;
    const b = STORY[i];
    this.clearTimers();
    this.captions.clear();
    this.overlay?.clear();
    // "0 / 15 safe" first appears in S09 and stays to the end of the story
    if (i > 8) this.overlay?.show({ kind: 'safe', n: 0 });
    this.o.app.dataset.beat = b.id;
    this.pager?.set(i, STORY.length, { nextLabel: b.final ? T('btnLetsHelp') : undefined, canBack: i > 0 });
    const stage = this.world ?? this.map;
    this.run(stage.storyBeat(i), 'intro', () => {
      // S04 moves on by itself one second after its action and lines; every other beat waits for Next
      if (b.auto) {
        const go = () => { if (this.ctrl.state.paused) this.later(300, go); else this.playBeat(i + 1); };
        this.later(1000, go);
      } else this.pager?.ready();
    }, stage, false);
    this.skip.show(() => this.endStory());
  }

  /** Skip, or "Let's help!" on S11: How to play (the story is marked seen; no rescue or answer is skipped). */
  private endStory(): void {
    if (this.ctrl.state.phase !== 'intro') return;
    this.cancelSeq();
    this.captions.clear();
    this.audio.loop('engine', false);
    this.audio.loop('wind', false);
    this.dispatch({ type: 'INTRO_DONE', token: this.ctrl.state.token });
  }

  /** One map step: 0 where everyone is, 1 the rope all the way round from Base, 2 the shape with its lengths. */
  private surveyStep(i: number): void {
    if (this.ctrl.state.phase !== 'plan') return;
    i = Math.max(0, Math.min(2, i));
    this.surveyAt = i;
    this.clearTimers();
    this.captions.clear();
    const t = this.ctrl.teaching[this.ctrl.state.missionIndex];
    const keys = i === 0 ? [t.topKey] : i === 1 ? [t.sidesKey] : t.clueKeys;
    this.pager?.set(i, 3, { canBack: i > 0 });
    this.desk.surveyLine(T(keys[0]), i);
    const tl = this.desk.chart.surveyStep(i);
    // each line shows above the map while Sagar says it (no caption box repeats it); Next once both are done
    let at = isReduced() ? 150 : 450;
    keys.forEach((k, n) => {
      this.later(at, () => { if (n > 0) this.desk.surveyLine(T(k), i); this.say({ speaker: SAGAR, key: k, quiet: true }); });
      at += (lineSeconds(k) + 0.35) * 1000;
    });
    this.later(Math.max(at, tl.duration() * 1000 + 200), () => this.pager?.ready());
  }

  /** The question over the same map: "How much rope…?", Type the perimeter, the keypad and Load Rope. */
  private askQuestion(): void {
    const s = this.ctrl.state;
    if (s.phase !== 'plan') return;
    this.pager?.dispose();
    this.pager = null;
    this.surveyAt = -1;
    this.clearTimers();
    this.desk.chart.finishSurvey();
    this.showDesk('plan', s);
    // the question is on screen: its voice plays with no caption box repeating it
    this.later(400, () => this.say({ speaker: SAGAR, key: 'planQuestion', quiet: true }));
  }

  /** Next (and dots) for a cut-scene; Skip jumps to its end, which then waits for Next. */
  private cutPager(next: () => void, pages = 1): Pager {
    const p = new Pager(this.o.ui, { back: () => undefined, replay: () => undefined, next, blocked: () => this.dialogs.isOpen || this.ctrl.state.paused }, 'pager--cut');
    p.set(0, pages, { canBack: false, canReplay: false, dots: pages > 1 });
    return p;
  }

  /** The line before a side: the next diver's name, an empty island, or the way back to Base. */
  private legLine(s: Readonly<GameState>): Line {
    const r = this.route;
    const post = r.posts[r.edges[s.edgeIndex].to];
    if (post.kind === 'base') return { speaker: SAGAR, key: 'backToBase' };
    if (post.kind === 'relay' || !post.name) return { speaker: SAGAR, key: 'emptyNext' };
    return { speaker: SAGAR, key: rescueNowKey(post.name) };
  }

  /** After a leg lands: the rescue, once (its "Yay!" line plays on the slide), and the portraits. */
  private afterLeg(s: Readonly<GameState>, prev: Readonly<GameState>): void {
    const r = this.route;
    if (s.joined) {
      this.audio.play('joinNote');
      this.announce(T('a11yJoined', { name: s.joined, n: s.collectedIds.length }));
    } else {
      const reached = r.posts[r.edges[prev.edgeIndex].to];
      if (reached.kind === 'relay') this.announce(T('a11yRelay'));
    }
    this.syncChartProgress(s);
  }

  private syncChartProgress(s: Readonly<GameState>): void {
    const r = this.route;
    // the missing sides stay "? km" until the win
    const revealed = s.revealedEdges;
    const p = {
      revealed, done: s.phase === 'success' ? r.edges.length : s.edgeIndex, safe: s.collectedIds,
      flooded: [], next: s.phase === 'target' ? r.edges[s.edgeIndex].to : null,
    };
    this.desk.chart.setProgress(p);
    this.hud.mini.setProgress(p);
  }

  private showDesk(mode: Parameters<Desk['setMode']>[0], s: Readonly<GameState>, reveal = false): void {
    const wasHidden = !this.desk.visible;
    this.desk.show();
    if (mode === 'plan' || mode === 'retry') this.desk.chart.clearMarks();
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

  private stopVoice(): void {
    if (!this.voiceClip) return;
    try { this.voiceClip.pause(); } catch { /* already stopped */ }
    this.voiceClip = null;
  }

  announce(text: string): void {
    const el = this.o.live;
    el.textContent = '';
    requestAnimationFrame(() => { el.textContent = text; });
  }

  // ------------------------------------------------------------------ title, pause, settings
  /** START always begins a new game with the full opening. */
  private startPressed(): void {
    this.audio.unlock();
    this.dispatch({ type: 'START' });
  }

  private openSettings(): void {
    this.dialogs.showSettings(this.ctrl.state.settings, {
      close: () => { this.dialogs.close(); this.title.setSound(this.ctrl.state.settings.sound); },
      change: (patch) => this.dispatch({ type: 'SETTINGS', patch }),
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
    this.howto?.pause(paused);
    if (this.voiceClip) { if (paused) this.voiceClip.pause(); else void this.voiceClip.play().catch(() => undefined); }
    if (paused) {
      const s = this.ctrl.state;
      this.dialogs.showPause(s.settings, {
        canRestart: ['plan', 'target', 'flight', 'slide', 'shotFail', 'retry'].includes(s.phase),
        resume: () => this.resume(),
        restart: () => this.dialogs.confirm('confirmRestartTitle', 'confirmRestartBody', 'btnRestartConfirm', () => {
          this.dialogs.close();
          this.dispatch({ type: 'RESTART_MISSION' });
          this.ctrl.dispatch({ type: 'RESUME' });
        }, () => this.onPause(true)),
        home: () => {
          const active = ['plan', 'target', 'flight', 'slide', 'shotFail', 'retry'].includes(this.ctrl.state.phase);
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
      if (hidden && ['plan', 'target', 'flight', 'slide', 'shotFail', 'intro', 'howto', 'brief', 'transition', 'finale'].includes(this.ctrl.state.phase)) this.pause();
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
    this.scope.on(window, 'resize', onResize);
    this.scope.on(window, 'orientationchange', onResize);
    // Background canvas clicks do nothing (no tap-through into the world), except that a tap skips the boat scene.
    this.scope.on(this.o.app.querySelector('#world') as HTMLElement, 'pointerdown', (e) => {
      e.preventDefault();
      if (this.boatSkippable && !this.ctrl.state.paused) this.skipNow();
    });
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
    if (this.boatSkippable && (e.key === 'Enter' || e.key === ' ') && !onButton) { e.preventDefault(); this.skipNow(); return; }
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
    this.howto?.dispose();
    this.recap?.dispose();
    this.clearTimers();
  }

  /** The tiny DOM element used for world-anchored labels. */
  static floatLayer(parent: HTMLElement): HTMLElement {
    const el = h('div', { class: 'layer', 'aria-hidden': 'true' });
    parent.appendChild(el);
    return el;
  }
}

function phaseChanged(ev: GameEvent | { type: 'TICK' }): boolean {
  return ['RETRY', 'RESTART_MISSION', 'START', 'PLAY_AGAIN', 'REPLAY'].includes(ev.type);
}

export { postLabel };
