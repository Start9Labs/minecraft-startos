import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { z, type T } from '@start9labs/start-sdk'
import * as yauzl from 'yauzl'
import {
  modpackFolder,
  type ModpackSource,
  type PackLoader,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { neoForgeVersionError } from './engines'
import { sdk } from './sdk'

export const maximumUploadBytes = 512 * 1024 * 1024
const maximumIndexBytes = 16 * 1024 * 1024
// StartOS allows 120 seconds for the entire action.
const packRequestTimeoutMs = 90_000
const indexFilename = 'modrinth.index.json'

const nonEmptyString = z.string().min(1)
const environmentSupport = z.enum([
  'required',
  'optional',
  'unsupported',
  'unknown',
])
const safeRelativePath = nonEmptyString.refine((path) => {
  if (path.includes('\0') || path.startsWith('/') || path.startsWith('\\')) {
    return false
  }
  if (/^[A-Za-z]:[\\/]/.test(path)) return false
  return !path.replaceAll('\\', '/').split('/').includes('..')
})
const httpsUrl = z
  .string()
  .url()
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:'
    } catch {
      return false
    }
  })
const modpackFileSchema = z
  .object({
    path: safeRelativePath,
    hashes: z
      .object({
        sha1: z.string().regex(/^[0-9a-f]{40}$/i),
        sha512: z.string().regex(/^[0-9a-f]{128}$/i),
      })
      .catchall(z.string()),
    downloads: z.array(httpsUrl).min(1),
    fileSize: z.number().int().nonnegative(),
    env: z
      .object({
        client: environmentSupport.optional(),
        server: environmentSupport.optional(),
      })
      .strict()
      .optional(),
  })
  .passthrough()
export const packDependenciesSchema = z.looseObject({
  minecraft: nonEmptyString,
  forge: nonEmptyString.optional(),
  neoforge: nonEmptyString.optional(),
  'fabric-loader': nonEmptyString.optional(),
  'quilt-loader': nonEmptyString.optional(),
})
const modpackIndexSchema = z
  .object({
    formatVersion: z.literal(1),
    game: z.literal('minecraft'),
    versionId: nonEmptyString,
    name: nonEmptyString,
    summary: z.string().optional(),
    files: z.array(modpackFileSchema),
    dependencies: packDependenciesSchema.strict(),
  })
  .passthrough()
const installerManifestSchema = z
  .object({ files: z.array(safeRelativePath) })
  .passthrough()

const openZip = (path: string): Promise<yauzl.ZipFile> =>
  new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error || !zip) reject(error ?? new Error('Unable to open ZIP'))
      else resolve(zip)
    })
  })

const findIndexEntry = (zip: yauzl.ZipFile): Promise<yauzl.Entry> =>
  new Promise((resolve, reject) => {
    let index: yauzl.Entry | undefined
    zip.on('error', reject)
    zip.on('entry', (entry) => {
      if (entry.fileName === indexFilename) {
        if (index) {
          reject(new Error(`Duplicate ${indexFilename}`))
          return
        }
        index = entry
      }
      zip.readEntry()
    })
    zip.on('end', () => {
      if (index) resolve(index)
      else reject(new Error(`Missing ${indexFilename}`))
    })
    zip.readEntry()
  })

const readIndexEntry = (
  zip: yauzl.ZipFile,
  entry: yauzl.Entry,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    if (entry.uncompressedSize > maximumIndexBytes) {
      reject(new Error(`${indexFilename} is too large`))
      return
    }
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error(`Unable to read ${indexFilename}`))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > maximumIndexBytes) {
          stream.destroy(new Error(`${indexFilename} is too large`))
        } else {
          chunks.push(chunk)
        }
      })
      stream.on('error', reject)
      stream.on('end', () => resolve(Buffer.concat(chunks)))
    })
  })

type PackIndex = {
  minecraftVersion: string
  packName: string
  packLoader: PackLoader
}

type ResolvedPack<S extends ModpackSource> = PackIndex & { source: S }

type FilePackSource = Extract<ModpackSource, { kind: 'file' }>
type ModrinthPackSource = Extract<ModpackSource, { kind: 'modrinth' }>

export const packLoaderFromDependencies = (
  dependencies: z.infer<typeof packDependenciesSchema>,
): PackLoader | null => {
  const loaders: [PackLoader, string | undefined][] = [
    ['forge', dependencies.forge],
    ['neoforge', dependencies.neoforge],
    ['fabric', dependencies['fabric-loader']],
    ['quilt', dependencies['quilt-loader']],
  ]
  const installed = loaders.filter(([, version]) => version)
  return installed.length === 1 ? installed[0][0] : null
}

const invalidPack = () =>
  new Error(
    i18n(
      'The modpack is not a valid Modrinth modpack. It must contain a valid root modrinth.index.json for Minecraft.',
    ),
  )

