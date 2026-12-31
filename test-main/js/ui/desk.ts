// The desk: top bar + chart + side panel, shared by S14 (the question and Load Rope), S27/S28 (the hint on the map,
// Try Again), S19/S21/S23 (the result card), chart inspection during the rescue, and every leg in map view. The chart
// stays put while the panel changes. All lengths are in km.

import { ropeMasked, safeTotal, type Failure, type GameEvent, type GameState } from '../game/controller';
import type { Route } from '../game/route';
import { relationEdges, winLine, type Teaching } from '../game/teaching';
import { Chart } from './chart';
import { clear, h, icon, onAction, s, Scope, setText } from './dom';
import { enter, gsap, isReduced, slideIn } from './motion';
import { drawRope } from './rope';

export type DeskMode = 'survey' | 'plan' | 'retry' | 'success' | 'inspect' | 'map';

export interface DeskActions {
  dispatch(ev: GameEvent): void;
  pause(): void;
  closeInspect(): void;
  /** Called once the planning panel has finished settling (keypad usable). */
  settled(): void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** How much of the navy chart backing covers the islands once the shape is drawn: the art shows at about 40 %. */
const ART_A = 0.6;
/** A corner named for the win reasoning: "Base", "Jatin" or "Empty island". */
const cornerName = (route: Route, v: number): string => {
  const p = route.posts[v];
  return p.kind === 'base' ? T('postBase') : p.kind === 'relay' ? T('targetEmpty') : (p.name as string);
};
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
  private safeEl: HTMLElement;
  private surveyNavEl: HTMLElement | null = null;
  /** Sides the player has tapped to keep count (a thicker line); never a running total, never checked. */
  private tally = new Set<number>();
  private winTl: gsap.core.Timeline | null = null;

  constructor(parent: HTMLElement, private actions: DeskActions) {
    this.badge = h('span', { class: 'badge num' });
    this.name = h('h2', { class: 'topbar__name' });
    const pauseBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': T('btnPause'), 'data-testid': 'desk-pause' }, icon('pause'));
    onAction(this.scope, pauseBtn, () => this.actions.pause());
    this.safeEl = h('span', { class: 'topbar__safe pill num', 'data-testid': 'desk-safe' });
    const top = h('header', { class: 'topbar' }, this.badge, this.name, h('span', { class: 'topbar__spacer' }), this.safeEl, pauseBtn);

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
    this.tally.clear();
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
    this.surveyNavEl = null;
    this.winTl?.kill();
    this.winTl = null;
    setText(this.safeEl, T('safeCount', { n: safeTotal(st) }));
    // tapping an outside side keeps count with a thicker line, only while the question is up
    this.chart.onEdgeTap = mode === 'plan' ? (i) => this.toggleTally(i + 1) : null;
    this.chart.highlight(mode === 'plan' ? [...this.tally] : []);
    let card: HTMLElement;
    const f = st.failure;
    switch (mode) {
      case 'survey':
        this.head('', null);
        card = this.surveyCard(r);
        break;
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
      if (mode !== 'survey') gsap.set(this.el.querySelector('.chart-slot'), { '--slot-a': mode === 'inspect' || mode === 'map' ? 1 : ART_A });
      const tw = slideIn(card, { onComplete: settled });
      this.panelScope.add(() => tw.kill());
    }
    const first = card.querySelector<HTMLElement>('[data-autofocus]');
    if (first) requestAnimationFrame(() => { if (this.mode === mode) first.focus({ preventScroll: true }); });
  }

  private toggleTally(n: number): void {
    if (this.tally.has(n)) this.tally.delete(n); else this.tally.add(n);
    this.chart.highlight([...this.tally]);
  }

  /** Clear the tapped sides (a new attempt keeps them; a new mission does not). */
  clearTally(): void {
    this.tally.clear();
    if (this.mode === 'plan') this.chart.highlight([]);
  }

  // ------------------------------------------------------------------ the map steps (script pp. 7-15)
  /** The map steps' panel: the mission, the step's line and a place for the page controls. */
  private surveyCard(r: Route): HTMLElement {
    this.surveyNavEl = h('div', { class: 'survey__nav' });
    return h('div', { class: 'card survey', 'data-testid': 'survey-card' },
      h('p', { class: 'kicker', text: r.name }), h('span', { class: 'side__grow' }), this.surveyNavEl);
  }

