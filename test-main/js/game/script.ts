// Who says what in the cinematics, on each cinematic's story clock (see js/game/beats.ts). The 3D world and the
// map view play the same lines, so the story is the same with or without WebGL. Every line is a text key in
// locales/locales.json and, when recorded, a clip assets/VO/en/<key>.m4a (tools/vo/build_vo.mjs).
//
// Source: "Last Light Rescue: complete game script" (Dec 30, 2026), pages 2-8.

import type { Cue, Shot } from './beats';

/** Team 1, the divers in the opening story (they are Mission 1's team). */
export const TEAM1 = ['Jatin', 'Karan', 'Tarun', 'Aman', 'Rishi'];

/** Story time where each of the five quick flare shots starts (shot 5: "Help!" from each diver, with a name tag). */
export const FLARE_AT = [11.4, 11.68, 11.96, 12.24, 12.52];

/**
 * The opening story: seven shots, one line each (shot 5 is five quick "Help!"s).
 *   1 the plane over the sea, the lighthouse island below   (Pilot)
 *   2 five skydivers jump, canopies open                     (Jatin)
 *   3 clouds darken, a gust pushes the canopies apart        (Karan)
 *   4 top view: each lands on a different island             (Pilot)
 *   5 each waves a flare, with a name tag                    (each: "Help!")
 *   6 Sagar sees the flares from the lighthouse              (Sagar)
 *   7 Sagar picks up the rope launcher                       (Sagar)
 */
export const INTRO_CUES: Cue[] = [
  { at: 0.3, key: 'story1', speaker: 'spkPilot' },
  { at: 5.0, key: 'story2', speaker: null, who: 'Jatin' },
  { at: 8.0, key: 'story3', speaker: null, who: 'Karan' },
  { at: 9.7, key: 'story4', speaker: 'spkPilot' },
  ...TEAM1.map((name, k) => ({ at: FLARE_AT[k] + 0.02, key: `help${name}`, speaker: null, who: name })),
  { at: 12.85, key: 'story6', speaker: 'spkSagar' },
  { at: 14.05, key: 'story7', speaker: 'spkSagar' },
];

/** The 3D film's shots on the story clock. A shot with min 0 is passed over inside a cut. */
export const INTRO_SHOTS: Shot[] = [
  { to: 3.2, min: 3.0 },   // 1 flyover (blending in from the home screen); the pilot's line
  { to: 3.4, min: 0 },     //   (the cabin line-up: passed over)
  { to: 4.9, min: 1.3 },   // 2 door open, the first diver goes
  { to: 6.6, min: 1.8 },   //   the others exit; Jatin's line
  { to: 7.9, min: 1.0 },   //   chase on the lead diver, canopies open
  { to: 9.6, min: 3.0 },   // 3 clouds darken, the gust pushes the canopies apart; Karan's line
  { to: 11.4, min: 2.6 },  // 4 top view: each lands on a different island; the pilot's line
  { to: 11.68, min: 1.0 }, // 5 five quick flare shots, "Help!" with a name tag
  { to: 11.96, min: 1.0 },
  { to: 12.24, min: 1.0 },
  { to: 12.52, min: 1.0 },
  { to: 12.8, min: 1.0 },
  { to: 14.0, min: 2.6 },  // 6 Sagar at the lighthouse sees the flares
  { to: 15.5, min: 3.4 },  // 7 Sagar picks up the rope launcher
  { to: 17.0, min: 1.6 },  //   rise to the top view (How to play follows)
];
export const INTRO_TAIL = 0.2;
/** Story times of the cuts (a quick dip to black between shots). */
export const INTRO_CUTS = [3.2, 4.9, 7.9, 9.6, 11.4, 11.68, 11.96, 12.24, 12.52, 12.8, 14.0];

/** S11 meet the team: each diver waves a flare and calls "Help!" (their name tag shows), then the map rises. */
export function meetCues(divers: string[], at: (k: number) => number): Cue[] {
  return divers.map((name, k) => ({ at: at(k), key: `help${name}`, speaker: null, who: name }));
}

/** The clue Sagar gives on the map (one per mission, from teaching.json). */
export const CLUE_SPEAKER = 'spkSagar';

/** Between missions the Pilot speaks on the radio. A replay from the recap has no radio line. */
export function transitionCues(index: number, replay = false): Cue[] {
  return replay ? [] : [{ at: 0.05, key: index === 2 ? 'radio2' : 'radio1', speaker: 'spkPilot' }];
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
