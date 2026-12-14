import { randomUUID } from 'node:crypto'
import { type T } from '@start9labs/start-sdk'
import {
  type Engine,
  type ModEntry,
  moddedDefaultVersion,
  type StandaloneModLoader,
  storeJson,
  type WorldSettings,
} from '../fileModels/store.json'
import { i18n } from '../i18n'
import {
  engineChangeError,
  enginePackPath,
  loaderName,
  sameLineage,
} from '../engines'
import { supportedMinecraftVersions } from '../minecraftVersions'
import { unavailableMods } from '../modrinthMods'
import {
  maximumUploadBytes,
  pinnedPackUrl,
  removePackFile,
  resolveRemotePack,
  storeUploadedPack,
} from '../modpacks'
import { sdk } from '../sdk'
import {
  changeWorldLayout,
  setAsideInstance,
  worldExists,
  worldLayoutStopped,
} from '../worlds'

const { InputSpec, Value, Variants, List } = sdk

const maximumExclusionsBytes = 64 * 1024

const modVersionField = Value.union({
  name: i18n('Version'),
  description: i18n(
    'Which build of the mod to install.\n- Latest release: the newest stable build\n- Latest beta: the newest beta or stable build, for mods that publish only betas\n- Latest alpha: the newest build of any kind\n- Pin a specific version: one exact build, by version number or Modrinth version ID',
  ),
  default: 'release',
  variants: Variants.of({
    release: {
      name: i18n('Latest release (recommended)'),
      spec: InputSpec.of({}),
    },
    beta: { name: i18n('Latest beta'), spec: InputSpec.of({}) },
    alpha: { name: i18n('Latest alpha'), spec: InputSpec.of({}) },
    pinned: {
      name: i18n('Pin a specific version'),
      spec: InputSpec.of({
        version: Value.text({
          name: i18n('Version or Modrinth version ID'),
          required: true,
          default: null,
          placeholder: '1.0.1',
          masked: false,
        }),
      }),
    },
  }),
})

