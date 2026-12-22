// Crew faces for the interface (the mission card): a head-and-shoulders crop of each person's own front-facing
// sprite frame, so the card shows exactly the people the player meets on the islands. No extra image assets.

import atlasData from '../data/crew-atlas.json';
import { h } from './dom';

type P2 = [number, number];
interface Frame { x: number; y: number; w: number; h: number; head: P2; shoulder: P2 }
interface CharAtlas { size: [number, number]; file: string; frames: Record<string, Frame> }
const ATLAS = atlasData as unknown as { fallback: string; chars: Record<string, CharAtlas> };

declare global {
  interface Window { LLR_SPRITES?: Record<string, string> }
}

/** A round face of `px` CSS pixels for a crew id (the lead rescuer's sheet stands in for anyone without one). */
export function crewFace(id: string, px: number): HTMLElement {
  const key = ATLAS.chars[id] ? id : ATLAS.fallback;
  const c = ATLAS.chars[key];
  const fr = c.frames.f_idle ?? c.frames.idle;
  const el = h('span', { class: 'face', 'aria-hidden': 'true' });
  el.style.width = el.style.height = `${px}px`;
  if (!fr) return el;
  // From the top of the head to just below the shoulders, centred on the head.
  const top = fr.head[1] - 2;
  const size = Math.max(24, (fr.shoulder[1] - fr.head[1]) * 1.75);
  const k = px / size;
  const cx = fr.x + fr.head[0], y0 = fr.y + top;
  const src = window.LLR_SPRITES?.[key] ?? c.file;
  const img = h('span', { class: 'face__img' });
  img.style.backgroundImage = `url("${src}")`;
  img.style.backgroundSize = `${c.size[0] * k}px ${c.size[1] * k}px`;
  img.style.backgroundPosition = `${-(cx - size / 2) * k}px ${-y0 * k}px`;
  el.appendChild(img);
  return el;
}
