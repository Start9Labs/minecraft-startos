import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.3:6',
  releaseNotes: {
    en_US:
      'The Mod Loader action now suggests Minecraft 26.3 on the built-in Java 25 for NeoForge and Fabric, instead of 1.21.8 on Java 21, and its examples and Java guidance are updated. Existing servers keep their saved settings.',
    es_ES:
      'La acción Mod Loader ahora sugiere Minecraft 26.3 con el Java 25 integrado para NeoForge y Fabric, en lugar de 1.21.8 con Java 21, y se actualizan sus ejemplos y su guía sobre Java. Los servidores existentes conservan su configuración guardada.',
    de_DE:
      'Die Aktion Mod Loader schlägt für NeoForge und Fabric jetzt Minecraft 26.3 mit dem integrierten Java 25 vor statt 1.21.8 mit Java 21; ihre Beispiele und Java-Hinweise wurden aktualisiert. Bestehende Server behalten ihre gespeicherten Einstellungen.',
    pl_PL:
      'Akcja Mod Loader proponuje teraz dla NeoForge i Fabric Minecraft 26.3 na wbudowanej Javie 25 zamiast 1.21.8 na Javie 21, a jej przykłady i wskazówki dotyczące Javy zostały zaktualizowane. Istniejące serwery zachowują zapisane ustawienia.',
    fr_FR:
      'L’action Mod Loader propose désormais Minecraft 26.3 avec le Java 25 intégré pour NeoForge et Fabric, au lieu de 1.21.8 avec Java 21, et ses exemples et conseils sur Java sont mis à jour. Les serveurs existants conservent leurs paramètres enregistrés.',
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})
