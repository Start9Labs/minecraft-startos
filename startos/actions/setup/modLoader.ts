import { storeJson, worldSettings } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { worldExists } from '../../worlds'
import { engineInputSpec, engineToInput, saveWorldEngine } from '../engineForm'

export const modLoader = sdk.Action.withInput(
  'mod-loader',
  async () => ({
    name: i18n('Mod Loader'),
    description: i18n(
      "Change the configured world's loader, Minecraft version, or mods",
    ),
    warning: i18n(
      'A world can move to a newer Minecraft version or loader build, change its mods, or go from Vanilla to a mod loader or modpack. Anything else needs a new world from Create World. For hand-picked mods, every player needs the same loader and Minecraft version plus the client-required mods at matching versions. For a modpack, every player needs the matching client pack. Modded servers also need more memory — set Standard or High under Configure Server.',
    ),
    allowedStatuses: 'any',
    group: i18n('Setup'),
    visibility: 'enabled',
  }),
  async ({ effects }) => engineInputSpec(effects),
  async () => {
    const store = await storeJson.read().once()
    const engine = store && worldSettings(store, store.selectedWorld)?.engine
    return engine ? engineToInput(engine) : {}
  },
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    if (!store) throw new Error(i18n('Configuration not found.'))
    const world = store.selectedWorld
    const current = worldSettings(store, world)
    if (!current?.engine) {
      throw new Error(
        i18n(
          'The world "${world}" has no engine yet. Set one with Set World Engine.',
          { world },
        ),
      )
    }
    if (!(await worldExists(world))) {
      const status = await sdk.getStatus(effects).once()
      if (status?.started || status?.desired.main !== 'stopped') {
        throw new Error(
          i18n(
            'Stop Minecraft before changing the engine of a world that is still generating.',
          ),
        )
      }
    }
    await saveWorldEngine(effects, world, input.loader, current)
  },
)
