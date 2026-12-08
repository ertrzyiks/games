// The one source of randomness for anything that affects gameplay
// (spawn points, tree picks, bot aim error, the Chance block...). Seeded,
// so a headless match can be replayed exactly: call seedRandom(n) before a
// run and the same seed gives the same match. The live game seeds itself
// from Math.random once at load, so play still varies between page loads.
//
// Purely cosmetic randomness (model detail, particles) keeps using
// Math.random so it never shifts the gameplay sequence.

let state = 0

// mulberry32 — tiny, fast, good enough for games.
export function random() {
  state = (state + 0x6d2b79f5) | 0
  let t = state
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export function seedRandom(seed) {
  state = seed | 0
}

// The generator's whole state, for a saved match to carry across a page
// reload so the sequence carries on where it left off.
export function getRandomState() {
  return state
}

export function setRandomState(saved) {
  state = saved | 0
}

// A fresh seed for callers that want variety but still want to log or
// reuse the seed they got.
export function randomSeed() {
  return Math.floor(Math.random() * 2 ** 31)
}

seedRandom(randomSeed())
