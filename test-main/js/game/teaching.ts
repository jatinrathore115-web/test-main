// Hints from the game script. A load is never marked wrong: after the rope runs out or sags, the number the child
// typed is matched against the script's table for that mission (exact matches first), then the direction of the
// mistake picks the fallback. A hint never names a total or how far off the answer was, and a long answer never
// gets a hint that asks for more rope. The help grows with each failed try (see helpLevel).

import type { Route } from './route';
import teachingData from '../data/teaching.json';

export interface Relation {
  edge: number;
  /** "Down" / "Across" for Twin Steps; null names the side by its two ends ("Empty island to Ash"). */
  labelKey: string | null;
  from: string;
  minus: string[];
}

export interface Teaching {
  theme: 'palm' | 'kite' | 'twin';
  /** Map step 1 (top view): "Look from above. Where is …?" */
  topKey: string;
  /** Map step 2 (the rope draws the sides from Base). */
  sidesKey: string;
  /** Map step 3 (the shape): Sagar's clue, one sentence per caption. */
  clueKeys: string[];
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

/**
 * The win screen's reasoning for one missing side, in words a child can follow (script pp. 9, 12, 15):
 * "Aman to Rishi = Base to Jatin = 5 km", "Empty island to Ash = 16 − 6 − 3 = 7 km", "Down: 17 − 8 − 4 = 5 km".
 */
export function winLine(route: Route, r: Relation, post: (vertex: number) => string, label: (key: string) => string, join: (a: string, b: string) => string, km: string): string {
  const e = route.edges[r.edge - 1];
  const value = relationValue(route, r);
  const name = (x: Route['edges'][number]) => join(post(x.from), post(x.to));
  if (r.minus.length === 0) return `${name(e)} = ${name(route.edges[Number(r.from.slice(1)) - 1])} = ${value} ${km}`;
  const head = r.labelKey ? `${label(r.labelKey)}:` : `${name(e)} =`;
  return `${head} ${[r.from, ...r.minus].map((t) => termLength(route, t)).join(' − ')} = ${value} ${km}`;
}

/** The edges a relation compares (the missing side and the sides it is worked out from). */
export function relationEdges(r: Relation): number[] {
  return [r.edge, ...[r.from, ...r.minus].filter((t) => t.startsWith('e')).map((t) => Number(t.slice(1)))];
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
  // No clear match: a neutral tracing clue instead of asserting a specific mistake (it never says how far off).
  return { kind: entry < route.perimeter ? 'short' : 'long', hintKey: 'hintTrace', sides };
}

/**
 * Help after each failed try: 1 = the hint on the island picture; 2 = the same hint also stays above the question.
 * The missing lengths are never worked out for the child before the win (the script: keep "? km" hidden).
 */
export function helpLevel(misses: number): 0 | 1 | 2 {
  if (misses <= 0) return 0;
  return misses >= 2 ? 2 : 1;
}
