import { rm } from 'node:fs/promises'
import { storeJson, worldSettings } from '../../fileModels/store.json'
import { enginePackPath } from '../../engines'
import { i18n } from '../../i18n'
import { removePackFile } from '../../modpacks'
import { sdk } from '../../sdk'
import { plainText } from '../../utils'
import {
  changeWorldLayout,
  instanceSubpath,
  listKnownWorldNames,
  removeSetAsideInstances,
  toWorldSelectValues,
  worldLayoutStopped,
} from '../../worlds'

const { InputSpec, Value } = sdk

const inputSpec = InputSpec.of({
  worldName: Value.dynamicSelect<Record<string, string>>(async () => {
    const store = await storeJson.read().once()
    const worldNames = await listKnownWorldNames(store)

    if (worldNames.length === 0) {
      return {
        name: i18n('World Save'),
        description: i18n('No world saves are currently available to delete.'),
        warning: null,
        default: null,
        values: {},
        disabled: i18n('No world saves found.'),
      }
    }

    return {
      name: i18n('World Save'),
      description: i18n(
        'The world in use cannot be deleted; switch away from it with Select World first.',
      ),
      warning: i18n('Deleting a world is permanent and cannot be undone.'),
      default: null,
      values: toWorldSelectValues(worldNames),
      disabled: false,
    }
  }),
  confirmation: Value.text({
    name: i18n('Type DELETE to Confirm'),
    description: null,
    required: true,
    default: '',
    placeholder: 'DELETE',
    masked: false,
  }),
})

export const deleteWorld = sdk.Action.withInput(
  'delete-world',
  async () => ({
    name: i18n('Delete World'),
    description: i18n(
      'Permanently delete an unused world (service must be stopped)',
    ),
    warning: i18n(
      'This action permanently deletes world data and cannot be undone. Back up first if needed.',
    ),
    allowedStatuses: 'only-stopped',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => undefined,
  async ({ effects, input }) => {
    if (input.confirmation.trim() !== 'DELETE') {
      return {
        version: '1',
        title: i18n('Confirmation Required'),
        message: i18n('Type DELETE exactly to confirm world deletion.'),
        result: null,
      }
    }

    const store = await storeJson.read().once()
    if (!store) {
      return {
        version: '1',
        title: i18n('Error'),
        message: i18n('Configuration not found.'),
        result: null,
      }
    }

    if (input.worldName === store.selectedWorld) {
      return {
        version: '1',
        title: i18n('Cannot Delete Configured World'),
        message: i18n(
          'Use Select World to switch to a different world before deleting this one.',
        ),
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

    await changeWorldLayout(async () => {
      if (!(await worldLayoutStopped(effects))) {
        throw new Error(i18n('Stop Minecraft before deleting a world.'))
      }
      await rm(sdk.volumes.main.subpath(instanceSubpath(input.worldName)), {
        recursive: true,
        force: true,
      })
      await removeSetAsideInstances(input.worldName)
      await storeJson.update(effects, (store) => {
        if (!store) return null
        const { [input.worldName]: _deleted, ...worlds } = store.worlds
        return { ...store, worlds }
      })
    })
    const settings = worldSettings(store, input.worldName)
    const pack = enginePackPath(settings?.engine ?? null)
    if (pack) await removePackFile(pack)
  },
)
