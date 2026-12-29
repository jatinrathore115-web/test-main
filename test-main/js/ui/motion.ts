// Motion helpers for the DOM layer (GSAP, bundled locally). Only transform and opacity are animated, every helper is
// time-based, returns its tween so callers can kill it, and collapses to an instant change under reduced motion.

import { gsap } from 'gsap';

export const DURATION = { INSTANT: 0.08, FAST: 0.15, NORMAL: 0.25, SLOW: 0.4, REVEAL: 0.6 } as const;
export const EASE = { OUT: 'power3.out', IN: 'power2.in', INOUT: 'power2.inOut', POP: 'back.out(1.2)', SNAP: 'expo.out' } as const;
export const STAGGER = { UI: 0.05, STEPS: 0.08 } as const;

let reduced = false;
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

export function setReducedMotion(on: boolean): void {
  reduced = on;
}

export function prefersReducedMotion(): boolean {
  return !!media?.matches;
}

let fullMotion = 0;

export function isReduced(): boolean {
  return fullMotion === 0 && (reduced || prefersReducedMotion());
}

/**
 * Run fn as if reduced motion were off. Used to work out where a film would be at a given moment (the reduced-motion
 * story shows single still frames of it), never to move anything on screen.
 */
export function withFullMotion<T>(fn: () => T): T {
  fullMotion++;
  try { return fn(); } finally { fullMotion--; }
}

const d = (sec: number) => (isReduced() ? 0 : sec);

function willChange(el: gsap.TweenTarget) {
  return {
    onStart() { gsap.set(el, { willChange: 'transform, opacity' }); },
    onComplete() { gsap.set(el, { clearProps: 'willChange' }); },
  };
}

/** Fade + rise in (cards, panels, buttons). */
export function enter(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  return gsap.fromTo(el, { opacity: 0, y: 12, scale: 0.98 }, { opacity: 1, y: 0, scale: 1, duration: d(DURATION.NORMAL), ease: EASE.OUT, stagger: STAGGER.UI, ...willChange(el), ...vars });
}

/** Fade out and shrink slightly. */
export function exit(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  return gsap.to(el, { opacity: 0, y: -6, scale: 0.98, duration: d(DURATION.FAST), ease: EASE.IN, ...vars });
}

export function fadeIn(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  return gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: d(DURATION.SLOW), ease: EASE.OUT, ...vars });
}

export function fadeOut(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  return gsap.to(el, { opacity: 0, duration: d(DURATION.FAST), ease: EASE.IN, ...vars });
}

/** Slide a side panel in from the right edge. */
export function slideIn(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  return gsap.fromTo(el, { opacity: 0, x: 40 }, { opacity: 1, x: 0, duration: d(DURATION.NORMAL), ease: EASE.OUT, ...willChange(el), ...vars });
}

/** One gentle emphasis pulse. */
export function pulse(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Timeline {
  const tl = gsap.timeline();
  if (isReduced()) return tl;
  tl.to(el, { scale: 1.05, duration: DURATION.FAST, ease: EASE.OUT }).to(el, { scale: 1, duration: DURATION.NORMAL, ease: EASE.INOUT, ...vars });
  return tl;
}

/** Horizontal shake for a failed result (amber/coral tint is CSS). */
export function shake(el: gsap.TweenTarget): gsap.core.Timeline {
  const tl = gsap.timeline();
  if (isReduced()) return tl;
  tl.to(el, { x: -4, duration: 0.05 }).to(el, { x: 4, duration: 0.08, repeat: 3, yoyo: true }).to(el, { x: 0, duration: 0.05 });
  return tl;
}

/** Toast: pop in, hold, leave. */
export function toast(el: HTMLElement, holdSec = 1.6): gsap.core.Timeline {
  const tl = gsap.timeline({ onComplete: () => el.remove() });
  tl.fromTo(el, { opacity: 0, y: -10, xPercent: -50, x: 0 }, { opacity: 1, y: 0, duration: d(DURATION.NORMAL), ease: EASE.POP })
    .to(el, { opacity: 0, y: -8, duration: d(DURATION.FAST), ease: EASE.IN }, `+=${holdSec}`);
  return tl;
}

/** Draw an SVG stroke from 0 to 100 % (stroke-dashoffset is allowed for SVG maths visuals). */
export function drawPath(el: SVGGeometryElement, vars: gsap.TweenVars = {}): gsap.core.Tween {
  let len = 0;
  try { len = el.getTotalLength(); } catch { len = 0; }
  if (!len) len = 1;
  gsap.set(el, { strokeDasharray: len, strokeDashoffset: len });
  return gsap.to(el, { strokeDashoffset: 0, duration: d(Math.min(DURATION.REVEAL, len / 600)), ease: 'none', ...vars });
}

/** Count a number in an element from `from` to `to` (whole numbers), ending exactly on `to`. */
export function countTo(el: Element, from: number, to: number, vars: gsap.TweenVars = {}): gsap.core.Tween {
  const st = { v: from };
  el.textContent = String(from);
  return gsap.to(st, {
    v: to, duration: d(Math.min(0.7, 0.06 * Math.abs(to - from) + 0.2)), ease: 'power2.out', ...vars,
    onUpdate: () => { el.textContent = String(Math.round(st.v)); },
    onComplete: () => { el.textContent = String(to); },
  });
}

/** Pop an element (HTML or SVG) into place from small and transparent. */
export function popIn(el: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  return gsap.fromTo(el, { opacity: 0, scale: 0.4, transformOrigin: '50% 50%' },
    { opacity: 1, scale: 1, duration: d(DURATION.SLOW), ease: 'back.out(2)', ...vars });
}

export function kill(...targets: (gsap.TweenTarget | null | undefined)[]): void {
  for (const t of targets) if (t) gsap.killTweensOf(t);
}

export { gsap };
