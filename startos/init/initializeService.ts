import { utils } from '@start9labs/start-sdk'
import { setWebAdminPassword } from '../actions/setup/setWebAdminPassword'
import { setWorldEngine } from '../actions/worlds/setWorldEngine'
import { serverProperties } from '../fileModels/server.properties'
import { storeJson, worldSettings } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { worldEngineTaskKey, worldExists } from '../worlds'

export const initializeService = sdk.setupOnInit(async (effects, kind) => {
  // Seed defaults on every init so new schema defaults are picked up on
  // upgrades. Existing values are preserved by the merge.
  await storeJson.merge(effects, {})
  await serverProperties.merge(effects, {})
  const store = await storeJson.read().once()
  if (!store) return
  const world = store.selectedWorld

  if (kind === 'install') {
    // StartOS also installs over data that was kept. A save without settings
    // can have mods, and on Vanilla it would lose what they added.
    if (!worldSettings(store, world) && !(await worldExists(world))) {
      await storeJson.merge(effects, {
        worlds: { [world]: { engine: { loader: 'vanilla' } } },
      })
    }

    // Generate the internal RCON password once. The web admin password is
    // user-supplied via setWebAdminPassword.
    await serverProperties.merge(effects, {
      'rcon.password': utils.getDefaultString({
        charset: 'a-z,A-Z,0-9',
        len: 32,
      }),
    })

    // Critical task — blocks service start until the user sets a password.
    if (!store.webAdminPassword) {
      await sdk.action.createOwnTask(effects, setWebAdminPassword, 'critical', {
        reason: i18n('Set a Web Admin password before starting the server'),
      })
    }
  }

  if (worldSettings(await storeJson.read().once(), world)?.engine) {
    await sdk.action.clearTask(effects, worldEngineTaskKey)
    return
  }
  const input = { worldName: world }
  await sdk.action.createOwnTask(effects, setWorldEngine, 'critical', {
    replayId: worldEngineTaskKey,
    input: { kind: 'partial', accept: [input], set: input },
    when: { condition: 'input-not-matches', once: true },
    reason: i18n(
      'Choose an engine for the world "${world}" before starting the server',
      { world },
    ),
  })
})
