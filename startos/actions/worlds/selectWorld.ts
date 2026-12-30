import { storeJson, worldSettings } from '../../fileModels/store.json'
import { engineBootError } from '../../engines'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { plainText } from '../../utils'
import {
  listKnownWorldNames,
  selectWorldForStart,
  toWorldSelectValues,
} from '../../worlds'

const { InputSpec, Value } = sdk

const inputSpec = InputSpec.of({
  worldName: Value.dynamicSelect<Record<string, string>>(async () => {
    const store = await storeJson.read().once()
    const worldNames = await listKnownWorldNames(store)

    if (worldNames.length === 0) {
      return {
        name: i18n('World Save'),
        description: i18n(
          'No existing world save folders were found. Start the server once to create one.',
        ),
        warning: null,
        default: null,
        values: {},
        disabled: i18n('No world saves found.'),
      }
    }

    return {
      name: i18n('World Save'),
      description: i18n(
        "Switching restarts a running server on the world's own engine, or stops it until you run Choose Mods if that world still needs it. The current world stays saved.",
      ),
      warning: null,
      default: worldNames[0],
      values: toWorldSelectValues(worldNames),
      disabled: false,
    }
  }),
})

export const selectWorld = sdk.Action.withInput(
  'select-world',
  async () => ({
    name: i18n('Select World'),
    description: i18n('Switch the configured world to a saved or staged world'),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => undefined,
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    if (!store) {
      return {
        version: '1',
        title: i18n('Error'),
        message: i18n('Configuration not found.'),
        result: null,
      }
    }

    if (store.selectedWorld === input.worldName) {
      return {
        version: '1',
        title: i18n('World Already Selected'),
        message: `"${plainText(input.worldName)}" is already the configured world.`,
        result: null,
      }
    }

    const worldNames = await listKnownWorldNames(store)
    if (!worldNames.includes(input.worldName)) {
      return {
        version: '1',
        title: i18n('World Not Found'),
        message: `World save "${plainText(input.worldName)}" was not found.`,
        result: null,
      }
    }

    const engine = worldSettings(store, input.worldName)?.engine
    if (!engine) {
      return {
        version: '1',
        title: i18n('World Has No Engine'),
        message: i18n(
          'The world "${world}" has no engine yet. Set one with Set World Engine, then select it.',
          { world: plainText(input.worldName) },
        ),
        result: null,
      }
    }

    const error = await engineBootError(input.worldName, engine)
    if (error) throw new Error(error)
    await selectWorldForStart(effects, input.worldName)
  },
)
