import { constants } from 'node:fs'
import type { Stats } from 'node:fs'
import {
  access,
  chown,
  lchown,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { z, type T } from '@start9labs/start-sdk'
import { parse as parseNbt, simplify } from 'prismarine-nbt'
import { type StoreConfig, updateStore } from './fileModels/store.json'
import { sdk } from './sdk'

const levelDatFilename = 'level.dat'
export const setWorldEngineId = 'set-world-engine'
export const worldEngineTaskKey = `${sdk.manifest.id}:${setWorldEngineId}`
export const chooseModsId = 'choose-mods'
export const chooseModsTaskKey = `${sdk.manifest.id}:${chooseModsId}`
const gameModes = {
  0: 'Survival',
  1: 'Creative',
  2: 'Adventure',
  3: 'Spectator',
} as const
const difficulties = {
  0: 'Peaceful',
  1: 'Easy',
  2: 'Normal',
  3: 'Hard',
} as const

const isErrnoException = (error: unknown): error is NodeJS.ErrnoException =>
  typeof error === 'object' && error !== null && 'code' in error

export const instancesFolder = 'instances'
// The selected name identifies the server folder, not a path inside it.
export const instanceSaveFolder = 'world'
const maxWorldNameLength = 128
const invalidWorldNamePattern = /[\/\\\0]/

export const isValidWorldName = (name: string): boolean =>
  name.length > 0 &&
  name.length <= maxWorldNameLength &&
  name !== '.' &&
  name !== '..' &&
  name !== '__proto__' &&
  !invalidWorldNamePattern.test(name)

const worldSubpath = (parent: string, world: string) => {
  if (!isValidWorldName(world)) throw new Error(`Invalid world name: ${world}`)
  return `${parent}/${world}`
}

export const instanceSubpath = (world: string) =>
  worldSubpath(instancesFolder, world)
export const instanceSaveSubpath = (world: string) =>
  `${instanceSubpath(world)}/${instanceSaveFolder}`

const getInstancePath = (world: string) =>
  sdk.volumes.main.subpath(instanceSubpath(world))
const getWorldPath = (world: string) =>
  sdk.volumes.main.subpath(instanceSaveSubpath(world))
const getLevelDatPath = (world: string) =>
  `${getWorldPath(world)}/${levelDatFilename}`

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null

const asBooleanFlag = (value: unknown): boolean | null => {
  const numberValue = asNumber(value)
  return numberValue === null ? null : numberValue !== 0
}

const asEpochMillis = (value: unknown): number | null => {
  const numberValue = asNumber(value)
  if (numberValue !== null) return numberValue

  if (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number'
  ) {
    const high = value[0]
    const low = value[1] >>> 0
    const epochMillis = high * 2 ** 32 + low
    return Number.isFinite(epochMillis) ? epochMillis : null
  }

  return null
}

const asDateFromEpochMillis = (value: unknown): Date | null => {
  const epochMillis = asEpochMillis(value)
  if (epochMillis === null || epochMillis <= 0) return null

  const date = new Date(epochMillis)
  return Number.isNaN(date.getTime()) ? null : date
}

const getCreatedAt = (directoryStats: Stats): Date | null => {
  if (
    Number.isFinite(directoryStats.birthtimeMs) &&
    directoryStats.birthtimeMs > 0
  ) {
    const birthtime = directoryStats.birthtime
    if (!Number.isNaN(birthtime.getTime())) {
      return birthtime
    }
  }

  const ctime = directoryStats.ctime
  return Number.isNaN(ctime.getTime()) ? null : ctime
}

type WorldMetadata = {
  gameMode: string | null
  difficulty: string | null
  hardcore: boolean | null
  cheatsEnabled: boolean | null
  lastPlayedAt: Date | null
  minecraftVersion: string | null
  metadataError: string | null
}

type SimplifiedLevelData = {
  Data?: Record<string, unknown>
}

const readWorldMetadata = async (worldName: string): Promise<WorldMetadata> => {
  try {
    const parsed = await parseNbt(await readFile(getLevelDatPath(worldName)))
    const simplifiedRoot = simplify(parsed.parsed) as SimplifiedLevelData &
      Record<string, unknown>
    const data =
      typeof simplifiedRoot.Data === 'object' && simplifiedRoot.Data !== null
        ? simplifiedRoot.Data
        : simplifiedRoot

    const gameModeId = asNumber(data.GameType)
    const difficultySettings = asRecord(data.difficulty_settings)
    const difficultyId = asNumber(data.Difficulty)
    const difficultyFromSettings = asString(difficultySettings?.difficulty)
    const normalizedDifficulty = difficultyFromSettings
      ? `${difficultyFromSettings.charAt(0).toUpperCase()}${difficultyFromSettings.slice(1)}`
      : null
    const versionObject = asRecord(data.version) ?? asRecord(data.Version)
    const hardcoreFromSettings = asBooleanFlag(difficultySettings?.hardcore)

    return {
      gameMode:
        gameModeId !== null && gameModeId in gameModes
          ? gameModes[gameModeId as keyof typeof gameModes]
          : null,
      difficulty:
        normalizedDifficulty ??
        (difficultyId !== null && difficultyId in difficulties
          ? difficulties[difficultyId as keyof typeof difficulties]
          : null),
      hardcore: hardcoreFromSettings ?? asBooleanFlag(data.hardcore),
      cheatsEnabled: asBooleanFlag(data.allowCommands),
      lastPlayedAt: asDateFromEpochMillis(data.LastPlayed),
      minecraftVersion:
        asString(versionObject?.name) ?? asString(versionObject?.Name),
      metadataError: null,
    }
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') {
      return {
        gameMode: null,
        difficulty: null,
        hardcore: null,
        cheatsEnabled: null,
        lastPlayedAt: null,
        minecraftVersion: null,
        metadataError: 'level.dat not found.',
      }
    }

    if (error instanceof Error) {
      return {
        gameMode: null,
        difficulty: null,
        hardcore: null,
        cheatsEnabled: null,
        lastPlayedAt: null,
        minecraftVersion: null,
        metadataError: `Unable to parse level.dat: ${error.message}`,
      }
    }

    throw error
  }
}

