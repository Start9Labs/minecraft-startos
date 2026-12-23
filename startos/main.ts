import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import type { T } from '@start9labs/start-sdk'
import { serverProperties } from './fileModels/server.properties'
import { engineBootError, engineJava, engineMinecraftVersion } from './engines'
import {
  bundledJavaVersion,
  storeJson,
  worldSettings,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { protectPackPaths } from './modpacks'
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

// Must match the rcon-web-admin version in the FROM line of rcon.Dockerfile.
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

const minecraftDaemons = async (effects: T.Effects) => {
  console.log('Starting Minecraft!')

  const store = await storeJson
    .read((config) => ({
      memory: config.memory,
      webAdminUsername: config.webAdminUsername,
      webAdminPassword: config.webAdminPassword,
      world: config.selectedWorld,
      settings: worldSettings(config, config.selectedWorld),
    }))
    .const(effects)
  if (!store) throw new Error('no store.json')
  const { world, settings } = store
  const engine = settings?.engine
  if (!engine) {
    throw new Error(
      i18n(
        'The world "${world}" has no engine. Choose one with Set World Engine.',
        { world },
      ),
    )
  }
  const incompatible = await engineBootError(world, engine)
  if (incompatible) throw new Error(incompatible)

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
      'level-seed': settings?.seed ?? '',
    })

  const rconProxySub = sdk.SubContainer.of(
    effects,
    { imageId: 'rcon-proxy' },
    null,
    'rcon-proxy-sub',
  )

  const rconProxyRootfs = await rconProxySub.rootfs
  await writeFile(
    `${rconProxyRootfs}/etc/nginx/conf.d/default.conf`,
    proxyConfig({
      proxyPort: webAdminProxyPort,
      upstreamPort: webAdminPort,
      websocketPort: webAdminWsPort,
    }),
  )

  const isModpack = engine.loader === 'modpack'
  const isModded = engine.loader !== 'vanilla'
  const javaVersion = engineJava(engine)

  const minecraftSub = sdk.SubContainer.of(
    effects,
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

  if (engine.loader === 'neoforge' || engine.loader === 'fabric') {
    minecraftEnv.MODRINTH_PROJECTS = engine.mods
      .map((mod) => (mod.version ? `${mod.slug}:${mod.version}` : mod.slug))
      .join(',')
    minecraftEnv.MODRINTH_DOWNLOAD_DEPENDENCIES = 'required'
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
  const minecraftDaemon = sdk.Daemon.of(effects, minecraftSub, {
    command: minecraftEnv.START9_PACK_CACHE_KEY
      ? ['bash', '/start9/start-hosted-modpack.sh']
      : sdk.useEntrypoint(),
    env: minecraftEnv,
    onStdout: startup.onStdout,
    onStderr: startup.onStderr,
    sigtermTimeout: minecraftSigtermTimeout,
  })
  minecraftDaemon.onExit(() => startup.clearBoot())
  const playerWatch = new PlayerWatch(effects)

  return sdk.Daemons.of(effects)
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
        effects,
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
          RWA_USERNAME: store.webAdminUsername,
          RWA_PASSWORD: store.webAdminPassword,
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
      requires: ['rcon-admin'],
    })
}

export const main = sdk.setupMain(async ({ effects }) => ({
  build: () => buildOnWorldLayout(() => minecraftDaemons(effects)),
}))
