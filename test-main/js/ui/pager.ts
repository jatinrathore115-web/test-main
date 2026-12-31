// The page controls shared by the opening story, How to play, the map steps and the cut-scenes: Back, Replay,
// progress dots and Next. Next shows only once the page's line and picture have finished (ready()); a missing or
// silent voice clip never holds it back, because every line has a reading-time fallback. ArrowRight and Enter go
// on, ArrowLeft goes back. Nothing here touches the game state: the owner decides what each button does.
//
// The story overlays live here too: the team panel (S02), the jump count (S04), the safe count (S09 on) and the
// three-paths and three-teams pictures (S07, S11). They are drawn over either view, so both views tell it the same.

import { crewFace } from './faces';
import { allDiverIds } from '../game/crew';
import { TEAM_COLORS, type StoryEvent } from '../game/script';
import { clear, h, onAction, s, Scope, setText } from './dom';
import { gsap, isReduced } from './motion';

export interface PagerHooks {
  back(): void;
  replay(): void;
  next(): void;
  /** Keys and buttons do nothing while this is true (a dialog is open, the game is paused). */
  blocked(): boolean;
}

export interface PageOpts {
  /** The Next button's text (default "Next"). */
  nextLabel?: string;
  canBack?: boolean;
  canReplay?: boolean;
  /** Hide the dots (a single page). */
  dots?: boolean;
}

export class Pager {
  readonly el: HTMLElement;
  private scope = new Scope();
  private dots: HTMLElement;
  private backBtn: HTMLButtonElement;
  private replayBtn: HTMLButtonElement;
  readonly nextBtn: HTMLButtonElement;
  private isReady = false;

  constructor(parent: HTMLElement, private hooks: PagerHooks, cls = '') {
    this.backBtn = h('button', { class: 'btn btn--ghost pager__back', type: 'button', 'data-testid': 'pager-back' }, T('btnBack'));
    this.replayBtn = h('button', { class: 'btn btn--ghost pager__replay', type: 'button', 'data-testid': 'pager-replay' }, T('btnReplay'));
    this.nextBtn = h('button', { class: 'btn btn--primary pager__next', type: 'button', 'data-testid': 'pager-next', hidden: true }, T('btnNext'));
    this.dots = h('div', { class: 'pager__dots', 'data-testid': 'pager-dots', role: 'img' });
    this.el = h('nav', { class: `pager ${cls}`.trim(), 'data-testid': 'pager' }, this.backBtn, this.replayBtn, this.dots, this.nextBtn);
    onAction(this.scope, this.backBtn, () => { if (!this.hooks.blocked()) this.hooks.back(); }, 300);
    onAction(this.scope, this.replayBtn, () => { if (!this.hooks.blocked()) this.hooks.replay(); }, 300);
    onAction(this.scope, this.nextBtn, () => this.goNext(), 350);
    this.scope.on(window, 'keydown', (e) => {
      const k = e as KeyboardEvent;
      if (k.repeat || k.altKey || k.ctrlKey || k.metaKey || this.hooks.blocked()) return;
      const active = document.activeElement as HTMLElement | null;
      const onOther = !!active && active !== this.nextBtn && (active.tagName === 'BUTTON' || active.tagName === 'INPUT');
      if (k.key === 'ArrowRight' || (k.key === 'Enter' && !onOther)) {
        if (!this.isReady) return;
        k.preventDefault();
        this.goNext();
      } else if (k.key === 'ArrowLeft' && !this.backBtn.hidden) {
        k.preventDefault();
        this.hooks.back();
      }
    });
    parent.appendChild(this.el);
  }

  private goNext(): void {
    if (!this.isReady || this.hooks.blocked()) return;
    this.isReady = false;
    this.nextBtn.hidden = true;
    this.hooks.next();
  }

