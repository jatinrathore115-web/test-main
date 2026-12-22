// Title (S02), practice (S07), recap (S20), pause and settings (S21), confirmations, toasts and the Skip button.

import type { Route } from '../game/route';
import type { Settings } from '../game/save';
import { totalRescued, totalStars, type BestTable } from '../game/scoring';
import { relationWorking, sumText, type Teaching } from '../game/teaching';
import { Chart } from './chart';
import { starRow } from './desk';
import { clear, h, icon, onAction, s, Scope } from './dom';
import { drawRope } from './rope';
import { countTo, drawPath, EASE, enter, fadeIn, gsap, isReduced, popIn, pulse, shake, toast as toastAnim } from './motion';

// ------------------------------------------------------------------ title
export interface TitleActions {
  start(): void;
  continue(): void;
  settings(): void;
}

export class TitleScreen {
  readonly el: HTMLElement;
  private scope = new Scope();
  private cont: HTMLButtonElement;
  private notice: HTMLElement;

  constructor(parent: HTMLElement, actions: TitleActions) {
    const start = h('button', { class: 'btn btn--primary btn--big', type: 'button', 'data-testid': 'start' }, T('btnStart'), icon('arrow', 'icon arrow'));
    this.cont = h('button', { class: 'btn btn--outline btn--big', type: 'button', 'data-testid': 'continue' }, T('btnContinue'));
    const settings = h('button', { class: 'btn btn--dark title-screen__settings', type: 'button', 'data-testid': 'settings' }, T('btnSettings'));
    onAction(this.scope, start, () => actions.start());
    onAction(this.scope, this.cont, () => actions.continue());
    onAction(this.scope, settings, () => actions.settings());
    this.notice = h('p', { class: 'notice', role: 'status', hidden: true });
    this.el = h('section', { class: 'title-screen', hidden: true, 'aria-labelledby': 'title-h' },
      settings,
      h('h1', { class: 'wordmark', id: 'title-h' }, h('span', { text: T('gameTitleLine1') }), h('span', { text: T('gameTitleLine2') })),
      this.notice,
      h('div', { class: 'title-screen__actions' }, start, this.cont));
    parent.appendChild(this.el);
  }

  show(canContinue: boolean, notice: string | null): void {
    this.el.hidden = false;
    this.cont.hidden = !canContinue;
    this.notice.hidden = !notice;
    this.notice.textContent = notice ?? '';
    enter(this.el.querySelectorAll('.wordmark, .title-screen__actions .btn, .title-screen__settings'));
    requestAnimationFrame(() => (this.el.querySelector('[data-testid="start"]') as HTMLElement | null)?.focus({ preventScroll: true }));
  }

  hide(): void {
    this.el.hidden = true;
  }

