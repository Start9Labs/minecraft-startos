import { randomUUID } from 'node:crypto'
import { type T, utils, z } from '@start9labs/start-sdk'
import {
  type Engine,
  type ModdedEngine,
  type ModEntry,
  moddedDefaultVersion,
  type StandaloneModLoader,
  storeJson,
  updateStore,
  type WorldSettings,
  worldSettings,
} from '../fileModels/store.json'
import { i18n } from '../i18n'
import {
  awaitsMods,
  chooseModsFirst,
  describeEngine,
  engineChangeError,
  enginePackPath,
  isPinned,
  loaderName,
  sameLineage,
  takesMods,
} from '../engines'
import {
  loaderBuildProblem,
  releaseName,
  supportedMinecraftVersions,
} from '../minecraftVersions'
import { checkMods, fabricApiUrl, isFabricApi, notMods } from '../modrinthMods'
import {
  maximumUploadBytes,
  pinnedPackUrl,
  removePackFile,
  resolveRemotePack,
  storeUploadedPack,
} from '../modpacks'
import { sdk } from '../sdk'
import { plainText } from '../utils'
import {
  changeWorldLayout,
  setAsideInstance,
  worldExists,
  worldLayoutStopped,
} from '../worlds'

const { InputSpec, Value, Variants } = sdk

const maximumExclusionsBytes = 64 * 1024

type MinecraftVersions = Record<StandaloneModLoader, string[] | null>

export const listMinecraftVersions = async (): Promise<MinecraftVersions> => {
  const [neoforge, fabric] = await Promise.all([
    supportedMinecraftVersions('neoforge'),
    supportedMinecraftVersions('fabric'),
  ])
  return { neoforge, fabric }
}

/**
 * The world that a form is for. The parser fills it in, so that the save knows
 * it whatever the caller sends.
 */
export const worldField = (world: string) =>
  Value.hidden(
    z
      .any()
      .optional()
      .transform(() => world),
  )

export const refuseOtherWorld = (world: string, configured: string) => {
  if (world !== configured) {
    throw new Error(
      i18n(
        'This form was for the world "${world}", which is no longer the configured one, so nothing was saved. Open the form again.',
        { world },
      ),
    )
  }
}

// The list is newest first; each loader opens on the saved version, or on its
// own newest stable release.
const minecraftVersionField = (
  loader: StandaloneModLoader,
  versions: string[] | null,
  saved: string | undefined,
) => {
  const listed = saved ? versions?.includes(saved) : versions?.length
  const versionName = i18n('Version')
  const manual = InputSpec.of({
    version: Value.text({
      name: versionName,
      required: true,
      default: saved ?? moddedDefaultVersion,
      placeholder: moddedDefaultVersion,
    }),
  })
  const variants: Record<string, { name: string; spec: typeof manual }> = {}
  if (versions?.length) {
    variants.listed = {
      name: i18n('Choose a stable release'),
      spec: InputSpec.of({
        version: Value.select({
          name: versionName,
          default: listed && saved ? saved : versions[0],
          values: Object.fromEntries(versions.map((v) => [v, v])),
          footnote: i18n(
            '${loader} supports these versions. Your mods may not support all of them.',
            { loader: loaderName(loader) },
          ),
        }),
      }),
    }
  }
  variants.manual = { name: i18n('Enter a version'), spec: manual }

  return Value.union({
    name: i18n('Minecraft Version'),
    description: i18n(
      'Minecraft version for the modded server. It must be supported by the loader and the mods. The server runs on the Java this version needs. Every client must run this version.',
    ),
    default: listed ? 'listed' : 'manual',
    variants: Variants.of(variants),
  })
}

// A blank pin would not keep the version where it is.
export const notBlank = {
  regex: '.*\\S.*',
  description: i18n('Enter a version, or choose another option.'),
}

