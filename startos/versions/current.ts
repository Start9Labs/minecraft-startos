import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.4.1:3',
  releaseNotes: {
    en_US:
      '**Improvements**\n\n- Set Web Admin Password no longer restarts the Minecraft server. Only Web Admin restarts, and players stay connected.\n\n**Security**\n\n- Updated the tool that downloads server files, mods and modpacks when the server starts, with fixes for vulnerabilities that a malicious download server could use to crash it.\n\n**Fixes**\n\n- A download whose connection drops while the server starts is now retried.',
    es_ES:
      '**Mejoras**\n\n- Set Web Admin Password ya no reinicia el servidor de Minecraft. Solo se reinicia Web Admin, y los jugadores siguen conectados.\n\n**Seguridad**\n\n- Se actualizó la herramienta que descarga los archivos del servidor, los mods y los modpacks al iniciar el servidor, con correcciones de vulnerabilidades que un servidor de descargas malicioso podía usar para bloquearla.\n\n**Correcciones**\n\n- Si se corta la conexión de una descarga mientras el servidor se inicia, ahora se reintenta.',
    de_DE:
      '**Verbesserungen**\n\n- Set Web Admin Password startet den Minecraft-Server nicht mehr neu. Nur Web Admin wird neu gestartet, und die Spieler bleiben verbunden.\n\n**Sicherheit**\n\n- Das Werkzeug, das beim Serverstart Serverdateien, Mods und Modpacks herunterlädt, wurde aktualisiert und behebt Sicherheitslücken, über die ein bösartiger Download-Server es zum Absturz bringen konnte.\n\n**Fehlerbehebungen**\n\n- Bricht die Verbindung eines Downloads während des Serverstarts ab, wird er jetzt wiederholt.',
    pl_PL:
      '**Ulepszenia**\n\n- Set Web Admin Password nie restartuje już serwera Minecraft. Restartuje się tylko Web Admin, a gracze pozostają połączeni.\n\n**Bezpieczeństwo**\n\n- Zaktualizowano narzędzie, które przy uruchamianiu serwera pobiera pliki serwera, mody i modpacki. Usunięto luki, przez które złośliwy serwer pobierania mógł doprowadzić do jego awarii.\n\n**Poprawki**\n\n- Pobieranie, którego połączenie zostanie zerwane podczas uruchamiania serwera, jest teraz ponawiane.',
    fr_FR:
      '**Améliorations**\n\n- Set Web Admin Password ne redémarre plus le serveur Minecraft. Seul Web Admin redémarre, et les joueurs restent connectés.\n\n**Sécurité**\n\n- L’outil qui télécharge les fichiers du serveur, les mods et les modpacks au démarrage du serveur a été mis à jour et corrige des vulnérabilités qu’un serveur de téléchargement malveillant pouvait exploiter pour le faire planter.\n\n**Corrections**\n\n- Un téléchargement dont la connexion est coupée pendant le démarrage du serveur est désormais relancé.',
  },
  migrations: {},
})
