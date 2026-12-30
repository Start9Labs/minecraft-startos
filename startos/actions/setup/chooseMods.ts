import { utils, z } from '@start9labs/start-sdk'
import { isPinned, loaderName, noEngineYet } from '../../engines'
import {
  type ModdedEngine,
  type ModEntry,
  type StoreConfig,
  storeJson,
  updateStore,
  watchStore,
  worldSettings,
} from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import {
  addsFabricApi,
  describeMods,
  fabricApiUrl,
  isDefaultVersion,
  isFabricApi,
  modAddressPattern,
  type ModGroup,
  modGroups,
  parseModAddress,
  popularMods,
} from '../../modrinthMods'
import { sdk } from '../../sdk'
import { plainText } from '../../utils'
import { chooseModsId, worldExists } from '../../worlds'
import {
  changedMeanwhile,
  installableMods,
  notBlank,
  refuseOtherWorld,
  saveResult,
  worldField,
} from '../engineForm'

const { InputSpec, List, Value, Variants } = sdk

/** The configured world if its mods are chosen here, or why they are not. */
const moddedWorld = (
  store: StoreConfig | null,
): { world: string; engine: ModdedEngine } | string => {
  if (!store) return i18n('Configuration not found.')
  const world = store.selectedWorld
  const engine = worldSettings(store, world)?.engine
  if (!engine) return noEngineYet(world)
  if (engine.loader === 'vanilla') {
    return i18n(
      'The world "${world}" runs on Vanilla, which takes no mods. Choose NeoForge or Fabric under Mod Loader first.',
      { world },
    )
  }
  if (engine.loader === 'modpack') {
    return i18n(
      'The world "${world}" runs a modpack, which brings its own mods.',
      { world },
    )
  }
  return { world, engine }
}

// The third line of a name would run into the next switch on a phone.
const maximumNameLength = 40
const shortName = (name: string) => {
  // StartOS can't read a form with half an emoji in it.
  const letters = [...name]
  return letters.length > maximumNameLength
    ? `${letters
        .slice(0, maximumNameLength - 1)
        .join('')
        .trimEnd()}…`
    : name
}

const playersNeed = new Map([
  ['required', i18n('Players must install it too.')],
  ['optional', i18n('Its author says players can join without it.')],
  ['unsupported', i18n("Its author says players don't need it.")],
  ['only', i18n("Its author says the server doesn't need it.")],
])

type ModSwitch = {
  slug: string
  title: string
  description: string
  /** Modrinth's `client_side`, or `only` if just the players need the mod. */
  players: string | undefined
  on: boolean
  note: string | null
  warning: string | null
}

const modSwitch = (mod: ModSwitch) => {
  const about = plainText(mod.description)
  return Value.toggle({
    name: shortName(mod.title),
    default: mod.on,
    warning: mod.warning,
    footnote: [
      about && !/[.!?…]$/.test(about) ? `${about}.` : about,
      playersNeed.get(mod.players ?? ''),
      mod.note,
      `[${i18n('Details')}](https://modrinth.com/mod/${encodeURIComponent(mod.slug)})`,
    ]
      .filter(Boolean)
      .join(' '),
  })
}

/** Switches by slug, in a group that is left out when it is empty. */
const switchGroup = (
  name: string,
  description: string | null,
  mods: ModSwitch[],
) =>
  mods.length
    ? Value.object(
        { name, description },
        InputSpec.of(
          Object.fromEntries(mods.map((mod) => [mod.slug, modSwitch(mod)])),
        ),
      )
    : Value.hidden(
        z
          .any()
          .optional()
          .refine((given) => !Object.values(given ?? {}).includes(true), {
            error: i18n(
              'This form has no such switch now. Name the mod under otherMods instead.',
            ),
          })
          .transform((): Record<string, boolean> => ({})),
      )

const channels = new Map([
  ['release', i18n('Latest release')],
  ['beta', i18n('Latest beta')],
  ['alpha', i18n('Latest alpha')],
])
// The installer cuts an entry at these, and a version ID has none of them.
const usableVersion = '^[^,:#]*$'

const savedVersion = (version = '') =>
  isDefaultVersion(version)
    ? null
    : i18n('Version: ${version}.', {
        version: channels.get(version.toLowerCase()) ?? plainText(version),
      })

