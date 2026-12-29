// The visual prototype ("next look") switch, shared by every shader that takes part.
//
// The prototype is reviewed in ONE environment before any game-wide rollout: Mission 1, Palm Ridge, during play
// (Map view, aiming, the rope flight and the slide shots). It is opt-in with ?look=proto; without it the game draws
// exactly as before. Shaders read LOOK.uProto (0 or 1) and keep their prototype work inside a uniform branch, so the
// classic look pays nothing for it.

export const LOOK = {
  /** 1 while the prototype look is on screen. */
  uProto: { value: 0 },
  /** Still-water height, for wet sand and wet rock along the waterline. */
  uSea: { value: 0.1 },
};

/** Was the prototype asked for in the URL (?look=proto)? */
export const PROTO_OPT_IN = typeof location !== 'undefined' && /[?&]look=proto\b/.test(location.search);

/** The one environment the prototype is shown in: Mission 1 (index 0), during play. */
export const PROTO_MISSION_INDEX = 0;
