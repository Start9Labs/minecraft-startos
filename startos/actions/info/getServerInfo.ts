import { serverProperties } from '../../fileModels/server.properties'
import { storeJson, worldSettings } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionRow, minecraftDaemonId } from '../../utils'

export const getServerInfo = sdk.Action.withoutInput(
  'get-server-info',
  async () => ({
    name: i18n('Get Server Info'),
    description: i18n('Display current server configuration and settings'),
    warning: null,
    allowedStatuses: 'only-running',
    group: i18n('Info'),
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const props = await serverProperties.read().once()
    const store = await storeJson.read().once()

    if (!props || !store) {
      return {
        version: '1',
        title: i18n('Error'),
        message: i18n('Configuration not found'),
        result: null,
      }
    }

    const status = await sdk.getStatus(effects).once()
    const serverCheck = status?.health[minecraftDaemonId]
    const engine = worldSettings(store, store.selectedWorld)?.engine
    const mods =
      engine?.loader === 'neoforge' || engine?.loader === 'fabric'
        ? engine.mods
            .map(({ slug, version }) =>
              version ? `${slug} (${version})` : slug,
            )
            .join(', ')
        : null

    return {
      version: '1',
      title: i18n('Server Configuration'),
      message: null,
      result: {
        type: 'group',
        value: [
          actionRow(
            i18n('Minecraft Server'),
            serverCheck?.message ?? i18n('Minecraft server is not ready'),
          ),
          ...(mods === null
            ? []
            : [
                actionRow(
                  i18n('Configured Mods'),
                  mods || i18n('None'),
                  i18n('From the saved Mod Loader settings.'),
                ),
              ]),
          actionRow(i18n('Game Mode'), props.gamemode),
          actionRow(i18n('Difficulty'), props.difficulty),
          actionRow(
            i18n('Memory Allocation'),
            i18n('${initial} to ${maximum}', {
              initial: store.memory.initial,
              maximum: store.memory.maximum,
            }),
          ),
          actionRow(i18n('Message of the Day'), props.motd),
          actionRow(i18n('Max Players'), props['max-players'].toString()),
          actionRow(
            i18n('Whitelist Enabled'),
            props['white-list'] ? i18n('Yes') : i18n('No'),
          ),
          {
            ...actionRow(
              i18n('Username'),
              store.webAdminUsername,
              i18n(
                'Access the Web Admin UI through the "RCON Web Admin" interface in StartOS.',
              ),
            ),
            copyable: true,
          },
        ],
      },
    }
  },
)