/** Reads the Minecraft release and loader that the installer gets from the archive. */
const readPackIndex = async (path: string): Promise<PackIndex> => {
  let zip: yauzl.ZipFile | undefined
  let index: z.infer<typeof modpackIndexSchema>
  try {
    zip = await openZip(path)
    const entry = await findIndexEntry(zip)
    index = modpackIndexSchema.parse(
      JSON.parse((await readIndexEntry(zip, entry)).toString()),
    )
  } catch {
    throw invalidPack()
  } finally {
    zip?.close()
  }
  const packLoader = packLoaderFromDependencies(index.dependencies)
  if (!packLoader) {
    throw new Error(
      i18n(
        'Choose a modpack that specifies exactly one loader: Forge, NeoForge, Fabric, or Quilt.',
      ),
    )
  }
  const error = neoForgeVersionError(
    index.dependencies.minecraft,
    index.dependencies.neoforge,
  )
  if (error) throw new Error(error)
  return {
    minecraftVersion: index.dependencies.minecraft,
    packName: index.name,
    packLoader,
  }
}

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === 'ENOENT'

export const removeTrackedMods = async (
  manifestName: '.modrinth-manifest.json' | '.modrinth-modpack-manifest.json',
): Promise<void> => {
  const volumeRoot = await fs.realpath(sdk.volumes.main.subpath(''))
  const manifestPath = resolve(volumeRoot, manifestName)
  const contents = await fs
    .readFile(manifestPath, 'utf8')
    .catch((error: unknown) => {
      if (isMissing(error)) return null
      throw error
    })
  if (contents === null) return

  let files: string[]
  try {
    files = installerManifestSchema.parse(JSON.parse(contents)).files
  } catch {
    throw new Error(`Invalid ${manifestName}: expected a safe files array`)
  }

  for (const file of files) {
    const normalized = file.replaceAll('\\', '/')
    if (!normalized.startsWith('mods/')) continue

    const target = resolve(volumeRoot, normalized)
    const fromRoot = relative(volumeRoot, target)
    if (isAbsolute(fromRoot) || fromRoot.startsWith(`..${sep}`)) {
      throw new Error(`Invalid ${manifestName}: tracked mod escapes the volume`)
    }

    const targetStat = await fs.lstat(target).catch((error: unknown) => {
      if (isMissing(error)) return null
      throw error
    })
    if (targetStat === null) continue
    if (!targetStat.isFile() && !targetStat.isSymbolicLink()) {
      throw new Error(`Invalid ${manifestName}: tracked mod is not a file`)
    }

    const actualParent = await fs.realpath(dirname(target))
    const parentFromRoot = relative(volumeRoot, actualParent)
    if (
      isAbsolute(parentFromRoot) ||
      parentFromRoot === '..' ||
      parentFromRoot.startsWith(`..${sep}`)
    ) {
      throw new Error(`Invalid ${manifestName}: tracked mod escapes the volume`)
    }
    await fs.rm(target, { force: true })
  }
}

const packTooLarge = () =>
  new Error(i18n('The modpack exceeds the 512 MiB limit.'))

const resolvePackArchive = async <S extends ModpackSource>(
  archive: string,
  source: S,
): Promise<ResolvedPack<S>> => {
  if ((await fs.stat(archive)).size > maximumUploadBytes) throw packTooLarge()
  return { ...(await readPackIndex(archive)), source }
}

export const resolveLocalPack = (path: string) =>
  resolvePackArchive(sdk.volumes.main.subpath(path), { kind: 'file', path })

const storePackFile = async (
  staged: string,
): Promise<ResolvedPack<FilePackSource>> => {
  const path = `${modpackFolder}/${randomUUID()}.mrpack`
  const pack = await resolvePackArchive(staged, { kind: 'file', path } as const)
  const destination = sdk.volumes.main.subpath(path)
  await fs.mkdir(dirname(destination), { recursive: true })
  // The image skips recursive chown when the volume already has its owner.
  const { uid, gid } = await fs.stat(sdk.volumes.main.subpath(''))
  await fs.chown(staged, uid, gid)
  await fs.rename(staged, destination)
  return pack
}

export const storeUploadedPack = async (
  file: T.UploadedFile,
): Promise<ResolvedPack<FilePackSource>> => {
  const uploaded = sdk.volumes.main.subpath(file.path)
  try {
    const staged = await fs.stat(uploaded)
    if (!staged.isFile() || staged.size !== file.commitment.size) {
      throw invalidPack()
    }
    return await storePackFile(uploaded)
  } finally {
    await fs.rm(uploaded, { force: true })
  }
}

