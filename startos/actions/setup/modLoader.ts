import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { type T } from '@start9labs/start-sdk'
import {
  defaultJavaVersion,
  defaultModLoader,
  defaultModMinecraftVersion,
  defaultModdedJavaVersion,
  storeJson,
  type StoreConfig,
  uploadedModpackPath,
} from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { maximumUploadBytes, replaceUploadedModpack } from '../../modpacks'
import { sdk } from '../../sdk'

const { InputSpec, Value, Variants, List } = sdk

const versionField = Value.union({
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

type VersionValue =
  | { selection: 'release'; value: {} }
  | { selection: 'beta'; value: {} }
  | { selection: 'alpha'; value: {} }
  | { selection: 'pinned'; value: { version: string } }

const javaVersionField = (defaultJava: StoreConfig['javaVersion']) =>
  Value.union({
    name: i18n('Java Version'),
    description: i18n(
      'The Java the server runs on. Pick the one the loader or pack was built for; any but Java 25 downloads on first start.\n- Java 25: built into the server; Minecraft 26.x and its loaders\n- Java 21: loaders for Minecraft 1.20.5 to 1.21.x\n- Java 17: loaders for Minecraft 1.17 to 1.20.4\n- Java 8: older packs, such as Forge 1.12.2',
    ),
    default: defaultJava,
    variants: Variants.of({
      java25: { name: i18n('Java 25'), spec: InputSpec.of({}) },
      java21: { name: i18n('Java 21'), spec: InputSpec.of({}) },
      java17: { name: i18n('Java 17'), spec: InputSpec.of({}) },
      java8: { name: i18n('Java 8'), spec: InputSpec.of({}) },
    }),
  })

const maximumExclusionsBytes = 64 * 1024
const maximumExclusionsCharacters = 64 * 1024

const isUpload = (source: string): boolean => source === uploadedModpackPath

const isHostedSource = (source: string): boolean => {
  if (source.startsWith('/') || source.startsWith('\\')) return false

  if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(source)) {
    try {
      const protocol = new URL(source).protocol
      return protocol === 'http:' || protocol === 'https:'
    } catch {
      return false
    }
  }

  return !/\.mrpack$/i.test(source)
}

const sameModpackConfiguration = (
  current: StoreConfig | null,
  next: {
    modLoader: 'modpack'
    javaVersion: StoreConfig['javaVersion']
    modpack: StoreConfig['modpack']
  },
): boolean =>
  current?.modLoader === next.modLoader &&
  current.javaVersion === next.javaVersion &&
  current.modpack.source === next.modpack.source &&
  (current.modpack.excludeFiles?.trim() || undefined) ===
    next.modpack.excludeFiles &&
  current.modpack.forceResync === next.modpack.forceResync &&
  current.modpack.uploadHash === next.modpack.uploadHash

const toVersionValue = (version: string | undefined): VersionValue =>
  !version
    ? { selection: 'release', value: {} }
    : version === 'beta' || version === 'alpha'
      ? { selection: version, value: {} }
      : { selection: 'pinned', value: { version } }

const moddedSpec = (loader: 'neoforge' | 'fabric') =>
  InputSpec.of({
    minecraftVersion: Value.text({
      name: i18n('Minecraft Version'),
      description: i18n(
        'Minecraft version for the modded server. It must be supported by the loader, the mods, and the chosen Java. Every client must run this version.',
      ),
      required: true,
      default: defaultModMinecraftVersion,
      placeholder: defaultModMinecraftVersion,
      masked: false,
    }),
    loaderVersion: Value.text({
      name:
        loader === 'neoforge'
          ? i18n('NeoForge Version')
          : i18n('Fabric Loader Version'),
      description:
        loader === 'neoforge'
          ? i18n(
              'Optional. The NeoForge build to install, e.g. "26.3.0.119". It must be a build for the Minecraft version above. Leave empty to install the newest build for that version, re-checked on every start. NeoForge refuses clients on a different build, so pin it once players are set up.',
            )
          : i18n(
              'Optional. The Fabric Loader build to install, e.g. "0.20.1". Leave empty to install the newest build, re-checked on every start. Pin it to keep the server on one build across restarts.',
            ),
      required: false,
      default: null,
      placeholder: loader === 'neoforge' ? '26.3.0.119' : '0.20.1',
      masked: false,
    }),
    javaVersion: javaVersionField(defaultModdedJavaVersion),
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
                "The part of the mod's Modrinth address after /mod/, or its project ID.",
              ),
              required: true,
              default: null,
              placeholder: 'giants-of-the-cretaceous',
              masked: false,
            }),
            version: versionField,
          }),
          displayAs: '{{slug}}',
          uniqueBy: 'slug',
        },
      ),
    ),
  })

