// Title (S01), recap (S33), pause and settings, confirmations, toasts and Skip. How to play lives in howto.ts.

import type { Route } from '../game/route';
import type { Settings } from '../game/save';
import { Chart } from './chart';
import { starRow } from './desk';
import { clear, h, icon, onAction, Scope } from './dom';
import { EASE, enter, gsap, isReduced, toast as toastAnim } from './motion';

// ------------------------------------------------------------------ title
export interface TitleActions {
  start(): void;
  /** "Watch story": the full opening again (offered once the story has been seen). */
  watch(): void;
  settings(): void;
  sound(): void;
}

export interface TitleInfo {
  sound: boolean;
  notice: string | null;
  /** The story has been seen: show "Watch story" too. */
  storySeen: boolean;
}

const IDLE_PULSE_MS = 4000;

export class TitleScreen {
  readonly el: HTMLElement;
  private scope = new Scope();
  private primary: HTMLButtonElement;
  private watchBtn: HTMLButtonElement;
  private notice: HTMLElement;
  private soundBtn: HTMLButtonElement;
  private idleTimer = 0;
  private fade: gsap.core.Tween | null = null;

  constructor(parent: HTMLElement, private actions: TitleActions) {
    this.primary = h('button', { class: 'btn btn--primary btn--hero', type: 'button', 'data-testid': 'start' });
    onAction(this.scope, this.primary, () => this.actions.start());
    this.watchBtn = h('button', { class: 'btn btn--ghost title__watch', type: 'button', 'data-testid': 'watch-story', hidden: true }, T('btnWatchStory'));
    onAction(this.scope, this.watchBtn, () => this.actions.watch());
    this.soundBtn = h('button', { class: 'icon-btn title__icon', type: 'button', 'data-testid': 'sound' });
    const settings = h('button', { class: 'icon-btn title__icon', type: 'button', 'aria-label': T('btnSettings'), 'data-testid': 'settings' }, icon('gear'));
    onAction(this.scope, this.soundBtn, () => this.actions.sound());
    onAction(this.scope, settings, () => this.actions.settings());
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
        h('div', { class: 'title-screen__actions' }, this.primary, this.watchBtn)));
    parent.appendChild(this.el);
    // Any input restarts the idle countdown; after 4 s of nothing the main button starts to pulse.
    for (const ev of ['pointermove', 'pointerdown', 'keydown']) this.scope.on(window, ev, () => this.poke());
  }

  show(info: TitleInfo): void {
    this.fade?.kill();
    this.fade = null;
    this.el.hidden = false;
    gsap.set(this.el, { clearProps: 'opacity' });
    clear(this.primary);
    // START (the first time it opens the story; later it goes to How to play) and, once seen, Watch story.
    this.primary.append(T('btnStart'), icon('arrow', 'icon arrow'));
    this.watchBtn.hidden = !info.storySeen;
    this.notice.hidden = !info.notice;
    this.notice.textContent = info.notice ?? '';
    this.setSound(info.sound);
    if (!isReduced()) {
      const tl = gsap.timeline();
      tl.fromTo(this.el.querySelectorAll('.logo__row'), { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.7, ease: EASE.OUT, stagger: 0.12, clearProps: 'transform' }, 0.15);
      tl.fromTo(this.el.querySelector('.logo__beam'), { opacity: 0, scaleX: 0.2 }, { opacity: 1, scaleX: 1, duration: 1.1, ease: 'power2.out', clearProps: 'transform,opacity' }, 0.55);
      tl.fromTo(this.el.querySelectorAll('.title__tagline, .title-screen__actions > :not([hidden]), .title__tools'), { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: EASE.OUT, stagger: 0.07, clearProps: 'transform' }, 0.6);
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
    ];
  }

  /** The script's pause: Resume, Start again, Sound and Home. Nothing else. */
  showPause(settings: Settings, a: { resume(): void; restart(): void; home(): void; change(p: Partial<Settings>): void; canRestart: boolean }): void {
    this.begin();
    const sound = h('button', { class: 'switch', type: 'button', role: 'switch', id: 'pause-sound', 'aria-checked': String(settings.sound), 'data-testid': 'set-sound', 'aria-label': T('setSound') });
    onAction(this.scope, sound, () => {
      const v = sound.getAttribute('aria-checked') !== 'true';
      sound.setAttribute('aria-checked', String(v));
      a.change({ sound: v });
    }, 120);
    const card = h('div', { class: 'card dialog dialog--pause', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pause-h', 'data-testid': 'pause' },
      h('h2', { class: 'h1', id: 'pause-h', text: T('pausedTitle') }),
      h('div', { class: 'actions actions--stack' },
        this.button('btnResume', 'btn--primary btn--big', 'resume', a.resume, true),
        a.canRestart ? this.button('btnRestart', '', 'restart', a.restart) : null),
      h('div', { class: 'setting' }, h('label', { for: 'pause-sound', text: T('setSound') }), sound),
      h('div', { class: 'actions' }, this.button('btnHome', 'btn--ghost', 'home', a.home)));
    this.mount('pause', card);
  }

  showSettings(settings: Settings, a: { close(): void; change(p: Partial<Settings>): void; watchStory?: () => void; startOver?: () => void }): void {
    this.begin();
    const card = h('div', { class: 'card dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'set-h', 'data-testid': 'settings-dialog' },
      h('h2', { class: 'h1', id: 'set-h', text: T('settingsTitle') }),
      ...this.settingRows(settings, a.change),
      h('div', { class: 'actions' },
        a.watchStory ? this.button('btnWatchStory', 'btn--outline', 'watch-story', a.watchStory) : null,
        a.startOver ? this.button('btnStartOver', 'btn--outline', 'start-over', a.startOver) : null,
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

// ------------------------------------------------------------------ recap (S33: What you learnt)
export interface RecapActions {
  playAgain(): void;
  home(): void;
}

const SHAPE_KEYS = ['shapePalm', 'shapeKite', 'shapeTwin'];
export const LEARN_KEYS = ['learn1', 'learn2', 'learn3'];

/**
 * Each shape with every side labelled in km, its perimeter and this run's stars; the three lines Sagar reads; the
 * star total out of 9; Play Again and Home. Nothing else.
 */
export class Recap {
  readonly el: HTMLElement;
  private scope = new Scope();
  private charts: Chart[] = [];
  private lines: HTMLElement[] = [];
  private cards: HTMLElement[] = [];
  private again: HTMLButtonElement;

  constructor(parent: HTMLElement, routes: Route[], runStars: Record<string, number>, a: RecapActions) {
    const cards = h('div', { class: 'recap__cards' });
    const hosts: HTMLElement[] = [];
    routes.forEach((r, i) => {
      const stars = runStars[r.id] ?? 0;
      const host = h('div', { class: 'recap-card__map' });
      hosts.push(host);
      cards.appendChild(h('article', { class: 'recap-card', 'data-testid': `recap-${r.id}` },
        h('div', { class: 'recap-card__top' }, h('span', { class: 'recap-card__name', text: T(SHAPE_KEYS[i] ?? 'missionNo', { n: i + 1 }) }), starRow(stars)),
        host,
        h('p', { class: 'recap-card__total num', 'data-testid': `recap-total-${r.id}`, text: T('perimeterIs', { n: r.perimeter }) }),
        h('p', { class: 'recap-card__lesson', 'data-testid': `recap-lesson-${i + 1}`, text: T(LEARN_KEYS[i]) })));
    });
    this.cards = [...cards.children] as HTMLElement[];
    this.lines = LEARN_KEYS.map((k) => h('li', { class: 'recap__learn-line', text: T(k) }));
    const home = h('button', { class: 'btn btn--ghost', type: 'button', 'data-testid': 'recap-home' }, T('btnHome'));
    const again = h('button', { class: 'btn btn--primary btn--big', type: 'button', 'data-testid': 'play-again', 'data-autofocus': true }, T('btnPlayAgain'));
    this.again = again;
    onAction(this.scope, home, () => a.home());
    onAction(this.scope, again, () => a.playAgain());
    const total = routes.reduce((n, r) => n + (runStars[r.id] ?? 0), 0);
    this.el = h('section', { class: 'recap', 'aria-labelledby': 'recap-h', 'data-testid': 'recap' },
      h('h1', { class: 'recap__title', id: 'recap-h', text: T('recapTitle') }),
      cards,
      h('div', { class: 'recap__foot' },
        h('ul', { class: 'recap__learn', 'data-testid': 'recap-learn' }, ...this.lines),
        h('div', { class: 'recap__end' },
          h('p', { class: 'recap__safe num', 'data-testid': 'recap-safe', text: T('safeCount', { n: 15 }) }),
          h('p', { class: 'recap__score num', 'data-testid': 'total-stars' }, icon('star'), h('span', { text: T('recapStarsTotal', { n: total }) })),
          h('div', { class: 'actions' }, home, again))));
    parent.appendChild(this.el);
    // Full-size maps (not the compact thumbnails), every hidden side worked out, so each side shows its km.
    routes.forEach((r, i) => {
      const chart = new Chart(hosts[i], { label: T(SHAPE_KEYS[i] ?? 'missionNo') });
      chart.setRoute(r);
      chart.setProgress({ revealed: r.edges.filter((e) => e.hidden).map((e) => e.number), done: r.edges.length, safe: r.posts.map((p) => p.name ?? '').filter(Boolean), flooded: [], next: null });
      chart.setGold(true);
      this.charts.push(chart);
    });
    this.page(0);
  }

  /** What you learnt, one page at a time: each shape with its lesson (0-2), then the stars, Play Again and Home (3). */
  page(i: number): void {
    this.el.dataset.page = String(i);
    this.cards.forEach((c, k) => { c.hidden = i < 3 && k !== i; });
    this.charts.forEach((c) => c.layout());
    if (i < 3) enter(this.cards[i]);
    else { enter(this.el.querySelector('.recap__end') as HTMLElement); requestAnimationFrame(() => this.again.focus({ preventScroll: true })); }
  }

  /** Lights the learning line Sagar is reading (-1: none). */
  lightLine(i: number): void {
    this.lines.forEach((el, k) => el.classList.toggle('is-on', k === i));
  }

  dispose(): void {
    this.scope.dispose();
    for (const c of this.charts) c.destroy();
    this.el.remove();
  }
}