const loaderVersionField = (loader: StandaloneModLoader) => {
  const newest = {
    name: i18n('Latest release (recommended)'),
    spec: InputSpec.of({}),
  }
  const exact = {
    name: i18n('Pin a specific version'),
    spec: InputSpec.of({
      build: Value.text({
        name: i18n('Build'),
        footnote:
          loader === 'fabric'
            ? i18n(
                'The newest Fabric API can need a newer loader than the one you pin, so the package does not add it by itself then. If a mod needs it, add it under Choose Mods. If the server does not start because the loader is too old, choose a newer version or Latest release.',
              )
            : null,
        required: true,
        default: null,
        placeholder: loader === 'neoforge' ? '26.3.0.119' : '0.20.1',
        masked: false,
        patterns: [notBlank],
      }),
    }),
  }
  return loader === 'neoforge'
    ? Value.union({
        name: i18n('NeoForge Version'),
        description: i18n(
          'Latest release and Latest beta are looked up again on every start, and Latest beta stays on betas even after a release. Pin a specific version to keep the server on it across restarts.',
        ),
        default: 'newest',
        variants: Variants.of({
          newest,
          beta: { name: i18n('Latest beta'), spec: InputSpec.of({}) },
          exact,
        }),
      })
    : Value.union({
        name: i18n('Fabric Loader Version'),
        description: i18n(
          'The latest release is looked up again on every start. Pin a specific version to keep the server on it across restarts.',
        ),
        default: 'newest',
        variants: Variants.of({ newest, exact }),
      })
}

const moddedSpec = (
  loader: StandaloneModLoader,
  versions: MinecraftVersions,
  saved: Engine | null,
) =>
  InputSpec.of({
    minecraftVersion: minecraftVersionField(
      loader,
      versions[loader],
      saved?.loader === loader ? saved.minecraftVersion : undefined,
    ),
    loaderVersion: loaderVersionField(loader),
  })

const modpackSpec = async (effects: T.Effects) =>
  InputSpec.of({
    source: Value.union({
      name: i18n('Modpack Source'),
      description: i18n(
        'Where to get the pack. A Modrinth pack is pinned to one version when saved; save a project again to move to its newest release. A direct .mrpack link is downloaded once and kept, like an upload.',
      ),
      default: 'url',
      variants: Variants.of({
        url: {
          name: i18n('Modrinth project or URL'),
          spec: InputSpec.of({
            url: Value.text({
              name: i18n('Modpack'),
              description: i18n(
                'A Modrinth modpack slug or project ID, a project page URL (its newest release), a version page URL (that version), or a direct URL to a .mrpack file.',
              ),
              required: true,
              default: null,
              placeholder: 'cobblemon-fabric',
              masked: false,
            }),
          }),
        },
        upload: {
          name: i18n('Upload a .mrpack file'),
          spec: InputSpec.of({
            file: Value.file({
              name: i18n('Modpack File'),
              // Validation must not replace the active pack before it succeeds.
              uploadId: await sdk.prepareUpload(effects, {
                volume: 'main',
                path: `.modpack-upload-${randomUUID()}.mrpack`,
                maxSize: maximumUploadBytes,
              }),
              description: i18n(
                'A .mrpack exported from a launcher. Uploads are limited to 512 MiB and kept on the server volume. Leave empty to keep the pack already uploaded and change only the options below.',
              ),
              extensions: ['.mrpack'],
              required: false,
            }),
          }),
        },
      }),
    }),
    forceResync: Value.toggle({
      name: i18n('Force Re-sync'),
      description: i18n(
        'Turn on to reinstall the pack on every start, for example after editing Exclude Files. It stays enabled until you turn it off.',
      ),
      default: false,
    }),
    excludeFiles: Value.textarea({
      name: i18n('Exclude Files'),
      description: i18n(
        'Optional. One entry per line. Use this only when a pack marks a client-only mod as server-compatible, which shows up as a crash on start naming that mod. Each entry is a case-insensitive substring of the file path.',
      ),
      required: false,
      default: null,
      placeholder: 'notenoughanimations',
      minLength: null,
      maxLength: maximumExclusionsBytes,
    }),
  })

/** `saved` is the engine that the form changes, if there is one. */
export const engineField = async (
  effects: T.Effects,
  versions: MinecraftVersions,
  saved: Engine | null = null,
) =>
  Value.union({
    name: i18n('Mod Loader'),
    description: i18n(
      '- Vanilla: plain Minecraft, no mods\n- NeoForge or Fabric: adds what Minecraft needs to run mods. Some mods exist for only one of the two. The server does not run a world that is new to one of them until you have chosen its mods under Choose Mods\n- Modrinth Modpack: a ready-made pack, installing its mods, configs and loader build together',
    ),
    default: 'vanilla',
    variants: Variants.of({
      vanilla: {
        name: i18n('Vanilla (no mods) — default'),
        spec: InputSpec.of({}),
      },
      neoforge: {
        name: i18n('NeoForge (recommended for mods)'),
        spec: moddedSpec('neoforge', versions, saved),
      },
      fabric: {
        name: i18n('Fabric'),
        spec: moddedSpec('fabric', versions, saved),
      },
      modpack: {
        name: i18n(
          'Modrinth Modpack (installs mods, configs and loader together)',
        ),
        spec: await modpackSpec(effects),
      },
    }),
  })