const withDownloadedArchive = async <T>(
  url: string,
  signal: AbortSignal,
  read: (path: string) => Promise<T>,
): Promise<T> => {
  const staged = sdk.volumes.main.subpath(`.download-${randomUUID()}.mrpack`)
  try {
    const res = await fetch(url, { signal })
    if (!res.ok || !res.body) {
      throw new Error(
        i18n('Could not download the modpack: HTTP ${status}.', {
          status: res.status,
        }),
      )
    }
    const body = res.body as unknown as AsyncIterable<Uint8Array>
    async function* boundedBody() {
      let size = 0
      for await (const chunk of body) {
        size += chunk.length
        if (size > maximumUploadBytes) throw packTooLarge()
        yield chunk
      }
    }
    await fs.writeFile(staged, boundedBody(), { flag: 'wx', signal })
    signal.throwIfAborted()
    return await read(staged)
  } finally {
    await fs.rm(staged, { force: true })
  }
}

export const removePackFile = (path: string) =>
  fs.rm(sdk.volumes.main.subpath(path), { force: true })

type ModrinthRef = { kind: 'modrinth'; project: string; version?: string }
type PackRef = ModrinthRef | { kind: 'direct'; url: string }

export const parsePackRef = (source: string): PackRef | null => {
  if (!source) return null
  if (!/^https?:\/\//i.test(source))
    return { kind: 'modrinth', project: source }
  try {
    const url = new URL(source)
    if (!/^(www\.)?modrinth\.com$/i.test(url.hostname)) {
      return { kind: 'direct', url: url.href }
    }
    const match = /^\/modpack\/([^/]+)(?:\/version\/([^/]+))?\/?$/.exec(
      url.pathname,
    )
    if (!match) return null
    return {
      kind: 'modrinth',
      project: decodeURIComponent(match[1]),
      version: match[2] ? decodeURIComponent(match[2]) : undefined,
    }
  } catch {
    return null
  }
}

export const pinnedPackUrl = (source: ModrinthPackSource) =>
  `https://modrinth.com/modpack/${source.project}/version/${source.versionId}`

const modrinthApi = 'https://api.modrinth.com/v2'
const modrinthProject = z.object({
  id: nonEmptyString,
  slug: nonEmptyString,
  title: nonEmptyString,
  project_type: z.string(),
})
const modrinthVersion = z.object({
  id: nonEmptyString,
  project_id: nonEmptyString,
  version_type: z.string(),
  files: z.array(z.object({ url: httpsUrl, primary: z.boolean() })).min(1),
})

const modrinthJson = async (
  path: string,
  signal: AbortSignal,
): Promise<unknown | null> => {
  const res = await fetch(`${modrinthApi}${path}`, {
    headers: { 'User-Agent': 'Start9Labs/minecraft-startos' },
    signal,
  })
  if (res.status === 404) return null
  if (!res.ok) {
    throw new Error(
      i18n('Modrinth could not be reached: HTTP ${status}.', {
        status: res.status,
      }),
    )
  }
  return res.json()
}

const notFound = (source: string) =>
  new Error(i18n('No Modrinth modpack was found for "${source}".', { source }))

const pinModrinthPack = async (
  ref: ModrinthRef,
  source: string,
  signal: AbortSignal,
): Promise<ResolvedPack<ModrinthPackSource>> => {
  const project = modrinthProject.safeParse(
    await modrinthJson(`/project/${encodeURIComponent(ref.project)}`, signal),
  ).data
  if (!project || project.project_type !== 'modpack') throw notFound(source)

  const versionsPath = `/project/${encodeURIComponent(project.id)}/version`
  const raw = await modrinthJson(
    ref.version
      ? `${versionsPath}/${encodeURIComponent(ref.version)}`
      : versionsPath,
    signal,
  )
  const candidates: unknown[] = ref.version
    ? [raw]
    : Array.isArray(raw)
      ? raw
      : []
  const version = candidates
    .map((v) => modrinthVersion.safeParse(v).data)
    .find(
      (v) =>
        v?.project_id === project.id &&
        (ref.version || v.version_type === 'release'),
    )
  if (!version) {
    if (ref.version) throw notFound(source)
    throw new Error(
      i18n(
        'The modpack "${name}" has no release to install. Give the page URL of the version you want.',
        { name: project.title },
      ),
    )
  }
  // Match mc-image-helper's primary-file selection.
  const file = version.files.find((f) => f.primary) ?? version.files[0]
  return withDownloadedArchive(file.url, signal, (path) =>
    resolvePackArchive(path, {
      kind: 'modrinth',
      project: project.slug,
      versionId: version.id,
    }),
  )
}

/** Resolves a pinned Modrinth release or stores a direct archive. */
export const resolveRemotePack = async (source: string) => {
  const ref = parsePackRef(source)
  if (!ref) throw notFound(source)
  const signal = AbortSignal.timeout(packRequestTimeoutMs)
  try {
    return ref.kind === 'direct'
      ? await withDownloadedArchive(ref.url, signal, storePackFile)
      : await pinModrinthPack(ref, source, signal)
  } catch (error) {
    if (!signal.aborted) throw error
    throw new Error(
      i18n(
        'The modpack request took too long. Download the .mrpack and upload it instead.',
      ),
    )
  }
}
