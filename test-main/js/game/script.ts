// Who says what in the cinematics, on each cinematic's story clock (see js/game/beats.ts). The 3D world and the
// map view play the same lines, so the story is the same with or without WebGL. Every line is a text key in
// locales/locales.json and, when recorded, a clip assets/VO/en/<key>.m4a (tools/vo/build_vo.mjs).
//
// Source: "Last Light Rescue: full game script" (19 pages) and its implementation notes.

import type { Cue } from './beats';
import type { Seq } from './sequence';

/** Team 1, the divers in the opening story (they are Mission 1's team). */
export const TEAM1 = ['Jatin', 'Karan', 'Tarun', 'Aman', 'Rishi'];

/** The three teams' canopy and label colours (script p. 2): Team 1 orange, Team 2 green, Team 3 purple. */
export const TEAM_COLORS = ['#e8632a', '#2fae62', '#8b5cf6'];

/** Overlay events a story beat raises (drawn by the director over either view, so both views tell it the same). */
export type StoryEvent =
  | { kind: 'teams'; lit: number }          // S02: three groups of five faces, lit one group at a time
  | { kind: 'jump'; n: number }             // S04: the jump count 5 -> 10 -> 15 (separate from the safe count)
  | { kind: 'safe'; n: number }             // S09: "0 / 15 safe" appears for the first time
  | { kind: 'paths'; step: number }         // S07: three coloured paths bend away from Base, then the place names
  | { kind: 'groups'; lit: number }         // S11: Base and the three groups from above, Team 1 lit
  | { kind: 'hold' }                        // a cut-scene waits here for Next (the ending's two beats)
  | { kind: 'clear' };

export interface StoryBeat {
  id: string;
  /** The lines in order; `at` is the earliest screen second the line may start (it also waits for the line before). */
  cues: Cue[];
  /** S04 moves on by itself, one second after its action and lines. */
  auto?: boolean;
  /** The last beat: its button reads "Let's help!". */
  final?: boolean;
  /** Overlay events, each a delay after one of the beat's lines starts. */
  events?: { line: number; delay: number; ev: StoryEvent }[];
}

const N = 'spkNarrator';
/** S04: seconds from a "Team n, jump!" call to that team's first exit, and between exits. */
export const JUMP_EXIT = 0.35;
export const JUMP_GAP = 0.24;
/** The opening story, scenes S01-S11 (script pp. 3-5). Every beat waits for Next except S04. */
export const STORY: StoryBeat[] = [
  { id: 'S01', cues: [{ at: 1.6, key: 'nar1a', speaker: N }, { at: 0, key: 'nar1b', speaker: N }, { at: 0, key: 'nar1c', speaker: N }, { at: 0, key: 'nar1d', speaker: N }] },
  { id: 'S02', cues: [{ at: 1.0, key: 'nar2a', speaker: N }, { at: 0, key: 'nar2b', speaker: N }],
    events: [{ line: 0, delay: 0, ev: { kind: 'teams', lit: 0 } }, { line: 1, delay: 0.1, ev: { kind: 'teams', lit: 1 } }, { line: 1, delay: 0.8, ev: { kind: 'teams', lit: 2 } }, { line: 1, delay: 1.5, ev: { kind: 'teams', lit: 3 } }] },
  { id: 'S03', cues: [{ at: 1.4, key: 'nar3', speaker: N }] },
  { id: 'S04', auto: true, cues: [{ at: 0.6, key: 'pilotJump1', speaker: 'spkPilot' }, { at: 2.7, key: 'pilotJump2', speaker: 'spkPilot' }, { at: 4.8, key: 'pilotJump3', speaker: 'spkPilot' }, { at: 7.6, key: 'story2', speaker: null, who: 'Jatin' }],
    events: [{ line: 0, delay: 0, ev: { kind: 'jump', n: 0 } }, { line: 0, delay: JUMP_EXIT + 4 * JUMP_GAP, ev: { kind: 'jump', n: 5 } }, { line: 1, delay: JUMP_EXIT + 4 * JUMP_GAP, ev: { kind: 'jump', n: 10 } }, { line: 2, delay: JUMP_EXIT + 4 * JUMP_GAP, ev: { kind: 'jump', n: 15 } }] },
  { id: 'S05', cues: [{ at: 1.0, key: 'nar5a', speaker: N }, { at: 0, key: 'nar5b', speaker: N }] },
  { id: 'S06', cues: [{ at: 0.8, key: 'nar6', speaker: N }, { at: 0, key: 'story3', speaker: null, who: 'Karan' }] },
  { id: 'S07', cues: [{ at: 1.2, key: 'nar7', speaker: N }],
    events: [{ line: 0, delay: 0, ev: { kind: 'paths', step: 1 } }, { line: 0, delay: 0.8, ev: { kind: 'paths', step: 2 } }, { line: 0, delay: 1.6, ev: { kind: 'paths', step: 3 } }, { line: 0, delay: 2.6, ev: { kind: 'paths', step: 4 } }] },
  { id: 'S08', cues: [{ at: 0.8, key: 'nar8', speaker: N }] },
  { id: 'S09', cues: [{ at: 0.8, key: 'nar9a', speaker: N }, { at: 0, key: 'nar9b', speaker: N }],
    events: [{ line: 1, delay: 0.2, ev: { kind: 'safe', n: 0 } }] },
  { id: 'S10', cues: [{ at: 1.0, key: 'nar10', speaker: N }, { at: 0, key: 'story7', speaker: 'spkSagar' }] },
  { id: 'S11', final: true, cues: [{ at: 1.2, key: 'nar11a', speaker: N }, { at: 0, key: 'nar11b', speaker: N }, { at: 0, key: 'nar11c', speaker: N }],
    events: [{ line: 0, delay: 0, ev: { kind: 'groups', lit: 0 } }, { line: 1, delay: 0, ev: { kind: 'groups', lit: 1 } }] },
];

