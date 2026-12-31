// The controller against the game script (Dec 30 2026) and the implementation brief's test tables.
import { describe, expect, it } from 'vitest';
import missions from '../../js/data/missions.json';
import { GameController, legEquation, ropeMasked, safeTotal, skipAhead, type GameState } from '../../js/game/controller';
import { GameClock } from '../../js/game/clock';
import { buildRoute, type MissionData } from '../../js/game/route';
import { memoryStore, parseSave, SAVE_VERSION } from '../../js/game/save';
import { recordBest, starsFor, totalStars } from '../../js/game/scoring';
import { teachingFor } from '../../js/game/teaching';

const routes = (missions as unknown as MissionData[]).map(buildRoute);
const teaching = routes.map((r) => teachingFor(r.id));

class FakeTime {
  t = 0;
  now = () => this.t;
  advance(sec: number) { this.t += sec * 1000; }
}

function make(store = memoryStore(), time = new FakeTime()) {
  const c = new GameController({ routes, teaching, store, now: time.now });
  return { c, time, store };
}

/** Drive the controller like the views do: complete every cinematic and How to play at once. */
function finishSequences(c: GameController) {
  for (let guard = 0; guard < 50; guard++) {
    const s = c.state;
    if (s.phase === 'intro') c.dispatch({ type: 'INTRO_DONE', token: s.token });
    else if (s.phase === 'howto') c.dispatch({ type: 'HOWTO_DONE' });
    else if (s.phase === 'brief') c.dispatch({ type: 'BRIEF_DONE', token: s.token });
    else if (s.phase === 'transition') c.dispatch({ type: 'TRANSITION_DONE', token: s.token });
    else break;
  }
  if (c.state.phase === 'plan' || c.state.phase === 'target') c.settled();
}

function start(c: GameController) {
  c.dispatch({ type: 'BOOTED' });
  c.dispatch({ type: 'START' });
  finishSequences(c);
}

function enter(c: GameController, n: number) {
  for (const d of String(n)) c.dispatch({ type: 'KEY', digit: Number(d) });
  c.dispatch({ type: 'LOAD' });
  c.settled();
}

/** Fire one side and complete the flight and slide (or the failed flight). Returns the phase reached. */
function leg(c: GameController): GameState['phase'] {
  c.settled();
  c.dispatch({ type: 'FIRE' });
  const s = c.state;
  if (s.phase !== 'flight') return s.phase;
  if (s.shot!.outcome === 'ok') {
    c.dispatch({ type: 'LATCH', token: c.state.token });
    c.dispatch({ type: 'SLIDE_DONE', token: c.state.token });
  } else {
    c.dispatch({ type: 'FLIGHT_FAILED', token: c.state.token });
  }
  c.settled();
  return c.state.phase;
}

/** Load `n` and fire side after side until something other than the next aim happens. Balances after each side. */
function play(c: GameController, n: number): { phase: GameState['phase']; balances: number[]; failedEdge: number | null } {
  enter(c, n);
  const balances: number[] = [];
  let failedEdge: number | null = null;
  for (let guard = 0; guard < 20; guard++) {
    const before = c.state.edgeIndex;
    const ph = leg(c);
    if (ph === 'shotFail') { failedEdge = before + 1; break; }
    balances.push(c.state.remaining);
    if (ph !== 'target') break;
  }
  return { phase: c.state.phase, balances, failedEdge };
}

/** After a fall: the boat (FAIL_DONE), then Try Again back to the question. */
function retry(c: GameController) {
  c.dispatch({ type: 'FAIL_DONE', token: c.state.token });
  expect(c.state.phase).toBe('retry');
  c.dispatch({ type: 'RETRY' });
  c.settled();
}

function next(c: GameController) {
  c.dispatch({ type: c.state.missionIndex === 2 ? 'FINISH' : 'NEXT' });
  finishSequences(c);
}