const otherMods = Value.list(
  List.obj(
    {
      name: i18n('Other Mods'),
      description: i18n(
        "Add any other mod on Modrinth that has a build for this world's loader and Minecraft version. The mods it requires are installed with it. To change the version of a mod on this world, add it here again.",
      ),
      default: [],
    },
    {
      spec: InputSpec.of({
        mod: Value.text({
          name: i18n('Modrinth Address'),
          description: i18n(
            "The address of the mod's page on Modrinth, or only the part after /mod/. With Version on Automatic, the address of one version's page picks that version. A row left empty is ignored.",
          ),
          required: false,
          default: null,
          placeholder: 'https://modrinth.com/mod/waystones',
          patterns: [
            {
              regex: modAddressPattern,
              description: i18n(
                'Must be the address of a mod on modrinth.com, or the part after /mod/',
              ),
            },
          ],
        }),
        version: Value.union({
          name: i18n('Version'),
          description: i18n(
            'Which build of the mod to install.\n- Automatic: the newest release for this Minecraft version, or else the newest beta, or else the newest alpha\n- Latest beta: the newest beta or release\n- Latest alpha: the newest build of any kind\n- Pin a specific version: one exact build, by version number or Modrinth version ID',
          ),
          default: 'automatic',
          variants: Variants.of({
            automatic: {
              name: i18n('Automatic (recommended)'),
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
                  patterns: [
                    notBlank,
                    {
                      regex: usableVersion,
                      description: i18n(
                        "A version can't have a comma, a colon or a # here. Enter its Modrinth version ID instead.",
                      ),
                    },
                  ],
                }),
              }),
            },
          }),
        }),
      }),
      displayAs: '{{mod}}',
    },
  ),
)

const inputSpec = async () => {
  const target = moddedWorld(await storeJson.read().once())
  if (typeof target === 'string') throw new Error(target)
  const { world, engine } = target
  const mods = engine.mods ?? []
  const names = mods.map((mod) => mod.slug)
  const [projects, popular, hasSave] = await Promise.all([
    describeMods(names),
    popularMods(engine.loader, engine.minecraftVersion, names),
    worldExists(world),
  ])

  const installed = mods.map((mod): ModSwitch => {
    const { slug, version } = mod
    // The server gets Fabric API for the other mods without an entry too.
    const stays =
      isFabricApi(mod) &&
      addsFabricApi({ ...engine, mods: mods.filter((other) => other !== mod) })
    const project = projects?.get(slug)
    const title = project?.title ?? slug
    const missing = projects && !project
    return {
      slug,
      title,
      description: missing
        ? i18n('Not found on Modrinth. Switch it off to save this form.')
        : (project?.description ?? ''),
      players:
        project?.server_side === 'unsupported' ? 'only' : project?.client_side,
      on: true,
      note:
        [
          savedVersion(version),
          stays &&
            i18n(
              'The server installs it for the other mods even when it is off.',
            ),
        ]
          .filter(Boolean)
          .join(' ') || null,
      warning:
        hasSave && !stays
          ? i18n(
              'If you remove **${mod}**, any blocks and items it added disappear for good from every part of the world that loads while it is gone. Adding the mod again does not bring them back. If you may want them back, cancel this and make a backup first.',
              { mod: plainText(title) },
            )
          : null,
    }
  })
  const popularIn = (group: ModGroup): ModSwitch[] =>
    (popular.groups.get(group) ?? []).map(({ beta, ...mod }) => ({
      ...mod,
      on: false,
      note: beta
        ? i18n(
            'It has no release for this loader and Minecraft version yet, so this is a beta.',
          )
        : null,
      warning: null,
    }))

  const somePopular = modGroups.some((group) => popularIn(group).length)

  return InputSpec.of({
    world: worldField(world),
    installed: switchGroup(
      i18n('On This World (${count})', { count: mods.length }),
      i18n(
        'Switch a mod off to remove it from the world. The server still installs it if another mod on the world requires it.',
      ),
      installed,
    ),
    performance: switchGroup(
      i18n('Performance'),
      null,
      popularIn('performance'),
    ),
    worldgen: switchGroup(
      i18n('World Generation'),
      i18n(
        'These change land that is generated from now on. Land that exists already normally stays as it is.',
      ),
      popularIn('worldgen'),
    ),
    gameplay: switchGroup(i18n('Gameplay'), null, popularIn('gameplay')),
    utilities: switchGroup(i18n('Utilities'), null, popularIn('utilities')),
    popularNote:
      somePopular && popular.complete
        ? Value.hidden(z.any().optional())
        : Value.text({
            name: i18n('Popular Mods'),
            footnote: popular.complete
              ? i18n(
                  'There are no popular mods to suggest for this world. You can still add mods below.',
                )
              : somePopular
                ? i18n(
                    'Some popular mods could not be loaded from Modrinth. Open this form again in a minute, or add mods below.',
                  )
                : i18n(
                    'The popular mods could not be loaded from Modrinth. Open this form again in a minute, or add mods below.',
                  ),
            required: false,
            default: null,
            placeholder: somePopular
              ? i18n('Some are missing')
              : i18n('None to show'),
          }).withDisabled(
            somePopular ? i18n('Some are missing') : i18n('None to show'),
          ),
    otherMods,
  })
}

