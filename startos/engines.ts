import {
  bundledJavaVersion,
  type Engine,
  type JavaVersion,
  type ModdedEngine,
  type ModLoader,
  moddedDefaultVersion,
  type StandaloneModLoader,
  vanillaVersion,
} from './fileModels/store.json'
import { i18n } from './i18n'
import {
  compareMinecraftVersions,
  isOlder,
  isMinecraftRelease,
  javaForMinecraft,
  legacyNeoForgeMinecraftVersion,
  neoforgeBuildMinecraftVersion,
} from './minecraftVersions'
import { readInstallation, worldExists, worldMinecraftVersion } from './worlds'

export const loaderName = (loader: ModLoader | 'forge' | 'quilt'): string =>
  ({
    vanilla: i18n('Vanilla'),
    neoforge: 'NeoForge',
    fabric: 'Fabric',
    forge: 'Forge',
    quilt: 'Quilt',
    modpack: i18n('Modrinth Modpack'),
  })[loader]

export const engineMinecraftVersion = (engine: Engine): string =>
  engine.loader === 'vanilla' ? vanillaVersion : engine.minecraftVersion

export const engineJava = (engine: Engine): JavaVersion =>
  engine.loader === 'vanilla'
    ? bundledJavaVersion
    : (javaForMinecraft(engine.minecraftVersion) ?? bundledJavaVersion)

export const isPinned = (
  loader: StandaloneModLoader,
  build?: string,
): boolean => {
  const selector = build?.trim().toLowerCase()
  return Boolean(
    selector &&
    selector !== 'latest' &&
    !(loader === 'neoforge' && selector === 'beta'),
  )
}

/** Whether the mods of a world with this engine are chosen here. */
export const takesMods = (
  engine: Engine | null | undefined,
): engine is ModdedEngine =>
  engine?.loader === 'neoforge' || engine?.loader === 'fabric'

/**
 * Whether Choose Mods has yet to be run for a world on NeoForge or Fabric. It
 * must not start before that: mods normally add nothing to land that exists.
 */
export const awaitsMods = (engine: Engine | null | undefined): boolean =>
  takesMods(engine) && !engine.mods

export const chooseModsFirst = async (world: string): Promise<string> => {
  const first = i18n(
    'Choose the mods for the world "${world}" before it starts. To start it without mods, submit the form without switching any on.',
    { world },
  )
  return (await worldExists(world))
    ? `${first} ${i18n('This world has a save. If mods added anything to it, choose those mods too, because without them Minecraft deletes their blocks and items for good.')}`
    : first
}

export const noEngineYet = (world: string): string =>
  i18n(
    'The world "${world}" has no engine yet. Set one with Set World Engine.',
    { world },
  )

export const describeEngine = (engine: Engine): string => {
  const version = engineMinecraftVersion(engine)
  if (engine.loader === 'modpack') {
    return `${i18n('Modpack ${name}', { name: engine.packName })} · ${i18n('Minecraft ${version}', { version })}`
  }
  const build =
    engine.loader === 'vanilla' || !engine.build ? '' : ` (${engine.build})`
  return `${loaderName(engine.loader)} ${version}${build}`
}

export const neoForgeVersionError = (
  minecraftVersion: string,
  build: string | undefined,
): string | null => {
  if (minecraftVersion === legacyNeoForgeMinecraftVersion) return null
  const target = neoforgeBuildMinecraftVersion(build)
  return target && compareMinecraftVersions(target, minecraftVersion) !== 0
    ? i18n(
        'This NeoForge build is for Minecraft ${target}. Choose that Minecraft version or a different NeoForge build.',
        { target },
      )
    : null
}

/** Why an engine cannot run at all, whatever world it is for. */
export const engineError = (engine: Engine): string | null => {
  if (engine.loader === 'vanilla') return null
  if (!isMinecraftRelease(engine.minecraftVersion)) {
    return i18n('Enter a Minecraft release number, such as ${example}.', {
      example: moddedDefaultVersion,
    })
  }
  return engine.loader === 'neoforge'
    ? neoForgeVersionError(engine.minecraftVersion, engine.build)
    : null
}

export const sameLineage = (current: Engine, next: Engine): boolean => {
  if (current.loader !== next.loader) return false
  if (current.loader !== 'modpack' || next.loader !== 'modpack') return true
  if (current.packLoader !== next.packLoader) return false
  return current.source.kind === 'modrinth' && next.source.kind === 'modrinth'
    ? current.source.project === next.source.project
    : current.packName === next.packName
}

const downgradeError = (world: string, target: string, floor: string) =>
  isOlder(target, floor)
    ? i18n(
        'The world "${world}" is on Minecraft ${floor}, and Minecraft ${target} cannot safely open it. Use Create World to start a world on ${target}.',
        { world, floor, target },
      )
    : null

const savedVersionError = (
  world: string,
  target: string,
  saved: string | null,
) =>
  saved && isMinecraftRelease(saved)
    ? downgradeError(world, target, saved)
    : i18n(
        'Cannot determine the Minecraft release that last saved "${world}".',
        { world },
      )

/** A generated save may only open on a verified same or newer Minecraft release. */
export const engineBootError = async (world: string, engine: Engine) =>
  engineError(engine) ??
  ((await worldExists(world))
    ? savedVersionError(
        world,
        engineMinecraftVersion(engine),
        await worldMinecraftVersion(world),
      )
    : null)

/**
 * A staged world may change lineage; a generated world may only gain its first
 * loader. Except for a modpack, a stored engine counts only once the image has
 * installed it: until then, the server has not opened the world on it.
 */
export const engineChangeError = async (
  world: string,
  current: Engine | null,
  next: Engine,
  hasSave: boolean,
): Promise<string | null> => {
  const invalid = engineError(next)
  if (invalid) return invalid
  if (!hasSave) return null
  const target = engineMinecraftVersion(next)
  const saved = await worldMinecraftVersion(world)
  const savedError = savedVersionError(world, target, saved)
  if (savedError || !current) return savedError
  const installed =
    current.loader === 'modpack'
      ? {}
      : await readInstallation(world, current.loader)
  if (!installed) return null
  // Before 26.4:1, all worlds shared one server folder, and the update left its
  // files with the selected one. So an installation can be from another server
  // than the one that last saved this world: it is, if its version is older than
  // the save's. If its version is newer than the stored one, the stored one counts,
  // but the loader still does: this world may have run on it too.
  const stored = engineMinecraftVersion(current)
  const { minecraftVersion } = installed
  if (saved && minecraftVersion && isOlder(minecraftVersion, saved)) return null
  // level.dat alone is not enough: an old server, such as Minecraft 1.15.2, can
  // change land before it names its version there.
  const error = downgradeError(
    world,
    target,
    minecraftVersion && !isOlder(stored, minecraftVersion)
      ? minecraftVersion
      : stored,
  )
  if (error) return error
  if (current.loader !== 'vanilla' && !sameLineage(current, next)) {
    return i18n(
      'The world "${world}" is on ${current}. Moving it to ${next} can break it; use Create World to start a world on ${next}.',
      {
        world,
        current:
          current.loader === 'modpack'
            ? describeEngine(current)
            : loaderName(current.loader),
        next: describeEngine(next),
      },
    )
  }
  return null
}

export const enginePackPath = (engine: Engine | null) =>
  engine?.loader === 'modpack' && engine.source.kind === 'file'
    ? engine.source.path
    : null