describe('the opening and How to play', () => {
  it('START plays the story, then How to play, then meet the team, then the question', () => {
    const { c } = make();
    c.dispatch({ type: 'BOOTED' });
    expect(c.state.phase).toBe('title');
    c.dispatch({ type: 'START' });
    expect(c.state.phase).toBe('intro');
    c.dispatch({ type: 'INTRO_DONE', token: c.state.token });
    expect(c.state.phase).toBe('howto');
    c.dispatch({ type: 'HOWTO_DONE' });
    expect(c.state.phase).toBe('brief');
    c.dispatch({ type: 'BRIEF_DONE', token: c.state.token });
    expect(c.state.phase).toBe('plan');
    expect(c.state.entered).toBe('');
  });

  it('the first START opens the story; once seen, START goes to How to play and Watch story replays it (script p. 2)', () => {
    const store = memoryStore();
    const a = make(store).c;
    a.dispatch({ type: 'BOOTED' });
    a.dispatch({ type: 'START' });
    expect(a.state.phase).toBe('intro');
    a.dispatch({ type: 'INTRO_DONE', token: a.state.token });
    expect(a.state.phase).toBe('howto');
    a.dispatch({ type: 'HOME' });
    a.dispatch({ type: 'START' });
    expect(a.state.phase).toBe('howto');
    a.dispatch({ type: 'HOME' });
    a.dispatch({ type: 'WATCH_STORY' });
    expect(a.state.phase).toBe('intro');
    const b = make(store).c;
    b.dispatch({ type: 'BOOTED' });
    b.dispatch({ type: 'START' });
    expect(b.state.phase).toBe('howto');
  });

  it('Play Again goes through How to play (it may leave out the long opening) and resets 2x and the run stars', () => {
    const { c } = make();
    start(c);
    for (const n of [54, 64, 76]) { expect(play(c, n).phase).toBe('success'); next(c); }
    c.dispatch({ type: 'FINALE_DONE', token: c.state.token });
    expect(c.state.phase).toBe('recap');
    expect(c.state.speedUnlocked).toBe(true);
    c.dispatch({ type: 'PLAY_AGAIN' });
    expect(c.state.phase).toBe('howto');
    expect(c.state.speedUnlocked).toBe(false);
    expect(c.state.speed).toBe(1);
    expect(c.state.runStars).toEqual({});
  });

  it('a stale cinematic callback is ignored', () => {
    const { c } = make();
    c.dispatch({ type: 'BOOTED' });
    c.dispatch({ type: 'START' });
    const stale = c.state.token - 1;
    expect(c.dispatch({ type: 'INTRO_DONE', token: stale })).toBe(false);
    expect(c.state.phase).toBe('intro');
  });
});

describe('the question and keypad', () => {
  it('accepts any whole number 0..999 (0 included); a blank box cannot load', () => {
    const { c } = make();
    start(c);
    expect(c.dispatch({ type: 'LOAD' })).toBe(false);
    c.dispatch({ type: 'KEY', digit: 0 });
    expect(c.state.entered).toBe('0');
    c.dispatch({ type: 'KEY', digit: 0 });
    expect(c.state.entered).toBe('0');
    expect(c.dispatch({ type: 'LOAD' })).toBe(true);
    expect(c.state.phase).toBe('target');
    expect(c.state.loaded).toBe(0);
  });

  it('three digits at most; erase and clear', () => {
    const { c } = make();
    start(c);
    for (const d of [9, 9, 9, 9]) c.dispatch({ type: 'KEY', digit: d });
    expect(c.state.entered).toBe('999');
    c.dispatch({ type: 'ERASE' });
    expect(c.state.entered).toBe('99');
    c.dispatch({ type: 'CLEAR' });
    expect(c.state.entered).toBe('');
  });

  it('the keypad waits for the panel to settle', () => {
    const { c } = make();
    c.dispatch({ type: 'BOOTED' });
    c.dispatch({ type: 'START' });
    c.dispatch({ type: 'INTRO_DONE', token: c.state.token });
    c.dispatch({ type: 'HOWTO_DONE' });
    c.dispatch({ type: 'BRIEF_DONE', token: c.state.token });
    expect(c.dispatch({ type: 'KEY', digit: 5 })).toBe(false);
    c.settled();
    expect(c.dispatch({ type: 'KEY', digit: 5 })).toBe(true);
  });
});

