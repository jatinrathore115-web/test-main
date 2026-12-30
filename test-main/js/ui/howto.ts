// How to play (S09 + S10, game script pp. 2-3). It plays on every new game, Play Again included.
//
// S09 The rope rule: one side view, the same gap and the same two posts for three cards, shown one at a time and then
//     held together: TOO SHORT (the free end stops before the far post and drops; Sagar falls in), TOO LONG (the line
//     reaches the far post but sags into the sea; Sagar slides down the curve and falls in), EXACT (both ends lock,
//     the line is taut, Sagar glides across). Differences are in shape, motion, label and sound, so colour is optional.
// S10 The four steps on one small L-shape (5, 2, 3, 2, 2 and 4 km; a grey dotted line splits it into two
//     rectangles): look at the map, add the outside edges (5 + 2 + 3 + 2 + 2 + 4 = 18 km), type the total (1, 8,
//     Load Rope), fire and rescue. Then the tip and "Let's Rescue!", which waits for the player.
// These are examples only: they never count as a mission attempt or unlock speed. Nothing is typed, loaded or fired
// for the player in a scored mission.

import { lineSeconds } from './captions';
import { clear, h, onAction, s, Scope, setText } from './dom';
import { EASE, gsap, isReduced } from './motion';

export interface HowToHooks {
  /** Sagar says a line (caption + voice). */
  say(key: string): void;
  sfx(name: string, opts?: { gain?: number; rate?: number }): void;
  done(): void;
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

export class HowTo {
  readonly el: HTMLElement;
  private scope = new Scope();
  private tl: gsap.core.Timeline | null = null;
  private stage: HTMLElement;
  private go: HTMLButtonElement;
  private finished = false;

  constructor(parent: HTMLElement, private hooks: HowToHooks) {
    this.stage = h('div', { class: 'howto__stage' });
    this.go = h('button', { class: 'btn btn--primary btn--big howto__go', type: 'button', 'data-testid': 'lets-rescue', hidden: true }, T('btnLetsRescue'));
    onAction(this.scope, this.go, () => this.finish());
    this.el = h('section', { class: 'howto', 'aria-labelledby': 'howto-h', 'data-testid': 'howto' },
      h('h1', { class: 'howto__title', id: 'howto-h', text: T('howTitle') }), this.stage, h('div', { class: 'howto__foot' }, this.go));
    parent.appendChild(this.el);
    this.play();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.hooks.done();
  }

  pause(on: boolean): void {
    if (!this.tl) return;
    if (on) this.tl.pause(); else this.tl.resume();
  }

  private play(): void {
    const reduced = isReduced();
    // S09: the rope rule
    const cards = h('div', { class: 'howto__cards', 'data-testid': 'rope-rule' });
    const kinds: [Kind, string][] = [['short', 'ruleShort'], ['long', 'ruleLong'], ['exact', 'ruleExact']];
    const panels = kinds.map(([k]) => makePanel(k));
    for (const p of panels) cards.appendChild(p.el);
    const summary = h('p', { class: 'howto__summary', 'data-testid': 'rule-summary', text: '' });
    const rule = h('div', { class: 'howto__rule' }, cards, summary);
    this.stage.appendChild(rule);
    const tl = gsap.timeline({ paused: false });
    this.tl = tl;
    kinds.forEach(([k, key], i) => {
      if (reduced) {
        tl.call(() => { panelFinal(panels[i], k, key); this.hooks.say(key); });
        tl.to({}, { duration: lineSeconds(key) + 0.5 });
      } else {
        tl.add(panelTimeline(panels[i], k, this.hooks, key));
        tl.to({}, { duration: 0.25 });
      }
    });
    tl.call(() => { setText(summary, T('ruleSum')); this.hooks.say('ruleSum'); });
    tl.fromTo(summary, { opacity: 0 }, { opacity: 1, duration: reduced ? 0 : 0.3 });
    tl.to({}, { duration: lineSeconds('ruleSum') + 0.5 });
    tl.call(() => this.hooks.say('lookTop'));
    tl.to({}, { duration: lineSeconds('lookTop') * 0.6 });
    // the view rises: the side view gives way to the map from the top
    tl.to(rule, { opacity: 0, y: reduced ? 0 : -24, duration: reduced ? 0.15 : 0.5, ease: EASE.IN });
    tl.call(() => { clear(this.stage); this.steps(tl, reduced); });
  }