/** Screen time of each line in a beat (one at a time, never overlapping) and when the last one has finished. */
export function beatLines(beat: StoryBeat, seconds: (key: string) => number, gap = 0.35): { lines: { t: number; cue: Cue }[]; end: number } {
  let free = 0;
  const lines = beat.cues.map((cue) => {
    const t = Math.max(cue.at, free);
    free = t + seconds(cue.key) + gap;
    return { t, cue };
  });
  return { lines, end: free };
}

/** Schedule a beat's lines and overlay events on q; returns the line times and the end of the last line. */
export function scheduleBeat(q: Seq, beat: StoryBeat, seconds: (key: string) => number, say: (cue: Cue) => void, story?: (ev: StoryEvent) => void): { lines: { t: number; cue: Cue }[]; end: number } {
  const plan = beatLines(beat, seconds);
  for (const l of plan.lines) q.at(l.t, () => say(l.cue));
  for (const e of beat.events ?? []) q.at(plan.lines[e.line].t + e.delay, () => story?.(e.ev));
  q.at(plan.end, () => undefined);
  return plan;
}

/** S11 meet the team: each diver waves a flare and calls "Help!" (their name tag shows), then the map rises. */
export function meetCues(divers: string[], at: (k: number) => number): Cue[] {
  return divers.map((name, k) => ({ at: at(k), key: `help${name}`, speaker: null, who: name }));
}

/** The clue Sagar gives on the map (one per mission, from teaching.json). */
export const CLUE_SPEAKER = 'spkSagar';

/**
 * Between missions (script pp. 10, 13): the Pilot on the radio, then Sagar's reply. A replay from the recap has no
 * radio lines.
 */
export function transitionCues(index: number, replay = false): Cue[] {
  if (replay) return [];
  const two = index === 2;
  return [
    { at: 0.05, key: two ? 'radio2' : 'radio1', speaker: 'spkPilot' },
    { at: 2.05, key: two ? 'radioSagar2' : 'radioSagar1', speaker: 'spkSagar' },
  ];
}

/** The ending: all 15 cheer around Sagar, Sagar, then the Pilot as the sun sets. */
export const FINALE_CUES: Cue[] = [
  { at: 0.3, key: 'hooray', speaker: 'spkAll' },
  { at: 1.2, key: 'weDidIt', speaker: 'spkSagar' },
  { at: 2.4, key: 'allHome', speaker: 'spkPilot' },
];

/** Before a shot to a diver: "Let's rescue [name] now!" */
export function rescueNowKey(name: string): string {
  return `rescueNow${name}`;
}

/** After a rescue: "Yay! I have rescued [name]!" */
export function rescuedKey(name: string): string {
  return `rescued${name}`;
}

/** Sagar's line when a shot fails: the rope ran out (short or empty reel) or it sags (too long). */
export function failKey(kind: 'short' | 'slack' | 'empty' | string): string {
  return kind === 'slack' ? 'tooLong' : 'noRope';
}