describe('rope balances (brief test table)', () => {
  it('Palm Ridge 54: 49, 45, 39, 30, 24, 21, 16, 0', () => {
    const { c } = make();
    start(c);
    const r = play(c, 54);
    expect(r.balances).toEqual([49, 45, 39, 30, 24, 21, 16, 0]);
    expect(r.phase).toBe('success');
    expect(c.state.collectedIds).toEqual(['Jatin', 'Karan', 'Tarun', 'Aman', 'Rishi']);
  });

  it('Kite Point 64: 50, 47, 42, 37, 30, 16, 0', () => {
    const { c } = make();
    start(c);
    play(c, 54); next(c);
    const r = play(c, 64);
    expect(r.balances).toEqual([50, 47, 42, 37, 30, 16, 0]);
    expect(r.phase).toBe('success');
  });

  it('Twin Steps 76: 59, 51, 46, 39, 31, 25, 21, 0', () => {
    const { c } = make();
    start(c);
    play(c, 54); next(c);
    play(c, 64); next(c);
    const r = play(c, 76);
    expect(r.balances).toEqual([59, 51, 46, 39, 31, 25, 21, 0]);
    expect(r.phase).toBe('success');
  });
});

describe('wrong answers fail on the right side (brief edge cases)', () => {
  const cases: [number, number, number, 'short' | 'empty' | 'slack'][] = [
    // mission, typed, failing side, kind
    [0, 4, 1, 'short'],
    [0, 5, 2, 'empty'], // reaches Jatin exactly, then nothing is left
    [0, 38, 8, 'empty'], // the rope is used up exactly at Rishi: nothing left for the way back
    [0, 53, 8, 'short'],
    [0, 55, 8, 'slack'],
    [0, 63, 8, 'slack'],
    [1, 48, 7, 'empty'],
    [1, 70, 7, 'slack'],
    [2, 64, 0, 'short'], // somewhere before Base
    [2, 77, 8, 'slack'],
  ];
  for (const [m, n, edge, kind] of cases) {
    it(`${routes[m].name} ${n}: ${kind} on side ${edge || 'before Base'}`, () => {
      const { c } = make();
      start(c);
      for (let i = 0; i < m; i++) { play(c, [54, 64, 76][i]); next(c); }
      const r = play(c, n);
      expect(r.phase).toBe('shotFail');
      if (edge) expect(r.failedEdge).toBe(edge);
      expect(c.state.failure!.kind).toBe(kind);
      if (n === 5) expect(c.state.collectedIds).toEqual(['Jatin']);
    });
  }

  it('a too-long answer never gets a hint asking for more rope', () => {
    for (const [m, n] of [[0, 55], [0, 63], [1, 70], [2, 77], [0, 100], [1, 999]] as const) {
      const { c } = make();
      start(c);
      for (let i = 0; i < m; i++) { play(c, [54, 64, 76][i]); next(c); }
      play(c, n);
      const d = c.state.failure!.diagnosis;
      expect(['hintTrace', 'hintDotted']).toContain(d.hintKey);
    }
  });
});

describe('the script\'s messages for each typed number', () => {
  const table: [number, number, string][] = [
    [0, 38, 'hintBack'], [0, 49, 'hintPalm49'], [0, 63, 'hintDotted'], [0, 40, 'hintTrace'], [0, 60, 'hintTrace'],
    [1, 48, 'hintBack'], [1, 57, 'hintKite57'], [1, 50, 'hintKite50'], [1, 43, 'hintTwoMissing'], [1, 70, 'hintDotted'], [1, 30, 'hintTrace'], [1, 66, 'hintTrace'],
    [2, 55, 'hintBack'], [2, 71, 'hintTwin71'], [2, 69, 'hintTwin69'], [2, 64, 'hintTwoMissing'], [2, 20, 'hintTrace'], [2, 80, 'hintTrace'],
  ];
  for (const [m, n, key] of table) {
    it(`${routes[m].name} ${n} -> ${key}`, () => {
      const { c } = make();
      start(c);
      for (let i = 0; i < m; i++) { play(c, [54, 64, 76][i]); next(c); }
      play(c, n);
      expect(c.state.failure!.diagnosis.hintKey).toBe(key);
    });
  }
});

