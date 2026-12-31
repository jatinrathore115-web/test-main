// How to play (script pp. 6 and 17). It plays on every new game, Play Again included, one page at a time with
// Next, Back and Replay:
//   1-3 the rope rule from the side, one outcome per page: too short (the rope ends before the far post; Sagar falls),
//       too long (it sags and he falls), exact (taut; a clean crossing). 4 the conclusion with all three.
//   5-8 one worked example on the L-shape (Base top left; 5, 2, 3, 2, 2 and 4 km; a dotted inside line): look at the
//       map (the outline traced once), find the perimeter (each edge lights as it joins 5 + 2 + 3 + 2 + 2 + 4 = 18 km;
//       the dotted line is pointed out and never joins the sum), type the perimeter (1, 8, Load Rope), fire and
//       rescue, then the star rule and "Let's Rescue!". Skip goes straight to that last page.
// It is an example only: never a scored attempt.

import { lineSeconds } from './captions';
import { clear, h, onAction, s, Scope, setText } from './dom';
import { EASE, gsap, isReduced } from './motion';
import { Pager } from './pager';
import { starRow } from './desk';

export interface HowToHooks {
  /** Sagar says a line (caption + voice). */
  say(key: string): void;
  sfx(name: string, opts?: { gain?: number; rate?: number }): void;
  done(): void;
  /** Page buttons do nothing while this is true (a dialog is open). */
  blocked?(): boolean;
  /** A page has been shown (i of n). */
  onPage?(i: number, n: number): void;
}

// ---------------------------------------------------------------- the side view (S09)
const W = 260, H = 168;
const A = { x: 64, y: 64 };   // near post tip
const B = { x: 196, y: 64 };  // far post tip
const SEA = 118;

/** A small, readable Sagar: white helmet with an orange stripe, orange life jacket, navy suit. */
function sagar(): SVGGElement {
  return s('g', { class: 'ht-sagar' },
    s('rect', { x: -4.2, y: -10, width: 3, height: 10, rx: 1.4, fill: '#173a52' }),
    s('rect', { x: 1.2, y: -10, width: 3, height: 10, rx: 1.4, fill: '#173a52' }),
    s('rect', { x: -6, y: -22, width: 12, height: 13, rx: 4, fill: '#F26A2E' }),
    s('rect', { x: -2, y: -21, width: 4, height: 11, fill: '#173a52', opacity: 0.55 }),
    s('circle', { cx: 0, cy: -27, r: 5, fill: '#e2a77f' }),
    s('path', { d: 'M-5.6 -27.5a5.6 5.6 0 0 1 11.2 0z', fill: '#F7FBF8' }),
    s('rect', { x: -1, y: -33.2, width: 2, height: 5.6, fill: '#F26A2E' }),
    // arms up when hanging (shown by the .is-hanging class)
    s('path', { class: 'ht-arms', d: 'M-5 -20 L-3 -31 M5 -20 L3 -31', stroke: '#173a52', 'stroke-width': 2.4, 'stroke-linecap': 'round', fill: 'none' }));
}

function cliff(left: boolean): SVGPathElement {
  const d = left
    ? `M0 ${H} L0 72 L22 66 L58 70 L74 78 L80 98 L72 120 L76 ${H} Z`
    : `M${W} ${H} L${W} 72 L${W - 22} 66 L${W - 58} 70 L${W - 74} 78 L${W - 80} 98 L${W - 72} 120 L${W - 76} ${H} Z`;
  return s('path', { d, class: 'ht-cliff' });
}

