import { chooseMods } from '../actions/setup/chooseMods'
import { awaitsMods, chooseModsFirst } from '../engines'
import { watchStore, worldSettings } from '../fileModels/store.json'
import { sdk } from '../sdk'
import { chooseModsTaskKey } from '../worlds'

/** Keeps the configured world stopped until Choose Mods has been run for it. */
export const requireModChoice = sdk.setupOnInit(async (effects) => {
  // An object, because `watchStore` does not report a change to null.
  const configured = await watchStore(effects, (store) => ({
    world: store.selectedWorld,
    waiting: awaitsMods(worldSettings(store, store.selectedWorld)?.engine),
  }))
  if (!configured?.waiting) {
    await sdk.action.clearTask(effects, chooseModsTaskKey)
    return
  }
  await sdk.action.createOwnTask(effects, chooseMods, 'critical', {
    replayId: chooseModsTaskKey,
    reason: await chooseModsFirst(configured.world),
  })
})
