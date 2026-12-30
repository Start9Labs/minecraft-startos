import { VersionInfo } from '@start9labs/start-sdk'
import { awaitsMods, takesMods } from '../engines'
import { storeJson, updateStore } from '../fileModels/store.json'
import { spelledOutMods } from '../modrinthMods'
import { sdk } from '../sdk'
import { chooseModsTaskKey } from '../worlds'

export const current = VersionInfo.of({
  version: '26.4.1:4',
  releaseNotes: {
    en_US:
      "**Features**\n\n- The new action Choose Mods suggests popular mods for a NeoForge or Fabric world, and says whether players must install them too. It also takes the address of any mod on Modrinth. It replaces the mod list in Mod Loader, Create World and Set World Engine, and your worlds keep their mods.\n- A world that is new to NeoForge or Fabric starts only after you have run Choose Mods for it.\n\n**Improvements**\n\n- You can move a world to a newer Minecraft version even if one of its mods has only a beta or alpha for that version. A mod pinned to one version can still block the move.\n- The server now adds Fabric API to a Fabric world with mods by itself, unless you pinned its loader version.\n- Until a world's first start on its new loader or Minecraft version, you can change it back. This does not apply to modpacks.\n- If you pinned the NeoForge version only so that your players could join, you can choose Latest release again: NeoForge does not compare their build with the server's.\n\n**Fixes**\n\n- Mod Loader, Create World and Set World Engine refuse a NeoForge or Fabric build that does not exist, instead of leaving the server in a restart loop. If they cannot check a build, they say so.\n- On a NeoForge world, a mod that has only Forge builds can no longer be added, except on Minecraft 1.20.1.\n- A mod that requires another mod no longer leaves the server in a restart loop when that one has only a beta or alpha.",
    es_ES:
      '**Novedades**\n\n- La nueva acción Choose Mods sugiere mods populares para un mundo de NeoForge o Fabric e indica si los jugadores también deben instalarlos. Además, acepta la dirección de cualquier mod de Modrinth. Sustituye a la lista de mods de Mod Loader, Create World y Set World Engine, y tus mundos conservan sus mods.\n- Un mundo que se crea en NeoForge o Fabric, o que pasa a uno de ellos, solo se inicia después de que ejecutes Choose Mods para él.\n\n**Mejoras**\n\n- Puedes pasar un mundo a una versión más reciente de Minecraft aunque uno de sus mods solo tenga una beta o una alfa para esa versión. Un mod fijado a una versión aún puede impedir el cambio.\n- El servidor añade ahora Fabric API por sí mismo a un mundo de Fabric con mods, salvo que hayas fijado la versión de su cargador.\n- Hasta el primer inicio de un mundo con su nuevo cargador o su nueva versión de Minecraft, puedes deshacer el cambio. Esto no se aplica a los modpacks.\n- Si fijaste la versión de NeoForge solo para que tus jugadores pudieran entrar, puedes volver a elegir Latest release: NeoForge no compara su compilación con la del servidor.\n\n**Correcciones**\n\n- Mod Loader, Create World y Set World Engine rechazan una compilación de NeoForge o Fabric que no existe, en lugar de dejar el servidor en un bucle de reinicios. Si no pueden comprobar una compilación, lo indican.\n- En un mundo de NeoForge ya no se puede añadir un mod que solo tiene compilaciones para Forge, salvo en Minecraft 1.20.1.\n- Un mod que necesita otro del que solo hay una beta o una alfa ya no deja el servidor en un bucle de reinicios.',
    de_DE:
      '**Neuerungen**\n\n- Die neue Aktion Choose Mods schlägt beliebte Mods für eine NeoForge- oder Fabric-Welt vor und sagt, ob auch die Spieler sie installieren müssen. Sie nimmt außerdem die Adresse jeder Mod auf Modrinth an. Sie ersetzt die Mod-Liste in Mod Loader, Create World und Set World Engine, und deine Welten behalten ihre Mods.\n- Eine Welt, die auf NeoForge oder Fabric erstellt wird oder dorthin wechselt, startet erst, nachdem du Choose Mods für sie ausgeführt hast.\n\n**Verbesserungen**\n\n- Du kannst eine Welt auch dann auf eine neuere Minecraft-Version bringen, wenn eine ihrer Mods dafür nur eine Beta oder Alpha hat. Eine Mod mit fester Version kann den Wechsel weiterhin verhindern.\n- Der Server fügt einer Fabric-Welt mit Mods jetzt von sich aus die Fabric API hinzu, es sei denn, du hast die Loader-Version festgelegt.\n- Bis zum ersten Start einer Welt mit ihrem neuen Loader oder ihrer neuen Minecraft-Version kannst du die Änderung zurücknehmen. Für Modpacks gilt das nicht.\n- Falls du die NeoForge-Version nur festgelegt hast, damit deine Spieler beitreten können, kannst du wieder Latest release wählen: NeoForge vergleicht ihren Build nicht mit dem des Servers.\n\n**Fehlerbehebungen**\n\n- Mod Loader, Create World und Set World Engine lehnen einen NeoForge- oder Fabric-Build ab, den es nicht gibt, statt den Server in einer Neustartschleife hängen zu lassen. Können sie einen Build nicht prüfen, sagen sie es.\n- In einer NeoForge-Welt lässt sich eine Mod, die nur Builds für Forge hat, nicht mehr hinzufügen, außer auf Minecraft 1.20.1.\n- Eine Mod, die eine andere braucht, von der es nur eine Beta oder Alpha gibt, bringt den Server nicht mehr in eine Neustartschleife.',
    pl_PL:
      '**Nowości**\n\n- Nowa akcja Choose Mods podpowiada popularne mody dla świata NeoForge lub Fabric i informuje, czy gracze też muszą je zainstalować. Przyjmuje również adres dowolnego moda z Modrinth. Zastępuje listę modów w Mod Loader, Create World i Set World Engine, a Twoje światy zachowują swoje mody.\n- Świat tworzony na NeoForge lub Fabric albo na nie przenoszony uruchamia się dopiero po wykonaniu dla niego akcji Choose Mods.\n\n**Ulepszenia**\n\n- Świat można przenieść na nowszą wersję Minecrafta także wtedy, gdy któryś z jego modów ma dla niej tylko wersję beta lub alfa. Mod przypięty do jednej wersji nadal może zablokować przeniesienie.\n- Serwer sam dodaje teraz Fabric API do świata Fabric z modami, chyba że wersja loadera jest przypięta.\n- Do pierwszego uruchomienia świata z nowym loaderem lub nową wersją Minecrafta możesz cofnąć tę zmianę. Nie dotyczy to modpacków.\n- Jeśli wersja NeoForge jest przypięta tylko po to, żeby gracze mogli dołączyć, możesz znów wybrać Latest release: NeoForge nie porównuje ich kompilacji z kompilacją serwera.\n\n**Poprawki**\n\n- Mod Loader, Create World i Set World Engine odrzucają nieistniejącą kompilację NeoForge lub Fabric, zamiast wprowadzać serwer w pętlę restartów. Jeśli nie mogą sprawdzić kompilacji, informują o tym.\n- W świecie NeoForge nie można już dodać moda, który ma tylko kompilacje dla Forge, z wyjątkiem Minecrafta 1.20.1.\n- Mod, który wymaga innego moda dostępnego tylko w wersji beta lub alfa, nie wprowadza już serwera w pętlę restartów.',
    fr_FR:
      '**Nouveautés**\n\n- La nouvelle action Choose Mods suggère des mods populaires pour un monde NeoForge ou Fabric et indique si les joueurs doivent aussi les installer. Elle accepte également l’adresse de n’importe quel mod de Modrinth. Elle remplace la liste de mods de Mod Loader, de Create World et de Set World Engine, et vos mondes conservent leurs mods.\n- Un monde créé sur NeoForge ou Fabric, ou qui y passe, ne démarre qu’une fois Choose Mods exécuté pour lui.\n\n**Améliorations**\n\n- Vous pouvez faire passer un monde à une version plus récente de Minecraft même si l’un de ses mods n’a qu’une bêta ou une alpha pour cette version. Un mod fixé à une version peut encore bloquer le passage.\n- Le serveur ajoute désormais de lui-même Fabric API à un monde Fabric avec des mods, sauf si vous avez fixé la version de son chargeur.\n- Jusqu’au premier démarrage d’un monde avec son nouveau chargeur ou sa nouvelle version de Minecraft, vous pouvez annuler ce changement. Cela ne s’applique pas aux modpacks.\n- Si vous aviez fixé la version de NeoForge uniquement pour que vos joueurs puissent se connecter, vous pouvez choisir de nouveau Latest release : NeoForge ne compare pas leur version avec celle du serveur.\n\n**Corrections**\n\n- Mod Loader, Create World et Set World Engine refusent une version de NeoForge ou de Fabric qui n’existe pas, au lieu de laisser le serveur redémarrer en boucle. S’ils ne peuvent pas vérifier une version, ils le signalent.\n- Dans un monde NeoForge, il n’est plus possible d’ajouter un mod qui n’a que des versions pour Forge, sauf sur Minecraft 1.20.1.\n- Un mod qui en requiert un autre dont il n’existe qu’une bêta ou une alpha ne fait plus redémarrer le serveur en boucle.',
  },
  migrations: {
    down: async ({ effects }) => {
      // Older versions have no Choose Mods action, so nobody could complete its
      // task there, and a critical one keeps the server from starting.
      await sdk.action.clearTask(effects, chooseModsTaskKey)
      // Nor do they take a beta for a mod without a version, or add Fabric API.
      // Their installer would exit, or Fabric would stop, at every start.
      // They read a missing mod list as no mods and would start the world, but
      // for one without an engine they ask for its engine and mods first.
      if (!(await storeJson.read().once())) return
      await updateStore(effects, (store) => ({
        ...store,
        worlds: Object.fromEntries(
          Object.entries(store.worlds).map(([world, settings]) => [
            world,
            awaitsMods(settings.engine)
              ? { ...settings, engine: null }
              : takesMods(settings.engine)
                ? {
                    ...settings,
                    engine: {
                      ...settings.engine,
                      mods: spelledOutMods(settings.engine),
                    },
                  }
                : settings,
          ]),
        ),
      }))
    },
  },
})