  /** Where the director puts the map steps' Next/Back/Replay. */
  get surveyNav(): HTMLElement | null {
    return this.surveyNavEl;
  }

  /** Show one map step's line above the chart; step 0 shows the islands fully, later steps fade the art. */
  surveyLine(text: string, step: number): void {
    setText(this.headQ, text);
    const slot = this.el.querySelector('.chart-slot') as HTMLElement;
    const a = step === 0 ? 0 : ART_A;
    if (isReduced()) gsap.set(slot, { '--slot-a': a });
    else gsap.to(slot, { '--slot-a': a, duration: 0.8, ease: 'power1.inOut' });
  }

  // ------------------------------------------------------------------ cards
  private btn(key: string, cls: string, testid: string, fn: () => void, autofocus = false): HTMLButtonElement {
    const b = h('button', { class: `btn ${cls}`, type: 'button', 'data-testid': testid, 'data-autofocus': autofocus || null }, T(key));
    onAction(this.panelScope, b, fn);
    return b;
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
    // on a retry only: the same rope, checked side by side up to the last side (no answer is skipped)
    const skipLast = st.misses > 0 ? this.btn('btnSkipLast', 'btn--ghost', 'skip-last', () => this.actions.dispatch({ type: 'LOAD', skipToLast: true })) : null;
    void r; void t;
    const card = h('div', { class: 'card' },
      h('p', { class: 'entry-label', id: 'units-label', text: T('typePerimeter') }), this.entryEl, keys, h('span', { class: 'side__grow' }), h('div', { class: 'load-row' }, this.loadBtn, skipLast));
    this.updateEntry(st.entered);
    return card;
  }

  updateEntry(entered: string): void {
    if (!this.entryEl) return;
    clear(this.entryEl);
    this.entryEl.append(h('span', { text: entered }), h('i', { class: 'entry__caret', 'aria-hidden': 'true' }), h('span', { class: 'entry__unit', text: T('km') }));
    this.entryEl.setAttribute('aria-label', entered ? T('entryAria', { n: entered }) : T('entryEmpty'));
    const ok = /^\d{1,3}$/.test(entered) && Number(entered) > 0;
    this.loadBtn?.setAttribute('aria-disabled', ok ? 'false' : 'true');
    this.side.querySelector('[data-testid="skip-last"]')?.setAttribute('aria-disabled', ok ? 'false' : 'true');
  }

  /** Flash a keypad key (keyboard entry mirrors the on-screen key). */
  pressKey(label: string): void {
    const b = this.side.querySelector<HTMLElement>(`[data-key="${label}"]`);
    if (!b) return;
    b.classList.add('is-pressed');
    setTimeout(() => b.classList.remove('is-pressed'), 110);
  }

  /** S27: the map returns with the message that fits the mistake (never how far off it was), then Try Again. */
  private retryCard(_r: Route, _t: Teaching, st: Readonly<GameState>): HTMLElement {
    const f = st.failure as Failure;
    return h('div', { class: 'card', 'data-testid': 'retry-card' },
      h('p', { class: `fail-label fail-label--${f.kind === 'slack' ? 'long' : 'short'}`, 'data-testid': 'fail-label', text: T(f.kind === 'slack' ? 'failLongLabel' : 'failShortLabel') }),
      h('p', { class: 'kicker', text: T('hintKicker') }),
      h('p', { class: 'hint-title', 'data-testid': 'hint', role: 'status', text: T(f.diagnosis.hintKey, { n: f.diagnosis.sides }) }),
      h('span', { class: 'side__grow' }),
      this.btn('btnTryAgain', 'btn--primary btn--big', 'try-again', () => this.actions.dispatch({ type: 'RETRY' }), true));
  }

