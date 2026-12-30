import type { T } from '@start9labs/start-sdk'
import {
  type StoreConfig,
  storeJson,
  worldSettings,
} from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import {
  listKnownWorldNames,
  setWorldEngineId,
  toWorldSelectValues,
} from '../../worlds'
import {
  engineField,
  listMinecraftVersions,
  saveWorldEngine,
} from '../engineForm'

const { InputSpec, Value } = sdk

const worldsWithoutEngine = async (store: StoreConfig | null) => {
  const known = await listKnownWorldNames(store)
  const worlds = store ? new Set([store.selectedWorld, ...known]) : known
  return [...worlds].filter((world) => !worldSettings(store, world)?.engine)
}

const inputSpec = async ({ effects }: { effects: T.Effects }) =>
  InputSpec.of({
    worldName: Value.dynamicSelect<Record<string, string>>(async () => {
      const worlds = await worldsWithoutEngine(await storeJson.read().once())
      return worlds.length
        ? {
            name: i18n('World Save'),
            description: i18n(
              'Choose a world without an engine. If it has a save, its engine must run the Minecraft version it was last saved by, or a newer one.',
            ),
            warning: null,
            default: worlds[0],
            values: toWorldSelectValues(worlds),
            disabled: false,
          }
        : {
            name: i18n('World Save'),
            description: i18n('Every world already has an engine.'),
            warning: null,
            default: null,
            values: {},
            disabled: i18n('Every world already has an engine.'),
          }
    }),
    loader: await engineField(effects, await listMinecraftVersions()),
  })

export const setWorldEngine = sdk.Action.withInput(
  setWorldEngineId,
  async () => ({
    name: i18n('Set World Engine'),
    description: i18n(
      'Choose the mod loader and Minecraft version for a world that has none yet',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => undefined,
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    if (!(await worldsWithoutEngine(store)).includes(input.worldName)) {
      throw new Error(
        i18n('The world "${world}" already has an engine, or does not exist.', {
          world: input.worldName,
        }),
      )
    }
    return saveWorldEngine(
      effects,
      input.worldName,
      input.loader,
      worldSettings(store, input.worldName) ?? { engine: null },
      // Another world asks for its mods once Select World has made it this.
      input.worldName === store?.selectedWorld,
    )
  },
)