/** A rope from A towards (x, y) with a sag at the middle (quadratic through the low point). */
function ropeD(ax: number, ay: number, bx: number, by: number, sag: number): string {
  const mx = (ax + bx) / 2, my = (ay + by) / 2 + sag;
  // control point so the curve passes through (mx, my)
  const cx = 2 * mx - (ax + bx) / 2, cy = 2 * my - (ay + by) / 2;
  return `M${ax.toFixed(1)} ${ay.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
}

/** Point at t on that quadratic. */
function ropeAt(ax: number, ay: number, bx: number, by: number, sag: number, t: number): { x: number; y: number } {
  const mx = (ax + bx) / 2, my = (ay + by) / 2 + sag;
  const cx = 2 * mx - (ax + bx) / 2, cy = 2 * my - (ay + by) / 2;
  const u = 1 - t;
  return { x: u * u * ax + 2 * u * t * cx + t * t * bx, y: u * u * ay + 2 * u * t * cy + t * t * by };
}

type Kind = 'short' | 'long' | 'exact';

interface Panel {
  el: HTMLElement;
  svg: SVGSVGElement;
  rope: SVGPathElement;
  man: SVGGElement;
  splash: SVGGElement;
  line: HTMLElement;
}

function makePanel(kind: Kind): Panel {
  const rope = s('path', { class: `ht-rope ht-rope--${kind}`, d: '' });
  const man = sagar();
  const splash = s('g', { class: 'ht-splash', opacity: 0 },
    s('ellipse', { cx: 0, cy: 0, rx: 10, ry: 3 }), s('ellipse', { cx: 0, cy: 0, rx: 18, ry: 5 }),
    s('path', { d: 'M-6 -2 l-4 -10 M0 -3 l0 -12 M6 -2 l4 -10' }));
  const waves = s('path', { class: 'ht-wave', d: `M0 ${SEA + 4} q10 -4 20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0` });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'ht-svg', role: 'img', 'aria-label': T(`ruleAria_${kind}`) },
    s('rect', { x: 0, y: SEA, width: W, height: H - SEA, class: 'ht-sea' }), waves,
    cliff(true), cliff(false),
    s('line', { x1: A.x, y1: 78, x2: A.x, y2: A.y - 4, class: 'ht-post' }),
    s('line', { x1: B.x, y1: 78, x2: B.x, y2: B.y - 4, class: 'ht-post' }),
    s('circle', { cx: B.x, cy: B.y, r: 3.2, class: 'ht-socket' }),
    rope, splash, man);
  const line = h('p', { class: 'ht-line', text: '' });
  const el = h('figure', { class: `ht-card ht-card--${kind}`, 'data-testid': `rule-${kind}` },
    h('figcaption', { class: 'ht-head', text: T(`ruleHead_${kind}`) }), svg, line);
  return { el, svg, rope, man, splash, line };
}

const place = (g: SVGGElement, x: number, y: number, rot = 0) => g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)})`);

