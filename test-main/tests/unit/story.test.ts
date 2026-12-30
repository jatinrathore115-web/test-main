// The opening story follows the game script's seven shots, using the real recording lengths.
import { describe, expect, it } from 'vitest';
import timings from '../../tools/vo/timings.en.json';
import cast from '../../tools/vo/cast.json';
import locales from '../../locales/locales.json';
import { Timeline } from '../../js/game/beats';
import { FINALE_CUES, FLARE_AT, INTRO_CUES, INTRO_SHOTS, INTRO_TAIL, TEAM1, failKey, rescueNowKey, rescuedKey, transitionCues } from '../../js/game/script';
import { LINE_GAP } from '../../js/ui/captions';

const secs = (key: string): number => (timings as Record<string, { seconds: number }>)[key]?.seconds ?? 0;
const en = (locales as { en: Record<string, string> }).en;
const lines = (cast as { lines: Record<string, unknown> }).lines;

describe('opening story (script p. 2)', () => {
  const tl = new Timeline(INTRO_SHOTS, INTRO_CUES, secs, INTRO_TAIL);

  it('the seven shots speak the script\'s words in order', () => {
    const words = tl.lines.map((l) => en[l.cue.key]);
    expect(words).toEqual([
      'Lighthouse island ahead. Team 1, jump!',
      'Wohoo! See you at the lighthouse!',
      'The wind is too strong!',
      'Lighthouse, they are off course!',
      'Help!', 'Help!', 'Help!', 'Help!', 'Help!',
      'They are all on different islands.',
      "I'll reach every one of them and bring them back to Base.",
    ]);
    expect(tl.lines.map((l) => l.cue.speaker ?? l.cue.who)).toEqual(['spkPilot', 'Jatin', 'Karan', 'spkPilot', ...TEAM1, 'spkSagar', 'spkSagar']);
  });

  it('every story line is recorded', () => {
    for (const c of INTRO_CUES) {
      expect(lines[c.key], c.key).toBeTruthy();
      expect(secs(c.key), c.key).toBeGreaterThan(0.2);
    }
  });

  it('each "Help!" plays inside its own flare shot', () => {
    TEAM1.forEach((name, k) => {
      const l = tl.lines.find((x) => x.cue.key === `help${name}`)!;
      expect(l.t).toBeGreaterThanOrEqual(tl.real(FLARE_AT[k]) - 1e-6);
      expect(l.t + secs(l.cue.key)).toBeLessThanOrEqual(tl.real(FLARE_AT[k + 1] ?? 12.8) + 1e-6);
    });
  });

  it('lines never overlap', () => {
    for (let i = 1; i < tl.lines.length; i++) {
      const prev = tl.lines[i - 1];
      expect(tl.lines[i].t).toBeGreaterThanOrEqual(prev.t + secs(prev.cue.key) + LINE_GAP - 1e-6);
    }
  });
});

describe('lines used in every mission (script pp. 3-8)', () => {
  const all = [['Jatin', 'Karan', 'Tarun', 'Aman', 'Rishi'], ['Nia', 'Leo', 'Zia', 'Ash', 'Mia'], ['Rio', 'Ira', 'Max', 'Ana', 'Tej']].flat();

  it('before and after each rescue, by name', () => {
    for (const n of all) {
      expect(en[rescueNowKey(n)]).toBe(`Let's rescue ${n} now!`);
      expect(en[rescuedKey(n)]).toBe(`Yay! I have rescued ${n}!`);
      expect(en[`help${n}`]).toBe('Help!');
    }
    expect(en.emptyPost).toBe("No one is here. I'll fix the rope and turn.");
    expect(en.backToBase).toBe("Everyone is with me. Now let's go back to Base!");
    expect(en.tapFire).toBe('Tap FIRE!');
  });

  it('a fall never says "wrong"', () => {
    expect(en[failKey('short')]).toBe("Oh no! There's no rope left!");
    expect(en[failKey('empty')]).toBe("Oh no! There's no rope left!");
    expect(en[failKey('slack')]).toBe('Oh no! The rope is too long. It sags!');
    expect(en.phew).toBe("Phew! Thank you! Let's fix that rope.");
    for (const v of Object.values(en)) expect(v.toLowerCase()).not.toMatch(/\bwrong\b/);
  });

  it('the radio between missions and the ending', () => {
    expect(en[transitionCues(1)[0].key]).toBe('Palm Ridge is clear! The wind also caught Team 2 near Kite Point.');
    expect(en[transitionCues(2)[0].key]).toBe('Great work, Sagar! Team 3 is the last one. They are at Twin Steps, and the sun is setting.');
    expect(transitionCues(1, true)).toEqual([]);
    expect(FINALE_CUES.map((c) => en[c.key])).toEqual(['Hooray!', 'We did it! Everyone is safe.', 'All 15 home before dark. Thank you, Lighthouse!']);
  });

  it('no timer, units or "Last rope:" label remains', () => {
    for (const [k, v] of Object.entries(en)) {
      expect(v, k).not.toMatch(/\bunits?\b/i);
      expect(v, k).not.toMatch(/last rope:/i); // the old HUD label; the script hint "the last rope back to Base" stays
      expect(v, k).not.toMatch(/\btimer\b|\btide\b/i);
    }
  });
});
