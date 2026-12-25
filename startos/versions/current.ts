import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.4.1:3',
  releaseNotes: {
    en_US:
      'Set Web Admin Password no longer restarts the Minecraft server. Only Web Admin restarts, and players stay connected.',
    es_ES:
      'Set Web Admin Password ya no reinicia el servidor de Minecraft. Solo se reinicia Web Admin, y los jugadores siguen conectados.',
    de_DE:
      'Set Web Admin Password startet den Minecraft-Server nicht mehr neu. Nur Web Admin wird neu gestartet, und die Spieler bleiben verbunden.',
    pl_PL:
      'Set Web Admin Password nie restartuje już serwera Minecraft. Restartuje się tylko Web Admin, a gracze pozostają połączeni.',
    fr_FR:
      'Set Web Admin Password ne redémarre plus le serveur Minecraft. Seul Web Admin redémarre, et les joueurs restent connectés.',
  },
  migrations: {},
})
