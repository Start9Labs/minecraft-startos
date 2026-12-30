import { z } from '@start9labs/start-sdk'
import type { JavaVersion, StandaloneModLoader } from './fileModels/store.json'

const lookupTimeoutMs = 5_000
// NeoForge ships Minecraft 1.20.1 under net.neoforged:forge.
export const legacyNeoForgeMinecraftVersion = '1.20.1'
const fabricGameVersions = z.array(
  z.object({ version: z.string().min(1), stable: z.boolean() }),
)
const fabricLoaderBuilds = z.array(
  z.object({ loader: z.object({ version: z.string(), stable: z.boolean() }) }),
)
// NeoForge always has builds, so an empty list is a fault, not an answer.
const neoForgeBuilds = z.object({ versions: z.array(z.string()).min(1) })

const fetchJson = async (
  url: string,
  acceptedError?: number,
): Promise<unknown> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(lookupTimeoutMs) })
  if (!res.ok && res.status !== acceptedError) {
    throw new Error(`${url}: HTTP ${res.status}`)
  }
  return res.json()
}

const fabricVersions = async (): Promise<string[]> => {
  const body = fabricGameVersions.parse(
    await fetchJson('https://meta.fabricmc.net/v2/versions/game'),
  )
  return body.filter((v) => v.stable).map((v) => v.version)
}

// NeoForge adds a fourth component for year-based builds.
export const neoforgeMinecraftVersion = (build: string): string | null => {
  if (!/^\d+(\.\d+){2,3}$/.test(build)) return null
  const parts = build.split('.')
  const [major, minor, patch] = parts.length === 3 ? ['1', ...parts] : parts
  return patch === '0' ? `${major}.${minor}` : `${major}.${minor}.${patch}`
}

const listNeoForgeBuilds = async (
  artifact: 'neoforge' | 'forge',
): Promise<string[]> => {
  const body = neoForgeBuilds.parse(
    await fetchJson(
      `https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/${artifact}`,
    ),
  )
  return body.versions
}

const neoforgeVersions = async (): Promise<string[]> => {
  const versions = new Set([legacyNeoForgeMinecraftVersion])
  for (const build of await listNeoForgeBuilds('neoforge')) {
    const mc = neoforgeMinecraftVersion(build)
    if (mc) versions.add(mc)
  }
  return [...versions].sort((a, b) =>
    b.localeCompare(a, 'en', { numeric: true }),
  )
}

// The release list does not restrict manual entry.
export const supportedMinecraftVersions = async (
  loader: StandaloneModLoader,
): Promise<string[] | null> => {
  try {
    const versions =
      loader === 'neoforge' ? await neoforgeVersions() : await fabricVersions()
    return versions.length ? versions : null
  } catch (e) {
    console.warn(`Could not list Minecraft versions for ${loader}:`, e)
    return null
  }
}

/** A release as Minecraft names it. For NeoForge, the installer also takes 26.3.0 for 26.3. */
export const releaseName = (version: string): string =>
  version.trim().replace(/^(\d+\.\d+)\.0$/, '$1')

const releaseParts = (version: string): number[] | null => {
  const trimmed = version.trim()
  if (!/^\d+(?:\.\d+){1,2}$/.test(trimmed)) return null
  const parts = trimmed.split('.').map(Number)
  return parts.every(Number.isSafeInteger) ? parts : null
}

export const isMinecraftRelease = (version: string): boolean =>
  releaseParts(version) !== null

const compareReleaseParts = (left: number[], right: number[]): number => {
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff) return Math.sign(diff)
  }
  return 0
}

/** Orders two release names; null when either is not a release number. */
export const compareMinecraftVersions = (
  a: string,
  b: string,
): number | null => {
  const [left, right] = [releaseParts(a), releaseParts(b)]
  return left && right ? compareReleaseParts(left, right) : null
}

/** Whether a version is older; false when either is not a release number. */
export const isOlder = (version: string, than: string): boolean =>
  compareMinecraftVersions(version, than) === -1

// Mojang's javaVersion.majorVersion floors; Java 17 also runs 1.17's Java 16.
const javaFloors: [number[], JavaVersion][] = [
  [[26], 'java25'],
  [[1, 20, 5], 'java21'],
  [[1, 17], 'java17'],
]

