import { z } from '@start9labs/start-sdk'
import {
  bundledJavaVersion,
  type JavaVersion,
  type StandaloneModLoader,
  type StoreConfig,
  vanillaVersion,
} from './fileModels/store.json'

const lookupTimeoutMs = 5_000
const legacyNeoForgeMinecraftVersion = '1.20.1'
const fabricGameVersions = z.array(
  z.object({ version: z.string().min(1), stable: z.boolean() }),
)
const neoForgeBuilds = z.object({ versions: z.array(z.string()) })

const fetchJson = async (url: string): Promise<unknown> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(lookupTimeoutMs) })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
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

const neoforgeVersions = async (): Promise<string[]> => {
  const body = neoForgeBuilds.parse(
    await fetchJson(
      'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge',
    ),
  )
  // NeoForge ships Minecraft 1.20.1 under net.neoforged:forge.
  const versions = new Set([legacyNeoForgeMinecraftVersion])
  for (const build of body.versions) {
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

/** The version targeted by launch settings. Null for modpacks. */
export const minecraftVersionForLaunch = ({
  modLoader,
  modMinecraftVersion,
  loaderVersion,
}: Pick<StoreConfig, 'modLoader' | 'modMinecraftVersion' | 'loaderVersion'>):
  | string
  | null => {
  if (modLoader === 'vanilla') return vanillaVersion
  if (modLoader === 'modpack') return null

  // A NeoForge pin takes precedence except on the legacy Forge artifact.
  if (
    modLoader === 'neoforge' &&
    modMinecraftVersion !== legacyNeoForgeMinecraftVersion
  ) {
    const pinned = neoforgeMinecraftVersion(
      loaderVersion?.trim().replace(/-beta$/i, '') ?? '',
    )
    if (pinned) return pinned
  }
  return modMinecraftVersion
}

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

// Java 17 also runs 1.17's Java 16 bytecode.
const javaFloors: [number[], JavaVersion][] = [
  [[26], 'java25'],
  [[1, 20, 5], 'java21'],
  [[1, 17], 'java17'],
]

const javaForMinecraft = (version: string): JavaVersion | null => {
  const release = releaseParts(version)
  if (!release) return null
  return (
    javaFloors.find(
      ([floor]) => compareReleaseParts(release, floor) >= 0,
    )?.[1] ?? 'java8'
  )
}

/** Uses saved Java for modpacks and legacy non-release versions. */
export const javaVersionForLaunch = (store: StoreConfig): JavaVersion => {
  if (store.modLoader === 'vanilla') return bundledJavaVersion
  const version = minecraftVersionForLaunch(store)
  return (version ? javaForMinecraft(version) : null) ?? store.javaVersion
}
