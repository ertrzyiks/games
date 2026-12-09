// Where the live game keeps its saved match between page loads: one
// packed save (sim/saveSchema.js) in sessionStorage. Session, not local,
// storage: a refresh or a dev-server hot reload picks the match back up,
// while a new tab (or closing this one) starts fresh.
//
// Storage can fail (private mode, quota, a corrupt value); every call
// here swallows that and reports it, since losing a save must never stop
// the game from running.
import { packSave, unpackSave } from '../sim/saveSchema.js'

export const MATCH_STORAGE_KEY = 'wando-gogu:match'

export function createMatchStore(storage = globalThis.sessionStorage, { log = console } = {}) {
  return {
    // The saved match, migrated and checked (ready for World.restoreSave),
    // or null if there's none or it can't be used — in which case it's
    // deleted, so a bad save can't break every later page load too.
    load() {
      let raw
      try {
        raw = storage?.getItem(MATCH_STORAGE_KEY)
      } catch (e) {
        log.warn('Saved match: storage unavailable', e)
        return null
      }
      if (!raw) return null
      try {
        return unpackSave(JSON.parse(raw))
      } catch (e) {
        log.warn(`Saved match discarded: ${e.message}`)
        this.clear()
        return null
      }
    },

    // Saves the match `world.toSave()` describes. Returns whether it stuck.
    save(world) {
      try {
        storage?.setItem(MATCH_STORAGE_KEY, JSON.stringify(packSave(world.toSave())))
        return true
      } catch (e) {
        log.warn('Saved match: could not save', e)
        return false
      }
    },

    clear() {
      try {
        storage?.removeItem(MATCH_STORAGE_KEY)
      } catch {
        // nothing to do: a store we can't write to has nothing to clear
      }
    },
  }
}