export type EngineChoice = Awaited<ReturnType<typeof engineField>>['_TYPE']

const toLoaderVersion = (loader: StandaloneModLoader, build = 'latest') => {
  const channel = build.toLowerCase()
  if (channel === 'latest') return { selection: 'newest' as const, value: {} }
  return loader === 'neoforge' && channel === 'beta'
    ? { selection: 'beta' as const, value: {} }
    : { selection: 'exact' as const, value: { build } }
}

/** The values with which `engineField` opens on an engine, and saves it unchanged. */
export const engineToInput = (engine: Engine, versions: MinecraftVersions) => {
  if (engine.loader === 'vanilla') {
    return { loader: { selection: 'vanilla' as const, value: {} } }
  }
  if (engine.loader === 'modpack') {
    const { source } = engine
    return {
      loader: {
        selection: 'modpack' as const,
        value: {
          source:
            source.kind === 'file'
              ? { selection: 'upload' as const, value: { file: null } }
              : {
                  selection: 'url' as const,
                  value: { url: pinnedPackUrl(source) },
                },
          excludeFiles: engine.excludeFiles ?? null,
          forceResync: engine.forceResync,
        },
      },
    }
  }
  const { loader, minecraftVersion: version, build } = engine
  return {
    loader: {
      selection: loader,
      value: {
        minecraftVersion: {
          selection: versions[loader]?.includes(version) ? 'listed' : 'manual',
          value: { version },
        },
        loaderVersion: toLoaderVersion(loader, build),
      },
    },
  }
}

type LoaderVersion = Extract<
  EngineChoice,
  { selection: StandaloneModLoader }
>['value']['loaderVersion']

/**
 * The build to store. Older versions took `latest` or `Beta` as text, and such
 * a build stays as it is, because a changed engine restarts the server.
 */
const toBuild = (
  loader: StandaloneModLoader,
  chosen: LoaderVersion,
  saved: string | undefined,
) => {
  if (chosen.selection === 'exact') return chosen.value.build.trim()
  if (toLoaderVersion(loader, saved).selection === chosen.selection) {
    return saved
  }
  return chosen.selection === 'beta' ? 'beta' : undefined
}

type PackChoice = Extract<EngineChoice, { selection: 'modpack' }>['value']
type PackEngine = Extract<Engine, { loader: 'modpack' }>

const resolvePack = async (
  source: PackChoice['source'],
  keep: PackEngine | null,
) => {
  if (source.selection === 'upload') {
    if (source.value.file) return storeUploadedPack(source.value.file)
    if (keep?.source.kind === 'file') return keep
    throw new Error(
      i18n('Choose a .mrpack file to upload, or give a URL instead.'),
    )
  }
  const ref = source.value.url.trim()
  if (keep?.source.kind === 'modrinth' && ref === pinnedPackUrl(keep.source)) {
    return keep
  }
  return resolveRemotePack(ref)
}

const engineFromInput = async (
  choice: EngineChoice,
  keep: Engine | null,
): Promise<Engine> => {
  if (choice.selection === 'vanilla') {
    return keep?.loader === 'vanilla' ? keep : { loader: 'vanilla' }
  }
  if (choice.selection === 'modpack') {
    const { source, forceResync } = choice.value
    const excludeFiles = choice.value.excludeFiles?.trim() || undefined
    if (
      excludeFiles &&
      Buffer.byteLength(excludeFiles, 'utf8') > maximumExclusionsBytes
    ) {
      throw new Error(i18n('Exclude Files must be no larger than 64 KiB.'))
    }
    const pack = await resolvePack(
      source,
      keep?.loader === 'modpack' ? keep : null,
    )
    return { ...pack, loader: 'modpack', excludeFiles, forceResync }
  }
  const loader = choice.selection
  const { minecraftVersion, loaderVersion } = choice.value
  const saved = takesMods(keep) ? keep : null
  return {
    ...saved,
    loader,
    minecraftVersion: releaseName(minecraftVersion.value.version),
    build: toBuild(
      loader,
      loaderVersion,
      saved?.loader === loader ? saved.build : undefined,
    ),
  }
}

