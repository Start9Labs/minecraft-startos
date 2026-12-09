import type { T } from '@start9labs/start-sdk'
import { storeJson, worldSettings } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { selectWorldForStart, worldPathTaken } from '../../worlds'
import { engineField, saveWorldEngine } from '../engineForm'

const { InputSpec, Value } = sdk

const maxWorldNameLength = 128
const invalidWorldNamePattern = /[\/\\\0]/

const isValidWorldName = (worldName: string): boolean =>
  worldName.length > 0 &&
  worldName.length <= maxWorldNameLength &&
  worldName !== '.' &&
  worldName !== '..' &&
  worldName !== '__proto__' &&
  !invalidWorldNamePattern.test(worldName)

const inputSpec = async ({ effects }: { effects: T.Effects }) =>
  InputSpec.of({
    worldName: Value.text({
      name: i18n('New World Name'),
      description: i18n(
        'The save folder name for the new world, which the server generates on its next start.',
      ),
      required: true,
      default: '',
      placeholder: 'my-new-world',
      masked: false,
    }),
    levelSeed: Value.text({
      name: i18n('World Seed (Optional)'),
      description: i18n(
        'Seed used when generating this new world. Leave blank for random.',
      ),
      required: false,
      default: null,
      placeholder: i18n('Leave blank for random'),
      masked: false,
    }),
    loader: await engineField(effects),
  })

export const createWorld = sdk.Action.withInput(
  'create-world',
  async () => ({
    name: i18n('Create World'),
    description: i18n(
      'Create a new world with its own loader, Minecraft version, and mods',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => undefined,
  async ({ effects, input }) => {
    const worldName = input.worldName.trim()
    const worldSeed = input.levelSeed?.trim() ?? ''

    if (!isValidWorldName(worldName)) {
      return {
        version: '1',
        title: i18n('Invalid World Name'),
        message: i18n(
          'World name must be 1–128 characters, cannot be a reserved name, and cannot contain slashes.',
        ),
        result: null,
      }
    }

    const store = await storeJson.read().once()
    if ((await worldPathTaken(worldName)) || worldSettings(store, worldName)) {
      return {
        version: '1',
        title: i18n('World Already Exists'),
        message: i18n(
          'A world or another file already uses this name. Choose a different name or use Select World to switch to an existing world.',
        ),
        result: null,
      }
    }

    await saveWorldEngine(effects, worldName, input.loader, {
      engine: null,
      seed: worldSeed,
    })
    await selectWorldForStart(effects, worldName)
  },
)
