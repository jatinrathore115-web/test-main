// The desk: top bar + chart + side panel, shared by S14 (the question and Load Rope), S27/S28 (the hint on the map,
// Try Again), S19/S21/S23 (the result card), chart inspection during the rescue, and every leg in map view. The chart
// stays put while the panel changes. All lengths are in km.

import type { Failure, GameEvent, GameState } from '../game/controller';
import type { Route } from '../game/route';
import { relationWorking, sumText, type Teaching } from '../game/teaching';
import { Chart } from './chart';
import { clear, h, icon, onAction, s, Scope, setText } from './dom';
import { enter, gsap, isReduced, slideIn } from './motion';
import { drawRope } from './rope';

export type DeskMode = 'plan' | 'retry' | 'success' | 'inspect' | 'map';

export interface DeskActions {
  dispatch(ev: GameEvent): void;
  pause(): void;
  closeInspect(): void;
  /** Called once the planning panel has finished settling (keypad usable). */
  settled(): void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "Edge 3", for relations that name an edge instead of its length. */
const edgeName = (n: number): string => T('edgeName', { n });
const km = (n: number | string): string => `${n} ${T('km')}`;

export function postLabel(route: Route, vertex: number): string {
  const p = route.posts[vertex];
  if (p.kind === 'base') return T('postBase');
  if (p.kind === 'relay') return T('postEmpty');
  return p.name as string;
}

/** The true next anchor once a rope is loaded: a diver, an empty island (rope post, nobody there) or Base. */
export function targetLabel(route: Route, edgeIndex: number): string {
  const p = route.posts[route.edges[edgeIndex].to];
  if (p.kind === 'base') return T('targetBase');
  if (p.kind === 'relay') return T('targetEmpty');
  return T('targetName', { name: p.name as string });
}

export function starRow(n: number, of = 3): HTMLElement {
  const row = h('span', { class: 'stars', role: 'img', 'aria-label': T('a11yStars', { n }) });
  for (let i = 0; i < of; i++) {
    const st = icon('star');
    if (i >= n) st.classList.add('off');
    row.appendChild(st);
  }
  return row;
}

export class Desk {
  readonly el: HTMLElement;
  readonly chart: Chart;
  mode: DeskMode | null = null;
  private scope = new Scope();
  private panelScope = new Scope();
  private side: HTMLElement;
  private headQ: HTMLElement;
  private headSub: HTMLElement;
  private badge: HTMLElement;
  private name: HTMLElement;
  private headHint: HTMLElement;
  private legendEl: HTMLElement;
  private srRoute: HTMLElement;
  private entryEl: HTMLElement | null = null;
  private loadBtn: HTMLButtonElement | null = null;
  private fireBtn: HTMLButtonElement | null = null;
  /** "Tap FIRE!" after 5 s of active idle time while aiming in the map view (S20). */
  private fireBubble: HTMLElement | null = null;
  private idleFor = -1;
  private idle = 0;
  private mapRope: HTMLElement | null = null;
  private mapTarget: HTMLElement | null = null;
  private mapEq: HTMLElement | null = null;
  private mapSafe: HTMLElement | null = null;
  private speedBtn: HTMLButtonElement | null = null;
  private route: Route | null = null;
  private teaching: Teaching | null = null;
  private revealTl: gsap.core.Timeline | null = null;

  constructor(parent: HTMLElement, private actions: DeskActions) {
    this.badge = h('span', { class: 'badge num' });
    this.name = h('h2', { class: 'topbar__name' });
    const pauseBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': T('btnPause'), 'data-testid': 'desk-pause' }, icon('pause'));
    onAction(this.scope, pauseBtn, () => this.actions.pause());
    const top = h('header', { class: 'topbar' }, this.badge, this.name, h('span', { class: 'topbar__spacer' }), pauseBtn);

    this.headQ = h('h1', { class: 'chart-slot__q', id: 'chart-q' });
    this.headSub = h('p', { class: 'chart-slot__sub' });
    // the hint pinned above the question from the second failed try (its height is reserved, so it never covers labels)
    this.headHint = h('p', { class: 'chart-slot__hint', 'data-testid': 'pinned-hint', hidden: true });
    const host = h('div', { class: 'chart-host', 'data-testid': 'chart' });
    this.srRoute = h('ol', { class: 'sr-only', id: 'route-desc' });
    this.legendEl = h('div', { class: 'legend', 'aria-hidden': 'true' });
    const slot = h('section', { class: 'chart-slot', 'aria-labelledby': 'chart-q' }, h('div', { class: 'chart-slot__head' }, this.headHint, this.headQ, this.headSub), host, this.srRoute, this.legendEl);
    this.side = h('aside', { class: 'side' });
    this.el = h('div', { class: 'desk', hidden: true }, top, h('div', { class: 'desk__body' }, slot, this.side));
    parent.appendChild(this.el);
    this.chart = new Chart(host);
    // a tap during the planning entry finishes it at once
    this.scope.on(this.el, 'pointerdown', () => { if (this.revealing) this.finishReveal(); }, { capture: true });
  }