const notChecked = (names: string[]) =>
  i18n(
    'These could not be checked: ${names}. If the server does not start, look for them in the service log.',
    { names: names.map(plainText).join(', ') },
  )

/** What an action shows after a save: the next step, and what to know. */
export const saveResult = (notes: string[], next?: string) =>
  next || notes.length
    ? {
        version: '1' as const,
        title: next ? i18n('Next: Choose Mods') : i18n('Saved, With a Warning'),
        message: [...(next ? [next] : []), ...notes].join('\n\n'),
        result: null,
      }
    : null

/**
 * The image's installer exits on a loader build it can't resolve, every start.
 * Returns what to know when the build could not be looked up.
 */
const refuseMissingBuild = async (engine: ModdedEngine) => {
  const problem = await loaderBuildProblem(
    engine.loader,
    engine.minecraftVersion,
    engine.build,
  )
  if (problem === 'no-builds') {
    throw new Error(
      i18n(
        '${loader} has no build for Minecraft ${version}, so the server would not start. Check the version number, or choose another Minecraft version.',
        {
          loader: loaderName(engine.loader),
          version: engine.minecraftVersion,
        },
      ),
    )
  }
  if (problem === 'only-betas') {
    throw new Error(
      i18n(
        'NeoForge has only beta builds for Minecraft ${version}. To use the newest one, choose Latest beta under NeoForge Version. Otherwise choose another Minecraft version.',
        { version: engine.minecraftVersion },
      ),
    )
  }
  if (problem === 'no-betas') {
    throw new Error(
      i18n(
        'NeoForge has no beta builds for Minecraft ${version}. Choose Latest release under NeoForge Version instead.',
        { version: engine.minecraftVersion },
      ),
    )
  }
  if (problem === 'no-such-build') {
    throw new Error(
      i18n(
        '${loader} has no build ${build} for Minecraft ${version} that the server can install. Check the build number, or enter another one.',
        {
          loader: loaderName(engine.loader),
          version: engine.minecraftVersion,
          build: engine.build ?? 'latest',
        },
      ),
    )
  }
  return problem ? [notChecked([describeEngine(engine)])] : []
}

const refuseNotMods = (names: string[]) => {
  if (!names.length) return
  throw new Error(
    i18n(
      'Not mods on Modrinth: ${mods}. Correct or remove them under Choose Mods. A modpack goes under Mod Loader instead.',
      { mods: names.join(', ') },
    ),
  )
}

/**
 * The mods as they can be stored, and what to know about them. Throws on what
 * the server can't install; `advice` says what to do about a missing build.
 * `before` is the list that the world has now, for the same loader and
 * Minecraft version. A mod without a build does not block a save if it had the
 * same problem with that list, because the server may run all the same. Without
 * `before`, the world moves, and a mod that is pinned to a build for another
 * Minecraft version does not move with it.
 */
export const installableMods = async (
  { loader, minecraftVersion }: ModdedEngine,
  mods: ModEntry[],
  advice: string,
  before?: ModEntry[],
): Promise<{ mods: ModEntry[]; notes: string[] }> => {
  const checked = await checkMods(mods, loader, minecraftVersion, before)
  refuseNotMods(checked.notMods)
  const named = (missing: typeof checked.noBuild) =>
    missing.map(({ name, neededBy: mod }) =>
      mod
        ? i18n('${library} (needed by ${mod})', { library: name, mod })
        : name,
    )
  const noMatch = (names: string[]) =>
    i18n(
      'These mods have no matching build on Modrinth for ${loader} and Minecraft ${version}: ${mods}.',
      {
        loader: loaderName(loader),
        version: minecraftVersion,
        mods: names.join(', '),
      },
    )
  const refused = [
    ...named(checked.noBuild),
    ...(before ? [] : checked.otherVersion),
  ]
  if (refused.length) {
    throw new Error(
      `${noMatch(refused)} ${i18n('Nothing was saved.')} ${advice}`,
    )
  }
  const notes: string[] = []
  if (checked.alreadyNoBuild.length) {
    notes.push(
      `${noMatch(named(checked.alreadyNoBuild).map(plainText))} ${i18n('The world had this problem before the save. If the server does not start, change or remove these mods, or the ones that need them.')}`,
    )
  }
  if (checked.otherVersion.length) {
    notes.push(
      i18n(
        'These mods are pinned to a build for another Minecraft version: ${mods}. If the server does not start, change or remove them.',
        { mods: checked.otherVersion.map(plainText).join(', ') },
      ),
    )
  }
  if (checked.notChecked.length) notes.push(notChecked(checked.notChecked))
  return { mods: checked.mods, notes }
}

