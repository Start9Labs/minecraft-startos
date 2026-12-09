import { readFile } from 'node:fs/promises'
import { IMPOSSIBLE, VersionInfo, z } from '@start9labs/start-sdk'
import { engineBootError, neoForgeVersionError } from '../engines'
import { serverProperties } from '../fileModels/server.properties'
import {
  defaultLevelName,
  type Engine,
  storeJson,
} from '../fileModels/store.json'
import {
  legacyNeoForgeMinecraftVersion,
  neoforgeBuildMinecraftVersion,
} from '../minecraftVersions'
import {
  packDependenciesSchema,
  packLoaderFromDependencies,
  parsePackRef,
  resolveLocalPack,
} from '../modpacks'
import { sdk } from '../sdk'

const legacyStore = z.looseObject({
  modLoader: z
    .enum(['vanilla', 'neoforge', 'fabric', 'modpack'])
    .catch('vanilla'),
  modMinecraftVersion: z.string().catch(''),
  loaderVersion: z.string().optional().catch(undefined),
  mods: z
    .array(
      z.union([
        z.string().transform((slug) => ({ slug })),
        z.looseObject({ slug: z.string(), version: z.string().optional() }),
      ]),
    )
    .catch([]),
  modpack: z
    .looseObject({
      source: z.string().catch(''),
      excludeFiles: z.string().optional().catch(undefined),
      forceResync: z.boolean().catch(false),
    })
    .catch({ source: '', excludeFiles: undefined, forceResync: false }),
})
const installedPack = z.looseObject({
  projectSlug: z.string().min(1),
  versionId: z.string().min(1),
  dependencies: packDependenciesSchema,
})

const readInstalledPack = async () => {
  try {
    const data = await readFile(
      sdk.volumes.main.subpath('.modrinth-modpack-manifest.json'),
      'utf8',
    )
    return installedPack.safeParse(JSON.parse(data)).data
  } catch {
    return undefined
  }
}

// Migration never fetches a pack or changes its existing file.
const legacyPack = async (source: string) => {
  if (source === '/data/start9/modpack.mrpack') {
    return resolveLocalPack('start9/modpack.mrpack')
  }
  const ref = parsePackRef(source)
  if (!ref) return null
  if (ref.kind === 'direct') return resolveLocalPack('modpack.mrpack')

  const manifest = await readInstalledPack()
  if (
    !manifest ||
    manifest.projectSlug.toLowerCase() !== ref.project.toLowerCase() ||
    (ref.version && manifest.versionId !== ref.version)
  ) {
    return null
  }
  const { dependencies, projectSlug, versionId } = manifest
  const packLoader = packLoaderFromDependencies(dependencies)
  if (
    !packLoader ||
    neoForgeVersionError(dependencies.minecraft, dependencies.neoforge)
  ) {
    return null
  }
  return {
    minecraftVersion: dependencies.minecraft,
    packName: projectSlug,
    packLoader,
    source: { kind: 'modrinth' as const, project: projectSlug, versionId },
  }
}

const legacyEngine = async (
  legacy: z.infer<typeof legacyStore>,
): Promise<Engine | null> => {
  if (legacy.modLoader === 'vanilla') return { loader: 'vanilla' }
  if (legacy.modLoader === 'modpack') {
    const pack = await legacyPack(legacy.modpack.source.trim()).catch(
      () => null,
    )
    return (
      pack && {
        loader: 'modpack',
        ...pack,
        excludeFiles: legacy.modpack.excludeFiles,
        forceResync: legacy.modpack.forceResync,
      }
    )
  }
  // The image installs the release a pinned NeoForge build targets.
  const pinned =
    legacy.modLoader === 'neoforge' &&
    legacy.modMinecraftVersion !== legacyNeoForgeMinecraftVersion
      ? neoforgeBuildMinecraftVersion(legacy.loaderVersion)
      : null
  return {
    loader: legacy.modLoader,
    minecraftVersion: pinned ?? legacy.modMinecraftVersion,
    build: legacy.loaderVersion,
    mods: legacy.mods,
  }
}

