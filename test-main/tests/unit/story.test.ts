// The opening story follows the feedback's beat sheet, using the real recording lengths.
import { describe, expect, it } from 'vitest';
import timings from '../../tools/vo/timings.en.json';
import cast from '../../tools/vo/cast.json';
import { Timeline } from '../../js/game/beats';
import { INTRO_CUES, INTRO_SHOTS, INTRO_TAIL, cardVoiceKey } from '../../js/game/script';
import { LINE_GAP } from '../../js/ui/captions';

const secs = (key: string): number => (timings as Record<string, { seconds: number }>)[key]?.seconds ?? 0;

describe('opening story', () => {
  const tl = new Timeline(INTRO_SHOTS, INTRO_CUES, secs, INTRO_TAIL);
  // [start, end] of each beat in seconds, from the feedback document
  const beats: [number, number][] = [[0, 4], [4, 8], [8, 12], [12, 17], [17, 20]];

  it('every story line is recorded', () => {
    for (const c of INTRO_CUES) expect(secs(c.key), c.key).toBeGreaterThan(0.5);
  });

  it('each line is spoken inside its own beat, and the beats end on time', () => {
    const lines = tl.lines.map((l) => ({ key: l.cue.key, start: l.t, end: l.t + secs(l.cue.key) }));
    expect(lines.map((l) => l.key)).toEqual(['voStory1', 'voStory2', 'voStory3', 'voStory4', 'voStory5']);
    lines.forEach((l, i) => {
      const [a, b] = beats[i];
      expect(l.start, `${l.key} start`).toBeGreaterThanOrEqual(a);
      expect(l.end, `${l.key} end`).toBeLessThanOrEqual(b + 1e-6);
    });
    // beat boundaries: the jump (ends at the top view), the landing (ends at the lamp), the lamp, the slide
    expect(tl.real(7.9)).toBeCloseTo(4, 1);
    expect(tl.real(12.8)).toBeCloseTo(8, 1);
    expect(tl.real(15.5)).toBeCloseTo(12, 1);
    expect(tl.real(19.0)).toBeCloseTo(17, 1);
    expect(tl.duration).toBeGreaterThan(19.5);
    expect(tl.duration).toBeLessThanOrEqual(20.5);
  });

  it('lines never overlap', () => {
    for (let i = 1; i < tl.lines.length; i++) {
      const prev = tl.lines[i - 1];
      expect(tl.lines[i].t).toBeGreaterThanOrEqual(prev.t + secs(prev.cue.key) + LINE_GAP - 1e-6);
    }
  });

  it('the mission cards and practice instructions are recorded', () => {
    const lines = (cast as { lines: Record<string, unknown> }).lines;
    const want = [cardVoiceKey('palm'), cardVoiceKey('kite'), cardVoiceKey('twin'), 'practiceTap', 'practiceHow', 'practiceLoadNow', 'practiceFireNow',
      'practiceReady', 'practiceRelayNote', 'practiceNotThere', 'practiceMissed', 'practiceShort', 'practiceLong', 'hintRelay'];
    for (const k of want) {
      expect(lines[k], k).toBeTruthy();
      expect(secs(k), k).toBeGreaterThan(0.5);
    }
    // a card's line fits the card's 3.6 to 4.5 s on screen
    for (const t of ['palm', 'kite', 'twin'] as const) expect(secs(cardVoiceKey(t))).toBeLessThan(4.1);
  });
});