  /**
   * The win (script pp. 9, 12, 15): the missing sides first, each with its reasoning and its sides lit on the map;
   * then the sum built term by term with each side glowing as its number arrives; a full-outline glow; the
   * perimeter, the stars with their reason, the safe count and Next Mission or Finish. The sum has its own reserved
   * line, so nothing jumps as the numbers come in.
   */
  private successCard(r: Route, t: Teaching, st: Readonly<GameState>): HTMLElement {
    const next = st.mode === 'campaign' && st.missionIndex < 2;
    const lines = t.relations.map((rel) => h('p', { class: 'eq eq--small num win-line', 'data-testid': 'win-line',
      text: winLine(r, rel, (v) => cornerName(r, v), (k) => T(k), (a2, b2) => T('postTo', { a: a2, b: b2 }), T('km')) }));
    const sum = h('p', { class: 'eq eq--small num win-sum', 'data-testid': 'result-sum', text: '' });
    const per = h('p', { class: 'h1 num', 'data-testid': 'perimeter', text: T('perimeterIs', { n: r.perimeter }) });
    const tries = st.misses + 1;
    const why = h('p', { class: 'stars-why', 'data-testid': 'stars-why', text: tries <= 3 ? T(`starsWhy${tries}`) : T('starsWhyN', { n: tries }) });
    const stars = h('div', { class: 'win-stars' }, starRow(st.earned), why);
    const safe = h('p', { class: 'win-safe num', 'data-testid': 'win-safe', text: T('safeCount', { n: safeTotal(st) }) });
    const go = next ? this.btn('btnNextMission', 'btn--primary btn--big', 'next-mission', () => this.actions.dispatch({ type: 'NEXT' }), true)
      : this.btn('btnFinish', 'btn--primary btn--big', 'finish', () => this.actions.dispatch({ type: 'FINISH' }), true);
    const card = h('div', { class: 'card win', 'data-testid': 'success-card' },
      h('p', { class: 'kicker', text: r.name }),
      lines.length ? h('p', { class: 'win-head', text: T('winMissing') }) : null, ...lines,
      sum, per, stars, safe, h('span', { class: 'side__grow' }), go);
    // the reveal, in order; the chart glows with each step
    const later = [...lines, per, stars, safe, go];
    const R = isReduced();
    go.disabled = true; // time to read: Next Mission / Finish comes once the reasoning and the sum are done
    const tl = gsap.timeline({ delay: R ? 0 : 0.5 });
    gsap.set(later, { opacity: 0 });
    t.relations.forEach((rel, i) => {
      tl.call(() => this.chart.highlight(relationEdges(rel)));
      tl.to(lines[i], { opacity: 1, duration: R ? 0.01 : 0.4 });
      tl.to({}, { duration: R ? 0.01 : 1.6 });
    });
    const terms: string[] = [];
    r.edges.forEach((e) => {
      tl.call(() => { terms.push(String(e.length)); setText(sum, terms.join(' + ')); this.chart.highlight([e.number]); });
      tl.to({}, { duration: R ? 0.01 : 0.55 });
    });
    tl.call(() => { setText(sum, `${r.edges.map((e) => e.length).join(' + ')} = ${km(r.perimeter)}`); this.chart.highlight([]); this.chart.setGold(true); });
    tl.to(per, { opacity: 1, duration: R ? 0.01 : 0.35 }, R ? undefined : '+=0.5');
    tl.to(stars, { opacity: 1, duration: R ? 0.01 : 0.35 }, R ? undefined : '+=0.3');
    tl.to(safe, { opacity: 1, duration: R ? 0.01 : 0.35 }, R ? undefined : '+=0.2');
    tl.to(go, { opacity: 1, duration: R ? 0.01 : 0.3 }, R ? undefined : '+=0.3');
    tl.call(() => { go.disabled = false; go.focus({ preventScroll: true }); });
    if (R) tl.progress(1);
    this.winTl = tl;
    this.panelScope.add(() => tl.kill());
    return card;
  }

  private inspectCard(r: Route, st: Readonly<GameState>): HTMLElement {
    return h('div', { class: 'card' },
      h('p', { class: 'kicker', text: targetLabel(r, st.edgeIndex) }),
      h('p', { class: 'h2' }, h('span', { text: `${T('hudRopeLeft')} ` }), h('b', { class: 'num', text: ropeMasked(r, st) ? `? ${T('km')}` : km(st.remaining) })),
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
    const masked = ropeMasked(r, st);
    setText(this.mapRope, masked ? `? ${T('km')}` : km(st.remaining));
    this.mapRope.setAttribute('aria-label', masked ? T('a11yMasked') : km(st.remaining));
    this.mapRope.classList.toggle('is-empty', !masked && st.phase === 'shotFail' && st.remaining === 0 && st.shot?.outcome !== 'slack');
    setText(this.mapSafe, T('safeCount', { n: safeTotal(st) }));
    setText(this.safeEl, T('safeCount', { n: safeTotal(st) }));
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
