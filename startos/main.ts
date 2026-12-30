import { createHash } from 'node:crypto'
import { type T, utils } from '@start9labs/start-sdk'
import { serverProperties } from './fileModels/server.properties'
import {
  awaitsMods,
  chooseModsFirst,
  engineBootError,
  engineJava,
  engineMinecraftVersion,
  takesMods,
} from './engines'
import {
  bundledJavaVersion,
  type Engine,
  type StoreConfig,
  storeJson,
  watchStore,
  worldSettings,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { protectPackPaths } from './modpacks'
import { modrinthEnv } from './modrinthMods'
import { sdk } from './sdk'
import { StartupProgress } from './startupProgress'
import {
  checkServerReady,
  describeServer,
  PlayerWatch,
  readServerStatus,
} from './serverStatus'
import {
  minecraftDaemonId,
  rconPort,
  webAdminPort,
  webAdminProxyPort,
  webAdminWsPort,
} from './utils'
import {
  buildOnWorldLayout,
  instanceSaveFolder,
  instanceSubpath,
  prepareInstance,
} from './worlds'

// Must match the rcon-web-admin version in rcon.Dockerfile.
// The image installs to /opt/rcon-web-admin-<version>/, and we mount a
// volume subpath onto its /db directory for persistence.
const rconWebAdminDbPath = '/opt/rcon-web-admin-0.14.1/db'
const minecraftHealthGracePeriod = 30_000
// Modded first boot installs the loader and downloads mods before the port
// opens, so it needs a much longer grace before health failures count.
const moddedHealthGracePeriod = 300_000
const modpackHealthGracePeriod = 900_000
// Leaves time for the RCON retry window and the runner's STOP_DURATION.
const minecraftSigtermTimeout = 180_000

// Minecraft binds RCON to the game's address, which must be every interface.
const rconFirewallScript = `
for t in iptables ip6tables; do
  set -- INPUT ! -i lo -p tcp --dport ${rconPort} -j DROP
  $t -w -C "$@" 2>/dev/null || $t -w -A "$@" || exit 1
done
`

const proxyConfig = ({
  proxyPort,
  upstreamPort,
  websocketPort,
}: {
  proxyPort: number
  upstreamPort: number
  websocketPort: number
}) =>
  `
server {
  listen ${proxyPort};
  server_name _;

  location = /wsconfig {
    default_type application/json;
    return 200 '{"port":${websocketPort},"sslUrl":"wss://$http_host/ws","url":"ws://$http_host/ws"}';
  }

  location = /ws {
    proxy_pass http://127.0.0.1:${websocketPort}/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $http_host;
    proxy_buffering off;
  }

  location /ws/ {
    proxy_pass http://127.0.0.1:${websocketPort}/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $http_host;
    proxy_buffering off;
  }

  location / {
    proxy_pass http://127.0.0.1:${upstreamPort};
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
`.trimStart()

/** The engine to start a world on. Throws when the world can't start. */
const engineToStart = async (world: string, engine: Engine | null) => {
  if (!engine) {
    throw new Error(
      i18n(
        'The world "${world}" has no engine. Choose one with Set World Engine.',
        { world },
      ),
    )
  }
  // A critical task blocks this start too, once init has created it.
  if (awaitsMods(engine)) {
    throw new Error(await chooseModsFirst(world))
  }
  const incompatible = await engineBootError(world, engine)
  if (incompatible) throw new Error(incompatible)
  return engine
}

/** Retires rollback before the daemon can modify the save. */
const commitStagedEngine = (effects: T.Effects, world: string, engine: Engine) =>
  storeJson.update(effects, (store) => {
    const settings = worldSettings(store, world)
    if (
      !store ||
      store.selectedWorld !== world ||
      !utils.deepEqual(settings?.engine, engine)
    ) {
      throw new Error('Configured engine changed during startup')
    }
    if (!settings?.stagedFrom) return null
    return {
      ...store,
      worlds: {
        ...store.worlds,
        [world]: { ...settings, stagedFrom: undefined },
      },
    }
  })

const minecraftDaemons = async (effects: T.Effects) => {
  console.log('Starting Minecraft!')

  // Read and checked before it is watched: StartOS repeats a start that fails,
  // and each attempt would leave a watch behind.
  const read = (config: StoreConfig) => {
    const world = config.selectedWorld
    const settings = worldSettings(config, world)
    return {
      memory: config.memory,
      world,
      engine: settings?.engine ?? null,
      seed: settings?.seed,
    }
  }
  const first = await storeJson.read(read).once()
  if (!first) throw new Error('no store.json')
  await engineToStart(first.world, first.engine)
  const store = await watchStore(effects, read)
  if (!store) throw new Error('no store.json')
  const { world, seed } = store
  const engine = await engineToStart(world, store.engine)

  const props = await serverProperties.read().once()
  if (!props) throw new Error('no server.properties')
  const instance = instanceSubpath(world)
  await prepareInstance(world)
  await serverProperties
    .withPath({
      base: sdk.volumes.main,
      subpath: `${instance}/server.properties`,
    })
    .merge(effects, {
      ...props,
      'level-name': instanceSaveFolder,
      'level-seed': seed ?? '',
    })

  const isModpack = engine.loader === 'modpack'
  const isModded = engine.loader !== 'vanilla'
  const javaVersion = engineJava(engine)

  const jre =
    javaVersion !== bundledJavaVersion
      ? `/data/start9/jre/${javaVersion}`
      : undefined

  const minecraftEnv: Record<string, string> = {
    EULA: 'TRUE',
    LEVEL: instanceSaveFolder,
    TYPE: {
      vanilla: 'VANILLA',
      neoforge: 'NEOFORGE',
      fabric: 'FABRIC',
      modpack: 'MODRINTH',
    }[engine.loader],
    INIT_MEMORY: store.memory.initial,
    MAX_MEMORY: store.memory.maximum,
    RCON_PASSWORD: props['rcon.password'],
    SERVER_RUNNER: '/start9/graceful-start.sh',
    // We manage server.properties directly via the serverProperties
    // FileHelper; tell the image not to regenerate it from env vars.
    SKIP_SERVER_PROPERTIES: 'TRUE',
  }
  if (jre) {
    // mc-image-helper keeps the image's Java through JAVA_HOME; the server takes `java` from PATH.
    minecraftEnv.PATH = `${jre}/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`
  }
  if (engine.loader === 'modpack') {
    const exclusions = await protectPackPaths(effects, world)
    minecraftEnv.MODRINTH_OVERRIDES_EXCLUSIONS = exclusions.overrides
    minecraftEnv.MODRINTH_EXCLUDE_FILES = [
      exclusions.indexed,
      engine.excludeFiles,
    ]
      .filter(Boolean)
      .join(',')
    // Omitting VERSION leaves the pinned pack version unfiltered.
    if (engine.source.kind === 'modrinth') {
      const { project, versionId } = engine.source
      minecraftEnv.MODRINTH_MODPACK = project
      minecraftEnv.MODRINTH_VERSION = versionId
      minecraftEnv.START9_PACK_CACHE_KEY_FILE = '/data/.start9-pack-key'
      minecraftEnv.START9_PACK_CACHE_KEY = createHash('sha256')
        .update(JSON.stringify([project, versionId, engine.excludeFiles]))
        .digest('hex')
    } else {
      minecraftEnv.MODRINTH_MODPACK = `/data/${engine.source.path}`
    }
    if (engine.forceResync) {
      minecraftEnv.MODRINTH_FORCE_SYNCHRONIZE = 'TRUE'
    }
  } else {
    minecraftEnv.VERSION = engineMinecraftVersion(engine)
  }

  if (takesMods(engine)) {
    Object.assign(minecraftEnv, modrinthEnv(engine))
    if (engine.build) {
      minecraftEnv[
        engine.loader === 'neoforge'
          ? 'NEOFORGE_VERSION'
          : 'FABRIC_LOADER_VERSION'
      ] = engine.build
    }
  }

  const startup = new StartupProgress(
    isModpack
      ? modpackHealthGracePeriod
      : isModded
        ? moddedHealthGracePeriod
        : minecraftHealthGracePeriod,
  )
  const playerWatch = new PlayerWatch(effects)
  await commitStagedEngine(effects, world, engine)

  // New console credentials re-run only this builder, which restarts the
  // console and its proxy. Everything the Minecraft daemon uses is read above,
  // so it needs no `uses`. Checks that must stop a start belong above too: the
  // SDK only logs an error thrown in here.
  return sdk.Daemons.dynamic(effects, async ({ effects: runEffects }) => {
    const webAdmin = await watchStore(runEffects, (config) => ({
      username: config.webAdminUsername,
      password: config.webAdminPassword,
    }))
    if (!webAdmin) throw new Error('could not read store.json')

    const minecraftSub = sdk.SubContainer.of(
      runEffects,
      { imageId: 'minecraft-server' },
      sdk.Mounts.of()
        .mountVolume({
          volume: sdk.volumes.main,
          subpath: instance,
          mountpoint: '/data',
          readonly: false,
        })
        .mountVolume({
          volume: sdk.volumes.main,
          subpath: 'start9',
          mountpoint: '/data/start9',
          readonly: false,
        })
        .mountAssets({ subpath: null, mountpoint: '/start9' }),
      'minecraft-server-sub',
    )

    const minecraftDaemon = sdk.Daemon.of(runEffects, minecraftSub, {
      command: minecraftEnv.START9_PACK_CACHE_KEY
        ? ['bash', '/start9/start-hosted-modpack.sh']
        : sdk.useEntrypoint(),
      env: minecraftEnv,
      onStdout: startup.onStdout,
      onStderr: startup.onStderr,
      sigtermTimeout: minecraftSigtermTimeout,
    })
    minecraftDaemon.onExit(() => startup.clearBoot())

    const rconProxySub = sdk.SubContainer.of(
      runEffects,
      { imageId: 'rcon-proxy' },
      null,
      'rcon-proxy-sub',
    )

    return sdk.Daemons.of(runEffects)
      .addOneshot('ensure-jre', () =>
        jre
          ? {
              subcontainer: minecraftSub,
              exec: {
                command: [
                  'bash',
                  '/start9/ensure-jre.sh',
                  javaVersion.slice(4),
                  jre,
                ],
              },
              requires: [],
            }
          : null,
      )
      .addOneshot('rcon-firewall', {
        subcontainer: minecraftSub,
        exec: { command: ['sh', '-c', rconFirewallScript], user: 'root' },
        requires: [],
      })
      .addDaemon(minecraftDaemonId, {
        daemon: minecraftDaemon,
        ready: {
          display: i18n('Minecraft Server'),
          // The SDK's grace period blanks the startup progress message.
          gracePeriod: 0,
          fn: async () => {
            const attempt = startup.boot
            const ready = await checkServerReady(effects)
            if (attempt !== startup.boot) return startup.unavailable()
            if (ready.result !== 'success') {
              return startup.unavailable(ready.message)
            }

            attempt?.markReady()
            const status = await readServerStatus(world, engine)
            return attempt === startup.boot
              ? { ...ready, message: describeServer(status) }
              : startup.unavailable()
          },
        },
        requires: jre ? ['ensure-jre', 'rcon-firewall'] : ['rcon-firewall'],
      })
      .addHealthCheck('players', {
        ready: {
          display: i18n('Players'),
          trigger: sdk.trigger.statusTrigger(30_000, {
            starting: 1_000,
            loading: 5_000,
          }),
          fn: playerWatch.check,
        },
        requires: [minecraftDaemonId],
      })
      .addDaemon('rcon-admin', {
        subcontainer: sdk.SubContainer.of(
          runEffects,
          { imageId: 'rcon' },
          sdk.Mounts.of().mountVolume({
            volume: sdk.volumes.main,
            subpath: 'rcon-db',
            mountpoint: rconWebAdminDbPath,
            readonly: false,
          }),
          'rcon-sub',
        ),
        exec: {
          command: sdk.useEntrypoint(),
          env: {
            RWA_USERNAME: webAdmin.username,
            RWA_PASSWORD: webAdmin.password,
            RWA_ADMIN: 'TRUE',
            RWA_RCON_HOST: 'localhost',
            RWA_RCON_PORT: rconPort.toString(),
            RWA_RCON_PASSWORD: props['rcon.password'],
          },
        },
        ready: {
          display: i18n('RCON Web Admin'),
          fn: () =>
            sdk.healthCheck.checkPortListening(effects, webAdminPort, {
              successMessage: i18n('Web admin is ready'),
              errorMessage: i18n('Web admin is not ready'),
            }),
        },
        requires: [minecraftDaemonId],
      })
      .addOneshot('rcon-proxy-config', {
        // A oneshot, because the SDK repeats one that fails. In rcon-proxy's own
        // `exec.fn`, SDK 5.0.1 could miss a stop that lands as nginx launches.
        subcontainer: rconProxySub,
        exec: {
          fn: async (sub) => {
            await sub.writeFile(
              '/etc/nginx/conf.d/default.conf',
              proxyConfig({
                proxyPort: webAdminProxyPort,
                upstreamPort: webAdminPort,
                websocketPort: webAdminWsPort,
              }),
            )
            return null
          },
        },
        requires: [],
      })
      .addDaemon('rcon-proxy', {
        subcontainer: rconProxySub,
        exec: {
          command: sdk.useEntrypoint(),
        },
        ready: {
          display: i18n('RCON Web Admin Proxy'),
          fn: () =>
            sdk.healthCheck.checkPortListening(effects, webAdminProxyPort, {
              successMessage: i18n('Web admin proxy is ready'),
              errorMessage: i18n('Web admin proxy is not ready'),
            }),
        },
        requires: ['rcon-admin', 'rcon-proxy-config'],
      })
  })
}

export const main = sdk.setupMain(async ({ effects }) => ({
  build: () => buildOnWorldLayout(() => minecraftDaemons(effects)),
}))
