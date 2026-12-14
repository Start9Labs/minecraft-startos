import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.4:3',
  releaseNotes: {
    en_US:
      '**Fixes**\n\n- Mod Loader, Create World and Set World Engine refuse a mod the server could not install, and name it: a mod with no Modrinth build for the chosen loader and Minecraft version, a version pin Modrinth cannot resolve, or a name that is not a mod on Modrinth.\n- A new NeoForge or Fabric world opens on the newest stable Minecraft release its loader supports.\n- An empty row in the mod list no longer blocks saving.',
    es_ES:
      '**Correcciones**\n\n- Mod Loader, Create World y Set World Engine rechazan un mod que el servidor no podría instalar, e indican cuál es: un mod sin versión en Modrinth para el cargador y la versión de Minecraft elegidos, una versión fijada que Modrinth no puede resolver o un nombre que no es un mod en Modrinth.\n- Un mundo nuevo con NeoForge o Fabric empieza en la versión estable más reciente de Minecraft para ese cargador.\n- Una fila vacía en la lista de mods ya no impide guardar.',
    de_DE:
      '**Fehlerbehebungen**\n\n- Mod Loader, Create World und Set World Engine lehnen einen Mod ab, den der Server nicht installieren könnte, und nennen ihn: einen Mod ohne Build auf Modrinth für den gewählten Loader und die gewählte Minecraft-Version, eine festgelegte Version, die Modrinth nicht auflösen kann, oder einen Namen, der auf Modrinth kein Mod ist.\n- Eine neue NeoForge- oder Fabric-Welt beginnt mit der neuesten stabilen Minecraft-Version dieses Loaders.\n- Eine leere Zeile in der Mod-Liste verhindert das Speichern nicht mehr.',
    pl_PL:
      '**Poprawki**\n\n- Mod Loader, Create World i Set World Engine odrzucają mod, którego serwer nie mógłby zainstalować, i podają jego nazwę: mod bez wersji na Modrinth dla wybranego loadera i wersji Minecrafta, przypiętą wersję, której Modrinth nie może znaleźć, lub nazwę, która na Modrinth nie jest modem.\n- Nowy świat NeoForge lub Fabric zaczyna od najnowszego stabilnego wydania Minecrafta dla danego loadera.\n- Pusty wiersz na liście modów nie blokuje już zapisu.',
    fr_FR:
      '**Corrections**\n\n- Mod Loader, Create World et Set World Engine refusent un mod que le serveur ne pourrait pas installer, et l’indiquent : un mod sans version sur Modrinth pour le chargeur et la version de Minecraft choisis, une version épinglée que Modrinth ne trouve pas, ou un nom qui n’est pas un mod sur Modrinth.\n- Un nouveau monde NeoForge ou Fabric démarre sur la version stable de Minecraft la plus récente pour ce chargeur.\n- Une ligne vide dans la liste des mods n’empêche plus l’enregistrement.',
  },
  migrations: {},
})
