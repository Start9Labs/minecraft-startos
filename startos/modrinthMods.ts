import { utils, z } from '@start9labs/start-sdk'
import { isPinned } from './engines'
import type {
  ModdedEngine,
  ModEntry,
  StandaloneModLoader,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { isOlder, legacyNeoForgeMinecraftVersion } from './minecraftVersions'
import { modrinthJson } from './modpacks'

// StartOS allows 30 seconds to open a form and 120 to run an action. Opening
// Choose Mods takes at most 15 of them, and the longest save about 55.
const lookupTimeoutMs = 5_000
// The image's installer waits 30 seconds for an answer. A shorter limit would
// refuse a save although the next start would succeed.
const requiredLookupTimeoutMs = 30_000
const buildLookupsTimeoutMs = 10_000

const projects = z.array(
  z.object({
    id: z.string(),
    slug: z.string(),
    project_type: z.string(),
    title: z.string(),
    description: z.string(),
    client_side: z.string(),
    server_side: z.string(),
  }),
)
export type ModProject = z.infer<typeof projects>[number]
const modBuild = z.object({
  project_id: z.string(),
  version_number: z.string(),
  name: z.string(),
  version_type: z.string(),
  loaders: z.array(z.string()),
  game_versions: z.array(z.string()),
  dependencies: z.array(
    z.object({
      project_id: z.string().nullish(),
      version_id: z.string().nullish(),
      file_name: z.string().nullish(),
      dependency_type: z.string(),
    }),
  ),
})
type ModBuild = z.infer<typeof modBuild>
type Requirement = ModBuild['dependencies'][number]
const searchResult = z.object({ hits: z.array(z.unknown()) })
const searchHit = z.object({
  project_id: z.string(),
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  client_side: z.string(),
  server_side: z.string(),
  display_categories: z.array(z.string()),
})

const lookup = (path: string, signal = AbortSignal.timeout(lookupTimeoutMs)) =>
  modrinthJson(path, signal)

// The newest release, or else the newest beta, or else the newest alpha.
const defaultVersion = 'alpha+'
// Its slug or ID in a list for the installer. Versions before 26.4:3 stored
// whatever was typed, so one entry can hold several mods, or name a loader.
const fabricApi = /(^|[,:\s])(fabric-api|P7dR8mSH)(?=[,:?#\s]|$)/

export const fabricApiUrl = 'https://modrinth.com/mod/fabric-api'

// A name that the installer reads as nothing else.
const plainName = /^[\w.-]+$/
const versionOf = (mod: ModEntry) => mod.version?.trim() || undefined
const sameVersion = (a: ModEntry, b: ModEntry) =>
  (versionOf(a) ?? defaultVersion) === (versionOf(b) ?? defaultVersion)
const withVersion = (name: string, version?: string | null) =>
  version ? `${name} (${version})` : name

/** Whether an entry's version is what one without a version gets. */
export const isDefaultVersion = (version: string | undefined) =>
  !version?.trim() || version.trim() === defaultVersion

/** Whether an entry names Fabric API. */
export const isFabricApi = (mod: ModEntry) => fabricApi.test(mod.slug)

/**
 * Whether the server also gets Fabric API, which some mods need without saying
 * so on Modrinth. A pinned Fabric Loader can be too old for the newest one.
 */
export const addsFabricApi = ({ loader, build, mods = [] }: ModdedEngine) =>
  loader === 'fabric' &&
  !isPinned(loader, build) &&
  mods.some((mod) => mod.slug) &&
  !mods.some(isFabricApi)

/**
 * The settings for the image's installer (mc-image-helper's modrinth command).
 * It exits when it can't resolve a mod, or one that the mod requires, and the
 * server then restarts forever. The lookups below pick each build as it does
 * with these settings; recheck them against it when the image is bumped.
 */
export const modrinthEnv = (engine: ModdedEngine) => {
  const projects = (engine.mods ?? []).map((mod) => {
    const version = versionOf(mod)
    return version ? `${mod.slug}:${version}` : mod.slug
  })
  // With the question mark, the installer goes on when it has no build.
  if (addsFabricApi(engine)) projects.push('fabric-api?')
  return {
    MODRINTH_PROJECTS: projects.join(','),
    MODRINTH_DOWNLOAD_DEPENDENCIES: 'required',
    MODRINTH_PROJECTS_DEFAULT_VERSION_TYPE: defaultVersion,
  }
}

/**
 * The mods as a list for versions before 26.4.1:4. Those add no Fabric API, and
 * take only a release where nothing else is said. That stays so for a version
 * with a `*` and for a mod that a listed one requires, because a better entry
 * for them would take a lookup on Modrinth.
 */
export const spelledOutMods = (engine: ModdedEngine) =>
  engine.mods && [
    ...engine.mods.map((mod) =>
      versionOf(mod) || !plainName.test(mod.slug)
        ? mod
        : { ...mod, version: defaultVersion },
    ),
    ...(addsFabricApi(engine)
      ? [{ slug: 'fabric-api', version: defaultVersion }]
      : []),
  ]

const matchesVersionPattern = (candidate: string, pattern: string): boolean => {
  const [first, ...parts] = pattern.split('*')
  const last = parts.pop() ?? ''
  if (!candidate.startsWith(first) || !candidate.endsWith(last)) return false
  let offset = first.length
  const end = candidate.length - last.length
  for (const part of parts) {
    const index = candidate.indexOf(part, offset)
    if (index === -1) return false
    offset = index + part.length
  }
  return offset <= end
}

// After Minecraft 1.20.1, NeoForge normally doesn't load mods for Forge. The
// installer would take their builds on any version when a mod has none for
// NeoForge.
const buildLoaders = (loader: StandaloneModLoader, minecraftVersion: string) =>
  loader === 'neoforge' && minecraftVersion === legacyNeoForgeMinecraftVersion
    ? ['neoforge', 'forge']
    : [loader]
// Mods that run those of another loader: Sinytra Connector on NeoForge, and
// Kilt on Fabric. After Minecraft 1.20.1, Kilt skips a mod for Forge.
const alsoRuns = (id: string, minecraftVersion: string) =>
  ({
    u58R1TMW: ['fabric'],
    t87XZEqv: buildLoaders('neoforge', minecraftVersion),
  })[id] ?? []

const versionTypes = ['release', 'beta', 'alpha']

// Modrinth lists the newest build first.
const mostStable = (builds: ModBuild[]) =>
  versionTypes
    .map((type) => builds.find((build) => build.version_type === type))
    .find((build) => build)

const pickBuild = (builds: ModBuild[], version = defaultVersion) => {
  const [, channel, plus] = /^(release|beta|alpha)(\+?)$/i.exec(version) ?? []
  if (channel) {
    const accepted = versionTypes.slice(
      0,
      versionTypes.indexOf(channel.toLowerCase()) + 1,
    )
    const candidates = builds.filter((b) => accepted.includes(b.version_type))
    return plus ? mostStable(candidates) : candidates[0]
  }
  if (version.includes('*')) {
    return mostStable(
      builds.filter(
        (b) =>
          matchesVersionPattern(b.version_number, version) ||
          matchesVersionPattern(b.name, version),
      ),
    )
  }
  return builds.find((b) => b.version_number === version || b.name === version)
}

const fits = (build: ModBuild, loaders: string[]) =>
  build.loaders.some((loader) => loaders.includes(loader))

/**
 * Looks each thing up once. The server can run builds for `loaders`. Of
 * `installed`, the first that a project has builds for counts.
 */
const modBuilds = (
  loaders: string[],
  minecraftVersion: string,
  installed = loaders,
) => {
  const signal = AbortSignal.timeout(buildLookupsTimeoutMs)
  const replies = new Map<string, Promise<unknown>>()
  const ask = (path: string) => {
    const reply = replies.get(path) ?? lookup(path, signal)
    replies.set(path, reply)
    return reply
  }

  const buildsOf = async (projectId: string): Promise<ModBuild[]> => {
    for (const loader of installed) {
      const query = new URLSearchParams({
        loaders: JSON.stringify([loader]),
        game_versions: JSON.stringify([minecraftVersion]),
      })
      const builds = await ask(
        `/project/${encodeURIComponent(projectId)}/version?${query}`,
      )
      const found = z.array(modBuild).parse(builds ?? [])
      if (found.length) return found
    }
    return []
  }
  const buildById = async (id: string) => {
    const build = await ask(`/version/${encodeURIComponent(id)}`)
    return build === null ? undefined : modBuild.parse(build)
  }

  /** The build that the installer takes for a mod, if there is one. */
  const buildFor = async (projectId: string, version?: string) =>
    // It reads such a version as an ID, and takes that build even if it is for
    // another Minecraft version, for another loader or of another mod.
    version && /^[a-zA-Z0-9]{8}$/.test(version)
      ? buildById(version)
      : pickBuild(await buildsOf(projectId), version)

  /**
   * The requirements that the server can't get, of a build or of what that
   * requires in turn, and the lookups that failed. The projects in `listed` are
   * not looked up. It follows every requirement, although the installer skips
   * some: it looks a project up once, and again for the first mod that names a
   * version of it. In a list, what it skips depends on the order of Modrinth's
   * reply. A version that a requirement names counts for any loader and any
   * Minecraft version, because the installer takes it too.
   */
  const missingFor = async (
    build: ModBuild,
    listed: { has: (id: string) => boolean },
  ) => {
    const followed = new Set<string>()
    const missing: Requirement[] = []
    const failures: unknown[] = []
    const search = async (from: ModBuild): Promise<void> => {
      for (const needed of from.dependencies) {
        const { project_id: id, version_id: version } = needed
        const key = `${id} ${version}`
        if (
          needed.dependency_type !== 'required' ||
          (id && listed.has(id)) ||
          followed.has(key)
        ) {
          continue
        }
        followed.add(key)
        try {
          const next = version
            ? await buildById(version)
            : id && pickBuild(await buildsOf(id))
          if (!next || !(version || fits(next, loaders))) missing.push(needed)
          if (next) await search(next)
        } catch (e) {
          failures.push(e)
        }
      }
    }
    await search(build)
    return { missing, failures }
  }
  return { buildFor, missingFor }
}

/** Each mod's Modrinth project by the name given. Null when the lookup fails. */
export const describeMods = async (
  names: string[],
  timeoutMs = lookupTimeoutMs,
): Promise<Map<string, ModProject> | null> => {
  const described = new Map<string, ModProject>()
  if (!names.length) return described
  try {
    const query = new URLSearchParams({ ids: JSON.stringify(names) })
    const signal = AbortSignal.timeout(timeoutMs)
    const found = projects.parse(await lookup(`/projects?${query}`, signal))
    for (const name of names) {
      const slug = name.toLowerCase()
      const project = found.find(
        (p) => p.id === name || p.slug.toLowerCase() === slug,
      )
      if (project) described.set(name, project)
    }
    return described
  } catch (e) {
    console.warn('Could not look up mods on Modrinth:', e)
    return null
  }
}

/**
 * The same for a save that restarts the server. Throws when the lookup fails,
 * because the image's installer does the same one at every start, and exits.
 */
const requireMods = async (names: string[]) => {
  const described = await describeMods(names, requiredLookupTimeoutMs)
  if (described) return described
  throw new Error(
    i18n(
      'Could not look up the mods on Modrinth. Nothing was saved. Try again later. The service log has the reason.',
    ),
  )
}

/**
 * The names in a stored list on which the installer exits: Modrinth no longer
 * has them, has them as something else than a mod, or spells them in another
 * case. What is not a plain name is left to the installer.
 */
export const notMods = async (mods: ModEntry[]): Promise<string[]> => {
  const names = mods.map((mod) => mod.slug)
  const found = await requireMods(names)
  return names.filter((name) => {
    const project = found.get(name)
    const isMod =
      project?.project_type === 'mod' &&
      [project.slug, project.id].includes(name)
    return plainName.test(name) && !isMod
  })
}

type Listed = Map<string, { mod: ModEntry; project?: ModProject }>

/** The entries by project ID, or by name for one that Modrinth doesn't have. */
const byProject = (mods: ModEntry[], projects: Map<string, ModProject>) => {
  const listed: Listed = new Map()
  for (const given of mods) {
    const project = projects.get(given.slug)
    const id = project?.id ?? given.slug.toLowerCase()
    const name =
      project && given.slug !== project.id && plainName.test(project.slug)
        ? project.slug
        : (project?.id ?? given.slug)
    const slug = listed.get(id)?.mod.slug ?? name
    listed.set(id, { mod: { ...given, slug }, project })
  }
  return listed
}

/** What a form accepts for `parseModAddress`, which also ignores case. */
export const modAddressPattern =
  '\\s*(?:(?:[Hh]ttps?://)?(?:[Ww]ww\\.)?[Mm]odrinth\\.com/(?:mod|plugin|datapack|project)/[^/?#\\s]+(?:[/?#]\\S*)?|[\\w!@$()`.+,"\\-\']{3,64})\\s*'

/**
 * A mod given by the address of one of its Modrinth pages, its slug or its ID.
 * Null for no text. Other text stands for itself, and no mod has such a name.
 */
export const parseModAddress = (text: string): ModEntry | null => {
  const address = text.trim()
  if (!address) return null
  const page =
    /^(?:https?:\/\/)?(?:www\.)?modrinth\.com\/(?:mod|plugin|datapack|project)\/([^/?#\s]+)(?:\/version\/([^/?#\s]+))?/i.exec(
      address,
    )
  try {
    const [slug, version] = (page ?? [])
      .slice(1)
      .map((part) => part && decodeURIComponent(part))
    if (slug) return version ? { slug, version } : { slug }
  } catch {
    // Not a valid address.
  }
  return { slug: address }
}

/** What has no build for the server: a mod, or one that a mod requires. */
type NoBuild = { name: string; neededBy?: string }
export type CheckedMods = {
  /**
   * One entry for each mod, the last one given for it, in the place of the
   * first. A mod that was found goes by its slug in the exact case, or by its
   * ID if that was given or the slug has a character that the installer could
   * misread.
   */
  mods: ModEntry[]
  /** Entries that Modrinth doesn't have, or that are not mods. */
  notMods: string[]
  noBuild: NoBuild[]
  /** The same, but the entry had all its problems in the list before. */
  alreadyNoBuild: NoBuild[]
  /** Mods whose version ID is that of a build for other Minecraft versions. */
  otherVersion: string[]
  /** Mods for which a lookup of builds failed. */
  notChecked: string[]
}

/**
 * The mods as they can be stored, and what is wrong with them: the installer
 * would exit, or the server can't run the build. `before` is the list that the
 * world has now for this loader and Minecraft version. Its server can run with
 * an entry that fails here, because this check is stricter than the installer.
 */
export const checkMods = async (
  mods: ModEntry[],
  loader: StandaloneModLoader,
  minecraftVersion: string,
  before: ModEntry[] = [],
): Promise<CheckedMods> => {
  const names = mods.length ? [...mods, ...before].map((mod) => mod.slug) : []
  const projects = await requireMods([...new Set(names)])
  const listed = byProject(mods, projects)
  const listedBefore = byProject(before, projects)
  const entries = [...listed.values()]
  const checked: CheckedMods = {
    mods: entries.map(({ mod }) => mod),
    notMods: [],
    noBuild: [],
    alreadyNoBuild: [],
    otherVersion: [],
    notChecked: [],
  }
  checked.notMods = entries
    .filter(({ project }) => project?.project_type !== 'mod')
    .map(({ mod }) => mod.slug)
  if (checked.notMods.length) return checked

  const loaders = buildLoaders(loader, minecraftVersion)
  const { buildFor, missingFor } = modBuilds(
    loaders,
    minecraftVersion,
    loader === 'neoforge' ? ['neoforge', 'forge'] : loaders,
  )
  // All that is wrong with an entry. It goes on after the first problem, because
  // the installer can take what this check refuses, and exit on the next one.
  const resolve = async (id: string, mod: ModEntry, list: Listed) => {
    // It cuts an entry at these.
    const [version, cut] = versionOf(mod)?.split(/\s*[,:#\n]/) ?? []
    const build = await buildFor(id, version)
    const runs = [...list.keys()].flatMap((id) =>
      alsoRuns(id, minecraftVersion),
    )
    const usable =
      cut === undefined &&
      build?.project_id === id &&
      fits(build, [...loaders, ...runs])
    // The installer takes a listed mod as it is listed.
    const needs = build && (await missingFor(build, list))
    const problems: (Requirement | 'no build')[] = needs?.missing ?? []
    return {
      build,
      problems: usable ? problems : ['no build' as const, ...problems],
      failures: needs?.failures ?? [],
    }
  }
  const results = await Promise.all(
    Array.from(listed, async ([id, { mod, project }]) => {
      const title = project?.title ?? mod.slug
      try {
        const { build, problems, failures } = await resolve(id, mod, listed)
        const earlier = listedBefore.get(id)?.mod
        const before =
          problems.length && earlier && sameVersion(earlier, mod)
            ? (await resolve(id, earlier, listedBefore)).problems
            : []
        const added = problems.filter(
          (problem) => !before.some((old) => utils.deepEqual(old, problem)),
        )
        // What could not be looked up may be another problem.
        if (!added.length && failures.length) throw failures[0]
        const problem = (added.length ? added : problems).at(0)
        const already = !added.length
        return { mod, title, failed: false as const, build, problem, already }
      } catch (e) {
        console.warn(`Could not check builds for ${mod.slug} on Modrinth:`, e)
        return { mod, title, failed: true as const }
      }
    }),
  )
  const required = await describeMods(
    results.flatMap(({ problem }) =>
      typeof problem === 'object' ? (problem.project_id ?? []) : [],
    ),
  )
  const nameOf = ({ project_id: id, file_name, version_id }: Requirement) => {
    const name = id ? (required?.get(id)?.title ?? id) : file_name
    return withVersion(name || i18n('an unnamed mod'), version_id)
  }
  for (const result of results) {
    const { mod, title, problem } = result
    const name = withVersion(title, versionOf(mod))
    if (result.failed) {
      checked.notChecked.push(title)
    } else if (problem) {
      checked[result.already ? 'alreadyNoBuild' : 'noBuild'].push(
        problem === 'no build'
          ? { name }
          : { name: nameOf(problem), neededBy: title },
      )
    } else if (!result.build?.game_versions.includes(minecraftVersion)) {
      checked.otherVersion.push(name)
    }
  }
  return checked
}

export const modGroups = [
  'performance',
  'worldgen',
  'gameplay',
  'utilities',
] as const
export type ModGroup = (typeof modGroups)[number]

const gameplayCategories = [
  'adventure',
  'cursed',
  'decoration',
  'economy',
  'equipment',
  'food',
  'game-mechanics',
  'magic',
  'minigame',
  'mobs',
  'storage',
  'technology',
  'transportation',
]

const groupFor = (categories: string[]): ModGroup => {
  if (categories.includes('optimization')) return 'performance'
  if (categories.includes('worldgen')) return 'worldgen'
  return categories.some((c) => gameplayCategories.includes(c))
    ? 'gameplay'
    : 'utilities'
}

// These can still be added by their address.
const notOffered = [
  // Connects to a public relay at every start, whichever addresses StartOS
  // allows.
  'e4mc',
  // These need a port of their own by default. The package opens none for mods.
  'bluemap',
  'dynmap',
  'geyser',
  'simple-voice-chat',
  // On Minecraft 26.4 and 26.4.1, about one new world in four hung while it was
  // made: https://github.com/Stardust-Labs-MC/Terralith/issues/280
  'terralith',
  // Needs Cloth Config on Fabric without saying so on Modrinth.
  'ct-overhaul-village',
  // NeoForge can't read its 1.4.33, the build for Minecraft 26.3 to 26.4.1.
  'vanilla-refresh',
]
// On these Minecraft versions, the server stops with these on at least one of
// the loaders. Most of their jars need what their Modrinth pages leave out:
// another mod, a newer mod, loader or Java, another Minecraft version, or in the
// case of Distant Horizons a server without Chunky. Trade Cycling's uses code
// that NeoForge has since removed.
const notOfferedOn = new Map<string, string[]>(
  Object.entries({
    'alternate-current': ['1.20.2'],
    'biomes-o-plenty': ['26.1.2', '26.2', '26.3'],
    'c2me-fabric': ['1.21.2'],
    debugify: ['1.20.5', '1.21'],
    distanthorizons: ['1.21.7'],
    'friends-and-foes': ['1.20.3'],
    lmd: ['1.21.2'],
    'lukis-grand-capitals': ['1.20.2'],
    skinshuffle: ['1.20.3'],
    supplementaries: ['1.21'],
    tectonic: ['1.20.1', '1.21.8', '1.21.9', '1.21.10', '1.21.11'],
    'trade-cycling': ['1.20.4'],
    travelersbackpack: ['1.21'],
    veinminer: ['1.20.1'],
  }),
)
// On older Minecraft versions, such mods are too many to list.
const oldestOffered = '1.20.1'
// NeoForge has only betas for these Minecraft versions, and some popular mods
// stop the server there, most of them because they need another NeoForge build.
const outgrownNeoForge = ['1.20.3', '1.20.5', '1.21.2', '26.1', '26.1.1']

// A few more than are shown get a build check, because not all of them pass it.
const groupSize = 8
const groupCandidates = 10

export type PopularMod = {
  slug: string
  title: string
  description: string
  /** Modrinth's `client_side`: whether players need the mod too. */
  players: string
  beta: boolean
}

/**
 * The most followed server mods on Modrinth with a release or a beta for this
 * loader and Minecraft version, without those in `except` and those above. Not
 * `complete` if Modrinth could not answer everything.
 */
export const popularMods = async (
  loader: StandaloneModLoader,
  minecraftVersion: string,
  except: string[],
): Promise<{ groups: Map<ModGroup, PopularMod[]>; complete: boolean }> => {
  const groups = new Map<ModGroup, PopularMod[]>(
    modGroups.map((group) => [group, []]),
  )
  if (
    isOlder(minecraftVersion, oldestOffered) ||
    (loader === 'neoforge' && outgrownNeoForge.includes(minecraftVersion))
  ) {
    return { groups, complete: true }
  }
  const loaders = buildLoaders(loader, minecraftVersion)
  const query = new URLSearchParams({
    index: 'follows',
    limit: '100',
    facets: JSON.stringify([
      ['project_type:mod'],
      loaders.map((l) => `categories:${l}`),
      // Without the quotes, Modrinth would read 26.10 as the number 26.1.
      [`versions:"${minecraftVersion}"`],
      ['server_side:required', 'server_side:optional'],
    ]),
  })
  const names = new Set(except.map((name) => name.toLowerCase()))
  const candidates = new Map(
    modGroups.map((group) => [group, [] as z.infer<typeof searchHit>[]]),
  )
  try {
    const { hits } = searchResult.parse(await lookup(`/search?${query}`))
    for (const result of hits) {
      const hit = searchHit.safeParse(result).data
      if (
        !hit ||
        hit.display_categories.includes('library') ||
        notOffered.includes(hit.slug) ||
        notOfferedOn.get(hit.slug)?.includes(minecraftVersion) ||
        // Such a mod is for players, and does little on a server.
        (hit.server_side !== 'required' &&
          (hit.server_side !== 'optional' || hit.client_side === 'required')) ||
        names.has(hit.slug.toLowerCase()) ||
        except.includes(hit.project_id)
      ) {
        continue
      }
      const group = candidates.get(groupFor(hit.display_categories))
      if (group && group.length < groupCandidates) group.push(hit)
    }
  } catch (e) {
    console.warn('Could not list popular mods on Modrinth:', e)
    return { groups, complete: false }
  }
  const { buildFor, missingFor } = modBuilds(loaders, minecraftVersion)
  const unchecked: string[] = []
  let failure: unknown
  await Promise.all(
    Array.from(candidates, async ([group, hits]) => {
      const mods = await Promise.all(
        hits.map(async (hit): Promise<PopularMod[]> => {
          try {
            // The search matches the loader and the version in separate builds.
            const build = await buildFor(hit.project_id)
            if (!build || build.version_type === 'alpha') return []
            const { missing, failures } = await missingFor(
              build,
              new Set([hit.project_id]),
            )
            if (missing.length) return []
            if (failures.length) throw failures[0]
            const { slug, title, description, client_side: players } = hit
            const beta = build.version_type === 'beta'
            return [{ slug, title, description, players, beta }]
          } catch (e) {
            unchecked.push(hit.slug)
            failure = e
            return []
          }
        }),
      )
      groups.set(group, mods.flat().slice(0, groupSize))
    }),
  )
  if (unchecked.length) {
    console.warn(
      `Could not check builds for ${unchecked.join(', ')} on Modrinth:`,
      failure,
    )
  }
  return { groups, complete: !unchecked.length }
}
