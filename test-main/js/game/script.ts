// Who says what in the cinematics, on each cinematic's story clock (see js/game/beats.ts). The 3D world and the
// map view play the same lines, so the story is the same with or without WebGL. Every line is a text key in
// locales/locales.json and, when recorded, a clip assets/VO/en/<key>.m4a (tools/vo/build_vo.mjs).

import type { Cue } from './beats';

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

/** The mission card speaks its own words on the card itself (no caption box), so it has no cues. */
export const BRIEF_CUES: Cue[] = [];

/** The card line for each mission ("last" stays true on the last one). */
export function cardLineKey(index: number, count: number): string {
  if (index === 0) return 'cardLineFirst';
  return index === count - 1 ? 'cardLineLast' : 'cardLineMore';
}

/**
 * S17 / S18: the next mission is announced over the flight. A replay from the recap skips the "X is clear, next drop"
 * line (nothing was just cleared).
 */
export function transitionCues(index: number, _lessonKey: string | null, replay = false): Cue[] {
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
