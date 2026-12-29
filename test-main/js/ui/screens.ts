// Title (S02), mission card, practice (S07), recap (S20), pause and settings (S21), confirmations, toasts and Skip.

import type { Route } from '../game/route';
import type { Settings } from '../game/save';
import { totalRescued, totalStars, type BestTable } from '../game/scoring';
import { relationWorking, sumText, type Teaching } from '../game/teaching';
import { Chart } from './chart';
import { crewFace } from './faces';
import { starRow } from './desk';
import { clear, h, icon, onAction, s, Scope } from './dom';
import { drawRope } from './rope';
import { countTo, drawPath, EASE, enter, fadeIn, gsap, isReduced, popIn, pulse, shake, toast as toastAnim } from './motion';

// ------------------------------------------------------------------ title
export interface TitleActions {
  start(): void;
  continue(): void;
  newGame(): void;
  settings(): void;
  sound(): void;
}

export interface TitleInfo {
  canContinue: boolean;
  /** The mission a returning player continues (0-based), when there is one. */
  mission: number | null;
  stars: number;
  of: number;
  sound: boolean;
  notice: string | null;
}

const IDLE_PULSE_MS = 4000;

export class TitleScreen {
  readonly el: HTMLElement;
  private scope = new Scope();
  private primary: HTMLButtonElement;
  private newBtn: HTMLButtonElement;
  private stars: HTMLElement;
  private notice: HTMLElement;
  private soundBtn: HTMLButtonElement;
  private returning = false;
  private idleTimer = 0;
  private fade: gsap.core.Tween | null = null;

  constructor(parent: HTMLElement, private actions: TitleActions) {
    this.primary = h('button', { class: 'btn btn--primary btn--hero', type: 'button', 'data-testid': 'start' });
    this.newBtn = h('button', { class: 'btn btn--outline title__new', type: 'button', 'data-testid': 'new-game' }, T('btnNewGame'));
    onAction(this.scope, this.primary, () => (this.returning ? this.actions.continue() : this.actions.start()));
    onAction(this.scope, this.newBtn, () => this.actions.newGame());
    this.soundBtn = h('button', { class: 'icon-btn title__icon', type: 'button', 'data-testid': 'sound' });
    const settings = h('button', { class: 'icon-btn title__icon', type: 'button', 'aria-label': T('btnSettings'), 'data-testid': 'settings' }, icon('gear'));
    onAction(this.scope, this.soundBtn, () => this.actions.sound());
    onAction(this.scope, settings, () => this.actions.settings());
    this.stars = h('p', { class: 'title__stars num', 'data-testid': 'title-stars' });
    this.notice = h('p', { class: 'notice', role: 'status', hidden: true });
    // The logo: a soft lamp beam sweeps behind "Light"; nothing else competes with the scene.
    const [l1a, l1b] = T('gameTitleLine1').split(' ');
    const logo = h('h1', { class: 'logo', id: 'title-h' },
      h('span', { class: 'logo__row' }, h('span', { text: l1a ?? '' }), ' ', h('span', { class: 'logo__light' }, h('i', { class: 'logo__beam', 'aria-hidden': 'true' }), h('span', { class: 'logo__word', text: l1b ?? '' }))),
      h('span', { class: 'logo__row logo__row--b', text: T('gameTitleLine2') }));
    this.el = h('section', { class: 'title-screen', hidden: true, 'aria-labelledby': 'title-h' },
      h('div', { class: 'title__tools' }, this.soundBtn, settings),
      h('div', { class: 'title__copy' },
        logo,
        h('p', { class: 'title__tagline', text: T('titleTagline') }),
        this.notice,
        h('div', { class: 'title-screen__actions' }, this.primary, this.newBtn),
        this.stars));
    parent.appendChild(this.el);
    // Any input restarts the idle countdown; after 4 s of nothing the main button starts to pulse.
    for (const ev of ['pointermove', 'pointerdown', 'keydown']) this.scope.on(window, ev, () => this.poke());
  }

  show(info: TitleInfo): void {
    this.fade?.kill();
    this.fade = null;
    this.el.hidden = false;
    gsap.set(this.el, { clearProps: 'opacity' });
    this.returning = info.canContinue && info.mission !== null;
    clear(this.primary);
    this.primary.append(this.returning ? T('btnContinueMission', { n: (info.mission as number) + 1 }) : T('btnStart'), icon('arrow', 'icon arrow'));
    this.newBtn.hidden = !this.returning;
    this.stars.hidden = !this.returning;
    clear(this.stars);
    this.stars.append(icon('star'), h('span', { text: T('titleStars', { n: info.stars, of: info.of }) }));
    this.notice.hidden = !info.notice;
    this.notice.textContent = info.notice ?? '';
    this.setSound(info.sound);
    if (!isReduced()) {
      const tl = gsap.timeline();
      tl.fromTo(this.el.querySelectorAll('.logo__row'), { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.7, ease: EASE.OUT, stagger: 0.12, clearProps: 'transform' }, 0.15);
      tl.fromTo(this.el.querySelector('.logo__beam'), { opacity: 0, scaleX: 0.2 }, { opacity: 1, scaleX: 1, duration: 1.1, ease: 'power2.out', clearProps: 'transform,opacity' }, 0.55);
      tl.fromTo(this.el.querySelectorAll('.title__tagline, .title-screen__actions > :not([hidden]), .title__stars:not([hidden]), .title__tools'), { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: EASE.OUT, stagger: 0.07, clearProps: 'transform' }, 0.6);
    }
    this.poke();
    requestAnimationFrame(() => this.primary.focus({ preventScroll: true }));
  }

  setSound(on: boolean): void {
    clear(this.soundBtn);
    this.soundBtn.append(icon(on ? 'soundOn' : 'soundOff'));
    this.soundBtn.setAttribute('aria-label', on ? T('soundOn') : T('soundOff'));
    this.soundBtn.setAttribute('aria-pressed', String(on));
  }

  private poke(): void {
    this.primary.classList.remove('is-idle');
    clearTimeout(this.idleTimer);
    if (this.el.hidden) return;
    this.idleTimer = window.setTimeout(() => { if (!this.el.hidden) this.primary.classList.add('is-idle'); }, IDLE_PULSE_MS);
  }

  /** The copy lifts away while the camera moves on into the story (no cut). */
  hide(): void {
    clearTimeout(this.idleTimer);
    if (this.el.hidden || this.fade) return;
    if (isReduced()) { this.el.hidden = true; return; }
    this.el.style.pointerEvents = 'none';
    this.fade = gsap.to(this.el, { opacity: 0, duration: 0.45, ease: EASE.IN, onComplete: () => { this.el.hidden = true; this.el.style.pointerEvents = ''; this.fade = null; } });
  }

  dispose(): void {
    clearTimeout(this.idleTimer);
    this.fade?.kill();
    this.scope.dispose();
    this.el.remove();
  }
}

// ------------------------------------------------------------------ mission card (replaces the brief)
export interface MissionCardOptions {
  index: number;
  name: string;
  lineKey: string;
  divers: string[];
  /** A tap (or Enter) anywhere moves on. */
  onTap(): void;
  /** The pause button, in its usual place at the top right. */
  onPause?(): void;
}

/**
 * "Mission N", its name, one line and the five divers waiting. The divers' faces light one after another, as a light
 * comes on over each diver's island in the world behind. No caption box: the card's line is what the voice says.
 */
export class MissionCard {
  readonly el: HTMLElement;
  private scope = new Scope();
  private bar: HTMLElement;
  private tl: gsap.core.Timeline | null = null;
  private gone = false;