export const pathExists = async (
  inspect: Promise<unknown>,
): Promise<boolean> => {
  try {
    await inspect
    return true
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') return false
    throw error
  }
}

export const worldPathTaken = (name: string) =>
  pathExists(lstat(getInstancePath(name)))

export const saveExists = async (subpath: string) => {
  const path = sdk.volumes.main.subpath(`${subpath}/${levelDatFilename}`)
  return (
    (await pathExists(access(path, constants.F_OK))) ||
    (await pathExists(access(`${path}_old`, constants.F_OK)))
  )
}

export const worldExists = (name: string) =>
  saveExists(instanceSaveSubpath(name))

export const readInstanceText = (world: string, name: string) =>
  readFile(`${getInstancePath(world)}/${name}`, 'utf8').catch(() => undefined)

const nonEmptyString = z.string().min(1)
const forgeManifest = z
  .object({ minecraftVersion: nonEmptyString, forgeVersion: nonEmptyString })
  .transform(({ minecraftVersion, forgeVersion }) => ({
    minecraftVersion,
    loaderBuild: forgeVersion,
  }))
const manifests = {
  vanilla: z.object({ minecraftVersion: nonEmptyString }),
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

export type InstalledLoader = keyof typeof manifests

export const isInstalledLoader = (loader: string): loader is InstalledLoader =>
  Object.hasOwn(manifests, loader)

/**
 * What the image last installed in a world's folder for this loader. It writes
 * the file before the server opens the world. Null without the file, and
 * nothing in the result if it can't be read.
 */
export const readInstallation = async (
  world: string,
  loader: InstalledLoader,
): Promise<{ minecraftVersion?: string; loaderBuild?: string } | null> => {
  const name = `.${loader}-manifest.json`
  if (!(await pathExists(access(`${getInstancePath(world)}/${name}`)))) {
    return null
  }
  try {
    const manifest = JSON.parse((await readInstanceText(world, name)) ?? '')
    return manifests[loader].safeParse(manifest).data ?? {}
  } catch {
    return {}
  }
}

export const listWorldNames = async (): Promise<string[]> => {
  const entries = await readdir(sdk.volumes.main.subpath(instancesFolder), {
    withFileTypes: true,
  }).catch((error: unknown) => {
    if (isErrnoException(error) && error.code === 'ENOENT') return []
    throw error
  })
  const worldCandidates = entries.filter(
    (entry) => entry.isDirectory() && isValidWorldName(entry.name),
  )

  const discoveredWorlds = await Promise.all(
    worldCandidates.map(async (entry) =>
      (await worldExists(entry.name)) ? entry.name : null,
    ),
  )

  return discoveredWorlds
    .filter((worldName): worldName is string => worldName !== null)
    .sort((left, right) => left.localeCompare(right))
}

const knownWorldNames = (
  saved: string[],
  store: StoreConfig | null,
): string[] => {
  return [...new Set([...saved, ...Object.keys(store?.worlds ?? {})])].sort(
    (a, b) => a.localeCompare(b),
  )
}

export const listKnownWorldNames = async (store: StoreConfig | null) =>
  knownWorldNames(await listWorldNames(), store)

export const toWorldSelectValues = (names: string[]) =>
  Object.fromEntries(names.map((name) => [name, name]))

export const listWorldSummaries = async (store: StoreConfig | null) => {
  const saved = await listWorldNames()
  const generated = new Set(saved)
  return Promise.all(
    knownWorldNames(saved, store).map(async (name) => {
      if (!generated.has(name)) return { name, generated: false as const }
      const directoryStats = await stat(getWorldPath(name))
      return {
        name,
        generated: true as const,
        createdAt: getCreatedAt(directoryStats),
        modifiedAt: Number.isNaN(directoryStats.mtime.getTime())
          ? null
          : directoryStats.mtime,
        ...(await readWorldMetadata(name)),
      }
    }),
  )
}

/** Selects a world without changing the current boot's properties. */
export const selectWorldForStart = async (
  effects: T.Effects,
  world: string,
) => {
  await updateStore(effects, (store) => ({ ...store, selectedWorld: world }))
  await sdk.action.clearTask(effects, worldEngineTaskKey)
}

/** The release that last saved a world, when its level.dat records one. */
export const worldMinecraftVersion = async (
  worldName: string,
): Promise<string | null> =>
  (await readWorldMetadata(worldName)).minecraftVersion

// Minecraft updates the shared player lists in place.
export const playerLists = [
  'whitelist.json',
  'ops.json',
  'banned-players.json',
  'banned-ips.json',
] as const
export const playersFolder = 'start9/players'

export const prepareVolumeFolders = async (...folders: string[]) => {
  const { uid, gid } = await stat(sdk.volumes.main.path)
  for (const folder of folders) {
    const path = sdk.volumes.main.subpath(folder)
    await mkdir(path, { recursive: true })
    await chown(path, uid, gid)
  }
  return { uid, gid }
}

/** Prepares a server folder with the shared player lists. */
export const prepareInstance = async (world: string) => {
  const { uid, gid } = await prepareVolumeFolders(
    instancesFolder,
    instanceSubpath(world),
    playersFolder,
  )
  for (const list of playerLists) {
    const shared = sdk.volumes.main.subpath(`${playersFolder}/${list}`)
    if (!(await pathExists(lstat(shared)))) {
      await writeFile(shared, '[]\n')
      await chown(shared, uid, gid)
    }
    const link = `${getInstancePath(world)}/${list}`
    const target = `/data/${playersFolder}/${list}`
    const existing = await lstat(link).catch(() => null)
    if (existing?.isSymbolicLink() && (await readlink(link)) === target)
      continue
    await rm(link, { force: true })
    await symlink(target, link)
    await lchown(link, uid, gid)
  }
}

let worldLayoutChange = Promise.resolve()
let worldLayoutInUse = false

/** Startup waits for pending layout changes before reading the store. */
export const changeWorldLayout = (change: () => Promise<void>) => {
  const pending = worldLayoutChange.then(change)
  worldLayoutChange = pending.catch(() => {})
  return pending
}

/**
 * Call only inside `changeWorldLayout`. `held` is for a world that `main` does
 * not start: StartOS has no Stop button while a critical task blocks the
 * service, and keeps saying that it should run.
 */
export const worldLayoutStopped = async (effects: T.Effects, held = false) => {
  if (worldLayoutInUse) return false
  if (held) return true
  const status = await sdk.getStatus(effects).once()
  return !status?.started && status?.desired.main === 'stopped'
}

/** Holds the world layout from startup's config read through daemon shutdown. */
export const buildOnWorldLayout = async (
  prepare: () => Promise<T.DaemonBuildable>,
) => {
  let pending: Promise<void>
  do {
    pending = worldLayoutChange
    await pending
  } while (pending !== worldLayoutChange)
  worldLayoutInUse = true
  const release = () => {
    worldLayoutInUse = false
  }
  try {
    const running = await (await prepare()).build()
    return { term: () => running.term().finally(release) }
  } catch (error) {
    release()
    throw error
  }
}

const replacedFolder = 'replaced'
const replacedSubpath = (world: string) => worldSubpath(replacedFolder, world)

/** Archives an unsaved world's server folder. Requires a stopped layout. */
export const setAsideInstance = async (world: string) => {
  if (!(await worldPathTaken(world))) return
  const archive = replacedSubpath(world)
  const time = new Date().toISOString().replace(/[:.]/g, '-')
  await prepareVolumeFolders(replacedFolder, archive)
  await rename(
    getInstancePath(world),
    sdk.volumes.main.subpath(`${archive}/${time}`),
  )
}

export const removeSetAsideInstances = (world: string) =>
  rm(sdk.volumes.main.subpath(replacedSubpath(world)), {
    recursive: true,
    force: true,
  })