  /** S10: the four steps, appended to the running timeline. */
  private steps(tl: gsap.core.Timeline, reduced: boolean): void {
    const pts = L_PTS.map(lp);
    const loop = [...pts, pts[0]];
    const poly = loop.map((p) => `${p.x},${p.y}`).join(' ');
    const seamA = lp(L_SEAM[0]), seamB = lp(L_SEAM[1]);
    const labels = L_LEN.map((n, i) => {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      // outside of each edge (the shape winds clockwise on screen): rotate the direction a quarter turn outward
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const nx = dy / len, ny = -dx / len;
      const x = (a.x + b.x) / 2 + nx * 15, y = (a.y + b.y) / 2 + ny * 15;
      return s('text', { x, y, class: 'ht-len', 'text-anchor': 'middle', 'dominant-baseline': 'central', opacity: 0, text: `${n} ${T('km')}` });
    });
    const tracer = s('polyline', { points: poly, class: 'ht-tracer', fill: 'none' });
    const seam = s('line', { x1: seamA.x, y1: seamA.y, x2: seamB.x, y2: seamB.y, class: 'ht-seam' });
    const flag = s('g', { transform: `translate(${pts[0].x} ${pts[0].y})`, class: 'ht-flag' },
      s('rect', { x: -9, y: -9, width: 18, height: 18, rx: 4 }), s('path', { d: 'M-4 -6h1.6v12h-1.6z M-2.4 -6h7l-2.2 3 2.2 3h-7z' }));
    const diver = s('g', { transform: `translate(${pts[1].x} ${pts[1].y})`, class: 'ht-diver', opacity: 0 }, s('circle', { r: 8 }), s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', text: 'J' }));
    const rider = s('circle', { r: 5, class: 'ht-rider', cx: pts[0].x, cy: pts[0].y, opacity: 0 });
    const svg = s('svg', { class: 'ht-map', viewBox: `0 0 ${OX * 2 + 5 * U} ${OY * 2 + 4 * U}`, role: 'img', 'aria-label': T('howMapAria') },
      s('polygon', { points: poly, class: 'ht-land' }), seam, s('polyline', { points: poly, class: 'ht-edge', fill: 'none' }), tracer, ...labels, flag, diver, rider);
    // the four steps
    const stepKeys = ['howStep1', 'howStep2', 'howStep3', 'howStep4'];
    const items = stepKeys.map((k, i) => h('li', { class: 'ht-step', 'data-step': i + 1 }, h('b', { text: `${i + 1}. ${T(k)}` })));
    const sum = h('p', { class: 'ht-sum num', 'data-testid': 'how-sum', text: '' });
    const field = h('div', { class: 'ht-field num' }, h('span', { class: 'ht-field__n', text: '' }), h('span', { class: 'ht-field__u', text: T('km') }));
    const keys = h('div', { class: 'ht-keys' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) => h('span', { class: 'ht-key', 'data-k': d, text: d })));
    const load = h('span', { class: 'ht-load', text: T('btnLoad') });
    const fire = h('span', { class: 'ht-fire', text: T('btnFire') });
    const pad = h('div', { class: 'ht-pad', 'aria-hidden': 'true' }, field, keys, h('div', { class: 'ht-pad__row' }, load, fire));
    const tip = h('p', { class: 'ht-tip', 'data-testid': 'how-tip', text: T('howTip') });
    const wrap = h('div', { class: 'howto__steps' }, h('div', { class: 'ht-left' }, svg, sum), h('div', { class: 'ht-right' }, h('ol', { class: 'ht-list' }, ...items), pad));
    this.stage.append(wrap, tip);
    gsap.set(tip, { opacity: 0 });
    gsap.set(pad, { opacity: 0.35 });
    const total = L_LEN.reduce((a, b) => a + b, 0);
    const perim = loop.slice(1).reduce((acc, p, i) => acc + Math.hypot(p.x - loop[i].x, p.y - loop[i].y), 0);
    tracer.style.strokeDasharray = `${perim}`;
    tracer.style.strokeDashoffset = `${perim}`;
    const active = (i: number) => items.forEach((li, k) => { li.classList.toggle('is-on', k === i); li.classList.toggle('is-done', k < i); });
    const fast = reduced ? 0 : 1;
    tl.fromTo(wrap, { opacity: 0 }, { opacity: 1, duration: 0.4 * fast + 0.01 });
    // 1. look at the map: the six outside lengths in order
    tl.call(() => active(0));
    labels.forEach((l) => tl.to(l, { opacity: 1, duration: 0.25 * fast + 0.01 }, `>${0.12 * fast}`));
    tl.to({}, { duration: 0.6 });
    // 2. add the outside edges: a warm tracer goes round every turn; one term per finished edge
    tl.call(() => active(1));
    let acc = 0;
    const terms: string[] = [];
    for (let i = 0; i < L_LEN.length; i++) {
      const a = loop[i], b = loop[i + 1];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      acc += seg;
      const off = perim - acc;
      tl.to(tracer.style, { strokeDashoffset: off, duration: 0.42 * fast + 0.01, ease: 'none' });
      tl.call(() => { terms.push(String(L_LEN[i])); setText(sum, `${terms.join(' + ')}`); labels[i].classList.add('is-lit'); this.hooks.sfx('tick', { gain: 0.35, rate: 1 + i * 0.05 }); });
    }
    tl.call(() => setText(sum, `${L_LEN.join(' + ')} = ${total} ${T('km')}`));
    tl.to({}, { duration: 0.9 });
    // 3. type the total: 1, 8 on the real keypad layout; 18 km; Load Rope pressed once
    tl.call(() => active(2));
    tl.to(pad, { opacity: 1, duration: 0.25 * fast + 0.01 });
    for (const d of ['1', '8']) {
      tl.call(() => {
        const k = keys.querySelector<HTMLElement>(`[data-k="${d}"]`);
        k?.classList.add('is-pressed');
        setTimeout(() => k?.classList.remove('is-pressed'), 180);
        const n = field.querySelector('.ht-field__n') as HTMLElement;
        setText(n, (n.textContent ?? '') + d);
        this.hooks.sfx('key', { gain: 0.5 });
      });
      tl.to({}, { duration: 0.45 });
    }
    tl.call(() => { load.classList.add('is-pressed'); this.hooks.sfx('spoolWind', { gain: 0.5 }); });
    tl.to({}, { duration: 0.7 });
    // 4. fire and rescue: one FIRE, a taut latch, a slide and a happy landing at the first skydiver
    tl.call(() => { active(3); load.classList.remove('is-pressed'); fire.classList.add('is-pressed'); diver.setAttribute('opacity', '1'); this.hooks.sfx('airRelease', { gain: 0.5 }); });
    tl.to({}, { duration: 0.35 });
    tl.call(() => { fire.classList.remove('is-pressed'); rider.setAttribute('opacity', '1'); this.hooks.sfx('latchClick', { gain: 0.5 }); });
    const r = { t: 0 };
    tl.to(r, { t: 1, duration: 1.1 * fast + 0.01, ease: 'power1.inOut', onUpdate: () => {
      rider.setAttribute('cx', String(pts[0].x + (pts[1].x - pts[0].x) * r.t));
      rider.setAttribute('cy', String(pts[0].y + (pts[1].y - pts[0].y) * r.t));
    } });
    tl.call(() => { diver.classList.add('is-safe'); this.hooks.sfx('joinNote', { gain: 0.5 }); active(4); });
    tl.to(tip, { opacity: 1, duration: 0.3 * fast + 0.01 });
    tl.call(() => {
      this.go.hidden = false;
      gsap.fromTo(this.go, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: reduced ? 0 : 0.3 });
      this.go.focus({ preventScroll: true });
    });
  }

  dispose(): void {
    this.tl?.kill();
    this.tl = null;
    this.scope.dispose();
    this.el.remove();
  }
}