  constructor(parent: HTMLElement, o: MissionCardOptions) {
    this.bar = h('i', { class: 'mcard__bar' });
    const faces = h('ul', { class: 'mcard__faces' }, ...o.divers.map((id) => h('li', { class: 'mcard__diver' }, crewFace(id, 60), h('span', { class: 'mcard__name', text: id }))));
    const card = h('div', { class: 'mcard__card' },
      h('p', { class: 'mcard__kicker', text: T('missionNo', { n: o.index + 1 }) }),
      h('h1', { class: 'mcard__name-h', id: 'mcard-h', text: o.name }),
      h('p', { class: 'mcard__line', text: T(o.lineKey) }),
      faces,
      // reduced motion: a still card that waits for a tap; otherwise a bar shows the card's few seconds running out
      isReduced() ? h('p', { class: 'mcard__tap', 'data-testid': 'mission-card-tap', text: T('cardTap') }) : h('span', { class: 'mcard__track', 'aria-hidden': 'true' }, this.bar));
    this.el = h('section', { class: 'mcard', 'aria-labelledby': 'mcard-h', 'data-testid': 'mission-card', tabindex: -1, 'aria-label': T('cardTap') }, card);
    if (o.onPause) {
      const pause = h('button', { class: 'btn btn--round mcard__pause', type: 'button', 'aria-label': T('btnPause'), 'data-testid': 'card-pause' }, icon('pause'));
      this.scope.on(pause, 'pointerdown', (e) => e.stopPropagation());
      onAction(this.scope, pause, () => o.onPause?.());
      this.el.appendChild(pause);
    }
    parent.appendChild(this.el);
    this.scope.on(this.el, 'pointerdown', (e) => { e.preventDefault(); o.onTap(); });
    if (!isReduced()) {
      const tl = gsap.timeline();
      tl.fromTo(card, { opacity: 0, y: 30, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: 'back.out(1.4)', clearProps: 'transform' }, 0);
      tl.fromTo(card.querySelectorAll('.mcard__kicker, .mcard__name-h, .mcard__line'), { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, ease: EASE.OUT, stagger: 0.09, clearProps: 'transform' }, 0.15);
      tl.fromTo(faces.children, { opacity: 0.25, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.4, ease: 'back.out(2.2)', stagger: 0.32, clearProps: 'transform' }, 0.55);
      tl.add(() => undefined, 0.55);
      this.tl = tl;
    }
    faces.querySelectorAll('.mcard__diver').forEach((li, k) => window.setTimeout(() => li.classList.add('is-lit'), isReduced() ? 0 : 550 + k * 320));
  }

  /** 0..1 of the card's time on screen. */
  setProgress(f: number): void {
    this.bar.style.transform = `scaleX(${Math.min(1, Math.max(0, f)).toFixed(3)})`;
  }

  dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.tl?.kill();
    this.scope.dispose();
    const el = this.el;
    if (isReduced()) { el.remove(); return; }
    el.style.pointerEvents = 'none';
    gsap.to(el, { opacity: 0, y: -16, duration: 0.3, ease: EASE.IN, onComplete: () => el.remove() });
  }
}

// ------------------------------------------------------------------ dialogs
export class Dialogs {
  readonly el: HTMLElement;
  private scope = new Scope();
  private open: 'pause' | 'settings' | 'confirm' | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor(parent: HTMLElement) {
    this.el = h('div', { class: 'overlay', hidden: true });
    parent.appendChild(this.el);
  }

  get isOpen(): boolean {
    return this.open !== null;
  }

  get kind(): string | null {
    return this.open;
  }

  close(): void {
    this.scope.dispose();
    clear(this.el);
    this.el.hidden = true;
    this.open = null;
    const rf = this.returnFocus;
    this.returnFocus = null;
    if (rf && document.contains(rf)) rf.focus({ preventScroll: true });
  }

  /** Release the previous dialog's listeners. Call before building a new card, never after (its buttons register on the scope). */
  private begin(): void {
    this.scope.dispose();
  }

