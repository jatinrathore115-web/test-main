import { describe, expect, it } from 'vitest';
import { addRun, readRuns, summarise, toCsv, type PlaytestRun } from '../../js/game/playtest';
import type { Store } from '../../js/game/save';

const mem = (): Store => { let t: string | null = null; return { read: () => t, write: (x) => { t = x; } }; };
const run = (p: Partial<PlaytestRun>): PlaytestRun => ({ mission: 'palm', clockSec: 165, usedSec: 100, inTime: true, timed: true, misses: 0, at: '2026-12-29T00:00:00Z', ...p });

describe('playtest log (setting the mission clock)', () => {
  it('keeps runs in its own store and survives a broken one', () => {
    const s = mem();
    expect(readRuns(s)).toEqual([]);
    addRun(s, run({}));
    addRun(s, run({ usedSec: 120 }));
    expect(readRuns(s)).toHaveLength(2);
    s.write('{not json');
    expect(readRuns(s)).toEqual([]);
  });

  it('summarises timed runs per mission and clock: finished in time, time left, time used by 80%', () => {
    const runs = [
      run({ usedSec: 100 }), run({ usedSec: 120 }), run({ usedSec: 140 }), run({ usedSec: 150 }),
      run({ usedSec: 165, inTime: false }), // the tide won
      run({ usedSec: 60, timed: false }), // untimed: not counted
      run({ mission: 'kite', clockSec: 185, usedSec: 90 }),
      run({ clockSec: 240, usedSec: 200 }), // a ?clock= trial is its own row
    ];
    const rows = summarise(runs, ['palm', 'kite']);
    expect(rows.map((r) => `${r.mission}@${r.clockSec}`)).toEqual(['palm@165', 'palm@240', 'kite@185']);
    const palm = rows[0];
    expect(palm.runs).toBe(5);
    expect(palm.inTime).toBe(4);
    expect(palm.spareMedian).toBe(35); // left: 65, 45, 25, 15
    expect(palm.spareMin).toBe(15);
    expect(palm.usedP80).toBe(150); // nearest rank of 100, 120, 140, 150
  });

  it('reports no time figures when nobody finished in time', () => {
    const [r] = summarise([run({ usedSec: 165, inTime: false })], ['palm']);
    expect(r).toMatchObject({ runs: 1, inTime: 0, spareMedian: null, spareMin: null, usedP80: null });
  });

  it('exports every run as CSV', () => {
    const csv = toCsv([run({}), run({ timed: false, usedSec: 12.345 })]);
    expect(csv.split('\n')[0]).toBe('mission,clock_s,used_s,in_time,timed,misses,at');
    expect(csv).toContain('palm,165,12.3,true,false,0,');
  });
});