  /** The key is built from the shape itself: no "inside line" entry where there is none, no empty island where none. */
  private fillLegend(route: Route): void {
    // the rope sample is the same image-based rope the chart draws, so the key matches the route exactly
    const ropeSample = (el: SVGSVGElement) => { drawRope(el, el, [[-13, 0], [13, 0]], 6, false); return el; };
    const item = (glyph: SVGElement, key: string) => h('span', { class: key === 'legendRelay' ? 'legend__item legend__item--relay' : 'legend__item' }, glyph, h('span', { 'data-i18n': key, text: T(key) }));
    const svg = (...kids: SVGElement[]) => s('svg', { viewBox: '-14 -14 28 28', 'aria-hidden': 'true' }, ...kids);
    const initial = (route.pickups[0]?.name ?? 'J').charAt(0);
    clear(this.legendEl);
    this.legendEl.append(
      item(svg(s('rect', { x: -12, y: -12, width: 24, height: 24, rx: 6, fill: '#FFBF47' }), s('path', { d: 'M-5 -8h2v16h-2z M-3 -8h9l-3 4 3 4h-9z', fill: '#09283A' })), 'legendBase'),
      item(svg(s('circle', { r: 11, fill: '#F7FBF7', stroke: '#09283A', 'stroke-width': 2 }), s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#09283A', style: 'font-size:12px;font-weight:700', text: initial })), 'legendDiver'),
      ...(route.posts.some((p) => p.kind === 'relay')
        ? [item(svg(s('rect', { x: -7, y: -7, width: 14, height: 14, fill: '#09283A', stroke: '#72E1CF', 'stroke-width': 2.5, transform: 'rotate(45)' }), s('circle', { r: 2, fill: '#72E1CF' })), 'legendRelay')] : []),
      item(ropeSample(svg()), 'legendRoute'),
      ...(route.guides.length ? [item(svg(s('line', { x1: -13, y1: 0, x2: 13, y2: 0, stroke: '#9fb8bf', 'stroke-width': 2, 'stroke-dasharray': '4 3' })), 'legendGuide')] : []),
    );
  }

  setMission(route: Route, teaching: Teaching, index: number): void {
    this.route = route;
    this.teaching = teaching;
    setText(this.badge, pad2(index + 1));
    setText(this.name, route.name);
    this.chart.setRoute(route);
    this.fillLegend(route);
    this.chart.svg.setAttribute('aria-labelledby', 'route-desc');
    this.describe([]);
  }

  /** Ordered route description for screen readers. Hidden lengths stay hidden until revealed. */
  describe(revealed: readonly number[]): void {
    const r = this.route;
    if (!r) return;
    clear(this.srRoute);
    this.srRoute.appendChild(h('li', { text: T('a11yRoute', { mission: r.name }) }));
    for (const e of r.edges) {
      const to = postLabel(r, e.to);
      const known = !e.hidden || revealed.includes(e.number);
      this.srRoute.appendChild(h('li', { text: known ? T('a11yEdge', { n: e.number, len: e.length, to }) : T('a11yEdgeUnknown', { n: e.number, to }) }));
    }
    for (const g of r.guides) this.srRoute.appendChild(h('li', { text: T('a11yGuide', { len: g.length }) }));
  }

  show(): void {
    if (!this.el.hidden) return;
    this.el.hidden = false;
    this.el.parentElement?.classList.add('has-desk');
    this.chart.layout();
  }

  hide(): void {
    this.el.hidden = true;
    this.el.parentElement?.classList.remove('has-desk');
    this.mode = null;
    this.panelScope.dispose();
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  private head(qKey: string, subKey: string | null, hint: string | null = null): void {
    setText(this.headQ, T(qKey));
    setText(this.headSub, subKey ? T(subKey) : '');
    this.headHint.hidden = !hint;
    setText(this.headHint, hint ?? '');
  }

  /** True while the planning entry is still drawing the chart (a tap or key finishes it at once). */
  get revealing(): boolean {
    return !!this.revealTl && this.revealTl.isActive();
  }

  /** Jump the planning entry to its end: the full chart, the question and the keypad. */
  finishReveal(): void {
    const tl = this.revealTl;
    if (!tl) return;
    this.revealTl = null;
    tl.progress(1);
  }

  /**
   * Rebuild the side panel for a mode. With reveal (planning, first arrival from the mission card) the chart
   * draws itself over the islands first; the question and the keypad follow once the lengths are up.
   */
  setMode(mode: DeskMode, st: Readonly<GameState>, reveal = false): void {
    const r = this.route as Route, t = this.teaching as Teaching;
    this.panelScope.dispose();
    this.mode = mode;
    clear(this.side);
    this.fireBubble = null;
    this.entryEl = this.loadBtn = this.fireBtn = this.mapRope = this.mapTarget = this.mapEq = this.mapSafe = this.speedBtn = null;
    let card: HTMLElement;
    const f = st.failure;
    switch (mode) {
      case 'plan':
        // from the second failed try the same message stays above the question
        this.head('planQuestion', null, f && f.level >= 2 ? T(f.diagnosis.hintKey, { n: f.diagnosis.sides }) : null);
        card = this.planCard(r, t, st);
        break;
      case 'retry':
        this.head('planQuestion', null);
        card = this.retryCard(r, t, st);
        break;
      case 'success':
        this.head('successKicker', null);
        card = this.successCard(r, t, st);
        break;
      case 'inspect':
        this.head('planQuestion', null);
        card = this.inspectCard(r, st);
        break;
      case 'map':
        this.head('planQuestion', null);
        card = this.mapCard(r, st);
        break;
    }
    this.side.appendChild(card);
    this.revealTl?.kill();
    this.revealTl = null;
    const settled = () => { if (mode === 'plan') this.actions.settled(); };
    if (reveal && !isReduced()) {
      // islands from above -> the line joins them corner by corner -> a clean chart -> lengths -> question + keypad
      const tl = gsap.timeline({ onComplete: () => { if (this.revealTl === tl) this.revealTl = null; } });
      const chartTl = this.chart.reveal();
      const slot = this.el.querySelector('.chart-slot') as HTMLElement;
      const at = chartTl.duration();
      tl.add(chartTl, 0);
      tl.fromTo(slot, { '--slot-a': 0 }, { '--slot-a': 1, duration: 0.6, ease: 'power1.inOut' }, Math.max(0, at - 0.95));
      tl.fromTo([this.headQ, this.el.querySelector('.legend')], { opacity: 0, y: -8 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power3.out', clearProps: 'transform' }, at - 0.1);
      tl.fromTo(this.side, { opacity: 0 }, { opacity: 1, duration: 0.25 }, at - 0.1);
      tl.add(slideIn(card, { onComplete: settled }), at);
      this.revealTl = tl;
      this.panelScope.add(() => { if (this.revealTl === tl) { this.revealTl = null; tl.progress(1); } });
    } else {
      gsap.set(this.el.querySelector('.chart-slot'), { '--slot-a': 1 });
      const tw = slideIn(card, { onComplete: settled });
      this.panelScope.add(() => tw.kill());
    }
    const first = card.querySelector<HTMLElement>('[data-autofocus]');
    if (first) requestAnimationFrame(() => { if (this.mode === mode) first.focus({ preventScroll: true }); });
  }

  // ------------------------------------------------------------------ cards
  private btn(key: string, cls: string, testid: string, fn: () => void, autofocus = false): HTMLButtonElement {
    const b = h('button', { class: `btn ${cls}`, type: 'button', 'data-testid': testid, 'data-autofocus': autofocus || null }, T(key));
    onAction(this.panelScope, b, fn);
    return b;
  }

  /** From the third failed try the missing sides are worked out (the child still adds the total). */
  private workings(r: Route, t: Teaching): HTMLElement {
    return h('div', { class: 'workings', 'data-testid': 'workings' },
      h('p', { class: 'ladder-label', text: T('workedOut') }),
      ...t.relations.map((rel) => {
        const e = r.edges[rel.edge - 1];
        return h('p', { class: 'eq eq--small num', 'data-testid': 'relation', text: `? = ${relationWorking(r, rel, e.length, edgeName)} ${T('km')}` });
      }));
  }

  private planCard(r: Route, t: Teaching, st: Readonly<GameState>): HTMLElement {
    this.entryEl = h('div', { class: 'entry num', role: 'status', 'aria-live': 'polite', 'data-testid': 'entry' });
    const keys = h('div', { class: 'keys', role: 'group', 'aria-label': T('ropeUnits') });
    const key = (label: string, ev: GameEvent, cls = '', aria?: string) => {
      const b = h('button', { class: `key ${cls}`, type: 'button', 'data-key': label, 'aria-label': aria ?? null }, label);
      onAction(this.panelScope, b, () => this.actions.dispatch(ev), 0);
      keys.appendChild(b);
    };
    for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9]) key(String(d), { type: 'KEY', digit: d }, 'num');
    key(T('btnClear'), { type: 'CLEAR' }, 'key--word');
    key('0', { type: 'KEY', digit: 0 }, 'num');
    key(T('btnErase'), { type: 'ERASE' }, 'key--word');
    this.loadBtn = this.btn('btnLoad', 'btn--primary btn--big', 'load', () => this.actions.dispatch({ type: 'LOAD' }));
    const card = h('div', { class: 'card' },
      st.failure && st.failure.level >= 3 ? this.workings(r, t) : null,
      h('p', { class: 'sr-only', id: 'units-label', text: T('ropeUnits') }), this.entryEl, keys, h('span', { class: 'side__grow' }), this.loadBtn);
    this.updateEntry(st.entered);
    return card;
  }

  updateEntry(entered: string): void {
    if (!this.entryEl) return;
    clear(this.entryEl);
    this.entryEl.append(h('span', { text: entered }), h('i', { class: 'entry__caret', 'aria-hidden': 'true' }), h('span', { class: 'entry__unit', text: T('km') }));
    this.entryEl.setAttribute('aria-label', entered ? T('entryAria', { n: entered }) : T('entryEmpty'));
    const ok = /^\d{1,3}$/.test(entered);
    this.loadBtn?.setAttribute('aria-disabled', ok ? 'false' : 'true');
  }

  /** Flash a keypad key (keyboard entry mirrors the on-screen key). */
  pressKey(label: string): void {
    const b = this.side.querySelector<HTMLElement>(`[data-key="${label}"]`);
    if (!b) return;
    b.classList.add('is-pressed');
    setTimeout(() => b.classList.remove('is-pressed'), 110);
  }

  /** S27: the map returns with the message that fits the mistake (never how far off it was), then Try Again. */
  private retryCard(r: Route, t: Teaching, st: Readonly<GameState>): HTMLElement {
    const f = st.failure as Failure;
    return h('div', { class: 'card', 'data-testid': 'retry-card' },
      h('p', { class: 'kicker', text: r.name }),
      h('p', { class: 'hint-title', 'data-testid': 'hint', role: 'status', text: T(f.diagnosis.hintKey, { n: f.diagnosis.sides }) }),
      f.level >= 3 ? this.workings(r, t) : null,
      h('span', { class: 'side__grow' }),
      this.btn('btnTryAgain', 'btn--primary btn--big', 'try-again', () => this.actions.dispatch({ type: 'RETRY' }), true));
  }

  /** S19 / S21 / S23: one term per side, the perimeter on its own line, the stars, then Next Mission or Finish. */
  private successCard(r: Route, t: Teaching, st: Readonly<GameState>): HTMLElement {
    const missing = r.edges.filter((e) => e.hidden);
    const rel = (n: number) => t.relations.find((x) => x.edge === n);
    const next = st.mode === 'campaign' && st.missionIndex < 2;
    return h('div', { class: 'card', 'data-testid': 'success-card' },
      h('p', { class: 'kicker', text: r.name }),
      h('p', { class: 'eq eq--small num', 'data-testid': 'result-sum', text: `${sumText(r, [], false)} = ${km(r.perimeter)}` }),
      h('p', { class: 'h1 num', 'data-testid': 'perimeter', text: T('perimeterIs', { n: r.perimeter }) }),
      starRow(st.earned),
      ...missing.map((e) => {
        const rr = rel(e.number);
        const working = rr ? relationWorking(r, rr, e.length, edgeName) : String(e.length);
        return h('p', { class: 'eq eq--small num muted' }, h('span', { text: `? = ${working} ${T('km')}` }));
      }),
      h('span', { class: 'side__grow' }),
      next ? this.btn('btnNextMission', 'btn--primary btn--big', 'next-mission', () => this.actions.dispatch({ type: 'NEXT' }), true)
        : this.btn('btnFinish', 'btn--primary btn--big', 'finish', () => this.actions.dispatch({ type: 'FINISH' }), true));
  }

  private inspectCard(r: Route, st: Readonly<GameState>): HTMLElement {
    return h('div', { class: 'card' },
      h('p', { class: 'kicker', text: targetLabel(r, st.edgeIndex) }),
      h('p', { class: 'h2' }, h('span', { text: `${T('hudRopeLeft')} ` }), h('b', { class: 'num', text: km(st.remaining) })),
      h('span', { class: 'side__grow' }),
      this.btn('btnBack', 'btn--primary btn--big', 'close-chart', () => this.actions.closeInspect(), true));
  }

  private mapCard(r: Route, st: Readonly<GameState>): HTMLElement {
    this.mapTarget = h('p', { class: 'kicker', 'data-testid': 'target' });
    this.mapRope = h('b', { class: 'num', 'data-testid': 'rope-left' });
    this.mapEq = h('p', { class: 'eq num', 'data-testid': 'equation' });
    this.mapSafe = h('p', { class: 'body' });
    this.fireBtn = h('button', { class: 'btn btn--primary btn--big fire', type: 'button', 'data-testid': 'fire', 'data-autofocus': true }, T('btnFire'));
    onAction(this.panelScope, this.fireBtn, () => this.actions.dispatch({ type: 'FIRE' }), 400);
    this.fireBubble = h('span', { class: 'fire-bubble', 'data-testid': 'tap-fire', hidden: true, 'aria-hidden': 'true', text: T('tapFire') });
    this.speedBtn = h('button', { class: 'btn speed', type: 'button', 'data-testid': 'speed' });
    onAction(this.panelScope, this.speedBtn, () => this.actions.dispatch({ type: 'SPEED' }));
    const card = h('div', { class: 'card' }, this.mapTarget,
      h('p', { class: 'h2' }, h('span', { text: `${T('hudRopeLeft')} ` }), this.mapRope), this.mapSafe, this.mapEq,
      h('span', { class: 'side__grow' }), h('div', { class: 'actions' }, h('span', { class: 'fire-wrap' }, this.fireBubble, this.fireBtn), this.speedBtn));
    this.idleFor = -1;
    this.updateMap(r, st, null, false);
    return card;
  }

  /** Map view: refresh target, balance, equation and the Fire state without rebuilding the panel. */
  updateMap(r: Route, st: Readonly<GameState>, equation: string | null, busy: boolean, dt = 0): void {
    if (!this.mapRope) return;
    setText(this.mapTarget, st.phase === 'success' ? T('targetBase') : targetLabel(r, Math.min(st.edgeIndex, r.edges.length - 1)));
    setText(this.mapRope, km(st.remaining));
    this.mapRope.classList.toggle('is-empty', st.phase === 'shotFail' && st.remaining === 0 && st.shot?.outcome !== 'slack');
    setText(this.mapSafe, T('hudSafe', { n: st.collectedIds.length }));
    if (equation !== null) setText(this.mapEq, equation);
    if (this.fireBtn) {
      this.fireBtn.disabled = busy;
      this.fireBtn.classList.toggle('is-busy', busy);
      setText(this.fireBtn, busy ? T('hudSliding') : T('btnFire'));
    }
    if (this.fireBubble) {
      const ready = st.phase === 'target' && !busy;
      const key = ready ? st.token : -1;
      if (key !== this.idleFor) { this.idleFor = key; this.idle = 0; this.fireBubble.hidden = true; }
      if (ready && !st.paused) {
        this.idle += dt * 1000;
        if (this.idle >= 5000 && this.fireBubble.hidden) { this.fireBubble.hidden = false; if (!isReduced()) enter(this.fireBubble, { y: 4 }); }
      }
    }
    if (this.speedBtn) {
      this.speedBtn.hidden = !st.speedUnlocked;
      setText(this.speedBtn, `${st.speed}×`);
      this.speedBtn.setAttribute('aria-label', T('hudSpeed', { n: st.speed }));
    }
  }

  focusPrimary(): void {
    this.side.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }

  enterAnim(): void {
    enter(this.el.querySelector('.chart-slot') as HTMLElement);
  }

  dispose(): void {
    this.panelScope.dispose();
    this.scope.dispose();
    this.chart.destroy();
    this.el.remove();
  }
}