// The list is newest first; each loader opens on its own newest stable release.
const minecraftVersionField = (versions: string[] | null) => {
  const versionName = i18n('Version')
  const manual = InputSpec.of({
    version: Value.text({
      name: versionName,
      required: true,
      default: moddedDefaultVersion,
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
          default: versions[0],
          values: Object.fromEntries(versions.map((v) => [v, v])),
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
    default: versions?.length ? 'listed' : 'manual',
    variants: Variants.of(variants),
  })
}

const moddedSpec = (loader: StandaloneModLoader, versions: string[] | null) =>
  InputSpec.of({
    minecraftVersion: minecraftVersionField(versions),
    loaderVersion: Value.text({
      name:
        loader === 'neoforge'
          ? i18n('NeoForge Version')
          : i18n('Fabric Loader Version'),
      description:
        loader === 'neoforge'
          ? i18n(
              'Optional. Enter a NeoForge build for the Minecraft version above. Leave empty to install the newest build for that version, re-checked on every start. NeoForge refuses clients on a different build, so pin it once players are set up.',
            )
          : i18n(
              'Optional. Leave empty to install the newest build, re-checked on every start. Pin it to keep the server on one build across restarts.',
            ),
      required: false,
      default: null,
      placeholder: loader === 'neoforge' ? '26.3.0.119' : '0.20.1',
      masked: false,
    }),
    mods: Value.list(
      List.obj(
        {
          name: i18n('Mods'),
          description: i18n(
            'Mods to install from Modrinth. Dependencies download automatically. Every client must install the client-required mods at matching versions.',
          ),
          default: [],
        },
        {
          spec: InputSpec.of({
            slug: Value.text({
              name: i18n('Modrinth Project Slug'),
              description: i18n(
                "The part of the mod's Modrinth address after /mod/, or its project ID. A row left empty is ignored.",
              ),
              required: false,
              default: null,
              placeholder: 'lithium',
              masked: false,
            }),
            version: modVersionField,
          }),
          // Duplicates are checked on save: the form would count two
          // empty rows as duplicates.
          displayAs: '{{slug}}',
        },
      ),
    ),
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

export const engineField = async (effects: T.Effects) => {
  const [neoforgeVersions, fabricVersions] = await Promise.all([
    supportedMinecraftVersions('neoforge'),
    supportedMinecraftVersions('fabric'),
  ])
  return Value.union({
    name: i18n('Mod Loader'),
    description: i18n(
      '- Vanilla: plain Minecraft, no mods\n- NeoForge: NeoForge with mods you pick from Modrinth\n- Fabric: Fabric with mods you pick from Modrinth\n- Modrinth Modpack: a ready-made pack, installing its mods, configs and loader build together',
    ),
    default: 'vanilla',
    variants: Variants.of({
      vanilla: {
        name: i18n('Vanilla (no mods) — default'),
        spec: InputSpec.of({}),
      },
      neoforge: {
        name: i18n('NeoForge (recommended for mods)'),
        spec: moddedSpec('neoforge', neoforgeVersions),
      },
      fabric: {
        name: i18n('Fabric'),
        spec: moddedSpec('fabric', fabricVersions),
      },
      modpack: {
        name: i18n(
          'Modrinth Modpack (installs mods, configs and loader together)',
        ),
        spec: await modpackSpec(effects),
      },
    }),
  })
}

export const engineInputSpec = async (effects: T.Effects) =>
  InputSpec.of({ loader: await engineField(effects) })

export type EngineChoice = Awaited<
  ReturnType<typeof engineInputSpec>
>['_TYPE']['loader']

const toModVersion = (version: string | undefined) =>
  !version
    ? { selection: 'release' as const, value: {} }
    : version === 'beta' || version === 'alpha'
      ? { selection: version, value: {} }
      : { selection: 'pinned' as const, value: { version } }

const fromModVersion = (
  slug: string,
  version:
    | { selection: 'pinned'; value: { version: string } }
    | { selection: 'release' | 'beta' | 'alpha'; value: {} },
): ModEntry => {
  if (version.selection === 'release') return { slug }
  if (version.selection !== 'pinned')
    return { slug, version: version.selection }
  // The installer reads a blank pin as a version named "", which no build has.
  const pin = version.value.version.trim()
  return pin ? { slug, version: pin } : { slug }
}

/** The form values that re-open an engine unchanged. */
export const engineToInput = (engine: Engine) => {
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
  return {
    loader: {
      selection: engine.loader,
      value: {
        minecraftVersion: {
          selection: 'manual' as const,
          value: { version: engine.minecraftVersion },
        },
        loaderVersion: engine.build ?? null,
        mods: engine.mods.map((mod) => ({
          slug: mod.slug,
          version: toModVersion(mod.version),
        })),
      },
    },
  }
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

const duplicateModError = (slug: string) =>
  new Error(
    i18n('${slug} is listed more than once in Mods. Remove the extra row.', {
      slug,
    }),
  )

const engineFromInput = async (
  choice: EngineChoice,
  keep: Engine | null,
): Promise<Engine> => {
  if (choice.selection === 'vanilla') return { loader: 'vanilla' }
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
  const minecraftVersion = choice.value.minecraftVersion.value.version.trim()
  // An extra row left empty should not block the save.
  const mods = choice.value.mods.flatMap((mod) => {
    const slug = mod.slug?.trim()
    return slug ? [fromModVersion(slug, mod.version)] : []
  })
  const seen = new Set<string>()
  for (const { slug } of mods) {
    const key = slug.toLowerCase()
    if (seen.has(key)) throw duplicateModError(slug)
    seen.add(key)
  }
  return {
    loader,
    minecraftVersion,
    build: choice.value.loaderVersion?.trim() || undefined,
    mods,
  }
}

type ModdedEngine = Extract<Engine, { loader: 'neoforge' | 'fabric' }>

// The image's installer exits on a mod it can't resolve, every start.
const refuseUnavailableMods = async (engine: ModdedEngine) => {
  const result = await unavailableMods(
    engine.mods,
    engine.loader,
    engine.minecraftVersion,
  )
  if (result?.notMods.length) {
    throw new Error(
      i18n(
        'Not mods on Modrinth: ${mods}. Enter each name exactly as it appears in its Modrinth address, and add a modpack with the Modrinth Modpack option instead.',
        { mods: result.notMods.join(', ') },
      ),
    )
  }
  if (result?.sameProject) {
    const [first, second] = result.sameProject
    throw new Error(
      i18n(
        '${first} and ${second} are the same mod on Modrinth. Remove one of the rows.',
        { first, second },
      ),
    )
  }
  if (result?.noBuild.length) {
    throw new Error(
      i18n(
        'Modrinth has no ${loader} build for Minecraft ${version} of: ${mods}. The server would not start with them. Remove them or choose another Minecraft version.',
        {
          loader: loaderName(engine.loader),
          version: engine.minecraftVersion,
          mods: result.noBuild.join(', '),
        },
      ),
    )
  }
}

/** Saves a compatible engine without replacing its predecessor on rejection. */
export const saveWorldEngine = async (
  effects: T.Effects,
  world: string,
  choice: EngineChoice,
  { engine: previous, seed }: WorldSettings,
) => {
  const engine = await engineFromInput(choice, previous)
  if (engine.loader === 'neoforge' || engine.loader === 'fabric') {
    // Engine rules first, so their errors win; the lookup stays outside the
    // layout lock, which re-checks the rules below.
    const ruleError = await engineChangeError(
      world,
      previous,
      engine,
      await worldExists(world),
    )
    if (ruleError) throw new Error(ruleError)
    await refuseUnavailableMods(engine)
  }
  const previousFile = enginePackPath(previous)
  const nextFile = enginePackPath(engine)
  await changeWorldLayout(async () => {
    try {
      const stopped = previous && (await worldLayoutStopped(effects))
      const hasSave = await worldExists(world)
      const error = await engineChangeError(world, previous, engine, hasSave)
      if (error) throw new Error(error)
      if (previous && !hasSave) {
        if (!stopped) {
          throw new Error(
            i18n(
              'Stop Minecraft before changing the engine of a world with no save.',
            ),
          )
        }
        if (!sameLineage(previous, engine)) await setAsideInstance(world)
      }
    } catch (error) {
      if (nextFile && nextFile !== previousFile) await removePackFile(nextFile)
      throw error
    }
    const settings: WorldSettings = { engine, seed }
    await storeJson.update(effects, (store) => {
      if (!store) throw new Error(i18n('Configuration not found.'))
      return { ...store, worlds: { ...store.worlds, [world]: settings } }
    })
  })
  if (previousFile && previousFile !== nextFile)
    await removePackFile(previousFile)
}