  dispose(): void {
    this.scope.dispose();
    this.el.remove();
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

  showSettings(settings: Settings, a: { close(): void; change(p: Partial<Settings>): void }): void {
    this.begin();
    const card = h('div', { class: 'card dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'set-h', 'data-testid': 'settings-dialog' },
      h('h2', { class: 'h1', id: 'set-h', text: T('settingsTitle') }),
      ...this.settingRows(settings, a.change),
      h('div', { class: 'actions' }, this.button('btnClose', 'btn--primary', 'close-settings', a.close, true)));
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
// Motion design: the chart assembles in reading order (outline, lengths, inside guide, Base), the outside breathes
// until it is tapped, each edge is traced at one constant speed (so a 4 visibly takes twice as long as a 2) while its
// length pulses and joins the sum, and every step change cross-fades the side panel with a short stagger. Under
// reduced motion every tween has zero duration and the idle loops never start: same states, no movement.
const TRACE_SPEED = 8; // chart units per second while tracing
const PRACTICE_ROPE = 0.095; // rope thickness in practice-chart units (about 8.5 px on a full-HD screen)
let practiceSeq = 0;

export class Practice {
  readonly el: HTMLElement;
  private scope = new Scope();
  private svg: SVGSVGElement;
  private side: HTMLElement;
  private card: HTMLElement;
  private entered = '';
  private step: 'tap' | 'load' | 'fire' | 'done' = 'tap';
  private tweens: gsap.core.Animation[] = [];
  private onRider: ((u: number) => void) | null = null;
  private labels: SVGTextElement[] = [];
  private outline!: SVGPolygonElement;
  private rope!: SVGGElement;
  private ropeReveal!: SVGPolygonElement;
  private hint: SVGPolygonElement | null = null;
  private leaving = false;

  constructor(parent: HTMLElement, private finish: () => void, private sfx: (name: string) => void, private say: (key: string, interrupt: boolean) => void = () => undefined) {
    this.svg = s('svg', { viewBox: '-1.2 -1.4 6.4 4.6', 'aria-hidden': 'true' });
    this.side = h('div', { class: 'practice__copy' });
    const skip = h('button', { class: 'btn btn--ghost', type: 'button', 'data-testid': 'skip-practice' }, T('btnSkipPractice'));
    onAction(this.scope, skip, () => this.done());
    this.card = h('div', { class: 'card practice__card' },
      h('div', { class: 'practice__chart' }, h('p', { class: 'kicker', id: 'pr-h', text: T('practiceTitle') }), this.svg),
      h('div', { class: 'practice__side' }, this.side, h('span', { class: 'side__grow' }), skip));
    this.el = h('section', { class: 'practice', 'aria-labelledby': 'pr-h', 'data-testid': 'practice' }, this.card);
    parent.appendChild(this.el);
    this.drawShape();
    this.showTap();
    this.intro();
  }

  private track<A extends gsap.core.Animation>(t: A): A {
    this.tweens.push(t);
    return t;
  }

  // A separate 4 by 2 rectangle, y down in this little SVG; Base at the bottom-left corner.
  private readonly corners: [number, number][] = [[0, 2], [4, 2], [4, 0], [0, 0]];
  private readonly lens = [4, 2, 4, 2];

  private drawShape(): void {
    const c = this.corners;
    const poly = c.map((p) => p.join(',')).join(' ');
    // The outline keeps only its fill; the route itself is the supplied rope image (js/ui/rope.ts), revealed by a
    // mask whose stroke is drawn along the same path the white outline used to draw along.
    this.outline = s('polygon', { class: 'pr-outline', points: poly, fill: 'rgba(9,40,58,0.55)', stroke: 'none' });
    this.svg.appendChild(this.outline);
    const ropeLayer = s('g', { class: 'pr-rope-layer' });
    this.svg.appendChild(ropeLayer);
    this.rope = drawRope(this.svg, ropeLayer, c, PRACTICE_ROPE, true, 'pr-rope');
    const maskId = `pr-rope-mask-${++practiceSeq}`;
    this.ropeReveal = s('polygon', { points: poly, fill: 'none', stroke: '#fff', 'stroke-width': PRACTICE_ROPE * 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    (this.svg.querySelector(':scope > defs') as SVGDefsElement).appendChild(
      s('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: -2, y: -2, width: 10, height: 8 }, this.ropeReveal));
    this.rope.setAttribute('mask', `url(#${maskId})`);
    this.svg.appendChild(s('line', { class: 'pr-guide', x1: 2, y1: 0, x2: 2, y2: 2, stroke: '#9fb8bf', 'stroke-width': 0.04, 'stroke-dasharray': '0.14 0.12' }));
    this.svg.appendChild(s('g', { class: 'pr-guide-chip', transform: 'translate(2 1)' }, s('rect', { x: -0.28, y: -0.22, width: 0.56, height: 0.44, rx: 0.08, fill: 'rgba(80,113,124,0.8)' }),
      s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', style: 'font-size:0.34px;font-weight:700', fill: '#e6f0f2', text: '2' })));
    const labels: [number, number][] = [[2, 2.45], [4.4, 1], [2, -0.42], [-0.4, 1]];
    this.labels = labels.map(([x, y], i) => {
      const t = s('text', { class: 'pr-len', x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#F7FBF7', style: 'font-size:0.38px;font-weight:700', text: String(this.lens[i]) });
      this.svg.appendChild(t);
      return t;
    });
    this.svg.appendChild(s('g', { class: 'pr-base', transform: 'translate(0 2)' }, s('g', { class: 'pr-base__flag' }, s('rect', { x: -0.24, y: -0.24, width: 0.48, height: 0.48, rx: 0.08, fill: '#FFBF47' }), s('path', { d: 'M-0.1 -0.14h0.04v0.28h-0.04z M-0.06 -0.14h0.18l-0.05 0.06 0.05 0.06h-0.18z', fill: '#09283A' }))));
    // Tap targets for each outside edge (they light up on hover/focus, see .pr-hit in game.css).
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4];
      const hit = s('line', { class: 'pr-hit', x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'transparent', 'stroke-width': 0.5, 'stroke-linecap': 'round', tabindex: 0, role: 'button', 'aria-label': T('edgeName', { n: i + 1 }), 'data-edge': i, 'data-testid': `practice-edge-${i}` });
      this.svg.appendChild(hit);
      const go = () => { if (this.step === 'tap') this.traceFrom(i); };
      this.scope.on(hit, 'click', go);
      this.scope.on(hit, 'keydown', (e) => { const k = (e as KeyboardEvent).key; if ((k === 'Enter' || k === ' ') && !(e as KeyboardEvent).repeat) { e.preventDefault(); go(); } });
    }
    this.svg.setAttribute('aria-hidden', 'false');
  }

  /** Backdrop and card arrive, then the chart assembles in reading order, then the outside starts breathing. */
  private intro(): void {
    const q = (sel: string) => this.svg.querySelector(sel);
    const tl = this.track(gsap.timeline());
    tl.add(fadeIn(this.el, { duration: isReduced() ? 0 : 0.3 }), 0);
    tl.add(gsap.fromTo(this.card, { opacity: 0, y: 24, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: isReduced() ? 0 : 0.5, ease: EASE.OUT }), 0.05);
    tl.add(drawPath(this.ropeReveal, { duration: isReduced() ? 0 : 0.7, ease: 'power2.inOut' }), 0.2);
    tl.add(gsap.fromTo(this.outline, { fillOpacity: 0 }, { fillOpacity: 1, duration: isReduced() ? 0 : 0.6, ease: EASE.OUT }), 0.2);
    tl.add(popIn(this.labels, { stagger: isReduced() ? 0 : 0.07 }), 0.55);
    tl.add(fadeIn(q('.pr-guide'), { duration: isReduced() ? 0 : 0.4 }), 0.85);
    tl.add(popIn(q('.pr-guide-chip')), 0.95);
    tl.add(gsap.fromTo(q('.pr-base__flag'), { opacity: 0, y: -0.9 }, { opacity: 1, y: 0, duration: isReduced() ? 0 : 0.55, ease: 'bounce.out' }), 1.0);
    // revealed in full: drop the mask so the rope is plain image-filled shapes from here on
    tl.add(() => { this.rope.removeAttribute('mask'); this.breathe(); });
  }

  /** A soft amber glow that rises and falls round the outside until the player taps an edge. */
  private breathe(): void {
    if (isReduced() || this.step !== 'tap') return;
    const pts = this.corners.map((p) => p.join(',')).join(' ');
    this.hint = s('polygon', { class: 'pr-hint', points: pts, fill: 'none', stroke: '#FFBF47', 'stroke-width': 0.16, 'stroke-linejoin': 'round', opacity: 0 });
    this.svg.insertBefore(this.hint, this.svg.querySelector('.pr-guide'));
    this.track(gsap.to(this.hint, { opacity: 0.55, duration: 1.1, ease: 'sine.inOut', repeat: -1, yoyo: true }));
  }

  private stopBreathing(): void {
    if (!this.hint) return;
    const el = this.hint;
    this.hint = null;
    gsap.killTweensOf(el);
    gsap.to(el, { opacity: 0, duration: isReduced() ? 0 : 0.2, onComplete: () => el.remove() });
  }

  /**
   * Replace the side panel: the old lines lift away, the new ones rise in one after another. `build` runs at the
   * swap so DOM queries (tests, keyboard) see only the live step's controls.
   */
  private swapSide(build: () => Node[], after?: () => void): void {
    const old = [...this.side.children];
    const put = () => {
      // keep the card from snapping to a new height: measure before and after, then ease between the two
      const h0 = this.card.offsetHeight;
      clear(this.side);
      const nodes = build();
      this.side.append(...nodes);
      const h1 = this.card.offsetHeight;
      if (!isReduced() && Math.abs(h1 - h0) > 2) {
        this.track(gsap.fromTo(this.card, { height: h0 }, { height: h1, duration: 0.35, ease: EASE.OUT, clearProps: 'height' }));
      }
      const els = nodes.filter((n): n is HTMLElement => n instanceof HTMLElement);
      if (els.length) this.track(gsap.fromTo(els, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: isReduced() ? 0 : 0.35, ease: EASE.OUT, stagger: isReduced() ? 0 : 0.07, clearProps: 'transform' }));
      after?.();
    };
    if (!old.length || isReduced()) { put(); return; }
    gsap.killTweensOf(old);
    this.track(gsap.to(old, { opacity: 0, y: -10, duration: 0.16, ease: EASE.IN, stagger: 0.03, onComplete: put }));
  }

  private showTap(): void {
    this.swapSide(() => [h('p', { class: 'h2', text: T('practiceTap') }), h('p', { class: 'body', text: T('practiceGuide') })]);
    this.say('practiceTap', true);
    this.say('practiceGuide', false);
  }

  private traceFrom(start: number): void {
    this.step = 'load';
    this.sfx('key');
    this.stopBreathing();
    const order = [0, 1, 2, 3].map((k) => (start + k) % 4);
    // The sum is built from spans so it grows term by term; its text reads "4 + 2 + 4 + 2 = 12 units" when done.
    const eq = h('p', { class: 'eq num', 'data-testid': 'practice-sum', 'aria-live': 'polite' });
    this.swapSide(() => [eq]);
    const tl = this.track(gsap.timeline({ delay: isReduced() ? 0 : 0.2 }));
    const comet = s('circle', { class: 'pr-comet', r: 0.11, fill: '#FFE3A8', opacity: 0 });
    let t = 0;
    order.forEach((i, k) => {
      const a = this.corners[i], b = this.corners[(i + 1) % 4];
      const line = s('line', { class: 'pr-trace', x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: '#FFBF47', 'stroke-width': 0.12, 'stroke-linecap': 'round', opacity: 0 });
      this.svg.insertBefore(line, this.svg.querySelector('.pr-guide'));
      const dur = isReduced() ? 0 : this.lens[i] / TRACE_SPEED + 0.15;
      tl.add(() => {
        line.setAttribute('opacity', '1');
        if (!comet.parentNode) this.svg.insertBefore(comet, this.svg.querySelector('.pr-base'));
        this.sfx('key');
      }, t);
      tl.add(drawPath(line, { duration: dur, ease: 'none' }), t);
      if (!isReduced()) {
        tl.fromTo(comet, { attr: { cx: a[0], cy: a[1] }, opacity: 1 }, { attr: { cx: b[0], cy: b[1] }, duration: dur, ease: 'none', immediateRender: false }, t);
      }
      // the length is counted: it flashes amber, swells and joins the sum
      tl.add(() => {
        const lab = this.labels[i];
        lab.setAttribute('fill', '#FFBF47');
        if (!isReduced()) gsap.fromTo(lab, { scale: 1.45, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.45, ease: 'back.out(3)' });
        if (k > 0) eq.append(h('span', { class: 'eq__op', text: ' + ' }));
        const term = h('span', { class: 'eq__term', text: String(this.lens[i]) });
        eq.append(term);
        if (!isReduced()) gsap.fromTo(term, { opacity: 0, y: 10, scale: 0.6 }, { opacity: 1, y: 0, scale: 1, duration: 0.35, ease: 'back.out(2.4)' });
      }, t + dur);
      t += dur + (isReduced() ? 0 : 0.12);
    });
    // the loop closes: the comet fades, the whole outside flashes, and the total counts up
    tl.add(() => {
      comet.remove();
      eq.append(h('span', { class: 'eq__op', text: ' = ' }));
      const total = h('span', { class: 'eq__total', text: '0' });
      eq.append(total, h('span', { class: 'eq__unit', text: ` ${T('units')}` }));
      this.sfx('pinLock');
      this.track(countTo(total, 0, 12));
      if (!isReduced()) {
        gsap.fromTo(total, { scale: 0.7 }, { scale: 1, duration: 0.5, ease: 'back.out(2.2)' });
        const glow = s('polygon', { points: this.corners.map((p) => p.join(',')).join(' '), fill: 'rgba(255,191,71,0.18)', stroke: '#FFE3A8', 'stroke-width': 0.2, 'stroke-linejoin': 'round', opacity: 0.9 });
        this.svg.insertBefore(glow, this.svg.querySelector('.pr-guide'));
        gsap.to(glow, { opacity: 0, duration: 0.8, ease: 'power2.out', onComplete: () => glow.remove() });
      }
    }, t);
    tl.add(() => this.showLoad(), isReduced() ? t : t + 1.1);
  }

  private showLoad(): void {
    const sumText = (this.side.querySelector('[data-testid="practice-sum"]') as HTMLElement | null)?.textContent ?? '';
    const entry = h('div', { class: 'entry num', 'data-testid': 'practice-entry', role: 'status', 'aria-live': 'polite' });
    const note = h('p', { class: 'body practice__note', role: 'status' });
    const render = () => { entry.textContent = this.entered; };
    const keys = h('div', { class: 'keys' });
    for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
      const b = h('button', { class: 'key num', type: 'button', 'data-key': String(d) }, String(d));
      onAction(this.scope, b, () => {
        if (this.step !== 'load') return;
        this.sfx('key');
        this.entered = (this.entered + d).replace(/^0+/, '').slice(0, 3);
        render();
        entry.classList.remove('is-wrong');
        if (!isReduced()) {
          gsap.fromTo(b, { scale: 0.9 }, { scale: 1, duration: 0.25, ease: 'back.out(3)' });
          gsap.fromTo(entry, { scale: 1.04 }, { scale: 1, duration: 0.2, ease: EASE.OUT });
        }
      }, 0);
      keys.appendChild(b);
    }
    const load = h('button', { class: 'btn btn--primary btn--big', type: 'button', 'data-testid': 'practice-load' }, T('btnLoad'));
    onAction(this.scope, load, () => {
      if (this.step !== 'load') return;
      if (this.entered !== '12') {
        note.textContent = T('practiceNeed');
        this.say('practiceNeed', true);
        this.entered = '';
        render();
        entry.classList.add('is-wrong');
        this.track(shake(entry));
        if (!isReduced()) gsap.fromTo(note, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.3, ease: EASE.OUT });
        // point back at the sum that holds the answer
        const sum = this.side.querySelector('.eq--small');
        if (sum) this.track(pulse(sum));
        return;
      }
      this.step = 'fire';
      entry.classList.add('is-right');
      this.sfx('pinLock');
      if (isReduced()) { this.showFire(); return; }
      this.track(gsap.timeline().add(pulse(entry)).add(() => this.showFire(), '+=0.15'));
    });
    this.swapSide(() => [h('p', { class: 'eq eq--small num', text: sumText }), h('p', { class: 'h2', text: T('practiceLoad') }), entry, keys, load, note], render);
    this.say('practiceLoad', true);
  }

  private showFire(): void {
    this.step = 'fire';
    const fire = h('button', { class: 'btn btn--primary btn--big btn--beckon', type: 'button', 'data-testid': 'practice-fire', 'data-autofocus': true }, T('btnFire'));
    onAction(this.scope, fire, () => { if (this.step === 'fire') this.slide(); });
    this.swapSide(() => [h('p', { class: 'h2', text: T('practiceFire') }), fire], () => requestAnimationFrame(() => fire.focus({ preventScroll: true })));
    this.say('practiceFire', true);
  }

  private slide(): void {
    this.step = 'done';
    this.sfx('latchClick');
    const eq = h('p', { class: 'eq num', 'data-testid': 'practice-eq' });
    const meterFill = h('span', { class: 'rope-meter__fill' });
    const meterNum = h('span', { class: 'rope-meter__num num', text: '12' });
    const meter = h('div', { class: 'rope-meter', 'aria-hidden': 'true' }, h('span', { class: 'rope-meter__track' }, meterFill), meterNum);
    this.swapSide(() => [h('p', { class: 'h2', text: T('practiceSpan') }), meter, eq]);
    this.say('practiceSpan', true);
    // One rider slides the first span (4 units, from Base along the bottom edge), hanging from the pulley and
    // swinging back as it accelerates, forward as it brakes, then settling.
    const body = s('g', {}, s('line', { x1: 0, y1: 0, x2: 0, y2: 0.22, stroke: '#09283A', 'stroke-width': 0.04 }), s('circle', { r: 0.08, fill: '#FFBF47', stroke: '#09283A', 'stroke-width': 0.025 }),
      s('rect', { x: -0.1, y: 0.22, width: 0.2, height: 0.26, rx: 0.08, fill: '#FFBF47', stroke: '#09283A', 'stroke-width': 0.025 }), s('circle', { cy: 0.15, r: 0.09, fill: '#ff8a3d', stroke: '#09283A', 'stroke-width': 0.025 }));
    const rider = s('g', { class: 'pr-rider' }, body);
    rider.setAttribute('transform', 'translate(0 2)');
    this.svg.appendChild(rider);
    const line = s('line', { x1: 0, y1: 2, x2: 4, y2: 2, stroke: '#72E1CF', 'stroke-width': 0.12, 'stroke-linecap': 'round' });
    this.svg.insertBefore(line, rider);
    const st = { u: 0, swing: 0 };
    const pose = () => {
      rider.setAttribute('transform', `translate(${(st.u * 4).toFixed(3)} 2)`);
      body.setAttribute('transform', `rotate(${st.swing.toFixed(2)})`);
    };
    const tl = this.track(gsap.timeline({ delay: isReduced() ? 0 : 0.25 }));
    if (!isReduced()) tl.add(popIn(rider, { duration: 0.35 }));
    tl.add(drawPath(line, { duration: isReduced() ? 0 : 0.5 }));
    tl.to(st, {
      u: 1, duration: isReduced() ? 0 : 1.8, ease: 'power1.inOut',
      onUpdate: () => {
        // lean against the motion: back while speeding up, forward while braking
        if (!isReduced()) st.swing = 14 * Math.sin(Math.PI * 2 * st.u) * (st.u < 0.5 ? 1 : 0.8);
        pose();
        meterFill.style.transform = `scaleX(${((12 - 4 * st.u) / 12).toFixed(4)})`;
        meterNum.textContent = String(Math.round(12 - 4 * st.u));
        this.onRider?.(st.u);
      },
    });
    if (!isReduced()) tl.to(st, { keyframes: [{ swing: -9, duration: 0.18 }, { swing: 5, duration: 0.22 }, { swing: -2, duration: 0.2 }, { swing: 0, duration: 0.2 }], ease: 'sine.inOut', onUpdate: pose });
    tl.add(() => {
      meterNum.textContent = '8';
      eq.append(h('span', { text: '12 − 4 = ' }));
      const left = h('span', { class: 'eq__total', text: '12' });
      eq.append(left, h('span', { class: 'eq__unit', text: ` ${T('units')}` }));
      this.track(countTo(left, 12, 8));
      if (!isReduced()) gsap.fromTo(eq, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.35, ease: EASE.OUT });
      const got = h('button', { class: 'btn btn--primary btn--big', type: 'button', 'data-testid': 'got-it' }, T('btnGotIt'));
      onAction(this.scope, got, () => this.done());
      const left2 = h('p', { class: 'body', text: T('practiceLeft') });
      this.side.append(left2, got);
      this.track(enter([left2, got], { delay: isReduced() ? 0 : 0.25, stagger: isReduced() ? 0 : 0.08 }));
      this.say('practiceLeft', false);
      requestAnimationFrame(() => got.focus({ preventScroll: true }));
    }, isReduced() ? undefined : '-=0.6');
  }

  /** Keyboard digits for the practice keypad. */
  key(d: number): void {
    (this.side.querySelector(`[data-key="${d}"]`) as HTMLButtonElement | null)?.click();
  }

  /** Card sinks away and the backdrop clears, then the game moves on. */
  private done(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.step = 'done';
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
    for (const t of this.tweens) t.kill();
    this.tweens = [];
    gsap.killTweensOf([this.el, this.card]);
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
