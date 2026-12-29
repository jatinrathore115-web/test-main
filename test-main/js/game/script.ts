// Who says what in the cinematics, on each cinematic's story clock (see js/game/beats.ts). The 3D world and the
// map view play the same lines, so the story is the same with or without WebGL. Every line is a text key in
// locales/locales.json and, when recorded, a clip assets/VO/en/<key>.m4a (tools/vo/build_vo.mjs).

import type { Cue, Shot } from './beats';

/**
 * The opening story, about 20 seconds in five beats, one short line each: the jump, the tide, the hero, the job,
 * the goal. No maths and no controls here (those belong in practice).
 */
export const INTRO_CUES: Cue[] = [
  { at: 0.3, key: 'voStory1', speaker: 'spkPilot' },
  { at: 11.45, key: 'voStory2', speaker: 'spkDiver' },
  { at: 12.95, key: 'voStory3', speaker: 'spkBase' },
  { at: 15.6, key: 'voStory4', speaker: 'spkBase' },
  { at: 19.1, key: 'voStory5', speaker: 'spkBase' },
];

/**
 * The 3D film's shots on the story clock. Screen time follows the feedback's beat sheet: 0-4 s, 4-8 s, 8-12 s,
 * 12-17 s, 17-20 s. A shot with min 0 is passed over inside a cut (its moves settle at once), which keeps the jump
 * to four seconds.
 */
export const INTRO_SHOTS: Shot[] = [
  { to: 3.2, min: 2.8 },   // 1 flyover (blending in from the home screen); the pilot's line
  { to: 3.4, min: 0 },     //   (the cabin line-up: passed over)
  { to: 4.9, min: 1.2 },   //   door open, the first diver goes
  { to: 6.6, min: 0 },     //   (the others exit: passed over)
  { to: 7.9, min: 0 },     //   (chase on the lead diver: passed over)
  { to: 9.6, min: 1.0 },   // 2 top view: five canopies over the islands
  { to: 11.4, min: 1.0 },  //   one landing on the beach
  { to: 12.8, min: 2.0 },  //   pull out: one waves, the water rises; the diver's line
  { to: 15.5, min: 4.0 },  // 3 the lamp comes on, the rescuer steps forward
  { to: 19.0, min: 5.0 },  // 4 fire, latch, slide to the first island
  { to: 21.5, min: 3.0 },  // 5 rise over the atoll: the islands become the chart
];
export const INTRO_TAIL = 0.2;

/** The mission card speaks its own words on the card itself (no caption box), so it has no cues. */
export const BRIEF_CUES: Cue[] = [];

/** The card line for each mission ("last" stays true on the last one). */
export function cardLineKey(index: number, count: number): string {
  if (index === 0) return 'cardLineFirst';
  return index === count - 1 ? 'cardLineLast' : 'cardLineMore';
}

/** What the card says aloud: the island's name, then its line ("Palm Ridge. Five divers are waiting!"). */
export function cardVoiceKey(theme: 'palm' | 'kite' | 'twin'): string {
  return `cardVo${theme[0].toUpperCase()}${theme.slice(1)}`;
}

/**
 * S17 / S18: the next mission is announced over the flight. A replay from the recap skips the "X is clear, next drop"
 * line (nothing was just cleared).
 */
export function transitionCues(index: number, replay = false): Cue[] {
  // No lesson line between missions: a hint before the question gives the thinking away (feedback, Island survey).
  return replay ? [] : [{ at: 0.05, key: index === 2 ? 'voNextTwin' : 'voNextKite', speaker: 'spkPilot' }];
}

/** S19: the beacons light up. */
export const FINALE_CUES: Cue[] = [
  { at: 1.0, key: 'finaleLine', speaker: 'spkBase' },
  { at: 2.6, key: 'voFinaleThanks', speaker: 'spkLead' },
];

/** What a diver says on clipping in (one recorded line per diver). */
export function joinKey(name: string): string {
  return `join${name}`;
}

/** The line for a failed shot. */
export function failKey(kind: 'short' | 'slack' | 'empty' | string): string {
  return kind === 'short' ? 'voShort' : kind === 'slack' ? 'voSlack' : 'voEmpty';
}