describe('retry, help ladder and stars', () => {
  it('fall -> boat -> hint on the map -> Try Again -> the same question, empty box, from the first side', () => {
    const { c } = make();
    start(c);
    play(c, 49);
    expect(c.state.phase).toBe('shotFail');
    c.dispatch({ type: 'FAIL_DONE', token: c.state.token });
    expect(c.state.phase).toBe('retry');
    expect(c.state.failure!.level).toBe(1);
    c.dispatch({ type: 'RETRY' });
    expect(c.state.phase).toBe('plan');
    expect(c.state.entered).toBe('');
    expect(c.state.edgeIndex).toBe(0);
    expect(c.state.collectedIds).toEqual([]);
    expect(c.state.revealedEdges).toEqual([]);
  });

  it('help levels 1, 2, 2 after the first, second and third miss (no worked answers)', () => {
    const { c } = make();
    start(c);
    const levels: number[] = [];
    for (const n of [49, 38, 63]) { play(c, n); levels.push(c.state.failure!.level); retry(c); }
    expect(levels).toEqual([1, 2, 2]);
  });

  it('2x appears after the first rescue, stays through a retry, and is never on before', () => {
    const { c } = make();
    start(c);
    expect(c.dispatch({ type: 'SPEED' })).toBe(false);
    play(c, 49); // Jatin is rescued before the rope runs out on the way back
    expect(c.state.speedUnlocked).toBe(true);
    retry(c);
    expect(c.state.speedUnlocked).toBe(true);
    expect(c.dispatch({ type: 'SPEED' })).toBe(true);
    expect(c.state.speed).toBe(2);
    play(c, 54);
    expect(c.state.speed).toBe(2);
  });

  it('stars: 3 first try, 2 second, 1 third or later', () => {
    expect([0, 1, 2, 3, 7].map(starsFor)).toEqual([3, 2, 1, 1, 1]);
  });

  it('a 4 -> 54, 64, 76 run scores 8 out of 9', () => {
    const { c } = make();
    start(c);
    play(c, 4); retry(c);
    expect(play(c, 54).phase).toBe('success');
    expect(c.state.earned).toBe(2);
    next(c);
    play(c, 64); next(c);
    play(c, 76);
    const total = Object.values(c.state.runStars).reduce((a, b) => a + b, 0);
    expect(total).toBe(8);
  });

  it('Start again from pause: back to the question with an empty box, no extra miss', () => {
    const { c } = make();
    start(c);
    enter(c, 54);
    leg(c);
    c.dispatch({ type: 'PAUSE' });
    c.dispatch({ type: 'RESTART_MISSION' });
    expect(c.state.phase).toBe('plan');
    expect(c.state.misses).toBe(0);
    expect(c.state.entered).toBe('');
  });

  it('a stale latch or a double fire never deducts twice', () => {
    const { c } = make();
    start(c);
    enter(c, 54);
    c.dispatch({ type: 'FIRE' });
    const tok = c.state.token;
    expect(c.dispatch({ type: 'FIRE' })).toBe(false);
    c.dispatch({ type: 'LATCH', token: tok });
    expect(c.dispatch({ type: 'LATCH', token: tok })).toBe(false);
    expect(c.state.remaining).toBe(49);
  });

  it('pause blocks input; there is no timer anywhere', () => {
    const { c, time } = make();
    start(c);
    c.dispatch({ type: 'PAUSE' });
    expect(c.dispatch({ type: 'KEY', digit: 5 })).toBe(false);
    c.dispatch({ type: 'RESUME' });
    time.advance(3600);
    c.tick();
    expect(c.state.phase).toBe('plan');
    const st = c.state as unknown as Record<string, unknown>;
    expect(st.elapsedActive).toBeUndefined();
  });
});

describe('the whole run', () => {
  it('three missions, the ending and What you learnt', () => {
    const { c } = make();
    start(c);
    expect(play(c, 54).phase).toBe('success');
    c.dispatch({ type: 'NEXT' });
    expect(c.state.phase).toBe('transition');
    finishSequences(c);
    expect(c.state.missionIndex).toBe(1);
    expect(play(c, 64).phase).toBe('success');
    c.dispatch({ type: 'NEXT' });
    finishSequences(c);
    expect(c.state.missionIndex).toBe(2);
    expect(play(c, 76).phase).toBe('success');
    expect(c.dispatch({ type: 'NEXT' })).toBe(false);
    c.dispatch({ type: 'FINISH' });
    expect(c.state.phase).toBe('finale');
    c.dispatch({ type: 'FINALE_DONE', token: c.state.token });
    expect(c.state.phase).toBe('recap');
    expect(c.state.runStars).toEqual({ [routes[0].id]: 3, [routes[1].id]: 3, [routes[2].id]: 3 });
    c.dispatch({ type: 'HOME' });
    expect(c.state.phase).toBe('title');
  });
});

