import { readFile } from 'node:fs/promises'
import { z, type T } from '@start9labs/start-sdk'
import { engineJava, engineMinecraftVersion, loaderName } from './engines'
import {
  type Engine,
  type JavaVersion,
  type StandaloneModLoader,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { sdk } from './sdk'
import { instanceSubpath } from './worlds'
import { gamePort, rconPort } from './utils'

const nonEmptyString = z.string().min(1)
const forgeManifest = z
  .object({ minecraftVersion: nonEmptyString, forgeVersion: nonEmptyString })
  .transform(({ minecraftVersion, forgeVersion }) => ({
    minecraftVersion,
    loaderBuild: forgeVersion,
  }))
const loaderManifests = {
  fabric: z
    .object({
      origin: z.object({ game: nonEmptyString, loader: nonEmptyString }),
    })
    .transform(({ origin }) => ({
      minecraftVersion: origin.game,
      loaderBuild: origin.loader,
    })),
  neoforge: forgeManifest,
  forge: forgeManifest,
  quilt: z
    .object({ minecraftVersion: nonEmptyString, loaderVersion: nonEmptyString })
    .transform(({ minecraftVersion, loaderVersion }) => ({
      minecraftVersion,
      loaderBuild: loaderVersion,
    })),
}

type InstalledLoader = keyof typeof loaderManifests

type ServerStatus = {
  minecraftVersion?: string
  javaVersion: JavaVersion
} & (
  | { modLoader: 'vanilla'; minecraftVersion: string }
  | {
      modLoader: 'modpack'
      pack: { name: string; loader?: InstalledLoader }
      loaderBuild?: string
    }
  | {
      modLoader: StandaloneModLoader
      loaderBuild?: string
      buildPinned: boolean
      configuredModCount: number
    }
)

const readInstanceText = (world: string, name: string) =>
  readFile(
    sdk.volumes.main.subpath(`${instanceSubpath(world)}/${name}`),
    'utf8',
  ).catch(() => undefined)

const readManifest = async (world: string, name: string): Promise<unknown> => {
  try {
    return JSON.parse((await readInstanceText(world, name)) ?? 'null')
  } catch {
    return undefined
  }
}

const readInstallation = async (world: string, loader: InstalledLoader) =>
  loaderManifests[loader].safeParse(
    await readManifest(world, `.${loader}-manifest.json`),
  ).data

// The Modrinth manifest records dependencies, not the selected loader.
const readPackLoader = async (
  world: string,
): Promise<InstalledLoader | undefined> => {
  const results = await readInstanceText(world, '.install-modrinth.env')
  const loader = /^TYPE="([A-Z]+)"$/m.exec(results ?? '')?.[1].toLowerCase()
  return loader && Object.hasOwn(loaderManifests, loader)
    ? (loader as InstalledLoader)
    : undefined
}

const isPinned = (loader: StandaloneModLoader, version?: string): boolean => {
  const selector = version?.trim().toLowerCase()
  return Boolean(
    selector &&
    selector !== 'latest' &&
    !(loader === 'neoforge' && selector === 'beta'),
  )
}

export const checkServerReady = async (effects: T.Effects) => {
  const successMessage = i18n('Minecraft server is ready')
  const game = await sdk.healthCheck.checkPortListening(effects, gamePort, {
    successMessage,
    errorMessage: i18n('Minecraft server is not ready'),
  })
  if (game.result !== 'success') return game

  return sdk.healthCheck.checkPortListening(effects, rconPort, {
    successMessage,
    errorMessage: i18n('Minecraft server is ready, waiting for RCON'),
  })
}

/** Takes the engine of the boot that passed readiness. */
export const readServerStatus = async (
  world: string,
  engine: Engine,
): Promise<ServerStatus> => {
  const javaVersion = engineJava(engine)
  if (engine.loader === 'vanilla') {
    return {
      modLoader: 'vanilla',
      javaVersion,
      minecraftVersion: engineMinecraftVersion(engine),
    }
  }

  if (engine.loader === 'modpack') {
    const loader = await readPackLoader(world)
    const installed = loader ? await readInstallation(world, loader) : undefined
    return {
      modLoader: 'modpack',
      javaVersion,
      ...installed,
      pack: { loader, name: engine.packName },
    }
  }

  const installed = await readInstallation(world, engine.loader)
  return {
    modLoader: engine.loader,
    javaVersion,
    ...installed,
    buildPinned: isPinned(engine.loader, engine.build),
    configuredModCount: engine.mods.length,
  }
}

export const describeServer = (status: ServerStatus): string => {
  const java = i18n('Java ${version}', { version: status.javaVersion.slice(4) })
  if (status.modLoader === 'vanilla') {
    return `${loaderName(status.modLoader)} ${status.minecraftVersion} · ${java}`
  }

  const parts: string[] = []
  const loader =
    status.modLoader === 'modpack' ? status.pack.loader : status.modLoader
  if (status.modLoader === 'modpack') {
    parts.push(i18n('Modpack ${name}', { name: status.pack.name }))
  }
  if (loader) {
    parts.push(
      [loaderName(loader), status.loaderBuild].filter(Boolean).join(' '),
    )
  }
  if (status.minecraftVersion) {
    parts.push(
      i18n('Minecraft ${version}', { version: status.minecraftVersion }),
    )
  }
  parts.push(java)
  if ('buildPinned' in status) {
    const count = status.configuredModCount
    parts.push(
      status.buildPinned
        ? i18n('Pinned loader build')
        : i18n('Floating loader build'),
      count === 1
        ? i18n('1 configured mod')
        : i18n('${count} configured mods', { count }),
    )
  }
  return parts.join(' · ')
}
