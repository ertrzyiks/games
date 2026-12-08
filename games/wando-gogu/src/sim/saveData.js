// Small encoders shared by everything that writes a saved match
// (sim/matchSave.js, the special kits' toSave/restoreSave).
//
// Times are match-clock timestamps (World.time). JSON has no -Infinity,
// the "never happened" value many timers start at, so it's saved as null.
export const saveTime = (t) => (t === -Infinity ? null : t)
export const loadTime = (t) => (t == null ? -Infinity : t)
