import type { T } from '@start9labs/start-sdk'
import { noEngineYet } from '../../engines'
import { storeJson, worldSettings } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import {
  engineField,
  engineToInput,
  listMinecraftVersions,
  refuseStaleWorldForm,
  saveWorldEngine,
  worldEngineField,
} from '../engineForm'

const readForm = async () => {
  const store = await storeJson.read().once()
  if (!store) throw new Error(i18n('Configuration not found.'))
  const world = store.selectedWorld
  const engine = worldSettings(store, world)?.engine ?? null
  return { world, engine, versions: await listMinecraftVersions() }
}

// The SDK asks for a form's fields and then for its values. Two reads could be
// of two worlds, if another one is selected in between.
const opened = new WeakMap<T.Effects, ReturnType<typeof readForm>>()

export const modLoader = sdk.Action.withInput(
  'mod-loader',
  async () => ({
    name: i18n('Mod Loader'),
    description: i18n(
      "Change the configured world's mod loader or Minecraft version",
    ),
    warning: i18n(
      'A saved world cannot move to an older Minecraft version, back to Vanilla, or from one mod loader or modpack to another. For any of those, start a new world with Create World. You can undo a staged loader or version change before the package tries to start it, except for a modpack. If the world has no save yet, a change of loader or modpack sets its setup files aside.\n\nSaving a change restarts a running server. If the world is not on NeoForge or Fabric yet and you choose one of them, the server stops instead until you have run Choose Mods.\n\nA mod without a release for the new Minecraft version gets its newest beta or alpha, unless you chose a version for it under Choose Mods. If a mod has no matching build, the change is refused.\n\nPlayers must run the same Minecraft version, and usually need the same loader or modpack too. A modded server also needs more memory: choose Standard or High under Configure Server.',
    ),
    allowedStatuses: 'any',
    group: i18n('Setup'),
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const form = readForm()
    opened.set(effects, form)
    const { world, engine, versions } = await form
    return sdk.InputSpec.of({
      target: worldEngineField({ world, engine }),
      loader: await engineField(effects, versions, engine),
    })
  },
  async ({ effects }) => {
    const { engine, versions } = await (opened.get(effects) ?? readForm())
    return engine ? engineToInput(engine, versions) : {}
  },
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    if (!store) throw new Error(i18n('Configuration not found.'))
    const world = store.selectedWorld
    const current = worldSettings(store, world)
    refuseStaleWorldForm(input.target, {
      world,
      engine: current?.engine ?? null,
    })
    if (!current?.engine) throw new Error(noEngineYet(world))
    return saveWorldEngine(effects, world, input.loader, current)
  },
)