export const changedMeanwhile = () =>
  new Error(
    i18n(
      'The settings were changed during the save, so nothing was saved. Open the form again.',
    ),
  )

const pinsFabric = (engine: Engine | null) =>
  engine?.loader === 'fabric' && isPinned(engine.loader, engine.build)

/**
 * Saves a compatible engine without replacing its predecessor on rejection.
 * Returns what the action shows. Choose Mods is the next step only for the
 * configured world, so not when `selected` is false.
 */
export const saveWorldEngine = async (
  effects: T.Effects,
  world: string,
  choice: EngineChoice,
  current: WorldSettings,
  selected = true,
) => {
  const { engine: previous } = current
  const engine = await engineFromInput(choice, previous)
  const notes: string[] = []
  if (takesMods(engine)) {
    // Engine rules first, so their errors win; the lookups stay outside the
    // layout lock, which re-checks the rules below.
    const ruleError = await engineChangeError(
      world,
      previous,
      engine,
      await worldExists(world),
    )
    if (ruleError) throw new Error(ruleError)
    // Before the mods: Modrinth would blame them for a wrong Minecraft version.
    notes.push(...(await refuseMissingBuild(engine)))
    const stays =
      takesMods(previous) &&
      previous.loader === engine.loader &&
      previous.minecraftVersion === engine.minecraftVersion
    if (engine.mods && !stays) {
      const checked = await installableMods(
        engine,
        engine.mods,
        i18n(
          'Choose another Minecraft version. Or stop Minecraft, change your mods in Choose Mods, then save again.',
        ),
      )
      engine.mods = checked.mods
      notes.push(...checked.notes)
    } else if (engine.mods && engine.build !== previous?.build) {
      refuseNotMods(await notMods(engine.mods))
    }
    if (engine.mods?.length && pinsFabric(engine) && !pinsFabric(previous)) {
      const notAdded = i18n(
        'With a pinned version, the package does not add Fabric API by itself. If a mod needs it, add [Fabric API](${url}) under Choose Mods.',
        { url: fabricApiUrl },
      )
      const tooOld = i18n(
        'If the server does not start because the loader is too old for Fabric API or a mod, choose a newer version or Latest release under Mod Loader.',
      )
      notes.push(
        engine.mods.some(isFabricApi) ? tooOld : `${notAdded} ${tooOld}`,
      )
    }
  }
  const previousFile = enginePackPath(previous)
  const nextFile = enginePackPath(engine)
  const storedFile = async () =>
    enginePackPath(
      worldSettings(await storeJson.read().once(), world)?.engine ?? null,
    )
  await changeWorldLayout(async () => {
    try {
      const hasSave = await worldExists(world)
      const error = await engineChangeError(world, previous, engine, hasSave)
      if (error) throw new Error(error)
      const held = awaitsMods(previous)
      if (previous && !hasSave && !(await worldLayoutStopped(effects, held))) {
        throw new Error(
          held
            ? i18n('Minecraft is still stopping. Try again in a minute.')
            : i18n(
                'Stop Minecraft before changing the engine of a world with no save.',
              ),
        )
      }
      await updateStore(effects, async (store) => {
        const stored = worldSettings(store, world)
        const saved = stored?.engine ?? null
        // The checks above were for a change from the engine that was read.
        if (!utils.deepEqual(saved, previous)) throw changedMeanwhile()
        // After the last check, so that a refusal leaves the folder in place.
        if (previous && !hasSave && !sameLineage(previous, engine)) {
          await setAsideInstance(world)
        }
        const settings: WorldSettings = { ...(stored ?? current), engine }
        return { ...store, worlds: { ...store.worlds, [world]: settings } }
      })
    } catch (error) {
      // The new store can be in place already, and then the world needs the
      // file. It also stays if the store can't be read.
      if (
        nextFile &&
        nextFile !== previousFile &&
        (await storedFile().catch(() => nextFile)) !== nextFile
      ) {
        await removePackFile(nextFile)
      }
      throw error
    }
  })
  if (previousFile && previousFile !== nextFile)
    await removePackFile(previousFile)
  return saveResult(
    notes,
    selected && awaitsMods(engine)
      ? plainText(await chooseModsFirst(world))
      : undefined,
  )
}