  private mount(kind: 'pause' | 'settings' | 'confirm', card: HTMLElement): void {
    if (!this.open) this.returnFocus = document.activeElement as HTMLElement | null;
    clear(this.el);
    this.open = kind;
    this.el.hidden = false;
    this.el.appendChild(card);
    gsap.fromTo(card, { opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1, duration: isReduced() ? 0 : 0.25, ease: 'power3.out' });
    gsap.fromTo(this.el, { opacity: 0 }, { opacity: 1, duration: isReduced() ? 0 : 0.15 });
    requestAnimationFrame(() => card.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true }));
    // Keep keyboard focus inside the dialog.
    this.scope.on(card, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key !== 'Tab') return;
      const items = [...card.querySelectorAll<HTMLElement>('button, input')].filter((x) => !x.hidden && !(x as HTMLButtonElement).disabled);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (ke.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!ke.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  private button(key: string, cls: string, testid: string, fn: () => void, autofocus = false): HTMLButtonElement {
    const b = h('button', { class: `btn ${cls}`, type: 'button', 'data-testid': testid, 'data-autofocus': autofocus || null }, T(key));
    onAction(this.scope, b, fn);
    return b;
  }

  private settingRows(settings: Settings, change: (patch: Partial<Settings>) => void): HTMLElement[] {
    const sw = (key: keyof Settings, label: string, testid: string, hint?: string) => {
      const id = `set-${String(key)}`;
      const b = h('button', { class: 'switch', type: 'button', role: 'switch', id, 'aria-checked': String(!!settings[key]), 'data-testid': testid, 'aria-label': T(label) });
      onAction(this.scope, b, () => {
        const v = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', String(v));
        change({ [key]: v } as Partial<Settings>);
      }, 120);
      return h('div', { class: 'setting' }, h('label', { for: id }, T(label), hint ? h('span', { class: 'body', style: 'display:block;font-weight:500;font-size:0.85em', text: T(hint) }) : null), b);
    };
    const vol = (key: 'music' | 'effects' | 'ambience' | 'speech', label: string) => {
      const id = `vol-${key}`;
      const input = h('input', { class: 'slider', type: 'range', min: 0, max: 100, step: 5, id, value: Math.round(settings[key] * 100), 'data-testid': id });
      this.scope.on(input, 'input', () => change({ [key]: Number(input.value) / 100 } as Partial<Settings>));
      return h('div', { class: 'setting' }, h('label', { for: id, text: T(label) }), input);
    };
    return [
      sw('sound', 'setSound', 'set-sound'),
      vol('music', 'setMusic'), vol('effects', 'setEffects'), vol('ambience', 'setAmbience'), vol('speech', 'setSpeech'),
      sw('captions', 'setCaptions', 'set-captions'),
      sw('reducedMotion', 'setReduced', 'set-reduced'),
      sw('relaxedTide', 'setRelaxed', 'set-relaxed', 'setRelaxedHint'),
    ];
  }

  showPause(settings: Settings, a: { resume(): void; restart(): void; home(): void; change(p: Partial<Settings>): void; canRestart: boolean }): void {
    this.begin();
    const card = h('div', { class: 'card dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pause-h', 'data-testid': 'pause' },
      h('h2', { class: 'h1', id: 'pause-h', text: T('pausedTitle') }),
      h('div', { class: 'actions' }, this.button('btnResume', 'btn--primary btn--big', 'resume', a.resume, true)),
      ...this.settingRows(settings, a.change),
      h('div', { class: 'actions' },
        a.canRestart ? this.button('btnRestart', '', 'restart', a.restart) : null,
        this.button('btnHome', 'btn--ghost', 'home', a.home)));
    this.mount('pause', card);
  }

  showSettings(settings: Settings, a: { close(): void; change(p: Partial<Settings>): void; watchStory?: () => void }): void {
    this.begin();
    const card = h('div', { class: 'card dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'set-h', 'data-testid': 'settings-dialog' },
      h('h2', { class: 'h1', id: 'set-h', text: T('settingsTitle') }),
      ...this.settingRows(settings, a.change),
      h('div', { class: 'actions' },
        a.watchStory ? this.button('btnWatchStory', 'btn--outline', 'watch-story', a.watchStory) : null,
        this.button('btnClose', 'btn--primary', 'close-settings', a.close, true)));
    this.mount('settings', card);
  }

  confirm(titleKey: string, bodyKey: string, okKey: string, ok: () => void, cancel: () => void): void {
    this.begin();
    const card = h('div', { class: 'card dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'cf-h', 'aria-describedby': 'cf-b', 'data-testid': 'confirm' },
      h('h2', { class: 'h2', id: 'cf-h', text: T(titleKey) }), h('p', { class: 'body', id: 'cf-b', text: T(bodyKey) }),
      h('div', { class: 'actions' }, this.button(okKey, 'btn--primary', 'confirm-ok', ok), this.button('btnCancel', 'btn--ghost', 'confirm-cancel', cancel, true)));
    this.mount('confirm', card);
  }

  dispose(): void {
    this.close();
    this.el.remove();
  }
}

// ------------------------------------------------------------------ toast + skip
export function showToast(parent: HTMLElement, text: string, warn = false, hold = 1.6): void {
  const el = h('div', { class: `toast${warn ? ' toast--warn' : ''}`, role: 'status', 'data-testid': 'toast', text });
  parent.appendChild(el);
  toastAnim(el, hold);
}

export class SkipButton {
  readonly el: HTMLButtonElement;
  private scope = new Scope();
  private handler: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.el = h('button', { class: 'btn btn--outline skip', type: 'button', hidden: true, 'data-testid': 'skip' }, T('btnSkip'));
    onAction(this.scope, this.el, () => this.handler?.(), 300);
    parent.appendChild(this.el);
  }

  show(fn: () => void): void {
    this.handler = fn;
    if (this.el.hidden) {
      this.el.hidden = false;
      enter(this.el);
    }
  }

  hide(): void {
    this.handler = null;
    this.el.hidden = true;
  }
}

// ------------------------------------------------------------------ practice (S07)
// One small route, five steps: tap the four sides the rope follows (each lights with a click) -> "How much rope do
// you need?" on a keypad -> Load (the rope winds into the launcher) -> Fire (the rope runs all the way round, the
// way the player traced it, back to Base) -> "You're ready!". One corner is a relay, so the relay rule is met here
// first. The sum is never shown before the answer; mistakes get a picture of what that rope would do, then the
// sum with a "?", then the total. The step's instruction line is also its voice line (no caption box).
// Under reduced motion every tween has zero duration and no idle loop starts: same states, no movement.
const PRACTICE_ROPE = 0.095; // rope thickness in practice-chart units
const PR_TOTAL = 12;
const IDLE_BLINK_MS = 4500;
/** Springy overshoot for things arriving (panel lines, keys, stamps). */
const SPRING = 'back.out(1.6)';
let practiceSeq = 0;

type PStep = 'tap' | 'answer' | 'load' | 'fire' | 'ready' | 'done';
interface Launcher { el: HTMLElement; spool: SVGGElement; wraps: SVGCircleElement[]; num: HTMLElement }

export class Practice {
  readonly el: HTMLElement;
  private scope = new Scope();
  private stepScope = new Scope();
  private svg: SVGSVGElement;
  private side: HTMLElement;
  private card: HTMLElement;
  private step: PStep = 'tap';
  private tweens: gsap.core.Animation[] = [];
  private labels: SVGTextElement[] = [];
  private sideLines: SVGLineElement[] = [];
  private hits: SVGLineElement[] = [];
  private guide!: SVGGElement;
  private rope!: SVGGElement;
  private ropeReveal!: SVGPolylineElement;
  /** Base, diver 1, the relay, diver 2: in corner order. */
  private cornerEls: SVGGElement[] = [];
  private tapped: number[] = [];
  /** +1: Base -> corner 1 -> ... (the order of the corners below); -1: the other way round. */
  private dir: 1 | -1 = 1;
  private entered = '';
  private entry: HTMLElement | null = null;
  private note: HTMLElement | null = null;
  private help: HTMLElement | null = null;
  private counter: HTMLElement | null = null;
  private mistakes = 0;
  private idle = 0;
  private leaving = false;

  // A 4 by 2 rectangle, y down in this little SVG. Base bottom-left; diver 1 bottom-right; a relay top-right (a
  // corner with no diver); diver 2 top-left. Side i runs from corner i to corner i + 1.
  private readonly corners: [number, number][] = [[0, 2], [4, 2], [4, 0], [0, 0]];
  private readonly lens = [4, 2, 4, 2];

  constructor(parent: HTMLElement, private finish: () => void, private sfx: (name: string) => void, private say: (key: string) => void = () => undefined) {
    this.svg = s('svg', { viewBox: '-1.3 -1.2 6.6 4.5', class: 'pr-svg' });
    this.side = h('div', { class: 'practice__copy', 'aria-live': 'polite' });
    const skip = h('button', { class: 'btn btn--ghost practice__skip', type: 'button', 'data-testid': 'skip-practice' }, T('btnSkipPractice'));
    onAction(this.scope, skip, () => this.done());
    const legendItem = (glyph: SVGElement, key: string) => h('span', { class: key === 'legendRelay' ? 'legend__item legend__item--relay' : 'legend__item' }, s('svg', { viewBox: '-14 -14 28 28', 'aria-hidden': 'true' }, glyph), h('span', { text: T(key) }));
    const legend = h('div', { class: 'legend practice__legend', 'aria-hidden': 'true' },
      legendItem(s('rect', { x: -12, y: -12, width: 24, height: 24, rx: 6, fill: '#FFBF47' }), 'legendBase'),
      legendItem(s('circle', { r: 11, fill: '#F7FBF7', stroke: '#09283A', 'stroke-width': 2 }), 'legendDiver'),
      legendItem(s('rect', { x: -7, y: -7, width: 14, height: 14, fill: '#09283A', stroke: '#72E1CF', 'stroke-width': 2.5, transform: 'rotate(45)' }), 'legendRelay'));
    this.card = h('div', { class: 'card practice__card' },
      h('div', { class: 'practice__chart' }, h('p', { class: 'kicker', id: 'pr-h', text: T('practiceTitle') }), this.svg, legend),
      h('div', { class: 'practice__side' }, this.side));
    this.el = h('section', { class: 'practice', 'aria-labelledby': 'pr-h', 'data-testid': 'practice' }, this.card, skip);
    parent.appendChild(this.el);
    this.drawShape();
    this.showTap();
    this.intro();
  }

  private track<A extends gsap.core.Animation>(t: A): A {
    this.tweens.push(t);
    return t;
  }

  private dur(sec: number): number {
    return isReduced() ? 0 : sec;
  }

  // ---------------------------------------------------------------- the chart
  private drawShape(): void {
    const c = this.corners;
    const poly = c.map((p) => p.join(',')).join(' ');
    this.svg.appendChild(s('polygon', { class: 'pr-outline', points: poly }));
    // the four sides, waiting to be traced: faint until tapped
    c.forEach((a, i) => {
      const b = c[(i + 1) % 4];
      const line = s('line', { class: 'pr-side', x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
      this.svg.appendChild(line);
      this.sideLines.push(line);
    });
    // the rope (hidden until Fire), revealed by a mask stroke drawn the way the player traced
    const ropeLayer = s('g', { class: 'pr-rope-layer' });
    this.svg.appendChild(ropeLayer);
    this.rope = drawRope(this.svg, ropeLayer, c, PRACTICE_ROPE, true, 'pr-rope');
    const maskId = `pr-rope-mask-${++practiceSeq}`;
    this.ropeReveal = s('polyline', { points: poly, fill: 'none', stroke: '#fff', 'stroke-width': PRACTICE_ROPE * 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    (this.svg.querySelector(':scope > defs') as SVGDefsElement).appendChild(
      s('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: -2, y: -2, width: 10, height: 8 }, this.ropeReveal));
    this.rope.setAttribute('mask', `url(#${maskId})`);
    this.rope.style.visibility = 'hidden';
    // the inside line: dashed, not part of the route (tapping it is the classic mistake)
    this.guide = s('g', { class: 'pr-guide-g' },
      s('line', { class: 'pr-guide', x1: 2, y1: 0, x2: 2, y2: 2 }),
      s('g', { class: 'pr-guide-chip', transform: 'translate(2 1)' }, s('rect', { x: -0.28, y: -0.22, width: 0.56, height: 0.44, rx: 0.08 }),
        s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', text: '2' })));
    this.svg.appendChild(this.guide);
    const labels: [number, number][] = [[2, 2.42], [4.42, 1], [2, -0.42], [-0.42, 1]];
    this.labels = labels.map(([x, y], i) => {
      const t = s('text', { class: 'pr-len', x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central', text: String(this.lens[i]) });
      this.svg.appendChild(t);
      return t;
    });
    // corners: Base, diver 1, relay, diver 2
    const diver = (x: number, y: number, n: number) => s('g', { class: 'pr-diver', transform: `translate(${x} ${y})` }, s('circle', { r: 0.2 }), s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', text: String(n) }));
    const base = s('g', { class: 'pr-base', transform: 'translate(0 2)' }, s('g', { class: 'pr-base__flag' }, s('rect', { x: -0.24, y: -0.24, width: 0.48, height: 0.48, rx: 0.08, fill: '#FFBF47' }), s('path', { d: 'M-0.1 -0.14h0.04v0.28h-0.04z M-0.06 -0.14h0.18l-0.05 0.06 0.05 0.06h-0.18z', fill: '#09283A' })));
    const relay = s('g', { class: 'pr-relay', transform: 'translate(4 0)' }, s('g', { class: 'pr-relay__in' }, s('rect', { x: -0.15, y: -0.15, width: 0.3, height: 0.3, transform: 'rotate(45)' }), s('circle', { r: 0.05 })));
    this.cornerEls = [base, diver(4, 2, 1), relay, diver(0, 0, 2)];
    this.svg.append(this.cornerEls[1], relay, this.cornerEls[3], base);
    // tap targets: the four sides and the inside line
    c.forEach((a, i) => {
      const b = c[(i + 1) % 4];
      const hit = s('line', { class: 'pr-hit', x1: a[0], y1: a[1], x2: b[0], y2: b[1], tabindex: 0, role: 'button', 'aria-label': T('edgeName', { n: i + 1 }), 'data-edge': i, 'data-testid': `practice-edge-${i}` });
      this.hits.push(hit);
      this.bindTap(hit, () => this.tapSide(i));
    });
    const gHit = s('line', { class: 'pr-hit pr-hit--guide', x1: 2, y1: 0.3, x2: 2, y2: 1.7, tabindex: 0, role: 'button', 'aria-label': T('legendGuide'), 'data-testid': 'practice-guide' });
    this.bindTap(gHit, () => this.tapGuide());
    this.svg.append(...this.hits, gHit);
  }

  private bindTap(el: SVGElement, go: () => void): void {
    this.scope.on(el, 'click', go);
    this.scope.on(el, 'keydown', (e) => { const k = (e as KeyboardEvent).key; if ((k === 'Enter' || k === ' ') && !(e as KeyboardEvent).repeat) { e.preventDefault(); e.stopPropagation(); go(); } });
  }

  /** Backdrop and card arrive, then the chart assembles in reading order. */
  private intro(): void {
    const q = (sel: string) => this.svg.querySelectorAll(sel);
    const tl = this.track(gsap.timeline());
    tl.add(fadeIn(this.el, { duration: this.dur(0.3) }), 0);
    tl.add(gsap.fromTo(this.card, { opacity: 0, y: 24, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: this.dur(0.5), ease: EASE.OUT, clearProps: 'transform' }), 0.05);
    tl.add(gsap.fromTo(q('.pr-outline'), { opacity: 0 }, { opacity: 1, duration: this.dur(0.5) }), 0.2);
    tl.add(gsap.fromTo(q('.pr-side'), { opacity: 0 }, { opacity: 1, duration: this.dur(0.3), stagger: this.dur(0.08) }), 0.3);
    tl.add(popIn(this.labels, { stagger: this.dur(0.07) }), 0.55);
    tl.add(fadeIn(this.guide, { duration: this.dur(0.4) }), 0.8);
    tl.add(popIn(q('.pr-diver, .pr-relay'), { stagger: this.dur(0.1) }), 0.9);
    tl.add(gsap.fromTo(q('.pr-base__flag'), { opacity: 0, y: -0.9 }, { opacity: 1, y: 0, duration: this.dur(0.55), ease: 'bounce.out' }), 1.0);
  }

  // ---------------------------------------------------------------- side panel
  /** Replace the side panel: the old lines lift away, the new ones rise in one after another. */
  private swapSide(build: () => Node[], after?: () => void): void {
    const old = [...this.side.children];
    const put = () => {
      clear(this.side);
      const nodes = build();
      this.side.append(...nodes);
      const els = nodes.filter((n): n is HTMLElement => n instanceof HTMLElement);
      // a springy rise with a small overshoot, one line after another
      if (els.length && !isReduced()) this.track(gsap.fromTo(els, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.45, ease: SPRING, stagger: 0.07, clearProps: 'transform' }));
      after?.();
    };
    if (!old.length || isReduced()) { put(); return; }
    gsap.killTweensOf(old);
    this.track(gsap.to(old, { opacity: 0, y: -12, duration: 0.18, ease: EASE.IN, stagger: 0.03, onComplete: put }));
  }

  private setNote(key: string | null, tone: 'warn' | 'good' = 'warn'): void {
    const n = this.note;
    if (!n) return;
    n.textContent = key ? T(key) : '';
    n.classList.toggle('is-good', tone === 'good');
    if (!key) return;
    this.say(key);
    if (!isReduced()) this.track(gsap.fromTo(n, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.3, ease: EASE.OUT }));
  }

  // ---------------------------------------------------------------- step 1: tap the sides
  private showTap(): void {
    this.note = h('p', { class: 'practice__note', role: 'status', 'data-testid': 'practice-note' });
    this.counter = h('span', { class: 'practice__count num', 'data-testid': 'practice-count' });
    const pips = h('span', { class: 'practice__pips', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
    this.swapSide(() => [h('p', { class: 'h2 practice__say', text: T('practiceTap') }), h('div', { class: 'practice__progress' }, pips, this.counter as HTMLElement), this.note as HTMLElement],
      () => this.updateCount());
    this.say('practiceTap');
  }

  private updateCount(): void {
    if (!this.counter) return;
    this.counter.textContent = T('practiceSides', { n: this.tapped.length });
    this.side.querySelectorAll('.practice__pips i').forEach((p, k) => p.classList.toggle('on', k < this.tapped.length));
  }

  private tapSide(i: number): void {
    if (this.step !== 'tap') return;
    if (this.tapped.includes(i)) { this.track(pulse(this.labels[i])); return; }
    // the way round: on from the side tapped last, or back from it
    const prev = this.tapped[this.tapped.length - 1];
    const back = prev !== undefined && (prev - i + 4) % 4 === 1;
    if (this.tapped.length === 1) this.dir = back ? -1 : 1;
    this.tapped.push(i);
    this.sfx('key');
    const [a, b] = back ? [this.corners[(i + 1) % 4], this.corners[i]] : [this.corners[i], this.corners[(i + 1) % 4]];
    const lit = s('line', { class: 'pr-lit', x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
    this.svg.insertBefore(lit, this.guide);
    this.track(drawPath(lit, { duration: this.dur(0.32), ease: 'power1.out' }));
    this.sideLines[i].classList.add('is-on');
    this.labels[i].classList.add('is-on');
    if (!isReduced()) this.track(gsap.fromTo(this.labels[i], { scale: 1.5, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.45, ease: 'back.out(3)' }));
    this.updateCount();
    this.setNote(null);
    // the relay corner: its sides are rope too
    const relaySide = i === 1 || i === 2;
    if (relaySide && !this.tapped.slice(0, -1).some((x) => x === 1 || x === 2)) this.setNote('practiceRelayNote', 'good');
    if (this.tapped.length < 4) { this.armIdle(); return; }
    clearTimeout(this.idle);
    this.step = 'answer';
    // the sides are done: they stop being buttons (no hover band, and Enter belongs to the keypad now)
    const focused = document.activeElement;
    this.svg.querySelectorAll('.pr-hit').forEach((n) => { n.setAttribute('tabindex', '-1'); n.removeAttribute('role'); n.classList.add('is-done'); });
    if (focused instanceof SVGElement && this.svg.contains(focused)) (focused as SVGElement & { blur(): void }).blur();
    const glow = s('polygon', { class: 'pr-glow', points: this.corners.map((p) => p.join(',')).join(' ') });
    this.svg.insertBefore(glow, this.guide);
    this.sfx('pinLock');
    this.track(gsap.to(glow, { opacity: 0, duration: this.dur(0.9), ease: 'power2.out', onComplete: () => glow.remove() }));
    this.track(gsap.delayedCall(this.dur(0.7), () => this.showAnswer()));
  }

  private tapGuide(): void {
    if (this.step !== 'tap') return;
    this.sfx('keyErase');
    this.track(shake(this.guide));
    const line = this.guide.querySelector('.pr-guide') as SVGElement;
    line.classList.add('is-wrong');
    window.setTimeout(() => line.classList.remove('is-wrong'), 900);
    this.setNote('practiceNotThere');
    this.armIdle();
  }

  /** After a pause with sides still to tap, the next missing side blinks once. */
  private armIdle(): void {
    clearTimeout(this.idle);
    if (this.step !== 'tap' || this.tapped.length === 0) return;
    this.idle = window.setTimeout(() => {
      if (this.step !== 'tap') return;
      const last = this.tapped[this.tapped.length - 1];
      const next = this.dir === 1 ? (last + 1) % 4 : (last + 3) % 4;
      const miss = this.tapped.includes(next) ? [0, 1, 2, 3].find((k) => !this.tapped.includes(k)) : next;
      if (miss === undefined) return;
      const el = this.sideLines[miss];
      el.classList.add('is-blink');
      window.setTimeout(() => el.classList.remove('is-blink'), 1000);
      if (this.tapped.length === 3) this.setNote('practiceMissed');
    }, IDLE_BLINK_MS);
  }

  // ---------------------------------------------------------------- step 2: how much rope?
  /** The sides from Base, the way the player traced them. */
  private order(): number[] {
    return this.dir === 1 ? [0, 1, 2, 3] : [3, 2, 1, 0];
  }

  private sumText(total: string): string {
    return `${this.order().map((i) => this.lens[i]).join(' + ')} = ${total}`;
  }

  private showAnswer(): void {
    this.stepScope.dispose(); // the last step's buttons go; this step's are bound below (before the panel swaps)
    this.entered = '';
    this.entry = h('div', { class: 'entry num', 'data-testid': 'practice-entry', role: 'status', 'aria-live': 'polite' });
    this.note = h('p', { class: 'practice__note', role: 'status', 'data-testid': 'practice-note' });
    this.help = h('p', { class: 'eq eq--small num practice__help', 'data-testid': 'practice-help', hidden: true });
    const keys = h('div', { class: 'keys practice__keys' });
    for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
      const b = h('button', { class: 'key num', type: 'button', 'data-key': String(d) }, String(d));
      onAction(this.stepScope, b, () => this.digit(d), 0);
      keys.appendChild(b);
    }
    const erase = h('button', { class: 'key key--word practice__erase', type: 'button', 'data-key': 'erase', 'data-testid': 'practice-erase' }, icon('erase'), h('span', { text: T('btnErase') }));
    onAction(this.stepScope, erase, () => this.erase(), 0);
    const ok = h('button', { class: 'btn btn--primary practice__ok', type: 'button', 'data-testid': 'practice-check' }, T('btnDone'));
    onAction(this.stepScope, ok, () => this.check());
    this.swapSide(() => [h('p', { class: 'h2 practice__say', text: T('practiceHow') }), this.help as HTMLElement, this.entry as HTMLElement, keys,
      h('div', { class: 'practice__row' }, erase, ok), this.note as HTMLElement], () => { this.render(); this.keysIn(keys); });
    this.say('practiceHow');
  }

  /** The keypad arrives key by key, each with a small spring, just behind the panel's own rise. */
  private keysIn(keys: HTMLElement): void {
    if (isReduced()) return;
    const ks = [...keys.children, ...this.side.querySelectorAll('.practice__row > *')];
    this.track(gsap.fromTo(ks, { opacity: 0, scale: 0.6, y: 10 }, { opacity: 1, scale: 1, y: 0, duration: 0.4, ease: 'back.out(2)', stagger: 0.025, delay: 0.15, clearProps: 'transform,opacity' }));
  }

  /** The number box: one span per digit, so the newest digit can pop in and the box can bump. */
  private render(pop: 'add' | 'erase' | null = null): void {
    const e = this.entry;
    if (!e) return;
    clear(e);
    const digits = h('span', { class: 'entry__digits' }, ...[...this.entered].map((c) => h('span', { class: 'entry__d', text: c })));
    e.append(digits, h('i', { class: 'entry__caret', 'aria-hidden': 'true' }), h('span', { class: 'entry__unit', text: T('units') }));
    if (!pop || isReduced()) return;
    if (pop === 'add' && digits.lastElementChild) {
      gsap.fromTo(digits.lastElementChild, { opacity: 0, y: 14, scale: 0.4 }, { opacity: 1, y: 0, scale: 1, duration: 0.32, ease: 'back.out(3)' });
      gsap.fromTo(e, { scale: 1.035 }, { scale: 1, duration: 0.3, ease: 'power2.out', overwrite: 'auto', clearProps: 'scale' });
    } else if (pop === 'erase') {
      gsap.fromTo(e, { x: -4 }, { x: 0, duration: 0.3, ease: 'back.out(3)', overwrite: 'auto', clearProps: 'x' });
    }
  }

  private digit(d: number): void {
    if (this.step !== 'answer') return;
    this.sfx('key');
    const before = this.entered;
    this.entered = (this.entered + d).replace(/^0+/, '').slice(0, 3);
    this.entry?.classList.remove('is-wrong');
    this.render(this.entered !== before ? 'add' : null);
  }

  private erase(): void {
    if (this.step !== 'answer') return;
    this.sfx('keyErase');
    const had = this.entered.length > 0;
    this.entered = this.entered.slice(0, -1);
    this.render(had ? 'erase' : null);
  }

  private check(): void {
    if (this.step !== 'answer' || !this.entered) return;
    const n = Number(this.entered);
    if (n === PR_TOTAL) { this.right(); return; }
    this.mistakes++;
    this.entry?.classList.add('is-wrong');
    if (this.entry) this.track(shake(this.entry));
    this.sfx('failMech');
    this.ghost(n);
    this.setNote(n < PR_TOTAL ? 'practiceShort' : 'practiceLong');
    // second mistake: the sum with a "?"; third: the total
    if (this.help && this.mistakes >= 2) {
      this.help.hidden = false;
      this.help.textContent = this.sumText(this.mistakes >= 3 ? String(PR_TOTAL) : '?');
      if (!isReduced()) this.track(gsap.fromTo(this.help, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.35, ease: EASE.OUT }));
    }
    this.entered = '';
    this.render();
  }

  /** Points along the traced route from Base, `units` long (it stops at the end of the loop). */
  private along(units: number): [number, number][] {
    const c = this.corners;
    const pts: [number, number][] = [c[0]];
    let left = units;
    for (const i of this.order()) {
      const from = this.dir === 1 ? c[i] : c[(i + 1) % 4];
      const to = this.dir === 1 ? c[(i + 1) % 4] : c[i];
      const L = this.lens[i];
      if (left >= L) { pts.push(to); left -= L; continue; }
      const f = left / L;
      pts.push([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]);
      return pts;
    }
    return pts;
  }

  /** What the typed rope would do: run out before Base, or come home with rope to spare. */
  private ghost(n: number): void {
    const pts = this.along(Math.min(n, PR_TOTAL));
    const g = s('g', { class: 'pr-ghost' });
    const line = s('polyline', { points: pts.map((p) => p.join(',')).join(' ') });
    g.appendChild(line);
    this.svg.insertBefore(g, this.guide);
    const end = pts[pts.length - 1];
    const tl = this.track(gsap.timeline({ onComplete: () => g.remove() }));
    tl.add(drawPath(line, { duration: this.dur(Math.min(1.1, 0.1 * Math.min(n, PR_TOTAL))), ease: 'none' }));
    tl.add(() => { gsap.set(line, { clearProps: 'strokeDasharray,strokeDashoffset' }); }); // back to the dashed "what if" look
    if (n < PR_TOTAL) {
      // the rope runs out: its loose end swings down off the route, then an X stamps where it stopped
      const prev = pts[pts.length - 2] ?? end;
      const ang = (Math.atan2(end[1] - prev[1], end[0] - prev[0]) * 180) / Math.PI;
      const tail = s('g', { class: 'pr-ghost__tail', transform: `translate(${end[0]} ${end[1]}) rotate(${isReduced() ? 90 : ang})` }, s('line', { x1: 0, y1: 0, x2: 0.55, y2: 0 }));
      const dot = s('g', { class: 'pr-ghost__end', transform: `translate(${end[0]} ${end[1]})` }, s('circle', { r: 0.13 }), s('path', { d: 'M-0.06 -0.06l0.12 0.12M0.06 -0.06l-0.12 0.12' }));
      tl.add(() => {
        g.append(tail, dot);
        this.sfx('shortStop');
        if (isReduced()) return;
        const r = { a: ang };
        this.track(gsap.to(r, { a: 90, duration: 1, ease: 'elastic.out(1, 0.35)', onUpdate: () => tail.setAttribute('transform', `translate(${end[0]} ${end[1]}) rotate(${r.a.toFixed(1)})`) }));
        this.track(gsap.fromTo(dot, { scale: 0, rotation: -40, svgOrigin: `${end[0]} ${end[1]}` }, { scale: 1, rotation: 0, duration: 0.4, ease: 'back.out(3)', delay: 0.12 }));
      });
    } else {
      // a loose coil of spare rope drops at Base and sways; the extra pops up beside it
      const coil = s('path', { class: 'pr-ghost__coil', d: 'M0 2 c -0.5 0.15 -0.7 0.7 -0.3 0.9 c 0.4 0.2 0.6 -0.35 0.2 -0.5 c -0.35 -0.1 -0.55 0.3 -0.3 0.45' });
      const lab = s('text', { class: 'pr-ghost__lab', x: -0.8, y: 2.8, 'text-anchor': 'middle', text: `+${n - PR_TOTAL}` });
      tl.add(() => {
        g.append(coil, lab);
        this.sfx('slackSplash');
        this.track(drawPath(coil, { duration: this.dur(0.4) }));
        if (isReduced()) return;
        this.track(gsap.fromTo(lab, { scale: 0, svgOrigin: '-0.8 2.7' }, { scale: 1, duration: 0.4, ease: 'back.out(3)', delay: 0.25 }));
        this.track(gsap.fromTo(coil, { rotation: -7, svgOrigin: '0 2' }, { rotation: 7, duration: 0.45, ease: 'sine.inOut', yoyo: true, repeat: 3, delay: 0.3 }));
      });
    }
    tl.to(g, { opacity: 0, duration: this.dur(0.5) }, `+=${isReduced() ? 1.6 : 1.4}`);
  }

  private right(): void {
    this.step = 'load';
    this.entry?.classList.add('is-right');
    this.sfx('pinLock');
    // the lengths count one by one, the way round, and the sum builds where the note was
    const eq = h('p', { class: 'eq num', 'data-testid': 'practice-sum' });
    if (this.help) this.help.hidden = true;
    this.note?.replaceWith(eq);
    this.note = null;
    this.side.querySelectorAll<HTMLButtonElement>('.practice__keys .key, .practice__row button').forEach((b) => { b.disabled = true; });
    this.stamp();
    // each side's number lifts off the chart and arcs into its place in the sum, one after another, the way round
    const tl = this.track(gsap.timeline());
    const step = this.dur(0.28);
    const FLY = this.dur(0.55);
    this.order().forEach((i, k) => {
      tl.add(() => {
        const lab = this.labels[i];
        const op = k > 0 ? h('span', { class: 'eq__op', text: ' + ' }) : null;
        const term = h('span', { class: 'eq__term', text: String(this.lens[i]) });
        const parts = op ? [op, term] : [term];
        eq.append(...parts);
        if (isReduced()) { this.sfx('key'); return; }
        parts.forEach((p) => { p.style.visibility = 'hidden'; });
        gsap.fromTo(lab, { scale: 1.45, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.4, ease: 'back.out(3)' });
        this.sideFlash(i);
        this.fly(lab, term, FLY, () => {
          parts.forEach((p) => { p.style.visibility = ''; });
          gsap.fromTo(term, { scale: 1.4 }, { scale: 1, duration: 0.35, ease: 'back.out(3)' });
          if (op) gsap.fromTo(op, { opacity: 0 }, { opacity: 1, duration: 0.2 });
          this.sfx('key');
        });
      }, this.dur(0.15) + k * step);
    });
    const tTotal = this.dur(0.15) + 3 * step + FLY + this.dur(0.12);
    tl.add(() => {
      const total = h('span', { class: 'eq__total', text: String(PR_TOTAL) });
      eq.append(h('span', { class: 'eq__op', text: ' = ' }), total);
      this.sfx('pinLock');
      if (!isReduced()) gsap.fromTo(total, { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.45, ease: 'back.out(3)' });
    }, tTotal);
    tl.add(() => this.showLoad(), tTotal + this.dur(1));
  }

  /** A green tick stamps onto the number box with a ring bursting out of it. */
  private stamp(): void {
    const e = this.entry;
    if (!e) return;
    const tick = h('span', { class: 'entry__stamp', 'aria-hidden': 'true' }, s('svg', { viewBox: '0 0 24 24' }, s('path', { d: 'M5 12.5l4.5 4.5L19 7.5' })));
    const ring = h('span', { class: 'entry__ring', 'aria-hidden': 'true' });
    e.append(ring, tick);
    if (isReduced()) { ring.remove(); return; }
    this.track(gsap.fromTo(tick, { opacity: 0, scale: 2.2, rotation: -30 }, { opacity: 1, scale: 1, rotation: -8, duration: 0.42, ease: 'back.out(2.5)' }));
    this.track(gsap.fromTo(ring, { opacity: 0.9, scale: 0.6 }, { opacity: 0, scale: 1.6, duration: 0.7, ease: 'power2.out', delay: 0.1, onComplete: () => ring.remove() }));
  }

  /** The side being counted glows for a moment. */
  private sideFlash(i: number): void {
    if (isReduced()) return;
    const a = this.corners[i], b = this.corners[(i + 1) % 4];
    const flash = s('line', { class: 'pr-side-flash', x1: a[0], y1: a[1], x2: b[0], y2: b[1], 'stroke-width': 0.3 });
    this.svg.insertBefore(flash, this.guide);
    this.track(gsap.fromTo(flash, { opacity: 0.85 }, { opacity: 0, duration: 0.55, ease: 'power2.out', onComplete: () => flash.remove() }));
  }

  /** A copy of a chart number arcs over to where it belongs in the panel (HTML coordinates of the practice layer). */
  private fly(from: Element, to: HTMLElement, dur: number, done: () => void): void {
    const host = this.el.getBoundingClientRect();
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!dur || !a.width || !b.width) { done(); return; }
    const chip = h('span', { class: 'pr-fly num', 'aria-hidden': 'true', text: to.textContent ?? '' });
    chip.style.fontSize = getComputedStyle(to).fontSize;
    this.el.appendChild(chip);
    const w = chip.offsetWidth, ht = chip.offsetHeight;
    const x0 = a.left + a.width / 2 - host.left - w / 2, y0 = a.top + a.height / 2 - host.top - ht / 2;
    const x1 = b.left + b.width / 2 - host.left - w / 2, y1 = b.top + b.height / 2 - host.top - ht / 2;
    const s0 = Math.max(0.6, Math.min(1.6, a.height / Math.max(1, ht)));
    const cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - Math.max(36, Math.abs(x1 - x0) * 0.22);
    const st = { t: 0 };
    const place = () => {
      const t = st.t, u = 1 - t;
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * y0 + 2 * u * t * cy + t * t * y1;
      chip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(s0 + (1 - s0) * t).toFixed(3)})`;
    };
    place();
    this.track(gsap.to(st, { t: 1, duration: dur, ease: 'power2.inOut', onUpdate: place, onComplete: () => { chip.remove(); done(); }, onInterrupt: () => chip.remove() }));
  }

  // ---------------------------------------------------------------- step 3 + 4: load and fire
  private launcher(): Launcher {
    const wraps = [0.42, 0.5, 0.58, 0.66].map((r) => s('circle', { class: 'pr-wrap', r, cx: 0, cy: 0 }));
    const spool = s('g', { class: 'pr-spool' }, s('circle', { r: 0.78, class: 'pr-spool__rim' }), ...wraps, s('circle', { r: 0.3, class: 'pr-spool__hub' }),
      s('path', { d: 'M0 -0.3v0.6M-0.3 0h0.6', class: 'pr-spool__spoke' }));
    const svg = s('svg', { viewBox: '-1.1 -1.1 4.6 2.2', class: 'pr-launcher', 'aria-hidden': 'true' },
      s('circle', { cx: 3.5, cy: 0, r: 0.34, class: 'pr-launcher__flash', opacity: 0 }),
      s('rect', { x: 0.4, y: -0.42, width: 2.6, height: 0.84, rx: 0.2, class: 'pr-launcher__body' }),
      s('rect', { x: 2.9, y: -0.2, width: 0.5, height: 0.4, rx: 0.08, class: 'pr-launcher__muzzle' }),
      spool);
    wraps.forEach((w) => w.setAttribute('opacity', '0'));
    const num = h('b', { class: 'num pr-load__num', 'data-testid': 'practice-loaded', text: '0' });
    const el = h('div', { class: 'pr-load' }, svg, h('p', { class: 'pr-load__count' }, num, h('span', { text: ` ${T('units')}` })));
    return { el, spool, wraps, num };
  }

  private showLoad(): void {
    this.stepScope.dispose();
    const L = this.launcher();
    const load = h('button', { class: 'btn btn--primary btn--big btn--beckon', type: 'button', 'data-testid': 'practice-load' }, T('btnLoad'));
    let calling: gsap.core.Timeline | null = null;
    onAction(this.stepScope, load, () => {
      if (this.step !== 'load') return;
      this.step = 'fire';
      load.disabled = true;
      this.press(load, calling);
      this.sfx('spoolWind');
      // the rope winds onto the spool, turn by turn, as the count climbs to 12
      const D = this.dur(1.3);
      const tl = this.track(gsap.timeline({ onComplete: () => this.showFire(L) }));
      tl.to(L.spool, { rotation: 720, svgOrigin: '0 0', duration: D, ease: 'power2.inOut' }, 0);
      L.wraps.forEach((w, k) => tl.fromTo(w, { opacity: 0, scale: 0.7, transformOrigin: '50% 50%' }, { opacity: 1, scale: 1, duration: this.dur(0.3), ease: 'back.out(2)' }, this.dur(0.15 + k * 0.28)));
      tl.add(countTo(L.num, 0, PR_TOTAL, { duration: D }), 0);
      tl.add(() => {
        this.sfx('pinLock');
        if (!isReduced()) gsap.fromTo(L.num, { scale: 1.35 }, { scale: 1, duration: 0.4, ease: 'back.out(3)' });
      }, D);
    });
    this.swapSide(() => [h('p', { class: 'eq eq--small num', text: this.sumText(String(PR_TOTAL)) }), h('p', { class: 'h2 practice__say', text: T('practiceLoadNow') }), L.el, h('span', { class: 'side__grow' }), load],
      () => { calling = this.callOut(load); requestAnimationFrame(() => load.focus({ preventScroll: true })); });
    this.say('practiceLoadNow');
  }

  /** A main button, once it has risen in, calls three times (gentle swells) and keeps a slow light sweep. */
  private callOut(btn: HTMLElement, delay = 0.9): gsap.core.Timeline | null {
    btn.classList.add('btn--shine');
    if (isReduced()) return null;
    const tl = this.track(gsap.timeline({ delay }));
    tl.to(btn, { scale: 1.06, duration: 0.2, ease: 'sine.inOut', yoyo: true, repeat: 5 }).set(btn, { clearProps: 'scale' });
    return tl;
  }

  /** The main button is pressed: it stops calling and gives a springy squash. */
  private press(btn: HTMLElement, calling: gsap.core.Timeline | null): void {
    calling?.kill();
    btn.classList.remove('btn--beckon', 'btn--shine');
    if (!isReduced()) gsap.fromTo(btn, { scale: 0.93 }, { scale: 1, duration: 0.4, ease: 'back.out(3)', clearProps: 'scale' });
  }

  private showFire(L: Launcher): void {
    const fire = h('button', { class: 'btn btn--primary btn--big btn--beckon', type: 'button', 'data-testid': 'practice-fire' }, T('btnFire'));
    let calling: gsap.core.Timeline | null = null;
    onAction(this.stepScope, fire, () => { if (this.step === 'fire') { this.press(fire, calling); this.fire(L, fire); } });
    const say = h('p', { class: 'h2 practice__say', text: T('practiceFireNow') });
    this.side.querySelector('.practice__say')?.replaceWith(say);
    this.side.querySelector('[data-testid="practice-load"]')?.replaceWith(fire);
    if (!isReduced()) this.track(gsap.fromTo([say, fire], { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.4, ease: SPRING, stagger: 0.07, clearProps: 'transform' }));
    calling = this.callOut(fire, 0.6);
    requestAnimationFrame(() => fire.focus({ preventScroll: true }));
    this.say('practiceFireNow');
  }

  /** The rope leaves the launcher and runs all the way round, the way it was traced, back to Base. */
  private fire(L: Launcher, btn: HTMLButtonElement): void {
    this.step = 'ready';
    btn.disabled = true;
    this.sfx('airRelease');
    if (!isReduced()) {
      // the launcher kicks back and the muzzle flashes
      const body = L.el.querySelector('.pr-launcher');
      const flash = L.el.querySelector('.pr-launcher__flash');
      if (body) this.track(gsap.fromTo(body, { x: -9 }, { x: 0, duration: 0.6, ease: 'elastic.out(1, 0.45)', clearProps: 'x' }));
      if (flash) this.track(gsap.fromTo(flash, { opacity: 1, scale: 0.3, svgOrigin: '3.5 0' }, { opacity: 0, scale: 1.7, duration: 0.4, ease: 'power2.out' }));
    }
    const pts = this.along(PR_TOTAL);
    this.ropeReveal.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
    this.rope.style.visibility = '';
    this.svg.querySelectorAll('.pr-lit').forEach((n) => { this.track(gsap.to(n, { opacity: 0.25, duration: this.dur(0.3) })); });
    const comet = s('circle', { class: 'pr-comet', r: 0.12, cx: pts[0][0], cy: pts[0][1] });
    this.svg.insertBefore(comet, this.svg.querySelector('.pr-base'));
    const D = this.dur(2.4);
    const tl = this.track(gsap.timeline({ onComplete: () => { comet.remove(); this.rope.removeAttribute('mask'); this.ready(); } }));
    tl.add(drawPath(this.ropeReveal, { duration: D, ease: 'none' }), 0);
    tl.to(L.spool, { rotation: 0, svgOrigin: '0 0', duration: D, ease: 'none' }, 0);
    tl.add(countTo(L.num, PR_TOTAL, 0, { duration: D, ease: 'none' }), 0);
    const st = { u: 0 };
    tl.to(st, {
      u: PR_TOTAL, duration: D, ease: 'none',
      onUpdate: () => {
        const p = this.along(st.u);
        const e = p[p.length - 1];
        comet.setAttribute('cx', e[0].toFixed(3));
        comet.setAttribute('cy', e[1].toFixed(3));
      },
    }, 0);
    // a tick as the rope passes each corner, and that corner answers: divers are safe, the relay turns, Base bounces
    let acc = 0;
    this.order().forEach((i) => {
      acc += this.lens[i];
      const corner = this.dir === 1 ? (i + 1) % 4 : i;
      tl.add(() => { this.sfx('reelTick'); this.reach(corner); }, (D * acc) / PR_TOTAL);
    });
    L.wraps.forEach((w, k) => tl.to(w, { opacity: 0, duration: this.dur(0.2) }, (D * (k + 1)) / 5));
    tl.add(() => this.sfx('latchClick'), D);
  }

  /** The rope reaches a corner: a diver turns safe with a chime and a ring, the relay turns, Base bounces. */
  private reach(corner: number): void {
    const el = this.cornerEls[corner];
    if (!el) return;
    const [x, y] = this.corners[corner];
    if (corner === 1 || corner === 3) { el.classList.add('is-safe'); this.sfx('joinNote'); }
    if (isReduced()) return;
    const ring = s('circle', { class: 'pr-ring', cx: x, cy: y, r: 0.22 });
    this.svg.insertBefore(ring, this.cornerEls[1]);
    this.track(gsap.fromTo(ring, { attr: { r: 0.22 }, opacity: 0.95 }, { attr: { r: 0.62 }, opacity: 0, duration: 0.65, ease: 'power2.out', onComplete: () => ring.remove() }));
    if (corner === 1 || corner === 3) this.track(gsap.fromTo(el, { scale: 1.6 }, { scale: 1, duration: 0.5, ease: 'back.out(3)' }));
    else if (corner === 2) this.track(gsap.to(el.querySelector('.pr-relay__in'), { rotation: '+=90', transformOrigin: '50% 50%', duration: 0.5, ease: 'back.out(2)' }));
    else this.track(gsap.fromTo(el.querySelector('.pr-base__flag'), { y: -0.4 }, { y: 0, duration: 0.7, ease: 'bounce.out' }));
  }

  /** The loop is closed: a little burst of sparks flies out from the middle of the shape. */
  private burst(): void {
    if (isReduced()) return;
    const g = s('g', { class: 'pr-burst', 'aria-hidden': 'true' });
    this.svg.appendChild(g);
    const tl = this.track(gsap.timeline({ onComplete: () => g.remove() }));
    const N = 16;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2 + (k % 2) * 0.2;
      const r = 1.1 + (k % 3) * 0.35;
      const dot = s('circle', { class: k % 3 === 0 ? 'is-mint' : 'is-amber', cx: 2, cy: 1, r: 0.05 + (k % 2) * 0.03 });
      g.appendChild(dot);
      tl.to(dot, { attr: { cx: 2 + Math.cos(a) * r * 1.5, cy: 1 + Math.sin(a) * r }, duration: 0.9, ease: 'power3.out' }, 0);
      tl.to(dot, { opacity: 0, duration: 0.45, ease: 'power1.in' }, 0.45);
    }
  }

  // ---------------------------------------------------------------- step 5: ready
  private ready(): void {
    this.stepScope.dispose();
    const go = h('button', { class: 'btn btn--primary btn--big', type: 'button', 'data-testid': 'got-it' }, T('btnStartMission'), icon('arrow', 'icon arrow'));
    onAction(this.stepScope, go, () => this.done());
    const glow = s('polygon', { class: 'pr-glow', points: this.corners.map((p) => p.join(',')).join(' ') });
    this.svg.insertBefore(glow, this.guide);
    this.track(gsap.to(glow, { opacity: 0, duration: this.dur(1), ease: 'power2.out', onComplete: () => glow.remove() }));
    this.sfx('resolution');
    this.burst();
    const title = h('span', { class: 'practice__ready-word', text: T('practiceReady') });
    this.swapSide(() => [h('p', { class: 'h1 practice__ready' }, title), h('p', { class: 'body', text: T('practiceReadyBody') }),
      h('p', { class: 'eq eq--small num', text: this.sumText(String(PR_TOTAL)) }), h('span', { class: 'side__grow' }), go],
    () => {
      if (!isReduced()) this.track(gsap.fromTo(title, { scale: 0.5, rotation: -4 }, { scale: 1, rotation: 0, duration: 0.6, ease: 'back.out(2.4)', transformOrigin: '0% 60%', delay: 0.05 }));
      this.callOut(go, 1.1);
      requestAnimationFrame(() => go.focus({ preventScroll: true }));
    });
    this.say('practiceReady');
  }

  /** Keyboard: digits and Backspace on the keypad, Enter for the step's main action. Returns true when used. */
  onKey(e: KeyboardEvent, onButton: boolean): boolean {
    if (this.step === 'answer') {
      if (/^[0-9]$/.test(e.key)) { this.digit(Number(e.key)); this.flashKey(e.key); return true; }
      if (e.key === 'Backspace') { this.erase(); this.flashKey('erase'); return true; }
      if (e.key === 'Enter' && (!onButton || (document.activeElement as HTMLElement | null)?.classList.contains('key'))) { this.check(); return true; }
      return false;
    }
    if (e.key !== 'Enter' || onButton) return false;
    const main = this.side.querySelector<HTMLButtonElement>('[data-testid="practice-load"], [data-testid="practice-fire"], [data-testid="got-it"]');
    if (main && !main.disabled) { main.click(); return true; }
    return false;
  }

  /** A keypad digit from the keyboard. */
  key(d: number): void {
    if (this.step === 'answer') { this.digit(d); this.flashKey(String(d)); }
  }

  private flashKey(label: string): void {
    const b = this.side.querySelector<HTMLElement>(`[data-key="${label}"]`);
    if (!b) return;
    b.classList.add('is-pressed');
    setTimeout(() => b.classList.remove('is-pressed'), 110);
  }

  /** Card sinks away and the backdrop clears, then the game moves on. */
  private done(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.step = 'done';
    clearTimeout(this.idle);
    for (const t of this.tweens) t.kill();
    this.tweens = [];
    if (isReduced()) { this.dispose(); this.finish(); return; }
    this.el.style.pointerEvents = 'none';
    gsap.timeline({ onComplete: () => { this.dispose(); this.finish(); } })
      .to(this.card, { opacity: 0, y: 16, scale: 0.97, duration: 0.25, ease: EASE.IN })
      .to(this.el, { opacity: 0, duration: 0.2, ease: EASE.IN }, '-=0.1');
  }

  /** Destroy practice state completely. */
  dispose(): void {
    clearTimeout(this.idle);
    for (const t of this.tweens) t.kill();
    this.tweens = [];
    gsap.killTweensOf([this.el, this.card]);
    this.stepScope.dispose();
    this.scope.dispose();
    this.el.remove();
  }
}

// ------------------------------------------------------------------ recap (S20)
export interface RecapActions {
  replay(i: number): void;
  playAgain(): void;
  home(): void;
}

export class Recap {
  readonly el: HTMLElement;
  private scope = new Scope();
  private charts: Chart[] = [];

  constructor(parent: HTMLElement, routes: Route[], teaching: Teaching[], best: BestTable, a: RecapActions) {
    const ids = routes.map((r) => r.id);
    const cards = h('div', { class: 'recap__cards' });
    routes.forEach((r, i) => {
      const b = best[r.id];
      const host = h('div', { style: 'position:relative;width:100%;height:clamp(110px,20vmin,190px)' });
      const missingBox = h('div', { hidden: true, 'data-testid': `missing-${r.id}` });
      for (const e of r.edges.filter((x) => x.hidden)) {
        const rel = teaching[i].relations.find((x) => x.edge === e.number);
        missingBox.appendChild(h('p', { class: 'recap-card__eq num' }, h('span', { text: `${T('edgeName', { n: e.number })}: ` }), h('span', { text: rel ? relationWorking(r, rel, e.length, (n) => T('edgeName', { n })) : String(e.length) })));
      }
      const replay = h('button', { class: 'btn', type: 'button', 'data-testid': `replay-${r.id}` }, T('btnReplay'));
      onAction(this.scope, replay, () => a.replay(i));
      let chart: Chart | null = null;
      const show = h('button', { class: 'btn btn--ghost', type: 'button', 'aria-expanded': 'false', 'data-testid': `show-missing-${r.id}` }, T('btnShowMissing'));
      onAction(this.scope, show, () => {
        const on = missingBox.hidden;
        missingBox.hidden = !on;
        show.setAttribute('aria-expanded', String(on));
        chart?.highlight(on ? r.edges.filter((x) => x.hidden).map((x) => x.number) : []);
      });
      const card = h('article', { class: 'recap-card', 'data-testid': `recap-${r.id}` },
        h('div', { class: 'recap-card__top' }, h('span', { class: 'recap-card__name', text: r.name }), starRow(b?.stars ?? 0)),
        host,
        b ? h('p', { class: 'recap-card__eq num', text: sumText(r, [], false) }) : h('p', { class: 'recap-card__eq', text: T('recapNotYet') }),
        b ? h('p', { class: 'recap-card__total num', text: T('recapUnits', { n: r.perimeter }) }) : null,
        b ? missingBox : null,
        h('div', { class: 'recap-card__actions' }, b ? show : null, replay));
      cards.appendChild(card);
      chart = new Chart(host, { compact: true });
      chart.setRoute(r);
      if (b) chart.setGold(true);
      this.charts.push(chart);
    });
    const home = h('button', { class: 'btn btn--ghost', type: 'button', 'data-testid': 'recap-home' }, T('btnHome'));
    const again = h('button', { class: 'btn btn--primary btn--big', type: 'button', 'data-testid': 'play-again', 'data-autofocus': true }, T('btnPlayAgain'));
    onAction(this.scope, home, () => a.home());
    onAction(this.scope, again, () => a.playAgain());
    const stars = totalStars(best, ids);
    this.el = h('section', { class: 'recap', 'aria-labelledby': 'recap-h', 'data-testid': 'recap' },
      h('p', { class: 'kicker', text: T('recapKicker') }),
      h('div', { class: 'recap__head' }, h('h1', { class: 'recap__title', id: 'recap-h', text: T('recapTitle', { n: totalRescued(best, ids) }) }),
        h('div', { class: 'recap__score' }, starRow(Math.round(stars / 3)), h('span', { class: 'num', 'data-testid': 'total-stars', text: T('recapStars', { n: stars }) }))),
      cards,
      h('div', { class: 'recap__foot' },
        h('div', {}, h('p', { class: 'h2', text: T('voRecap') }), h('p', { class: 'body', text: T('recapLeaveOut') })),
        h('div', { class: 'actions' }, home, again)));
    parent.appendChild(this.el);
    enter(this.el.querySelectorAll('.recap-card'), { stagger: 0.08 });
    requestAnimationFrame(() => again.focus({ preventScroll: true }));
  }

  dispose(): void {
    this.scope.dispose();
    for (const c of this.charts) c.destroy();
    this.el.remove();
  }
}
