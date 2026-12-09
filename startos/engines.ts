import {
  bundledJavaVersion,
  type Engine,
  type JavaVersion,
  type ModLoader,
  moddedDefaultVersion,
  vanillaVersion,
} from './fileModels/store.json'
import { i18n } from './i18n'
import {
  compareMinecraftVersions,
  isMinecraftRelease,
  javaForMinecraft,
  legacyNeoForgeMinecraftVersion,
  neoforgeBuildMinecraftVersion,
} from './minecraftVersions'
import { worldExists, worldMinecraftVersion } from './worlds'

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

// A world can gain a loader, but never trade one loader or pack for another.
const keepsLineage = (current: Engine, next: Engine): boolean => {
  if (current.loader === 'vanilla') return true
  if (current.loader !== next.loader) return false
  if (current.loader !== 'modpack' || next.loader !== 'modpack') return true
  if (current.packLoader !== next.packLoader) return false
  return current.source.kind === 'modrinth' && next.source.kind === 'modrinth'
    ? current.source.project === next.source.project
    : current.packName === next.packName
}

const downgradeError = (world: string, target: string, floor: string) =>
  (compareMinecraftVersions(target, floor) ?? 0) < 0
    ? i18n(
        'The world "${world}" is on Minecraft ${floor}, and Minecraft ${target} cannot safely open it. Use Create World to start a world on ${target}.',
        { world, floor, target },
      )
    : null

const savedVersionError = async (world: string, target: string) => {
  const saved = await worldMinecraftVersion(world)
  return saved && isMinecraftRelease(saved)
    ? downgradeError(world, target, saved)
    : i18n(
        'Cannot determine the Minecraft release that last saved "${world}".',
        { world },
      )
}

/** A generated save may only open on a verified same or newer Minecraft release. */
export const engineBootError = async (world: string, engine: Engine) =>
  engineError(engine) ??
  ((await worldExists(world))
    ? await savedVersionError(world, engineMinecraftVersion(engine))
    : null)

/** A staged world may change lineage; a generated world may only gain its first loader. */
export const engineChangeError = async (
  world: string,
  current: Engine | null,
  next: Engine,
): Promise<string | null> => {
  const invalid = engineError(next)
  if (invalid) return invalid
  if (!(await worldExists(world))) return null
  const target = engineMinecraftVersion(next)
  const error =
    (await savedVersionError(world, target)) ??
    (current && downgradeError(world, target, engineMinecraftVersion(current)))
  if (error) return error
  if (current && !keepsLineage(current, next)) {
    return i18n(
      'The world "${world}" runs on ${current}. Moving it to ${next} can break it; use Create World to start a world on ${next}.',
      {
        world,
        current: describeEngine(current),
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
