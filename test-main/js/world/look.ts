// The upgraded look ("next look"), shared by every shader that takes part.
//
// It was reviewed as a prototype on Mission 1 and approved for the whole game, so it is the default on the high
// tier: every screen, story beat and mission. ?look=classic turns it off (for side-by-side checks and QA); the low
// tier never uses it. Shaders read LOOK.uProto (0 or 1) and keep this work inside a uniform branch, so the classic
// path pays nothing for it.

export const LOOK = {
  /** 1 while the upgraded look is drawn. */
  uProto: { value: 0 },
  /** Still-water height, for wet sand and wet rock along the waterline. */
  uSea: { value: 0.1 },
};

/** The upgraded look unless the URL asks for the classic one (?look=classic). */
export const LOOK_ON = !(typeof location !== 'undefined' && /[?&]look=classic\b/.test(location.search));
