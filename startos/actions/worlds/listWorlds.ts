import {
  awaitsMods,
  chooseModsFirst,
  describeEngine,
  engineBootError,
  noEngineYet,
} from '../../engines'
import {
  defaultLevelName,
  type Engine,
  storeJson,
  worldSettings,
} from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionRow, plainText } from '../../utils'
import { listWorldSummaries } from '../../worlds'

const formatDate = (value: Date | null): string =>
  value
    ? value
        .toISOString()
        .replace('T', ' ')
        .replace(/\.\d{3}Z$/, ' UTC')
    : i18n('Unknown')

const formatBoolean = (value: boolean | null): string =>
  value === null ? i18n('Unknown') : value ? i18n('Yes') : i18n('No')

const toWorldDetailRows = (
  world: Awaited<ReturnType<typeof listWorldSummaries>>[number],
  index: number,
  configuredWorld: string,
  engine: Engine | null | undefined,
) => {
  const worldPrefix = `World ${index + 1} (${world.name})`

  const rows = [
    actionRow(
      worldPrefix,
      world.name === configuredWorld
        ? i18n('Configured world')
        : world.generated
          ? i18n('Saved world')
          : i18n('Staged world'),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Engine')}`,
      engine ? describeEngine(engine) : i18n('None — use Set World Engine'),
    ),
  ]
  if (!world.generated) return rows
  return [
    ...rows,
    actionRow(
      `${worldPrefix} - ${i18n('Created (Filesystem)')}`,
      formatDate(world.createdAt),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Last Modified')}`,
      formatDate(world.modifiedAt),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Last Played')}`,
      formatDate(world.lastPlayedAt),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Game Mode')}`,
      world.gameMode ?? i18n('Unknown'),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Difficulty')}`,
      world.difficulty ?? i18n('Unknown'),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Hardcore')}`,
      formatBoolean(world.hardcore),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Cheats Enabled')}`,
      formatBoolean(world.cheatsEnabled),
    ),
    actionRow(
      `${worldPrefix} - ${i18n('Minecraft Version')}`,
      world.minecraftVersion ?? i18n('Unknown'),
    ),
    ...(world.metadataError
      ? [
          actionRow(
            `${worldPrefix} - ${i18n('Metadata Status')}`,
            world.metadataError,
          ),
        ]
      : []),
  ]
}

export const listWorlds = sdk.Action.withoutInput(
  'list-worlds',
  async () => ({
    name: i18n('List Worlds'),
    description: i18n(
      'List saved and staged worlds with their engines and show which world is configured',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  async () => {
    const store = await storeJson.read().once()
    const configuredWorld = store?.selectedWorld ?? defaultLevelName
    const worlds = await listWorldSummaries(store)
    const engine = worldSettings(store, configuredWorld)?.engine
    // Why the configured world can't start yet.
    const blocked = !engine
      ? noEngineYet(configuredWorld)
      : awaitsMods(engine)
        ? await chooseModsFirst(configuredWorld)
        : await engineBootError(configuredWorld, engine)
    const hasConfiguredWorld = worlds.some(
      (world) => world.name === configuredWorld && world.generated,
    )

    if (worlds.length === 0) {
      return {
        version: '1',
        title: i18n('No Saved Worlds Found'),
        message: i18n(
          'No world save folders were detected yet. Use Create World to stage a new world, then start the service to generate it.',
        ),
        result: {
          type: 'group',
          value: [
            actionRow(i18n('Configured World'), configuredWorld, blocked),
          ],
        },
      }
    }

    return {
      version: '1',
      title: i18n('World List'),
      message: blocked
        ? plainText(blocked)
        : hasConfiguredWorld
          ? i18n('Saved world metadata from persistent storage.')
          : i18n(
              'Configured World does not match an existing save folder. Starting the server will create a new world with that name.',
            ),
      result: {
        type: 'group',
        value: [
          actionRow(
            i18n('Configured World'),
            configuredWorld,
            !hasConfiguredWorld
              ? i18n('No matching folder exists yet.')
              : blocked
                ? null
                : i18n('This world will load when the server starts.'),
          ),
          ...worlds.flatMap((world, index) =>
            toWorldDetailRows(
              world,
              index,
              configuredWorld,
              worldSettings(store, world.name)?.engine,
            ),
          ),
        ],
      },
    }
  },
)