export const current = VersionInfo.of({
  version: '26.4:1',
  releaseNotes: {
    en_US:
      "**Minecraft 26.4**\n\nUpdated the vanilla server to Minecraft 26.4, the Deep Freeze drop: Ice Caves, the Frostbite mob, and new brick and calcite blocks. Players need a 26.4 client to join, and a world opened in 26.4 cannot go back to 26.3, so take a backup before updating. Modded servers keep their chosen Minecraft version. Full notes: https://www.minecraft.net/en-us/article/minecraft-java-edition-26-4\n\n**After updating**\n\nWorlds other than the one in use need Set World Engine once before you can select them. If the world in use was set to a Minecraft version older than the one that last saved it, the service asks you to choose its engine before it starts.\n\n**Features**\n\n- While the server starts, the Minecraft Server check shows how far it has got: installing the loader, loading mods, preparing the world.\n- The Minecraft Server check and Get Server Info show the installed loader and Minecraft versions and the Java runtime.\n- Each world keeps its own loader, Minecraft version, and mods, and selecting a world switches the server to them. Create World chooses a new world's loader. Mod Loader can move a world to a newer Minecraft version or loader build, change its mods, or add a loader or modpack to a Vanilla world, but never back to an older Minecraft or across loaders, which could lose parts of it.\n- The server always runs on the Java the world's Minecraft version needs. There is no Java setting.\n- A Modrinth modpack stays on the version it was saved at until you update it in Mod Loader.\n- For NeoForge and Fabric, Mod Loader lists stable Minecraft releases and still accepts a version entered by hand. It suggests Minecraft 26.3 until both loaders have a stable 26.4 build.\n\n**Fixes**\n\n- Restarting or stopping the server while it is still starting, for example by running Create World right after a change, lets it finish loading and save the world. Slow-loading worlds also get more time to save on stop.\n\n**Security**\n\n- Modded servers update their downloaded Java (8, 17, or 21) to the newest Temurin build on start, so it receives security fixes, including the Java4Shell fix. If the update cannot be downloaded, the server starts on the Java it already has.",
    es_ES:
      '**Minecraft 26.4**\n\nEl servidor vanilla se actualiza a Minecraft 26.4, la actualización Deep Freeze: Ice Caves, la criatura Frostbite y nuevos bloques de ladrillo y calcita. Los jugadores necesitan un cliente 26.4 para unirse, y un mundo abierto en 26.4 no puede volver a 26.3, así que haz una copia de seguridad antes de actualizar. Los servidores con mods conservan la versión de Minecraft elegida. Notas completas: https://www.minecraft.net/en-us/article/minecraft-java-edition-26-4\n\n**Después de actualizar**\n\nLos mundos distintos del que está en uso necesitan Set World Engine una vez antes de poder seleccionarlos. Si el mundo en uso estaba configurado con una versión de Minecraft anterior a la que lo guardó por última vez, el servicio te pide elegir su motor antes de iniciarse.\n\n**Novedades**\n\n- Mientras el servidor arranca, la comprobación Minecraft Server muestra cuánto ha avanzado: instalación del cargador, carga de mods, preparación del mundo.\n- La comprobación Minecraft Server y Get Server Info muestran las versiones instaladas del cargador y de Minecraft, y la versión de Java.\n- Cada mundo conserva su propio cargador, versión de Minecraft y mods, y al seleccionar un mundo el servidor pasa a usarlos. Create World elige el cargador de un mundo nuevo. Mod Loader puede llevar un mundo a una versión más reciente de Minecraft o del cargador, cambiar sus mods o añadir un cargador o un modpack a un mundo Vanilla, pero nunca volver a un Minecraft anterior ni cambiar de cargador, lo que podría hacer perder partes del mundo.\n- El servidor siempre usa el Java que necesita la versión de Minecraft del mundo. No hay ajuste de Java.\n- Un modpack de Modrinth se mantiene en la versión con la que se guardó hasta que lo actualices en Mod Loader.\n- Para NeoForge y Fabric, Mod Loader ofrece una lista de versiones estables de Minecraft y también permite introducir una versión manualmente. Sugiere Minecraft 26.3 hasta que ambos cargadores tengan una versión estable para 26.4.\n\n**Correcciones**\n\n- Reiniciar o detener el servidor mientras aún se está iniciando, por ejemplo al ejecutar Create World justo después de un cambio, le permite terminar de cargar y guardar el mundo. Los mundos que tardan en cargar también disponen de más tiempo para guardarse al detenerse.\n\n**Seguridad**\n\n- Los servidores con mods actualizan al iniciar el Java descargado (8, 17 o 21) a la compilación más reciente de Temurin, de modo que recibe las correcciones de seguridad, incluida la de Java4Shell. Si la actualización no se puede descargar, el servidor se inicia con el Java que ya tiene.',
    de_DE:
      '**Minecraft 26.4**\n\nDer Vanilla-Server wurde auf Minecraft 26.4 aktualisiert, das Deep-Freeze-Update: Ice Caves, der Mob Frostbite sowie neue Ziegel- und Calcit-Blöcke. Spieler brauchen einen 26.4-Client, um beizutreten, und eine in 26.4 geöffnete Welt kann nicht zu 26.3 zurück; erstelle daher vor dem Update ein Backup. Server mit Mods behalten ihre gewählte Minecraft-Version. Vollständige Hinweise: https://www.minecraft.net/en-us/article/minecraft-java-edition-26-4\n\n**Nach dem Update**\n\nAndere Welten als die verwendete brauchen einmal Set World Engine, bevor du sie auswählen kannst. War die verwendete Welt auf eine ältere Minecraft-Version eingestellt als die, mit der sie zuletzt gespeichert wurde, fragt der Dienst vor dem Start nach ihrer Engine.\n\n**Neuerungen**\n\n- Während der Server startet, zeigt die Prüfung Minecraft Server, wie weit er ist: Loader-Installation, Laden der Mods, Vorbereitung der Welt.\n- Die Prüfung Minecraft Server und Get Server Info zeigen die installierten Versionen von Loader und Minecraft sowie die Java-Version an.\n- Jede Welt behält ihren eigenen Loader, ihre Minecraft-Version und ihre Mods, und beim Auswählen einer Welt wechselt der Server zu ihnen. Create World legt den Loader einer neuen Welt fest. Mod Loader kann eine Welt auf eine neuere Minecraft-Version oder einen neueren Loader-Build bringen, ihre Mods ändern oder einer Vanilla-Welt einen Loader oder ein Modpack hinzufügen, aber nie zu einer älteren Minecraft-Version zurück oder zu einem anderen Loader wechseln, wobei Teile der Welt verloren gehen könnten.\n- Der Server läuft immer mit dem Java, das die Minecraft-Version der Welt braucht. Es gibt keine Java-Einstellung.\n- Ein Modrinth-Modpack bleibt auf der Version, mit der es gespeichert wurde, bis du es in Mod Loader aktualisierst.\n- Für NeoForge und Fabric listet Mod Loader stabile Minecraft-Versionen auf und erlaubt weiterhin die manuelle Eingabe. Vorgeschlagen wird Minecraft 26.3, bis beide Loader einen stabilen Build für 26.4 haben.\n\n**Fehlerbehebungen**\n\n- Wird der Server neu gestartet oder gestoppt, während er noch startet – etwa durch Create World direkt nach einer Änderung –, darf er fertig laden und die Welt speichern. Langsam ladende Welten erhalten beim Stoppen außerdem mehr Zeit zum Speichern.\n\n**Sicherheit**\n\n- Modded-Server aktualisieren ihr heruntergeladenes Java (8, 17 oder 21) beim Start auf den neuesten Temurin-Build, sodass es Sicherheitskorrekturen erhält, einschließlich der Korrektur für Java4Shell. Kann das Update nicht heruntergeladen werden, startet der Server mit dem bereits vorhandenen Java.',
    pl_PL:
      '**Minecraft 26.4**\n\nSerwer vanilla zaktualizowano do Minecrafta 26.4, aktualizacji Deep Freeze: Ice Caves, mob Frostbite oraz nowe bloki z cegieł i kalcytu. Gracze potrzebują klienta 26.4, aby dołączyć, a świata otwartego w 26.4 nie można przywrócić do 26.3, więc przed aktualizacją wykonaj kopię zapasową. Serwery z modami zachowują wybraną wersję Minecrafta. Pełne informacje: https://www.minecraft.net/en-us/article/minecraft-java-edition-26-4\n\n**Po aktualizacji**\n\nŚwiaty inne niż używany wymagają jednorazowego Set World Engine, zanim będzie można je wybrać. Jeśli używany świat był ustawiony na starszą wersję Minecrafta niż ta, która go ostatnio zapisała, usługa przed uruchomieniem poprosi o wybranie jego silnika.\n\n**Nowości**\n\n- Podczas uruchamiania serwera kontrola Minecraft Server pokazuje, jak daleko zaszedł: instalacja loadera, ładowanie modów, przygotowanie świata.\n- Kontrola Minecraft Server i Get Server Info pokazują zainstalowane wersje loadera i Minecrafta oraz wersję Javy.\n- Każdy świat ma własny loader, wersję Minecrafta i mody, a wybranie świata przełącza na nie serwer. Create World wybiera loader nowego świata. Mod Loader może przenieść świat na nowszą wersję Minecrafta lub loadera, zmienić jego mody albo dodać loader lub modpack do świata Vanilla, ale nigdy nie cofnie go do starszego Minecrafta ani nie zmieni loadera, co mogłoby spowodować utratę części świata.\n- Serwer zawsze działa na Javie wymaganej przez wersję Minecrafta danego świata. Nie ma ustawienia Javy.\n- Modpack z Modrinth pozostaje w wersji, w której został zapisany, dopóki nie zaktualizujesz go w Mod Loader.\n- Dla NeoForge i Fabric Mod Loader wyświetla listę stabilnych wydań Minecrafta i nadal pozwala wpisać wersję ręcznie. Proponuje Minecraft 26.3, dopóki oba loadery nie będą miały stabilnej wersji dla 26.4.\n\n**Poprawki**\n\n- Ponowne uruchomienie lub zatrzymanie serwera, gdy jeszcze się uruchamia – na przykład przez wykonanie Create World tuż po zmianie – pozwala mu dokończyć ładowanie i zapisać świat. Wolno ładujące się światy mają też więcej czasu na zapis przy zatrzymaniu.\n\n**Bezpieczeństwo**\n\n- Serwery z modami aktualizują przy starcie pobraną Javę (8, 17 lub 21) do najnowszej kompilacji Temurin, dzięki czemu otrzymuje ona poprawki bezpieczeństwa, w tym poprawkę Java4Shell. Jeśli aktualizacji nie da się pobrać, serwer uruchamia się na już posiadanej Javie.',
    fr_FR:
      '**Minecraft 26.4**\n\nLe serveur vanilla passe à Minecraft 26.4, la mise à jour Deep Freeze : Ice Caves, la créature Frostbite et de nouveaux blocs de briques et de calcite. Les joueurs ont besoin d’un client 26.4 pour se connecter, et un monde ouvert en 26.4 ne peut pas revenir à 26.3 : faites une sauvegarde avant la mise à jour. Les serveurs moddés conservent la version de Minecraft choisie. Notes complètes : https://www.minecraft.net/en-us/article/minecraft-java-edition-26-4\n\n**Après la mise à jour**\n\nLes mondes autres que celui utilisé nécessitent Set World Engine une fois avant de pouvoir être sélectionnés. Si le monde utilisé était réglé sur une version de Minecraft plus ancienne que celle qui l’a enregistré en dernier, le service vous demande de choisir son moteur avant de démarrer.\n\n**Nouveautés**\n\n- Pendant le démarrage du serveur, le contrôle Minecraft Server indique où il en est : installation du chargeur, chargement des mods, préparation du monde.\n- Le contrôle Minecraft Server et Get Server Info affichent les versions installées du chargeur et de Minecraft, ainsi que la version de Java.\n- Chaque monde conserve son propre chargeur, sa version de Minecraft et ses mods, et sélectionner un monde y fait passer le serveur. Create World choisit le chargeur d’un nouveau monde. Mod Loader peut faire passer un monde à une version plus récente de Minecraft ou du chargeur, changer ses mods ou ajouter un chargeur ou un modpack à un monde Vanilla, mais jamais revenir à un Minecraft plus ancien ni changer de chargeur, ce qui pourrait faire perdre des parties du monde.\n- Le serveur utilise toujours le Java requis par la version de Minecraft du monde. Il n’y a pas de réglage Java.\n- Un modpack Modrinth reste sur la version avec laquelle il a été enregistré jusqu’à ce que vous le mettiez à jour dans Mod Loader.\n- Pour NeoForge et Fabric, Mod Loader propose une liste de versions stables de Minecraft et permet toujours de saisir une version manuellement. Il suggère Minecraft 26.3 tant que les deux chargeurs n’ont pas de version stable pour 26.4.\n\n**Corrections**\n\n- Redémarrer ou arrêter le serveur pendant son démarrage, par exemple en lançant Create World juste après une modification, lui permet de terminer le chargement et d’enregistrer le monde. Les mondes lents à charger disposent aussi de plus de temps pour s’enregistrer à l’arrêt.\n\n**Sécurité**\n\n- Les serveurs moddés mettent à jour au démarrage le Java téléchargé (8, 17 ou 21) vers la dernière version de Temurin, afin qu’il reçoive les correctifs de sécurité, y compris celui de Java4Shell. Si la mise à jour ne peut pas être téléchargée, le serveur démarre avec le Java dont il dispose déjà.',
  },
  migrations: {
    // Gives the configured world the engine the old settings described, when
    // that engine can open it; any other world waits for Set World Engine.
    up: async ({ effects }) => {
      await storeJson.update(effects, async (store) => {
        if (!store) return null
        const {
          modLoader,
          modMinecraftVersion,
          loaderVersion,
          mods,
          modpack,
          javaVersion,
          ...rest
        } = store
        if (modLoader === undefined) return store
        const props = await serverProperties.read().once()
        const world = props?.['level-name'] ?? defaultLevelName
        const engine = await legacyEngine(
          legacyStore.parse({
            modLoader,
            modMinecraftVersion,
            loaderVersion,
            mods,
            modpack,
          }),
        )
        const fits = engine && !(await engineBootError(world, engine))
        return {
          ...rest,
          selectedWorld: world,
          worlds: {
            [world]: {
              engine: fits ? engine : null,
              seed: props?.['level-seed'],
            },
          },
        }
      })
    },
    down: IMPOSSIBLE,
  },
})
