import { readFile } from 'node:fs/promises'
import { z, type healthFns, type T } from '@start9labs/start-sdk'
import { engineJava, engineMinecraftVersion, loaderName } from './engines'
import {
  type Engine,
  type JavaVersion,
  type StandaloneModLoader,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { connectToRcon, RconQueueBusyError, type RconConnection } from './rcon'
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

type PlayerList = { online: number; max: number; names: string[] }

const listEntry = /^(.+) \([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\)$/i

/**
 * Reads the reply to `list uuids`: "2 of a max of 20", or on older versions
 * "2 of a max 20" (seen on 1.14.4) or "2/20" (seen on 1.12.2), then every
 * player as "name (UUID)". Another RCON client's command can add its own reply.
 * The names are left out unless every entry has that form, because the added
 * text would otherwise be read as part of a name. They are also left out when
 * there are more of them than the count, because the reply contradicts itself.
 */
export const parsePlayerList = (reply: string): PlayerList | null => {
  const match = reply.match(
    /^.*There are (\d+)(?: of a max(?: of)? |\/)(\d+) players online:?(.*)/is,
  )
  if (!match) return null
  const list = match[3].trim()
  const entries = list ? list.split(', ') : []
  const names = entries.flatMap((entry) => listEntry.exec(entry)?.[1] ?? [])
  const online = Number(match[1])
  const readable = names.length === entries.length && names.length <= online
  return { online, max: Number(match[2]), names: readable ? names : [] }
}

const maxNamesShown = 10
const maxLeaversShown = 5
const maxLeaversKept = 1000
const leaverWindowMs = 24 * 60 * 60_000
const missesBeforeFailure = 3
// A busy server can take seconds to answer.
const playerListTimeoutMs = 10_000

/** Joins the names shown and counts the ones left out. */
const summarize = (shown: string[], total: number): string => {
  const count = total - shown.length
  return shown.length && count > 0
    ? i18n('${names} and ${count} more', { names: shown.join(', '), count })
    : shown.join(', ')
}

const formatAge = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 90) return `${minutes}m`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`
  return `${Math.round(minutes / (24 * 60))}d`
}

const describePlayers = (
  { online, max, names }: PlayerList,
  leavers: string[],
): string => {
  const left = summarize(leavers.slice(0, maxLeaversShown), leavers.length)

  if (online === 0) {
    return left
      ? i18n('No players online. Last seen: ${names}', { names: left })
      : i18n('No players online')
  }
  const who = summarize(names.slice(0, maxNamesShown), online)
  if (!who) return i18n('${online} of ${max} online', { online, max })
  return left
    ? i18n('${online} of ${max} online: ${names}. Left: ${left}', {
        online,
        max,
        names: who,
        left,
      })
    : i18n('${online} of ${max} online: ${names}', { online, max, names: who })
}

type PlayerReading = {
  reply: string
  players: PlayerList | null
  leavers: string[]
}
type Sighting = { names: string[]; at: number }
type Departure = { name: string; at: number }

type PlayerSession = {
  signal: AbortSignal
  misses: number
  connection?: RconConnection
}

/**
 * Asks the running server who is online. It keeps one RCON connection, because
 * the server logs two lines for every new one.
 */
export class PlayerWatch {
  /** The watch of the server that is running, for Get Live Server Stats. */
  static current: PlayerWatch | undefined
  // The SDK passes a new signal each time the server becomes ready.
  private session: PlayerSession | undefined
  // The last reply that named every player online.
  private present: Sighting = { names: [], at: 0 }
  // The players who have left and not come back, most recent first.
  private departed: Departure[] = []

  constructor(private readonly effects: T.Effects) {
    PlayerWatch.current = this
  }

  readonly check = async (
    signal: AbortSignal,
  ): Promise<healthFns.HealthCheckResult> => {
    const session = this.sessionFor(signal)
    const retrying = () => ({
      result: 'loading' as const,
      message: i18n('Player list unavailable, retrying…'),
    })
    let answered = false
    let problem: string
    try {
      const connection = await this.connect(session)
      const { reply, players, leavers } = await this.read(connection, signal)
      signal.throwIfAborted()
      if (players) {
        session.misses = 0
        return { result: 'success', message: describePlayers(players, leavers) }
      }
      answered = true
      problem = `unexpected reply "${reply.slice(0, 200)}"`
    } catch (error) {
      if (signal.aborted) return retrying()
      if (error instanceof RconQueueBusyError) {
        session.misses = 0
        return retrying()
      }
      problem = String(error)
    }

    if (++session.misses < missesBeforeFailure) return retrying()
    if (session.misses === missesBeforeFailure) {
      console.error('Could not read the player list:', problem)
    }
    return answered
      ? {
          result: 'disabled',
          message: i18n('The server does not report a readable player list'),
        }
      : {
          result: 'failure',
          message: i18n('The server is not answering commands'),
        }
  }

  private sessionFor(signal: AbortSignal): PlayerSession {
    if (this.session?.signal === signal) return this.session
    const session: PlayerSession = { signal, misses: 0 }
    signal.addEventListener('abort', () => session.connection?.close(), {
      once: true,
    })
    this.session = session
    return session
  }

  private async connect(session: PlayerSession): Promise<RconConnection> {
    if (!session.connection || session.connection.closed) {
      const rcon = await connectToRcon(this.effects)
      if (!rcon.connection) throw new Error(rcon.error)
      if (session.signal.aborted) rcon.connection.close()
      session.signal.throwIfAborted()
      session.connection = rcon.connection
    }
    return session.connection
  }

  /**
   * Asks who is online and records the answer, for the check and for Get Live
   * Server Stats. It asks for account names with `list uuids`: plain `list`
   * gives display names, which a team or a mod can change while a player is
   * online. Nothing may be awaited between the reply and `record`, so that
   * replies are recorded in the order the server gave them.
   */
  async read(
    connection: RconConnection,
    signal?: AbortSignal,
  ): Promise<PlayerReading> {
    const reply = await connection.command('list uuids', playerListTimeoutMs)
    signal?.throwIfAborted()
    const players = parsePlayerList(reply)
    return { reply, players, leavers: players ? this.record(players) : [] }
  }

  /**
   * Records who is online, then returns the players it remembers as gone, most
   * recent first, each with the time since a reply named them.
   */
  private record({ online, names }: PlayerList): string[] {
    const now = performance.now()
    const away = ({ name }: Departure) => !names.includes(name)
    // Only a reply that names every player can show that one has left. The
    // time kept is that of the last reply that still named them, so those who
    // have just left are the most recent.
    if (names.length === online) {
      const at = this.present.at
      const gone = this.present.names.map((name) => ({ name, at })).filter(away)
      this.departed = [...gone, ...this.departed.filter(away)]
      this.present = { names, at: now }
    }
    // A departure is forgotten after 24 hours. The most recent are kept, so
    // that an idle server still shows when it was last used.
    const latest = this.departed[0]?.at
    this.departed = this.departed
      .filter(({ at }) => at === latest || now - at <= leaverWindowMs)
      .slice(0, maxLeaversKept)

    return this.departed
      .filter(away)
      .map(({ name, at }) =>
        i18n('${name} ${age} ago', { name, age: formatAge(now - at) }),
      )
  }
}
