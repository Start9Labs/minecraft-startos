import { rm, writeFile } from 'node:fs/promises'
import { serverProperties } from './fileModels/server.properties'
import {
  bundledJavaVersion,
  storeJson,
  uploadedModpackPath,
  vanillaVersion,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { javaVersionForLaunch } from './minecraftVersions'
import { removeTrackedMods } from './modpacks'
import { sdk } from './sdk'
import { StartupProgress } from './startupProgress'
import {
  checkServerReady,
  describeServer,
  readServerStatus,
} from './serverStatus'
import {
  minecraftDaemonId,
  rconPort,
  webAdminPort,
  webAdminProxyPort,
  webAdminWsPort,
} from './utils'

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

export const main = sdk.setupMain(async ({ effects }) => {
  console.log('Starting Minecraft!')

  const store = await storeJson.read().const(effects)
  if (!store) {
    throw new Error('no store.json')
  }

  // Watching transiently empty `server.properties` causes premature restarts.
  const props = await serverProperties.read().once()
  if (!props) {
    throw new Error('no server.properties')
  }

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

  const isModpack = store.modLoader === 'modpack'
  const isModded = store.modLoader !== 'vanilla'
  const javaVersion = javaVersionForLaunch(store)

  const minecraftSub = sdk.SubContainer.of(
    effects,
    { imageId: 'minecraft-server' },
    sdk.Mounts.of()
      .mountVolume({
        volumeId: 'main',
        subpath: null,
        mountpoint: '/data',
        readonly: false,
      })
      .mountAssets({ subpath: null, mountpoint: '/start9' }),
    'minecraft-server-sub',
  )

  const jre =
    javaVersion !== bundledJavaVersion
      ? `/data/start9/jre/${javaVersion}`
      : undefined

  if (isModpack) {
    await removeTrackedMods('.modrinth-manifest.json')
  } else if (isModded) {
    await removeTrackedMods('.modrinth-modpack-manifest.json')
  } else {
    await removeTrackedMods('.modrinth-manifest.json')
    await removeTrackedMods('.modrinth-modpack-manifest.json')
  }

  const minecraftEnv: Record<string, string> = {
    // CVE-2026-114938: Java 8 skips this flags file but rejects -XX:-UseBASE64Intrinsics inline.
    JAVA_TOOL_OPTIONS: '-XX:Flags=/start9/java-security.flags',
    EULA: 'TRUE',
    TYPE: {
      vanilla: 'VANILLA',
      neoforge: 'NEOFORGE',
      fabric: 'FABRIC',
      modpack: 'MODRINTH',
    }[store.modLoader],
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
  if (isModpack) {
    // Omitting VERSION leaves Modrinth project resolution unfiltered.
    minecraftEnv.MODRINTH_MODPACK = store.modpack.source
    minecraftEnv.MODRINTH_OVERRIDES_EXCLUSIONS = 'server.properties,start9/**'
    minecraftEnv.MODRINTH_EXCLUDE_FILES = [
      'server.properties',
      'start9/',
      store.modpack.excludeFiles,
    ]
      .filter(Boolean)
      .join(',')
    if (store.modpack.forceResync) {
      minecraftEnv.MODRINTH_FORCE_SYNCHRONIZE = 'TRUE'
    }
  } else {
    minecraftEnv.VERSION = isModded ? store.modMinecraftVersion : vanillaVersion
  }

  if (isModded && !isModpack) {
    minecraftEnv.MODRINTH_PROJECTS = store.mods
      .map((mod) => (mod.version ? `${mod.slug}:${mod.version}` : mod.slug))
      .join(',')
    minecraftEnv.MODRINTH_DOWNLOAD_DEPENDENCIES = 'required'
    if (store.loaderVersion) {
      minecraftEnv[
        store.modLoader === 'neoforge'
          ? 'NEOFORGE_VERSION'
          : 'FABRIC_LOADER_VERSION'
      ] = store.loaderVersion
    }
  }

  if (
    isModpack &&
    store.modpack.forceResync &&
    store.modpack.source !== uploadedModpackPath
  ) {
    // Direct URL caches bypass MODRINTH_FORCE_SYNCHRONIZE.
    await rm(sdk.volumes.main.subpath('modpack.mrpack'), { force: true })
  }

  const startup = new StartupProgress(
    isModpack
      ? modpackHealthGracePeriod
      : isModded
        ? moddedHealthGracePeriod
        : minecraftHealthGracePeriod,
  )
  const minecraftDaemon = sdk.Daemon.of(effects, minecraftSub, {
    command: sdk.useEntrypoint(),
    env: minecraftEnv,
    onStdout: startup.onStdout,
    onStderr: startup.onStderr,
    sigtermTimeout: minecraftSigtermTimeout,
  })
  minecraftDaemon.onExit(() => startup.clearBoot())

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
          const status = await readServerStatus({ ...store, javaVersion })
          return attempt === startup.boot
            ? { ...ready, message: describeServer(status) }
            : startup.unavailable()
        },
      },
      requires: jre ? ['ensure-jre'] : [],
    })
    .addDaemon('rcon-admin', {
      subcontainer: sdk.SubContainer.of(
        effects,
        { imageId: 'rcon' },
        sdk.Mounts.of().mountVolume({
          volumeId: 'main',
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
})