  /** A new page: Next waits for ready(). */
  set(index: number, count: number, opts: PageOpts = {}): void {
    this.isReady = false;
    this.nextBtn.hidden = true;
    setText(this.nextBtn, opts.nextLabel ?? T('btnNext'));
    this.backBtn.hidden = !(opts.canBack ?? index > 0);
    this.replayBtn.hidden = opts.canReplay === false;
    clear(this.dots);
    this.dots.hidden = opts.dots === false || count < 2;
    this.dots.setAttribute('aria-label', T('pagerOf', { n: index + 1, total: count }));
    for (let i = 0; i < count; i++) this.dots.appendChild(h('i', { class: i === index ? 'is-on' : i < index ? 'is-done' : '' }));
  }

  /** The page has finished: show Next. */
  ready(focus = true): void {
    if (this.isReady) return;
    this.isReady = true;
    this.nextBtn.hidden = false;
    if (!isReduced()) gsap.fromTo(this.nextBtn, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25 });
    if (focus) this.nextBtn.focus({ preventScroll: true });
  }

  dispose(): void {
    this.scope.dispose();
    this.el.remove();
  }
}

/** The opening story's overlays, drawn over the 3D scene or the still picture. */
export class StoryOverlay {
  readonly el: HTMLElement;
  private teams: HTMLElement | null = null;
  private jump: HTMLElement | null = null;
  private safe: HTMLElement | null = null;
  private map: { el: HTMLElement; paths: SVGPathElement[]; labels: SVGElement[]; groups: SVGGElement[]; kind: 'paths' | 'groups' } | null = null;

  constructor(parent: HTMLElement, private places: string[]) {
    this.el = h('div', { class: 'story-ov', 'data-testid': 'story-overlay', 'aria-hidden': 'true' });
    parent.appendChild(this.el);
  }

  clear(keepSafe = false): void {
    for (const el of [this.teams, this.jump, this.map?.el]) el?.remove();
    this.teams = this.jump = null;
    this.map = null;
    if (!keepSafe) { this.safe?.remove(); this.safe = null; }
  }

  show(ev: StoryEvent): void {
    switch (ev.kind) {
      case 'teams': return this.showTeams(ev.lit);
      case 'jump': return this.showJump(ev.n);
      case 'safe': return this.showSafe(ev.n);
      case 'paths': return this.showMap('paths', ev.step);
      case 'groups': return this.showMap('groups', ev.lit);
      case 'clear': return this.clear();
    }
  }

  private showTeams(lit: number): void {
    if (!this.teams) {
      const ids = allDiverIds();
      const groups = [0, 1, 2].map((t) => h('div', { class: 'story-team', 'data-team': t + 1, style: `--team:${TEAM_COLORS[t]}` },
        h('b', { class: 'story-team__name', text: T(`team${t + 1}`) }),
        h('div', { class: 'story-team__faces' }, ...ids.slice(t * 5, t * 5 + 5).map((id) => crewFace(id, 40)))));
      this.teams = h('div', { class: 'story-teams', 'data-testid': 'story-teams' }, h('p', { class: 'story-teams__title', text: T('lblFriends') }), ...groups);
      this.el.appendChild(this.teams);
      if (!isReduced()) gsap.fromTo(this.teams, { opacity: 0, y: -10 }, { opacity: 1, y: 0, duration: 0.35 });
    }
    this.teams.querySelectorAll<HTMLElement>('.story-team').forEach((g, i) => {
      g.classList.toggle('is-lit', i < lit);
      g.classList.toggle('is-now', i === lit - 1);
    });
  }

  private showJump(n: number): void {
    if (!this.jump) {
      this.jump = h('div', { class: 'story-jump num', 'data-testid': 'jump-count' });
      this.el.appendChild(this.jump);
    }
    setText(this.jump, T('jumpCount', { n }));
    this.jump.dataset.n = String(n);
    if (n > 0 && !isReduced()) gsap.fromTo(this.jump, { scale: 1.18 }, { scale: 1, duration: 0.35, ease: 'back.out(2)' });
  }

  private showSafe(n: number): void {
    if (!this.safe) {
      this.safe = h('div', { class: 'story-safe num', 'data-testid': 'story-safe' });
      this.el.appendChild(this.safe);
      if (!isReduced()) gsap.fromTo(this.safe, { opacity: 0, y: -8 }, { opacity: 1, y: 0, duration: 0.35 });
    }
    setText(this.safe, T('safeCount', { n }));
  }