/** One card's animation, as a timeline that starts with the card hidden and ends on its final picture. */
function panelTimeline(p: Panel, kind: Kind, hooks: HowToHooks, lineKey: string): gsap.core.Timeline {
  const tl = gsap.timeline();
  const st = { reach: 0, sag: 4, t: 0, fall: 0, bob: 0 };
  const startX = 46, footY = 70;
  // the near end is tied to the near post; Sagar starts beside it
  const draw = () => {
    if (kind === 'short') {
      // the free end stops at 62 % of the gap, then drops towards the sea, hanging from the near post
      const tipX = A.x + (B.x - A.x) * 0.62 * st.reach;
      const drop = st.fall;
      const ex = tipX - drop * 40, ey = A.y + drop * (SEA - A.y + 6);
      p.rope.setAttribute('d', ropeD(A.x, A.y, ex, ey, 6 + drop * 10));
    } else {
      const bx = A.x + (B.x - A.x) * st.reach;
      p.rope.setAttribute('d', ropeD(A.x, A.y, bx, A.y, st.sag));
    }
  };
  tl.set(p.el, { opacity: 0, y: 14 });
  tl.call(() => { place(p.man, startX, footY); p.man.classList.remove('is-hanging'); st.reach = 0; st.fall = 0; st.sag = 4; draw(); gsap.set(p.splash, { opacity: 0 }); });
  tl.to(p.el, { opacity: 1, y: 0, duration: 0.35, ease: EASE.OUT });
  tl.call(() => { hooks.sfx('airRelease', { gain: 0.5 }); });
  if (kind === 'short') {
    tl.to(st, { reach: 1, duration: 0.7, ease: 'power2.out', onUpdate: draw });
    tl.call(() => { hooks.sfx('ropeSlack', { gain: 0.6 }); setText(p.line, T(lineKey)); hooks.say(lineKey); });
    tl.to(st, { fall: 1, duration: 0.55, ease: 'power2.in', onUpdate: draw });
    // the loose end pulls him off the edge: a short arc into the water
    tl.to(st, { t: 1, duration: 0.7, ease: 'power1.in', onUpdate: () => {
      const x = startX + 40 * st.t, y = footY + (SEA - footY + 4) * st.t * st.t - 16 * Math.sin(Math.PI * st.t);
      place(p.man, x, y, 80 * st.t);
    } }, '>-0.1');
  } else if (kind === 'long') {
    tl.to(st, { reach: 1, duration: 0.8, ease: 'power2.out', onUpdate: draw });
    tl.call(() => hooks.sfx('latchClick', { gain: 0.6 }));
    // the extra length pays out: the line bows deep into the sea
    tl.to(st, { sag: SEA - A.y + 18, duration: 0.6, ease: 'power2.inOut', onUpdate: draw });
    tl.call(() => { p.man.classList.add('is-hanging'); setText(p.line, T(lineKey)); hooks.say(lineKey); hooks.sfx('slideWhistle', { gain: 0.6 }); });
    tl.to(st, { t: 0.5, duration: 0.9, ease: 'power1.in', onUpdate: () => {
      const q = ropeAt(A.x, A.y, B.x, A.y, st.sag, st.t);
      place(p.man, q.x, q.y + 34);
    } });
    tl.to(st, { fall: 1, duration: 0.3, ease: 'power2.in', onUpdate: () => {
      const q = ropeAt(A.x, A.y, B.x, A.y, st.sag, 0.5);
      place(p.man, q.x, Math.min(SEA + 8, q.y + 34 + 14 * st.fall), 30 * st.fall);
    } });
  } else {
    tl.to(st, { reach: 1, duration: 0.8, ease: 'power2.out', onUpdate: draw });
    tl.call(() => { hooks.sfx('latchClick', { gain: 0.6 }); setText(p.line, T(lineKey)); hooks.say(lineKey); });
    tl.call(() => p.man.classList.add('is-hanging'));
    // taut: a gentle settle, then a smooth glide and a bent-knee landing on the far side
    tl.to(st, { t: 1, duration: 1.6, ease: 'power1.inOut', onUpdate: () => {
      const q = ropeAt(A.x, A.y, B.x, A.y, st.sag, 0.04 + 0.92 * st.t);
      place(p.man, q.x, q.y + 34);
      if (st.t < 0.98) hooks.sfx('pulleyTick', { gain: 0 });
    } });
    tl.call(() => { p.man.classList.remove('is-hanging'); place(p.man, B.x + 18, footY); hooks.sfx('brake', { gain: 0.5 }); });
  }
  if (kind !== 'exact') {
    tl.call(() => {
      hooks.sfx('splash', { gain: 0.7 });
      const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(p.man.getAttribute('transform') ?? '');
      const x = m ? Number(m[1]) : 100;
      p.splash.setAttribute('transform', `translate(${x} ${SEA + 3})`);
      place(p.man, x, SEA + 12, 0);
    });
    tl.fromTo(p.splash, { opacity: 1, scale: 0.4, transformOrigin: '50% 50%' }, { opacity: 0, scale: 1.4, duration: 0.7, ease: 'power2.out' });
    // safe in his life jacket: a buoyant bob
    tl.to(st, { bob: 1, duration: 0.9, ease: 'sine.inOut', onUpdate: () => {
      const m = /translate\(([-\d.]+) /.exec(p.man.getAttribute('transform') ?? '');
      place(p.man, m ? Number(m[1]) : 100, SEA + 12 - 2.5 * Math.sin(st.bob * Math.PI * 2));
    } }, '<');
  }
  // the line holds long enough to hear and read
  tl.to({}, { duration: Math.max(0.4, lineSeconds(lineKey) - 1.2) });
  return tl;
}

/** Final picture of a card (reduced motion and fast-forward). */
function panelFinal(p: Panel, kind: Kind, lineKey: string): void {
  gsap.set(p.el, { opacity: 1, y: 0 });
  setText(p.line, T(lineKey));
  if (kind === 'short') { p.rope.setAttribute('d', ropeD(A.x, A.y, A.x + (B.x - A.x) * 0.62 - 40, SEA + 6, 16)); place(p.man, 86, SEA + 12); }
  else if (kind === 'long') { p.rope.setAttribute('d', ropeD(A.x, A.y, B.x, A.y, SEA - A.y + 18)); p.man.classList.remove('is-hanging'); place(p.man, (A.x + B.x) / 2, SEA + 12); }
  else { p.rope.setAttribute('d', ropeD(A.x, A.y, B.x, A.y, 4)); p.man.classList.remove('is-hanging'); place(p.man, B.x + 18, 70); }
}

// ---------------------------------------------------------------- the L-shape (S10)
/** Corners in screen order (x right, y down), Base first; the loop closes back to Base. */
const L_PTS: [number, number][] = [[0, 0], [5, 0], [5, 2], [2, 2], [2, 4], [0, 4]];
const L_LEN = [5, 2, 3, 2, 2, 4];
const L_SEAM: [[number, number], [number, number]] = [[2, 0], [2, 2]];
const U = 34, OX = 40, OY = 30;
const lp = (p: [number, number]) => ({ x: OX + p[0] * U, y: OY + p[1] * U });

/** The pages: three rope outcomes, the conclusion, then the four steps of the worked example (script pp. 6, 17). */
const PAGES = ['short', 'long', 'exact', 'sum', 'look', 'perim', 'type', 'fire'] as const;

interface Ctx { say(key: string): void; sfx(name: string, opts?: { gain?: number; rate?: number }): void; fast: number }

interface LShape {
  wrap: HTMLElement; svg: SVGSVGElement; labels: SVGTextElement[]; tracer: SVGPolylineElement; seam: SVGLineElement;
  edges: SVGLineElement[]; items: HTMLElement[]; sum: HTMLElement; field: HTMLElement; keys: HTMLElement;
  load: HTMLElement; fire: HTMLElement; pad: HTMLElement; diver: SVGGElement; rider: SVGCircleElement; perim: number;
  pts: { x: number; y: number }[]; stars: HTMLElement;
}

export class HowTo {
  readonly el: HTMLElement;
  private scope = new Scope();
  private tl: gsap.core.Timeline | null = null;
  private stage: HTMLElement;
  private go: HTMLButtonElement;
  private finished = false;
  private pager: Pager;
  private page = 0;
  private paused = false;

  constructor(parent: HTMLElement, private hooks: HowToHooks) {
    this.stage = h('div', { class: 'howto__stage' });
    this.go = h('button', { class: 'btn btn--primary btn--big howto__go', type: 'button', 'data-testid': 'lets-rescue', hidden: true }, T('btnLetsRescue'));
    onAction(this.scope, this.go, () => this.finish());
    const foot = h('div', { class: 'howto__foot' }, this.go);
    this.el = h('section', { class: 'howto', 'aria-labelledby': 'howto-h', 'data-testid': 'howto' },
      h('h1', { class: 'howto__title', id: 'howto-h', text: T('howTitle') }), this.stage, foot);
    parent.appendChild(this.el);
    this.pager = new Pager(foot, {
      back: () => this.show(this.page - 1),
      replay: () => this.show(this.page),
      next: () => this.show(this.page + 1),
      blocked: () => this.paused || (this.hooks.blocked?.() ?? false),
    }, 'pager--howto');
    this.show(0);
  }

  get index(): number {
    return this.page;
  }

  get count(): number {
    return PAGES.length;
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.hooks.done();
  }

  pause(on: boolean): void {
    this.paused = on;
    if (!this.tl) return;
    if (on) this.tl.pause(); else this.tl.resume();
  }

  /** Skip: straight to the last page in its finished state (the star rule and "Let's Rescue!"). */
  skipToEnd(): void {
    this.show(PAGES.length - 1, true);
  }

  /** Show page i from a clean state: earlier steps are applied instantly and silently, then page i plays. */
  private show(i: number, instant = false): void {
    i = Math.max(0, Math.min(PAGES.length - 1, i));
    this.page = i;
    this.tl?.kill();
    this.tl = null;
    clear(this.stage);
    this.go.hidden = true;
    const last = i === PAGES.length - 1;
    this.pager.set(i, PAGES.length, { canBack: i > 0 });
    this.el.dataset.page = PAGES[i];
    this.hooks.onPage?.(i, PAGES.length);
    const reduced = isReduced() || instant;
    const live: Ctx = { say: (k) => this.hooks.say(k), sfx: (n, o) => this.hooks.sfx(n, o), fast: reduced ? 0 : 1 };
    const mute: Ctx = { say: () => undefined, sfx: () => undefined, fast: 0 };
    const tl = gsap.timeline({ paused: true });
    if (i <= 3) this.rulePage(tl, i, reduced ? mute : live, reduced, live);
    else {
      const L = this.lshape();
      const pre = gsap.timeline({ paused: true });
      for (let k = 4; k < i; k++) this.step(pre, L, k, mute);
      pre.progress(1, false);
      pre.kill();
      this.step(tl, L, i, instant ? mute : live);
      if (reduced && !instant) tl.call(() => undefined);
    }
    tl.call(() => {
      if (last) {
        this.go.hidden = false;
        if (!isReduced()) gsap.fromTo(this.go, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.3 });
        this.go.focus({ preventScroll: true });
      } else this.pager.ready();
    });
    this.tl = tl;
    if (instant) { tl.progress(1, false); return; }
    if (this.paused) tl.pause(); else tl.play();
  }

  /** Pages 0-3: one rope outcome at a time from the side, then all three with the conclusion. */
  private rulePage(tl: gsap.core.Timeline, i: number, ctx: Ctx, reduced: boolean, live: Ctx): void {
    const kinds: [Kind, string][] = [['short', 'ruleShort'], ['long', 'ruleLong'], ['exact', 'ruleExact']];
    const cards = h('div', { class: 'howto__cards', 'data-testid': 'rope-rule' });
    const summary = h('p', { class: 'howto__summary', 'data-testid': 'rule-summary', text: '' });
    this.stage.appendChild(h('div', { class: `howto__rule ${i < 3 ? 'howto__rule--one' : ''}` }, cards, summary));
    if (i < 3) {
      const [k, key] = kinds[i];
      const p = makePanel(k);
      cards.appendChild(p.el);
      if (reduced) {
        tl.call(() => { panelFinal(p, k, key); live.say(key); });
        tl.to({}, { duration: ctx.fast ? 0.01 : lineSeconds(key) + 0.3 });
      } else tl.add(panelTimeline(p, k, { say: ctx.say, sfx: ctx.sfx, done: () => undefined }, key));
      return;
    }
    for (const [k, key] of kinds) { const p = makePanel(k); cards.appendChild(p.el); panelFinal(p, k, key); }
    tl.call(() => { setText(summary, T('ruleSum')); live.say('ruleSum'); });
    tl.fromTo(summary, { opacity: 0 }, { opacity: 1, duration: reduced ? 0.01 : 0.3 });
    tl.to({}, { duration: lineSeconds('ruleSum') + 0.3 });
  }

  /** The L-shaped example (Base top left; the dotted inside line splits it into two rectangles). */
  private lshape(): LShape {
    const pts = L_PTS.map(lp);
    const loop = [...pts, pts[0]];
    const poly = loop.map((p) => `${p.x},${p.y}`).join(' ');
    const seamA = lp(L_SEAM[0]), seamB = lp(L_SEAM[1]);
    const labels = L_LEN.map((n, i) => {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const nx = dy / len, ny = -dx / len;
      const x = (a.x + b.x) / 2 + nx * 15, y = (a.y + b.y) / 2 + ny * 15;
      return s('text', { x, y, class: 'ht-len', 'text-anchor': 'middle', 'dominant-baseline': 'central', text: `${n} ${T('km')}` });
    });
    const edges = L_LEN.map((_n, i) => s('line', { x1: pts[i].x, y1: pts[i].y, x2: loop[i + 1].x, y2: loop[i + 1].y, class: 'ht-edge-hi' }));
    const tracer = s('polyline', { points: poly, class: 'ht-tracer', fill: 'none' });
    const seam = s('line', { x1: seamA.x, y1: seamA.y, x2: seamB.x, y2: seamB.y, class: 'ht-seam', 'data-testid': 'how-seam' });
    const flag = s('g', { transform: `translate(${pts[0].x} ${pts[0].y})`, class: 'ht-flag' },
      s('rect', { x: -9, y: -9, width: 18, height: 18, rx: 4 }), s('path', { d: 'M-4 -6h1.6v12h-1.6z M-2.4 -6h7l-2.2 3 2.2 3h-7z' }));
    const diver = s('g', { transform: `translate(${pts[1].x} ${pts[1].y})`, class: 'ht-diver', opacity: 0 }, s('circle', { r: 8 }), s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', text: 'J' }));
    const rider = s('circle', { r: 5, class: 'ht-rider', cx: pts[0].x, cy: pts[0].y, opacity: 0 });
    const svg = s('svg', { class: 'ht-map', viewBox: `0 0 ${OX * 2 + 5 * U} ${OY * 2 + 4 * U}`, role: 'img', 'aria-label': T('howMapAria') },
      s('polygon', { points: poly, class: 'ht-land' }), seam, s('polyline', { points: poly, class: 'ht-edge', fill: 'none' }), ...edges, tracer, ...labels, flag, diver, rider);
    const stepKeys = ['howStep1', 'howStep2', 'howStep3', 'howStep4'];
    const items = stepKeys.map((k, i) => h('li', { class: 'ht-step', 'data-step': i + 1 }, h('b', { text: `${i + 1}. ${T(k)}` })));
    const sum = h('p', { class: 'ht-sum num', 'data-testid': 'how-sum', text: '' });
    const field = h('div', { class: 'ht-field num' }, h('span', { class: 'ht-field__n', text: '' }), h('span', { class: 'ht-field__u', text: T('km') }));
    const keys = h('div', { class: 'ht-keys' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) => h('span', { class: 'ht-key', 'data-k': d, text: d })));
    const load = h('span', { class: 'ht-load', text: T('btnLoad') });
    const fire = h('span', { class: 'ht-fire', text: T('btnFire') });
    const pad = h('div', { class: 'ht-pad', 'aria-hidden': 'true' }, h('p', { class: 'ht-pad__label', text: T('typePerimeter') }), field, keys, h('div', { class: 'ht-pad__row' }, load, fire));
    const stars = h('div', { class: 'ht-stars', 'data-testid': 'star-rule', hidden: true },
      h('b', { class: 'ht-stars__title', text: T('starRuleTitle') }),
      ...[[3, 'starRule1'], [2, 'starRule2'], [1, 'starRule3']].map(([n, k]) => h('p', { class: 'ht-stars__row' },
        h('span', { class: 'ht-stars__icons', 'aria-label': `${n}` }, starRow(n as number)), h('span', { text: T(k as string) }))));
    const wrap = h('div', { class: 'howto__steps' }, h('div', { class: 'ht-left' }, svg, sum), h('div', { class: 'ht-right' }, h('ol', { class: 'ht-list' }, ...items), pad, stars));
    this.stage.append(wrap);
    gsap.set(pad, { opacity: 0.35 });
    const perim = loop.slice(1).reduce((acc, p, i) => acc + Math.hypot(p.x - loop[i].x, p.y - loop[i].y), 0);
    tracer.style.strokeDasharray = `${perim}`;
    tracer.style.strokeDashoffset = `${perim}`;
    return { wrap, svg, labels, tracer, seam, edges, items, sum, field, keys, load, fire, pad, diver, rider, perim, pts, stars };
  }

  private active(L: LShape, i: number): void {
    L.items.forEach((li, k) => { li.classList.toggle('is-on', k === i); li.classList.toggle('is-done', k < i); });
  }

  /** One worked-example step (pages 4-7), appended to tl. */
  private step(tl: gsap.core.Timeline, L: LShape, page: number, ctx: Ctx): void {
    const f = ctx.fast;
    const d = (sec: number) => sec * f + 0.001;
    if (page === 4) {
      // 1. Look at the map: the yellow outline is traced once, from Base all the way round and back to Base
      tl.call(() => this.active(L, 0));
      tl.call(() => ctx.say('howStep1'));
      tl.to(L.tracer.style, { strokeDashoffset: 0, duration: d(2.4), ease: 'none' });
      tl.call(() => ctx.sfx('tick', { gain: 0.35 }));
      tl.to({}, { duration: d(Math.max(0.6, lineSeconds('howStep1') - 2.2)) });
    } else if (page === 5) {
      // 2. Find the perimeter: each outside edge lights as its number enters the sum; the dotted line stays out
      tl.call(() => { this.active(L, 1); L.tracer.style.strokeDashoffset = '0'; });
      tl.call(() => ctx.say('howPerim'));
      tl.to({}, { duration: d(lineSeconds('howPerim') + 0.2) });
      const terms: string[] = [];
      L_LEN.forEach((n, i) => {
        tl.call(() => {
          L.edges.forEach((e, k) => e.classList.toggle('is-on', k === i));
          L.labels[i].classList.add('is-lit');
          terms.push(String(n));
          setText(L.sum, terms.join(' + '));
          ctx.sfx('tick', { gain: 0.35, rate: 1 + i * 0.05 });
        });
        tl.to({}, { duration: d(0.6) });
      });
      tl.call(() => { L.edges.forEach((e) => e.classList.remove('is-on')); setText(L.sum, `${L_LEN.join(' + ')} = ${L_LEN.reduce((a, b) => a + b, 0)} ${T('km')}`); L.sum.classList.add('is-done'); });
      tl.to({}, { duration: d(0.5) });
      tl.call(() => { L.seam.classList.add('is-point'); ctx.say('howInside'); });
      tl.to({}, { duration: d(lineSeconds('howInside') + 0.3) });
    } else if (page === 6) {
      // 3. Type the perimeter: 1, 8 on the keypad layout (km stays apart), then Load Rope
      tl.call(() => { this.active(L, 2); L.seam.classList.remove('is-point'); ctx.say('howStep3'); });
      tl.to(L.pad, { opacity: 1, duration: d(0.25) });
      for (const k of ['1', '8']) {
        tl.call(() => {
          const key = L.keys.querySelector<HTMLElement>(`[data-k="${k}"]`);
          if (f) { key?.classList.add('is-pressed'); setTimeout(() => key?.classList.remove('is-pressed'), 180); }
          const n = L.field.querySelector('.ht-field__n') as HTMLElement;
          setText(n, (n.textContent ?? '') + k);
          ctx.sfx('key', { gain: 0.5 });
        });
        tl.to({}, { duration: d(0.5) });
      }
      tl.call(() => { L.load.classList.add('is-pressed'); ctx.sfx('spoolWind', { gain: 0.5 }); });
      tl.to({}, { duration: d(Math.max(0.8, lineSeconds('howStep3') - 1)) });
    } else {
      // 4. Fire and rescue: FIRE lights, the rope goes taut and Sagar slides to the first friend; then the stars
      tl.call(() => { this.active(L, 3); L.load.classList.remove('is-pressed'); L.fire.classList.add('is-pressed'); L.diver.setAttribute('opacity', '1'); ctx.say('howStep4'); ctx.sfx('airRelease', { gain: 0.5 }); });
      tl.to({}, { duration: d(0.5) });
      tl.call(() => { L.fire.classList.remove('is-pressed'); L.rider.setAttribute('opacity', '1'); ctx.sfx('latchClick', { gain: 0.5 }); });
      const r = { t: 0 };
      tl.to(r, { t: 1, duration: d(1.1), ease: 'power1.inOut', onUpdate: () => {
        L.rider.setAttribute('cx', String(L.pts[0].x + (L.pts[1].x - L.pts[0].x) * r.t));
        L.rider.setAttribute('cy', String(L.pts[0].y + (L.pts[1].y - L.pts[0].y) * r.t));
      } });
      tl.call(() => { L.diver.classList.add('is-safe'); ctx.sfx('joinNote', { gain: 0.5 }); this.active(L, 4); L.stars.hidden = false; });
      tl.fromTo(L.stars, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: d(0.35) });
    }
  }

  dispose(): void {
    this.tl?.kill();
    this.tl = null;
    this.pager.dispose();
    this.scope.dispose();
    this.el.remove();
  }
}
