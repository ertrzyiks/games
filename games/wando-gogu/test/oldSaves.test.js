import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { World } from "../src/World.js";
import { Hero } from "../src/entities/Hero.js";
import { KIT_IDS } from "../src/specials/index.js";
import {
  HERO_ROLES,
  TEAM,
  SPECIAL_SLOTS,
  ABILITY_MAX_TIER,
} from "../src/config.js";
import { seedRandom } from "../src/rng.js";
import {
  SAVE_SCHEMA_VERSION,
  packSave,
  unpackSave,
  validateSave,
} from "../src/sim/saveSchema.js";
import { defaultAssignments, pilotTick } from "./helpers.js";

// Saves written by earlier versions of the game, kept in
// test/fixtures/saves/ for good. Every one of them must still migrate,
// pass the checks, restore and play on with today's code — that's what a
// player's sessionStorage will hand the game after an update.
//
// Each version gets its saves when it's introduced:
//   UPDATE_SAVE_FIXTURES=1 node --test test/oldSaves.test.js
// That only adds files for the current version that aren't there yet; it
// never rewrites an older version's saves, which must stay exactly as
// that version wrote them.

const SAVES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/saves",
);

const newWorld = () =>
  new World(new THREE.Scene(), { trees: defaultAssignments() });

function play(world, ticks) {
  for (let i = 0; i < ticks; i++) world.time = pilotTick(world, world.time);
  return world;
}

// A match on `familyId`'s ship, every special at full tier, saved at the
// moment (of ~60 s of play) when its kit had the most going on — so the
// fixture holds that kit's shields, dives, bombs... in use.
function busiestSave(familyId, seed) {
  seedRandom(seed);
  const world = newWorld();
  world.buildMap();
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 40, {
    isPlayer: true,
  });
  world.spawnHeroes({ player });
  player.applyShipArchetype(familyId);
  for (const slot of SPECIAL_SLOTS)
    player.loadout.abilityTiers[slot] = ABILITY_MAX_TIER;
  let best = null;
  let bestSize = -1;
  for (let i = 0; i < 120; i++) {
    play(world, 10);
    const save = packSave(world.toSave());
    const kit = save.match.units.find((u) => u.isPlayer).kit;
    // Most kit parts in use first (a shield up, bombs falling...), then
    // the most of them; alive breaks ties.
    const inUse = Object.values(kit.state ?? {}).filter(
      (v) => v != null && v !== false && !(Array.isArray(v) && !v.length),
    ).length;
    const size =
      inUse * 1e6 + JSON.stringify(kit).length * 2 + (player.alive ? 1 : 0);
    if (size > bestSize) {
      bestSize = size;
      best = save;
    }
  }
  return best;
}

// The player's ship dead mid-countdown, with shots in the air.
function deadPlayerSave(seed) {
  seedRandom(seed);
  const world = newWorld();
  world.buildMap();
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 40, {
    isPlayer: true,
  });
  world.spawnHeroes({ player });
  player.applyShipArchetype("armor");
  play(world, 200);
  player.takeDamage(player.hp + player.shield + 1e6, null, world.time);
  play(world, 30);
  assert.equal(player.alive, false);
  return packSave(world.toSave());
}

function savesForThisVersion() {
  const saves = {};
  KIT_IDS.filter((id) => id !== "standard").forEach(
    (id, i) => (saves[`${id}`] = busiestSave(id, 100 + i)),
  );
  saves["player-dead"] = deadPlayerSave(7);
  return saves;
}

function readFixtures() {
  if (!fs.existsSync(SAVES_DIR)) return [];
  return fs
    .readdirSync(SAVES_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((file) => ({
      file,
      doc: JSON.parse(fs.readFileSync(path.join(SAVES_DIR, file), "utf-8")),
    }));
}

if (process.env.UPDATE_SAVE_FIXTURES) {
  fs.mkdirSync(SAVES_DIR, { recursive: true });
  for (const [name, doc] of Object.entries(savesForThisVersion())) {
    const file = path.join(SAVES_DIR, `v${SAVE_SCHEMA_VERSION}-${name}.json`);
    if (!fs.existsSync(file))
      fs.writeFileSync(file, JSON.stringify(doc) + "\n");
  }
}

const fixtures = readFixtures();

test(`the current save version (${SAVE_SCHEMA_VERSION}) has saves kept for later versions to load`, () => {
  const current = fixtures.filter(
    ({ doc }) => doc.schemaVersion === SAVE_SCHEMA_VERSION,
  );
  assert.ok(
    current.length > 0,
    `no test/fixtures/saves/v${SAVE_SCHEMA_VERSION}-*.json — run: UPDATE_SAVE_FIXTURES=1 node --test test/oldSaves.test.js`,
  );
  for (const { file, doc } of fixtures) {
    assert.ok(
      file.startsWith(`v${doc.schemaVersion}-`),
      `${file} holds a version ${doc.schemaVersion} save`,
    );
  }
});

for (const { file, doc } of fixtures) {
  test(`${file} still loads, restores and plays on`, () => {
    const match = unpackSave(doc); // migrated to today's version and checked
    assert.deepEqual(
      doc,
      JSON.parse(fs.readFileSync(path.join(SAVES_DIR, file), "utf-8")),
      "loading leaves the save as it was",
    );

    const world = newWorld().restoreSave(match);
    assert.ok(world.player, "has the player");
    assert.equal(world.time, match.time);
    assert.equal(
      world.allAlive().length,
      match.units.filter((u) => u.alive).length,
    );

    // A minute of play from there, then it saves again as a valid save of
    // today's version, which restores again.
    play(world, 1200);
    const again = world.toSave();
    assert.deepEqual(validateSave(again), []);
    assert.doesNotThrow(() =>
      newWorld().restoreSave(
        unpackSave(JSON.parse(JSON.stringify(packSave(again)))),
      ),
    );
  });
}
