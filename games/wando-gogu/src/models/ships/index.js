import * as wingman from './wingman.js'
import * as bomber from './bomber.js'
import * as railgun from './railgun.js'
import * as tender from './tender.js'
import * as stealth from './stealth.js'
import * as minelayer from './minelayer.js'
import * as tractor from './tractor.js'

// Hero ship models (fighter only — no mob/tower/base), one per hero
// archetype. Each module exports id, name, archetype, shipBlurb and
// fighter(team); wingman.js also exports hornet(team), its escort drone.
// Not wired into the ship picker yet — see gallery.html to inspect them.
export const NEW_SHIPS = [wingman, bomber, railgun, tender, stealth, minelayer, tractor]