  /**
   * S07: Base in the middle and three coloured paths bending away from it, drawn one after another, then the three
   * place names. S11: Base and the three teams as dots, Team 1 lit and the others dimmed.
   */
  private showMap(kind: 'paths' | 'groups', step: number): void {
    if (!this.map || this.map.kind !== kind) {
      this.map?.el.remove();
      const W = 360, H = 230, B = { x: 180, y: 150 };
      const ends = [{ x: 62, y: 74 }, { x: 186, y: 48 }, { x: 304, y: 86 }];
      const ctrl = [{ x: 96, y: 166 }, { x: 236, y: 104 }, { x: 290, y: 176 }];
      const paths: SVGPathElement[] = [], labels: SVGElement[] = [], groups: SVGGElement[] = [];
      const kids: SVGElement[] = [s('rect', { x: 0, y: 0, width: W, height: H, rx: 18, class: 'story-map__sea' })];
      ends.forEach((e, t) => {
        if (kind === 'paths') {
          const p = s('path', { d: `M${B.x} ${B.y} Q${ctrl[t].x} ${ctrl[t].y} ${e.x} ${e.y}`, class: 'story-map__path', stroke: TEAM_COLORS[t] });
          paths.push(p);
          kids.push(p);
        }
        // five little islands, one friend each
        const g = s('g', { class: 'story-map__group', 'data-team': t + 1 });
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          g.appendChild(s('circle', { cx: e.x + Math.cos(a) * 17, cy: e.y + Math.sin(a) * 12, r: 7, class: 'story-map__isle' }));
          g.appendChild(s('circle', { cx: e.x + Math.cos(a) * 17, cy: e.y + Math.sin(a) * 12, r: 3.6, fill: TEAM_COLORS[t] }));
        }
        groups.push(g);
        kids.push(g);
        const name = kind === 'paths' ? this.places[t] : T(`team${t + 1}`);
        const lab = s('text', { x: e.x, y: e.y + (t === 1 ? -22 : 34), class: 'story-map__label', 'text-anchor': 'middle', fill: TEAM_COLORS[t] }, name);
        labels.push(lab);
        kids.push(lab);
      });
      kids.push(s('circle', { cx: B.x, cy: B.y, r: 13, class: 'story-map__base' }));
      kids.push(s('text', { x: B.x, y: B.y + 32, class: 'story-map__label story-map__label--base', 'text-anchor': 'middle' }, T('lblBase')));
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'story-map__svg' }, ...kids);
      const el = h('div', { class: `story-map story-map--${kind}`, 'data-testid': `story-${kind}` }, svg);
      this.el.appendChild(el);
      this.map = { el, paths, labels, groups, kind };
      for (const p of paths) { const L = p.getTotalLength?.() || 260; p.style.strokeDasharray = `${L}`; p.style.strokeDashoffset = `${L}`; }
      for (const l of labels) l.setAttribute('opacity', kind === 'paths' ? '0' : '1');
      if (!isReduced()) gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.3 });
    }
    const m = this.map;
    if (kind === 'paths') {
      m.paths.forEach((p, t) => {
        if (t < step && p.style.strokeDashoffset !== '0') {
          if (isReduced()) p.style.strokeDashoffset = '0';
          else gsap.to(p.style, { strokeDashoffset: 0, duration: 0.7, ease: 'power2.out' });
        }
      });
      m.groups.forEach((g, t) => g.classList.toggle('is-lit', t < step));
      if (step >= 4) m.labels.forEach((l) => l.setAttribute('opacity', '1'));
    } else {
      m.groups.forEach((g, t) => { g.classList.toggle('is-lit', step === 0 || t === step - 1); g.classList.toggle('is-dim', step > 0 && t !== step - 1); });
      m.labels.forEach((l, t) => l.setAttribute('opacity', step === 0 || t === step - 1 ? '1' : '0.35'));
    }
  }

  dispose(): void {
    this.el.remove();
  }
}