export const chooseMods = sdk.Action.withInput(
  chooseModsId,
  async ({ effects }) => {
    const found = await watchStore(effects, (store) => {
      const target = moddedWorld(store)
      if (typeof target === 'string') {
        return { warning: null, visibility: { disabled: target } }
      }
      const { loader, minecraftVersion, build = '' } = target.engine
      const search = new URLSearchParams({
        v: minecraftVersion,
        g: `categories:${loader}`,
        e: 'server',
      })
      const about = i18n(
        'Choose the mods for the world **${world}** (${loader}, Minecraft ${version}). Open a section to see popular ones, if there are any to suggest. To add any other mod, [find it on Modrinth](${url}) and paste the address of its page under Other Mods. Saving a change restarts a running server.',
        {
          world: plainText(target.world),
          loader: loaderName(loader),
          version: minecraftVersion,
          url: `https://modrinth.com/discover/mods?${search}`,
        },
      )
      const pin = i18n(
        '**This world is pinned to ${loader} ${build}.** A suggested mod, or one that it requires, can need a newer version, and then the server does not start. In that case, switch the mod off or change the version under Mod Loader.',
        { loader: loaderName(loader), build: plainText(build) },
      )
      const noFabricApi =
        loader === 'fabric' && !target.engine.mods?.some(isFabricApi)
          ? ` ${i18n(
              'The package also does not add Fabric API to this world by itself. If a mod needs it, add [Fabric API](${url}) under Other Mods.',
              { url: fabricApiUrl },
            )}`
          : ''
      return {
        warning: isPinned(loader, build)
          ? `${about}\n\n${pin}${noFabricApi}`
          : about,
        visibility: 'enabled' as const,
      }
    })
    return {
      name: i18n('Choose Mods'),
      description: i18n('Add mods to the configured world, or remove them'),
      warning: found?.warning ?? null,
      allowedStatuses: 'any',
      group: i18n('Setup'),
      visibility: found?.visibility ?? {
        disabled: i18n('Configuration not found.'),
      },
    }
  },
  inputSpec,
  async () => undefined,
  async ({ effects, input }) => {
    const { world } = input
    const target = moddedWorld(await storeJson.read().once())
    if (typeof target === 'string') throw new Error(target)
    refuseOtherWorld(world, target.world)
    const { engine } = target

    const kept = (engine.mods ?? []).filter(
      (mod) => input.installed[mod.slug] !== false,
    )
    // The first entry for a mod decides its place, and the last one its version.
    // A mod that is on the world already can still be a popular one here, if it
    // was added after this form was opened. Its switch must not undo a version.
    const wanted = [
      ...kept,
      ...modGroups.flatMap((group) =>
        Object.keys(input[group])
          .filter((slug) => input[group][slug])
          .map((slug): ModEntry => ({ slug })),
      ),
      ...kept,
      ...input.otherMods.flatMap(({ mod, version }) => {
        const named = parseModAddress(mod ?? '')
        if (!named) return []
        if (version.selection === 'automatic') {
          const { slug, version = '' } = named
          if (new RegExp(usableVersion).test(version)) return named
          throw new Error(
            i18n(
              "The address for ${mod} is that of version ${version}. A version can't have a comma, a colon or a # here. Choose Pin a specific version and enter its Modrinth version ID instead.",
              { mod: slug, version },
            ),
          )
        }
        return {
          slug: named.slug,
          version:
            version.selection === 'pinned'
              ? version.value.version.trim()
              : version.selection,
        }
      }),
    ]
    const { mods, notes } = await installableMods(
      engine,
      wanted,
      i18n(
        'Choose another version of your mod, or leave it out. If you switched off a mod that another one needs, keep it. The form opens as it was before, so make your other choices again too.',
      ),
      engine.mods ?? [],
    )

    await updateStore(effects, (store) => {
      const settings = worldSettings(store, world)
      // The mods were checked against the engine that was read above.
      if (
        store.selectedWorld !== world ||
        !utils.deepEqual(settings?.engine, engine)
      ) {
        throw changedMeanwhile()
      }
      return {
        ...store,
        worlds: {
          ...store.worlds,
          [world]: { ...settings, engine: { ...engine, mods } },
        },
      }
    })
    return saveResult(notes)
  },
)
