// Hints from the game script. A load is never marked wrong: after the rope runs out or sags, the number the child
// typed is matched against the script's table for that mission (exact matches first), then the direction of the
// mistake picks the fallback. A hint never names a total or how far off the answer was, and a long answer never
// gets a hint that asks for more rope. The help grows with each failed try (see helpLevel).

import type { Route } from './route';
import teachingData from '../data/teaching.json';

export interface Relation {
  edge: number;
  labelKey: string;
  from: string;
  minus: string[];
}

export interface Teaching {
  theme: 'palm' | 'kite' | 'twin';
  /** Sagar's one clue on the map, said once the whole shape is legible. */
  clueKey: string;
  relations: Relation[];
  /** Exact typed numbers with their own message (the script's table). */
  diagnosis: Record<string, string>;
}

const TEACHING = teachingData as unknown as Record<string, Teaching>;

export function teachingFor(missionId: string): Teaching {
  const t = TEACHING[missionId];
  if (!t) throw new Error(`no teaching notes for ${missionId}`);
  return t;
}

/** Length of a term: "e7" = edge 7 (one-based), "g0" = guide 0. */
export function termLength(route: Route, term: string): number {
  const m = /^([eg])(\d+)$/.exec(term);
  if (!m) throw new Error(`bad term ${term}`);
  const i = Number(m[2]);
  if (m[1] === 'e') {
    const e = route.edges[i - 1];
    if (!e) throw new Error(`no edge ${i}`);
    return e.length;
  }
  const g = route.guides[i];
  if (!g) throw new Error(`no guide ${i}`);
  return g.length;
}

/** The value a relation computes (for tests: it must equal the hidden edge's true length). */
export function relationValue(route: Route, r: Relation): number {
  return r.minus.reduce((s, t) => s - termLength(route, t), termLength(route, r.from));
}

/** Names an edge by its one-based number (the UI passes a localised "Edge {n}"). */
export type EdgeName = (n: number) => string;

/**
 * "16 − 6 − 3 = ?", or "? = Edge 1" when the hidden edge simply matches another one (writing that edge's length
 * would give the answer away). Never contains the hidden value.
 */
export function relationText(route: Route, r: Relation, edgeName: EdgeName = (n) => `#${n}`): string {
  if (r.minus.length === 0) return `? = ${edgeName(Number(r.from.slice(1)))}`;
  return `${[r.from, ...r.minus].map((t) => termLength(route, t)).join(' − ')} = ?`;
}

/** The solved working shown once the mission is won: "16 − 6 − 3 = 7" or "Edge 1 = 5". */
export function relationWorking(route: Route, r: Relation, value: number, edgeName: EdgeName = (n) => `#${n}`): string {
  if (r.minus.length === 0) return `${edgeName(Number(r.from.slice(1)))} = ${value}`;
  return relationText(route, r, edgeName).replace('?', String(value));
}

/** "17 + 8 + ? + ? + 8 + 6 + 4 + 21" with hidden edges blank unless revealed. */
export function sumText(route: Route, revealed: readonly number[] = [], blanks = true): string {
  return route.edges.map((e) => (e.hidden && blanks && !revealed.includes(e.number) ? '?' : String(e.length))).join(' + ');
}

export type DiagnosisKind = 'specific' | 'short' | 'long';

export interface Diagnosis {
  kind: DiagnosisKind;
  hintKey: string;
  /** Number of outside sides, for "count all {n} sides". */
  sides: number;
}

/** Match a failed load to the script's message for that mission. */
export function diagnose(route: Route, teaching: Teaching, entry: number): Diagnosis {
  const sides = route.edges.length;
  const specific = teaching.diagnosis[String(entry)];
  if (specific) return { kind: 'specific', hintKey: specific, sides };
  if (entry < route.perimeter) return { kind: 'short', hintKey: sides === 7 ? 'hintShort7' : 'hintShort8', sides };
  return { kind: 'long', hintKey: 'hintLong', sides };
}

/**
 * Help after each failed try (the script): 1 = the message on the map; 2 = the same message also stays above the
 * question; 3 = the missing sides are worked out on the map (the child still adds the total).
 */
export function helpLevel(misses: number): 0 | 1 | 2 | 3 {
  if (misses <= 0) return 0;
  return misses >= 3 ? 3 : (misses as 1 | 2);
}