export const javaForMinecraft = (version: string): JavaVersion | null => {
  const release = releaseParts(version)
  if (!release) return null
  return (
    javaFloors.find(
      ([floor]) => compareReleaseParts(release, floor) >= 0,
    )?.[1] ?? 'java8'
  )
}

/** The release an exact NeoForge build installs, regardless of its qualifier. */
export const neoforgeBuildMinecraftVersion = (
  build: string | undefined,
): string | null =>
  build ? neoforgeMinecraftVersion(build.trim().split('-', 1)[0]) : null

// The image's installer (mc-image-helper) exits when it can't resolve the
// loader build, so the server would restart forever. These lookups mirror how
// it resolves one; recheck them against its resolvers when the image is bumped.

type LoaderBuildProblem =
  | 'no-builds'
  | 'only-betas'
  | 'no-betas'
  | 'no-such-build'
  | 'not-checked'

// The installer takes only #.#.# builds, and Fabric has no unattended server
// launcher for those older than 0.12.
const isInstallableFabricBuild = (build: string): boolean =>
  /^\d+(\.\d+){2}$/.test(build) &&
  compareReleaseParts(build.split('.').map(Number), [0, 12]) >= 0

const fabricBuildProblem = async (
  minecraftVersion: string,
  build: string,
): Promise<LoaderBuildProblem | null> => {
  // For a Minecraft version it lacks, Fabric answers HTTP 400 and an empty list.
  const builds = fabricLoaderBuilds.parse(
    await fetchJson(
      `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(minecraftVersion)}`,
      400,
    ),
  )
  if (!builds.length) return 'no-builds'
  const found = builds.some(({ loader }) =>
    build === 'latest'
      ? loader.stable
      : loader.version === build && isInstallableFabricBuild(build),
  )
  return found ? null : 'no-such-build'
}

const legacyNeoForgeBuildProblem = async (
  build: string,
): Promise<LoaderBuildProblem | null> => {
  const prefix = `${legacyNeoForgeMinecraftVersion}-`
  const builds = (await listNeoForgeBuilds('forge')).filter((v) =>
    v.startsWith(prefix),
  )
  if (!builds.length) return 'no-builds'
  if (build === 'beta') return 'no-betas'
  return build === 'latest' || builds.includes(prefix + build)
    ? null
    : 'no-such-build'
}

const neoForgeBuildProblem = async (
  minecraftVersion: string,
  build: string,
): Promise<LoaderBuildProblem | null> => {
  // Plain and -beta builds count; any other qualifier, such as -alpha, does not.
  const builds = (await listNeoForgeBuilds('neoforge'))
    .map((v) => ({
      number: v.replace(/-beta$/, ''),
      beta: v.endsWith('-beta'),
    }))
    .filter(
      ({ number }) => neoforgeMinecraftVersion(number) === minecraftVersion,
    )
  if (!builds.length) return 'no-builds'
  if (build === 'latest') {
    return builds.some(({ beta }) => !beta) ? null : 'only-betas'
  }
  if (build === 'beta') {
    return builds.some(({ beta }) => beta) ? null : 'no-betas'
  }
  const wanted = build.replace(/-beta$/, '')
  return builds.some(({ number }) => number === wanted) ? null : 'no-such-build'
}

/**
 * Why the installer could not resolve this loader build for the Minecraft
 * version, or the newest release when none is named. Null when it could, and
 * `not-checked` when the lookup fails.
 */
export const loaderBuildProblem = async (
  loader: StandaloneModLoader,
  minecraftVersion: string,
  build: string | undefined,
): Promise<LoaderBuildProblem | null> => {
  const wanted = build?.toLowerCase() || 'latest'
  try {
    if (loader === 'fabric') {
      return await fabricBuildProblem(minecraftVersion, wanted)
    }
    return minecraftVersion === legacyNeoForgeMinecraftVersion
      ? await legacyNeoForgeBuildProblem(wanted)
      : await neoForgeBuildProblem(minecraftVersion, wanted)
  } catch (e) {
    console.warn(`Could not check builds for ${loader}:`, e)
    return 'not-checked'
  }
}
