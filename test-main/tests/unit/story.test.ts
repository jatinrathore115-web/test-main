// The opening story follows the script's eleven beats (S01-S11); the shared lines use the real recording lengths.
import { describe, expect, it } from 'vitest';
import timings from '../../tools/vo/timings.en.json';
import locales from '../../locales/locales.json';
import { FINALE_CUES, STORY, beatLines, failKey, rescueNowKey, rescuedKey, transitionCues } from '../../js/game/script';
import { LINE_GAP } from '../../js/ui/captions';

const secs = (key: string): number => (timings as Record<string, { seconds: number }>)[key]?.seconds ?? 0;
const en = (locales as { en: Record<string, string> }).en;

describe('opening story (script pp. 3-5): eleven beats', () => {
  const words = STORY.map((b) => b.cues.map((c) => en[c.key]));

  it('S01-S11 speak the script\'s words in order, by the right speaker', () => {
    expect(STORY.map((b) => b.id)).toEqual(['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11']);
    expect(words).toEqual([
      ['This is Sagar.', 'He works at the lighthouse.', 'This island is Base.', 'It is safe here.'],
      ['Fifteen friends are flying to meet Sagar.', 'They are in three teams.'],
      ['They will all jump and land here, on Lighthouse Island.'],
      ['Team 1, jump!', 'Team 2, jump!', 'Team 3, jump!', 'Wohoo! See you at the lighthouse!'],
      ['Their parachutes open.', 'They are floating down to the safe island.'],
      ['Oh no! A strong gust of wind!', 'The wind is too strong!'],
      ['The wind blows all three teams away from the safe island.'],
      ['Every friend lands on a different island.'],
      ['These islands are not safe.', 'There is deep water all around, and they cannot get back.'],
      ['Sagar can slide from island to island on a rope.', "I'll reach every one of them and bring them back to Base."],
      ['He can save one team at a time.', "Let's find Team 1 first.", 'Can you help Sagar?'],
    ]);
    const who = STORY.map((b) => b.cues.map((c) => c.speaker ?? c.who));
    expect(who[3]).toEqual(['spkPilot', 'spkPilot', 'spkPilot', 'Jatin']);
    expect(who[5]).toEqual(['spkNarrator', 'Karan']);
    expect(who[9]).toEqual(['spkNarrator', 'spkSagar']);
  });

  it('only S04 moves on by itself; S11 is the last ("Let\'s help!")', () => {
    expect(STORY.filter((b) => b.auto).map((b) => b.id)).toEqual(['S04']);
    expect(STORY.filter((b) => b.final).map((b) => b.id)).toEqual(['S11']);
    expect(en.btnLetsHelp).toBe("Let's help!");
  });

  it('the jump count goes 5, 10, 15 with the three calls; the safe count first shows 0 in S09', () => {
    const jumps = STORY[3].events!.filter((e) => e.ev.kind === 'jump').map((e) => (e.ev as { n: number }).n);
    expect(jumps).toEqual([0, 5, 10, 15]);
    const safe = STORY.flatMap((b) => (b.events ?? []).filter((e) => e.ev.kind === 'safe').map(() => b.id));
    expect(safe).toEqual(['S09']);
  });

  it('lines in a beat never overlap, even with no recording (reading-time fallback)', () => {
    for (const b of STORY) {
      for (const seconds of [secs, (k: string) => Math.max(1, en[k].split(' ').length * 0.4)]) {
        const plan = beatLines(b, seconds);
        for (let i = 1; i < plan.lines.length; i++) {
          const prev = plan.lines[i - 1];
          expect(plan.lines[i].t).toBeGreaterThanOrEqual(prev.t + seconds(prev.cue.key) + LINE_GAP - 1e-6);
        }
      }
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
    expect(en.emptyNext).toBe('Next stop: the empty island.');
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
    expect(en[transitionCues(1)[1].key]).toBe("Hold on, Team 2! I'm coming.");
    expect(en[transitionCues(2)[1].key]).toBe("One more team. Let's bring everyone home before dark!");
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
