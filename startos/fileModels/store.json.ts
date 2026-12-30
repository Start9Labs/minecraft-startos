import { z, FileHelper, utils, type T } from '@start9labs/start-sdk'
import { i18n } from '../i18n'
import { releaseName } from '../minecraftVersions'
import { sdk } from '../sdk'

export const defaultInitialMemory = '1G'
export const defaultMaximumMemory = '2G'
export const defaultWebAdminUsername = 'admin'
export const defaultLevelName = 'world'

export const modLoaderSchema = z.enum([
  'vanilla',
  'neoforge',
  'fabric',
  'modpack',
])
export type ModLoader = z.infer<typeof modLoaderSchema>
export type StandaloneModLoader = Exclude<ModLoader, 'vanilla' | 'modpack'>

const packLoaderSchema = z.enum(['forge', 'neoforge', 'fabric', 'quilt'])
export type PackLoader = z.infer<typeof packLoaderSchema>

export const javaVersionSchema = z.enum(['java25', 'java21', 'java17', 'java8'])
export type JavaVersion = z.infer<typeof javaVersionSchema>

// The Minecraft release vanilla runs, and the Java the server image bundles
// for it. Bump both with the image (see UPDATING.md).
export const vanillaVersion = '26.4.1'
export const bundledJavaVersion: JavaVersion = 'java25'

// The engine form's fallback Minecraft version for NeoForge and Fabric, used
// when a loader's release list can't be fetched. Both must have a stable build
// for it (see UPDATING.md).
export const moddedDefaultVersion = '26.3'

// A mod is a Modrinth project's slug or ID plus an optional version — a version
// number, a Modrinth version ID, or a release channel (release/beta/alpha).
// Versions before 26.4:3 stored the slug as it was typed.
export const modEntrySchema = z.looseObject({
  slug: z.string().trim(),
  version: z.string().optional(),
})

export type ModEntry = z.infer<typeof modEntrySchema>

const memorySchema = z
  .looseObject({
    initial: z.string().catch(defaultInitialMemory),
    maximum: z.string().catch(defaultMaximumMemory),
  })
  .catch({
    initial: defaultInitialMemory,
    maximum: defaultMaximumMemory,
  })

// Pack files live on the volume under this folder, one per modpack world.
export const modpackFolder = 'start9/modpacks'

const modpackSourceSchema = z.discriminatedUnion('kind', [
  z.looseObject({
    kind: z.literal('modrinth'),
    project: z.string().min(1),
    versionId: z.string().min(1),
  }),
  z.looseObject({
    kind: z.literal('file'),
    path: z.string().min(1),
  }),
])

// What a world runs on. Java is derived from minecraftVersion, never stored.
export const engineSchema = z.discriminatedUnion('loader', [
  z.looseObject({ loader: z.literal('vanilla') }),
  z.looseObject({
    loader: z.enum(['neoforge', 'fabric']),
    minecraftVersion: z.string().min(1).overwrite(releaseName),
    build: z.string().optional(),
    // Missing until Choose Mods has been run for the world.
    mods: z.array(modEntrySchema).optional().catch(undefined),
  }),
  z.looseObject({
    loader: z.literal('modpack'),
    minecraftVersion: z.string().min(1),
    packName: z.string().min(1),
    packLoader: packLoaderSchema,
    source: modpackSourceSchema,
    excludeFiles: z.string().optional().catch(undefined),
    forceResync: z.boolean().catch(false),
  }),
])

export type Engine = z.infer<typeof engineSchema>
export type ModdedEngine = Extract<Engine, { loader: StandaloneModLoader }>
export type ModpackSource = z.infer<typeof modpackSourceSchema>

const worldSettingsSchema = z.looseObject({
  engine: engineSchema.nullable().catch(null),
  // Missing unless the package staged a change it has not started.
  stagedFrom: engineSchema.optional().catch(undefined),
  // Creation intent, not the seed observed in a generated save.
  seed: z.string().optional().catch(undefined),
})

export type WorldSettings = z.infer<typeof worldSettingsSchema>

const storeConfigSchema = z.looseObject({
  memory: memorySchema,
  webAdminUsername: z.string().catch(defaultWebAdminUsername),
  webAdminPassword: z.string().optional().catch(undefined),
  // Apply selection to server.properties only when its engine starts.
  selectedWorld: z.string().min(1).catch(defaultLevelName),
  worlds: z
    .record(z.string(), worldSettingsSchema.catch({ engine: null }))
    .catch({}),
})

export type StoreConfig = z.infer<typeof storeConfigSchema>

export const worldSettings = (
  store: StoreConfig | null,
  world: string,
): WorldSettings | null =>
  store && Object.hasOwn(store.worlds, world)
    ? (store.worlds[world] ?? null)
    : null

// The parser's own message can quote the password. And `merge` rebuilds a file
// that `FileHelper.json` cannot parse, or whose JSON is not an object, from the
// defaults: a store without its worlds. An error from `onRead` prevents both.
export const storeJson = FileHelper.string<StoreConfig, unknown>(
  { base: sdk.volumes.main, subpath: 'start9/store.json' },
  storeConfigSchema,
  {
    onRead: (text) => {
      let value: unknown
      try {
        value = JSON.parse(text)
      } catch {
        throw new Error('store.json is not valid JSON')
      }
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('store.json must contain a JSON object')
      }
      return value
    },
    onWrite: (store) => JSON.stringify(store, null, 2),
  },
)

/** Fails before `change` runs if the store is missing or not a JSON object. */
export const updateStore = (
  effects: T.Effects,
  change: (store: StoreConfig) => StoreConfig | Promise<StoreConfig>,
) =>
  storeJson.update(effects, (store) => {
    if (!store) throw new Error(i18n('Configuration not found.'))
    return change(store)
  })

/**
 * Like `storeJson.read(map).const()`, whose watch ends at the first text it
 * cannot parse. Here, after a first good read, a damaged or missing store
 * changes nothing.
 */
export async function watchStore<A>(
  effects: T.Effects,
  map: (store: StoreConfig) => A,
): Promise<A | null> {
  const value = await FileHelper.string(storeJson.path)
    .read(
      (text) => {
        try {
          return map(storeJson.validate(storeJson.readData(text)))
        } catch (e) {
          const error = e as Error
          console.warn(error.message)
          return error
        }
      },
      (previous, next) =>
        next === null ||
        next instanceof Error ||
        utils.deepEqual(previous, next),
    )
    .const(effects)
  if (value instanceof Error) throw value
  return value
}
