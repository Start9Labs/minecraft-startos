import { z } from '@start9labs/start-sdk'
import type { ModEntry, StandaloneModLoader } from './fileModels/store.json'
import { modrinthJson } from './modpacks'

// The image's installer (mc-image-helper's modrinth command) refuses to start
// when a listed project can't be resolved, so the server would restart
// forever. These lookups mirror how it resolves each entry; recheck them
// against its resolver when the image is bumped.

const lookupTimeoutMs = 5_000

const projects = z.array(
  z.object({ id: z.string(), slug: z.string(), project_type: z.string() }),
)
const versionById = z.object({ id: z.string() })
const projectVersions = z.array(
  z.object({
    version_number: z.string(),
    name: z.string(),
    version_type: z.string(),
  }),
)

// The version types the installer accepts for each channel.
const channelTypes = new Map([
  ['release', ['release']],
  ['beta', ['release', 'beta']],
  ['alpha', ['release', 'beta', 'alpha']],
])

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

// The installer reads an 8-character alphanumeric pin as a version ID.
const isVersionId = (pin: string) => /^[a-zA-Z0-9]{8}$/.test(pin)

export type UnavailableMods = {
  /** No such project on Modrinth, or a project that is not a mod. */
  notMods: string[]
  /** Two rows naming one project, such as its slug and its ID. */
  sameProject: [string, string] | null
  /** No build for the loader and Minecraft version on the mod's channel or pin. */
  noBuild: string[]
}

const lookup = (path: string) =>
  modrinthJson(path, AbortSignal.timeout(lookupTimeoutMs))

const versionsFor = async (
  projectId: string,
  loaders: string[],
  minecraftVersion: string,
) => {
  const query = new URLSearchParams({
    loaders: JSON.stringify(loaders),
    game_versions: JSON.stringify([minecraftVersion]),
  })
  const body = await lookup(
    `/project/${encodeURIComponent(projectId)}/version?${query}`,
  )
  return body === null ? [] : projectVersions.parse(body)
}

const hasBuild = async (
  projectId: string,
  version: string | undefined,
  loader: StandaloneModLoader,
  minecraftVersion: string,
): Promise<boolean> => {
  const selector = version?.trimEnd() || 'release'
  const types = channelTypes.get(selector.toLowerCase().replace(/\+$/, ''))
  // A version ID pin is installed as given, without a Minecraft version check.
  if (!types && isVersionId(selector)) {
    const body = await lookup(`/version/${encodeURIComponent(selector)}`)
    if (body === null) return false
    versionById.parse(body)
    return true
  }
  // NeoForge falls back to Forge builds only when there are no NeoForge ones.
  let versions = await versionsFor(projectId, [loader], minecraftVersion)
  if (!versions.length && loader === 'neoforge') {
    versions = await versionsFor(projectId, ['forge'], minecraftVersion)
  }
  if (types) return versions.some((v) => types.includes(v.version_type))
  if (selector.includes('*')) {
    return versions.some(
      (v) =>
        v.version_type === 'release' &&
        (matchesVersionPattern(v.version_number, selector) ||
          matchesVersionPattern(v.name, selector)),
    )
  }
  return versions.some(
    (v) => v.version_number === selector || v.name === selector,
  )
}

/**
 * Mods the installer could not resolve for this loader and Minecraft version.
 * A failed lookup leaves only the mods it covers unchecked.
 */
export const unavailableMods = async (
  mods: ModEntry[],
  loader: StandaloneModLoader,
  minecraftVersion: string,
): Promise<UnavailableMods | null> => {
  if (!mods.length) return { notMods: [], sameProject: null, noBuild: [] }
  let found: z.infer<typeof projects>
  try {
    found = projects.parse(
      await lookup(
        `/projects?${new URLSearchParams({ ids: JSON.stringify(mods.map((m) => m.slug)) })}`,
      ),
    )
  } catch (e) {
    console.warn('Could not look up mods on Modrinth:', e)
    return null
  }
  // The installer matches names exactly; "Clumps" fails where "clumps" works.
  const notMods: string[] = []
  const byProject = new Map<string, ModEntry>()
  // It also fails a project listed under both its slug and its ID.
  let sameProject: [string, string] | null = null
  for (const mod of mods) {
    const project = found.find((p) => p.id === mod.slug || p.slug === mod.slug)
    if (project?.project_type !== 'mod') {
      notMods.push(mod.slug)
      continue
    }
    const listed = byProject.get(project.id)
    if (listed) sameProject ??= [listed.slug, mod.slug]
    else byProject.set(project.id, mod)
  }
  if (notMods.length || sameProject) {
    return { notMods, sameProject, noBuild: [] }
  }
  const checks = await Promise.all(
    Array.from(byProject, async ([id, mod]) => {
      try {
        return (await hasBuild(id, mod.version, loader, minecraftVersion))
          ? null
          : mod.slug
      } catch (e) {
        console.warn(`Could not check builds for ${mod.slug} on Modrinth:`, e)
        return null
      }
    }),
  )
  return {
    notMods,
    sameProject,
    noBuild: checks.filter((slug): slug is string => slug !== null),
  }
}
