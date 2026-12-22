// Image-based rope for the 2D charts: the supplied twisted rope (assets/images/rope/rope-tile.png, cut pixel for
// pixel from art/rope-source.png by tools/rope/make-rope-tile.mjs) repeated along each straight segment.
//
// How it stays true to the picture:
// - The texture is never stretched. Each SVG gets one <pattern> per rope thickness; the tile is scaled uniformly
//   (height = thickness, width = thickness × 306/72) and repeated along the segment.
// - Each segment is drawn in its own rotated frame (origin at the start point, x along the segment), so the
//   pattern, which lives in that frame's user space, turns with the segment: horizontal, vertical and diagonal
//   ropes all show the same twist at the same thickness.
// - The texture phase carries on round a path (each segment starts its pattern where the previous one ended), so a
//   loop reads as one continuous rope rather than restarting at every post.
// - Corners are mitred: each end is cut along the bisector of the turn, so two segments meet edge to edge with no
//   gap and no doubled overlap, even where no marker covers the joint.
// - Geometry is read-only here: callers pass the exact projected route points; nothing about the maths changes.
import { s } from './dom';

export const ROPE_TILE = { url: 'assets/images/rope/rope-tile.png', w: 306, h: 72 } as const;

let seq = 0;
const patterns = new WeakMap<SVGSVGElement, Map<string, string>>();

// Warm the cache once, so every chart, the legend and the practice card reuse one decoded image.
if (typeof Image !== 'undefined') {
  const img = new Image();
  img.decoding = 'async';
  img.src = ROPE_TILE.url;
}

/** Length of one repeat of the tile at thickness t. */
export const tileLength = (t: number): number => (t * ROPE_TILE.w) / ROPE_TILE.h;

/** The id of this SVG's rope pattern for thickness `t` (created on first use, in the SVG's own <defs>). */
export function ropePattern(svg: SVGSVGElement, t: number): string {
  const key = t.toFixed(3);
  let byT = patterns.get(svg);
  if (!byT) { byT = new Map(); patterns.set(svg, byT); }
  const known = byT.get(key);
  if (known && svg.querySelector(`#${known}`)) return known;
  let defs = svg.querySelector(':scope > defs') as SVGDefsElement | null;
  if (!defs) { defs = s('defs', {}); svg.insertBefore(defs, svg.firstChild); }
  const id = `rope-pat-${++seq}`;
  const L = tileLength(t);
  defs.appendChild(s('pattern', { id, patternUnits: 'userSpaceOnUse', x: 0, y: -t / 2, width: L, height: t },
    s('image', { href: ROPE_TILE.url, x: 0, y: 0, width: L, height: t, preserveAspectRatio: 'none' })));
  byT.set(key, id);
  return id;
}

/** Signed turn from direction a to direction b (screen coordinates, y down), in radians. */
function turn(ax: number, ay: number, bx: number, by: number): number {
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
}

/**
 * Draw a rope along `pts` (already projected to this SVG's coordinates) into `parent`. `closed` joins the last
 * point back to the first with mitred corners all the way round; an open rope has square ends. Returns the group.
 */
export function drawRope(svg: SVGSVGElement, parent: Element, pts: readonly (readonly [number, number])[], t: number, closed: boolean, cls = 'rope'): SVGGElement {
  const id = ropePattern(svg, t);
  const L = tileLength(t);
  const g = s('g', { class: cls, 'pointer-events': 'none' });
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const dir = (i: number) => {
    const a = pts[i % n], b = pts[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { a, len, ux: len ? (b[0] - a[0]) / len : 1, uy: len ? (b[1] - a[1]) / len : 0 };
  };
  let phase = 0;
  for (let i = 0; i < segs; i++) {
    const d = dir(i);
    if (d.len < 1e-6) continue;
    const hasPrev = closed || i > 0, hasNext = closed || i < segs - 1;
    const p = hasPrev ? dir((i - 1 + n) % n) : null, q = hasNext ? dir(i + 1) : null;
    // mitre factors: x offset per unit of y at each end (0 = square end)
    const ks = p ? Math.tan(turn(p.ux, p.uy, d.ux, d.uy) / 2) : 0;
    const ke = q ? Math.tan(turn(d.ux, d.uy, q.ux, q.uy) / 2) : 0;
    const h = t / 2;
    // local frame: x along the segment from its start, y across (+y is the inside of a clockwise turn)
    const quad = [[h * -ks + phase, -h], [d.len + h * ke + phase, -h], [d.len - h * ke + phase, h], [h * ks + phase, h]]
      .map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
    const ang = (Math.atan2(d.uy, d.ux) * 180) / Math.PI;
    g.appendChild(s('polygon', {
      points: quad, fill: `url(#${id})`,
      // shift the frame back by the phase so the pattern continues from the previous segment
      transform: `translate(${d.a[0].toFixed(3)} ${d.a[1].toFixed(3)}) rotate(${ang.toFixed(4)}) translate(${(-phase).toFixed(3)} 0)`,
    }));
    phase = (phase + d.len) % L;
  }
  parent.appendChild(g);
  return g;
}