describe('clock', () => {
  it('counts only while wanted and unheld (holds only; no countdown)', () => {
    const time = new FakeTime();
    const k = new GameClock(time.now);
    k.hold('paused', true);
    expect(k.isHeld('paused')).toBe(true);
    k.hold('paused', false);
    expect(k.isHeld('paused')).toBe(false);
  });
});

describe('saves', () => {
  it('keeps settings and best results; v3 saves load quietly; junk is reset', () => {
    const store = memoryStore();
    const { c } = make(store);
    start(c);
    play(c, 54);
    const file = JSON.parse(store.text as string);
    expect(file.v).toBe(SAVE_VERSION);
    expect(file.checkpoint).toBeUndefined();
    expect(file.progress.best[routes[0].id].stars).toBe(3);
    const v3 = JSON.stringify({ v: 3, settings: file.settings, progress: { best: {}, storySeen: true } });
    expect(parseSave(v3, routes).corrupt).toBe(false);
    expect(parseSave('{"v":99}', routes).corrupt).toBe(true);
    expect(parseSave('not json', routes).corrupt).toBe(true);
  });

  it('best results only improve', () => {
    let t = recordBest({}, 'palm', 2).table;
    t = recordBest(t, 'palm', 0).table;
    t = recordBest(t, 'palm', 3).table;
    expect(totalStars(t, ['palm'])).toBe(3);
  });
});

describe('full script: masking, safe count and Skip to the last side', () => {
  it('the balance is hidden from the first unknown side on, with masked subtractions (edges 7, 5, 3)', () => {
    const km = 'km';
    expect(legEquation(routes[0], 5, 24, 21, km)).toBe('24 − 3 = 21 km');
    expect(legEquation(routes[0], 6, 21, 16, km)).toBe('21 km − ? km = ? km');
    expect(legEquation(routes[0], 7, 16, 0, km)).toBe('? km − 16 km = ? km');
    expect(legEquation(routes[1], 4, 37, 30, km)).toBe('37 km − ? km = ? km');
    expect(legEquation(routes[1], 5, 30, 16, km)).toBe('? km − ? km = ? km');
    expect(legEquation(routes[2], 2, 51, 46, km)).toBe('51 km − ? km = ? km');
    const { c } = make();
    start(c);
    enter(c, 54);
    // the last visible balance before the mask is 21 km
    for (let i = 0; i < 6; i++) leg(c);
    expect(c.state.remaining).toBe(21);
    expect(ropeMasked(routes[0], c.state)).toBe(false);
    leg(c);
    expect(ropeMasked(routes[0], c.state)).toBe(true);
  });

  it('safe count: 0 -> 5 -> 10 -> 15, never more, a pickup only once', () => {
    const { c } = make();
    start(c);
    expect(safeTotal(c.state)).toBe(0);
    expect(play(c, 54).phase).toBe('success');
    expect(safeTotal(c.state)).toBe(5);
    next(c);
    expect(play(c, 64).phase).toBe('success');
    expect(safeTotal(c.state)).toBe(10);
    next(c);
    expect(play(c, 76).phase).toBe('success');
    expect(safeTotal(c.state)).toBe(15);
  });

  it('Skip to the last side: only on a retry, same rules, stops at an earlier shortage', () => {
    const { c } = make();
    start(c);
    for (const d of '54') c.dispatch({ type: 'KEY', digit: Number(d) });
    expect(c.dispatch({ type: 'LOAD', skipToLast: true })).toBe(false); // not on the first try
    c.dispatch({ type: 'CLEAR' });
    play(c, 49);
    retry(c);
    for (const d of '54') c.dispatch({ type: 'KEY', digit: Number(d) });
    expect(c.dispatch({ type: 'LOAD', skipToLast: true })).toBe(true);
    expect(c.state.phase).toBe('target');
    expect(c.state.edgeIndex).toBe(7);
    expect(c.state.remaining).toBe(16);
    expect(c.state.collectedIds).toEqual(['Jatin', 'Karan', 'Tarun', 'Aman', 'Rishi']);
    expect(c.state.misses).toBe(1);
    expect(skipAhead(routes[0], 10)).toMatchObject({ edgeIndex: 2 });
  });
});