const inputSpec = async ({ effects }: { effects: T.Effects }) => {
  const modpackSpec = InputSpec.of({
    source: Value.union({
      name: i18n('Modpack Source'),
      description: i18n(
        'Where to get the pack.\n- Modrinth project or URL: a Modrinth project is checked for a new version on every start; a direct .mrpack link is downloaded once and cached\n- Upload a .mrpack file: a pack exported from a launcher, kept on the server',
      ),
      default: 'url',
      variants: Variants.of({
        url: {
          name: i18n('Modrinth project or URL'),
          spec: InputSpec.of({
            url: Value.text({
              name: i18n('Modpack'),
              description: i18n(
                'A Modrinth modpack slug or project ID, a project page URL, a version page URL (to pin one version), or a direct URL to a .mrpack file.',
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
    javaVersion: javaVersionField(defaultJavaVersion),
    forceResync: Value.toggle({
      name: i18n('Force Re-sync'),
      description: i18n(
        'Turn on when a pack has changed without its source changing. Modrinth project sources are checked on start, but direct .mrpack URLs stay cached unless Force Re-sync is enabled. Uploaded packs remain on the volume. Force Re-sync stays enabled until you turn it off.',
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
      maxLength: maximumExclusionsCharacters,
    }),
  })

  const loaderVariants = Variants.of({
    vanilla: {
      name: i18n('Vanilla (no mods) — default'),
      spec: InputSpec.of({}),
    },
    neoforge: {
      name: i18n('NeoForge (recommended for mods)'),
      spec: moddedSpec('neoforge'),
    },
    fabric: {
      name: i18n('Fabric'),
      spec: moddedSpec('fabric'),
    },
    modpack: {
      name: i18n(
        'Modrinth Modpack (installs mods, configs and loader together)',
      ),
      spec: modpackSpec,
    },
  })

  return InputSpec.of({
    loader: Value.union({
      name: i18n('Mod Loader'),
      description: i18n(
        '- Vanilla: plain Minecraft, no mods\n- NeoForge: NeoForge with mods you pick from Modrinth\n- Fabric: Fabric with mods you pick from Modrinth\n- Modrinth Modpack: a ready-made pack, installing its mods, configs and loader build together',
      ),
      default: defaultModLoader,
      variants: loaderVariants,
    }),
  })
}

export const modLoader = sdk.Action.withInput(
  'mod-loader',
  async () => ({
    name: i18n('Mod Loader'),
    description: i18n(
      'Choose vanilla, NeoForge, Fabric, or a Modrinth modpack, and install mods',
    ),
    warning: i18n(
      'Changing the loader, Minecraft version, or Java swaps the server engine. Existing worlds may not load — create a new world after switching. For hand-picked mods, every player needs the same loader and Minecraft version plus the client-required mods at matching versions. For a modpack, every player needs the matching client pack. Modded servers also need more memory — set Standard or High under Configure Server.',
    ),
    allowedStatuses: 'any',
    group: i18n('Setup'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => {
    const store = await storeJson.read().once()
    if (!store) return {}

    if (store.modLoader === 'vanilla') {
      return { loader: { selection: 'vanilla' as const, value: {} } }
    }

    if (store.modLoader === 'modpack') {
      const { source, excludeFiles } = store.modpack
      return {
        loader: {
          selection: 'modpack' as const,
          value: {
            source: isUpload(source)
              ? { selection: 'upload' as const, value: { file: null } }
              : { selection: 'url' as const, value: { url: source } },
            javaVersion: { selection: store.javaVersion, value: {} },
            excludeFiles: excludeFiles ?? null,
            forceResync: store.modpack.forceResync,
          },
        },
      }
    }

    return {
      loader: {
        selection: store.modLoader,
        value: {
          minecraftVersion: store.modMinecraftVersion,
          loaderVersion: store.loaderVersion ?? null,
          javaVersion: { selection: store.javaVersion, value: {} },
          mods: store.mods.map((mod) => ({
            slug: mod.slug,
            version: toVersionValue(mod.version),
          })),
        },
      },
    }
  },
  async ({ effects, input }) => {
    if (input.loader.selection === 'vanilla') {
      await storeJson.merge(effects, { modLoader: 'vanilla' })
      return
    }

    if (input.loader.selection === 'modpack') {
      const current = await storeJson.read().once()
      const { source, javaVersion, excludeFiles, forceResync } =
        input.loader.value
      const normalizedExclusions = excludeFiles?.trim() || undefined
      if (
        normalizedExclusions &&
        Buffer.byteLength(normalizedExclusions, 'utf8') > maximumExclusionsBytes
      ) {
        throw new Error(i18n('Exclude Files must be no larger than 64 KiB.'))
      }

      const packSource =
        source.selection === 'upload'
          ? uploadedModpackPath
          : source.value.url.trim()
      if (source.selection === 'url' && !isHostedSource(packSource)) {
        throw new Error(
          i18n('Enter a Modrinth project ID, slug, or HTTP(S) URL.'),
        )
      }
      if (
        source.selection === 'upload' &&
        !source.value.file &&
        !isUpload(current?.modpack.source ?? '')
      ) {
        throw new Error(
          i18n('Choose a .mrpack file to upload, or give a URL instead.'),
        )
      }

      const exclusionsChanged =
        normalizedExclusions !==
        (current?.modpack.excludeFiles?.trim() || undefined)
      const effectiveForceResync =
        forceResync ||
        (!isUpload(packSource) &&
          packSource === current?.modpack.source &&
          exclusionsChanged)
      const nextConfiguration = (uploadHash: string | undefined) => ({
        modLoader: 'modpack' as const,
        javaVersion: javaVersion.selection,
        modpack: {
          source: packSource,
          excludeFiles: normalizedExclusions,
          forceResync: effectiveForceResync,
          uploadHash,
        },
      })

      if (source.selection === 'upload' && source.value.file) {
        await replaceUploadedModpack(source.value.file, async (uploadHash) => {
          await storeJson.merge(effects, nextConfiguration(uploadHash))
        })
        return
      }

      const next = nextConfiguration(
        isUpload(packSource) ? current?.modpack.uploadHash : undefined,
      )
      const configurationChanged = !sameModpackConfiguration(current, next)
      if (!isUpload(packSource) && packSource !== current?.modpack.source) {
        await fs.rm(sdk.volumes.main.subpath('modpack.mrpack'), { force: true })
      }
      await storeJson.merge(effects, next)
      if (
        !configurationChanged &&
        !isUpload(packSource) &&
        effectiveForceResync
      ) {
        await effects.restart()
      }
      return
    }

    await storeJson.merge(effects, {
      modLoader: input.loader.selection,
      modMinecraftVersion: input.loader.value.minecraftVersion,
      loaderVersion: input.loader.value.loaderVersion?.trim() || undefined,
      javaVersion: input.loader.value.javaVersion.selection,
      mods: input.loader.value.mods.map((mod) => {
        const version = mod.version
        if (version.selection === 'pinned') {
          return { slug: mod.slug, version: version.value.version }
        }
        if (version.selection === 'release') {
          return { slug: mod.slug }
        }
        return { slug: mod.slug, version: version.selection }
      }),
    })
  },
)
