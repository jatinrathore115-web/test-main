// Playtest log for setting the mission clock (feedback: "Set the length by testing. Most children should finish with
// time to spare."). Off unless the page is opened with ?playtest. Each finished or timed-out mission attempt is kept
// on this device only (localStorage), never sent anywhere; the report shows, per mission and clock length, how many
// runs finished in time and how much time was left, so the team can choose missionSec from real play.

import type { Store } from './save';

export const PLAYTEST_KEY = 'llr-playtest-v1';

export interface PlaytestRun {
  mission: string;
  /** The clock this run had (missionSec, or the ?clock= override), in seconds. */
  clockSec: number;
  /** Seconds of the clock used: up to the last diver home, or the whole clock when the tide won. */
  usedSec: number;
  inTime: boolean;
  /** False when the run had no clock (untimed retry or the Relaxed tide setting): kept, but not counted. */
  timed: boolean;
  misses: number;
  at: string;
}

export interface MissionSummary {
  mission: string;
  clockSec: number;
  runs: number;
  inTime: number;
  /** Seconds left on the clock: median and smallest, over the runs that finished in time. */
  spareMedian: number | null;
  spareMin: number | null;
  /** Seconds used by 80 % of the runs that finished in time (nearest rank). */
  usedP80: number | null;
}

export function readRuns(store: Store): PlaytestRun[] {
  try {
    const v = JSON.parse(store.read() ?? '[]');
    return Array.isArray(v) ? v.filter((r) => r && typeof r.mission === 'string' && Number.isFinite(r.usedSec)) : [];
  } catch {
    return [];
  }
}

export function addRun(store: Store, run: PlaytestRun): void {
  store.write(JSON.stringify([...readRuns(store), run]));
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const rank = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

/** Timed runs grouped by mission (in the given order) and clock length. */
export function summarise(runs: readonly PlaytestRun[], order: readonly string[]): MissionSummary[] {
  const groups = new Map<string, PlaytestRun[]>();
  for (const r of runs) {
    if (!r.timed) continue;
    const k = `${r.mission}|${r.clockSec}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: MissionSummary[] = [];
  for (const [k, rs] of groups) {
    const [mission, clock] = k.split('|');
    const ok = rs.filter((r) => r.inTime);
    out.push({
      mission, clockSec: Number(clock), runs: rs.length, inTime: ok.length,
      spareMedian: r1(median(ok.map((r) => r.clockSec - r.usedSec))),
      spareMin: r1(ok.length ? Math.min(...ok.map((r) => r.clockSec - r.usedSec)) : null),
      usedP80: r1(rank(ok.map((r) => r.usedSec), 0.8)),
    });
  }
  const pos = (m: string) => { const i = order.indexOf(m); return i < 0 ? order.length : i; };
  return out.sort((a, b) => pos(a.mission) - pos(b.mission) || a.clockSec - b.clockSec);
}

export function toCsv(runs: readonly PlaytestRun[]): string {
  const rows = runs.map((r) => [r.mission, r.clockSec, r.usedSec.toFixed(1), r.inTime, r.timed, r.misses, r.at].join(','));
  return ['mission,clock_s,used_s,in_time,timed,misses,at', ...rows].join('\n') + '\n';
}

/** localStorage under its own key, so the log never touches the saved game. */
export const playtestStore: Store = {
  read() {
    try { return globalThis.localStorage?.getItem(PLAYTEST_KEY) ?? null; } catch { return null; }
  },
  write(text) {
    try { globalThis.localStorage?.setItem(PLAYTEST_KEY, text); } catch { /* storage blocked: nothing kept */ }
  },
};
