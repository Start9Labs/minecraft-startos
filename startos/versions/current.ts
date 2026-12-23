import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.4.1:2',
  releaseNotes: {
    en_US:
      '**New**\n\n- The new Players health check shows who is online and who left recently. It reports a failure when the server stops answering commands.\n\n**Improved**\n\n- Get Live Server Stats lists connected players one per line, with a copy button, and the players who left recently.\n\n**Fixes**\n\n- Get Live Server Stats no longer shows players as unavailable on older Minecraft versions such as 1.14.4.\n- Get Live Server Stats now shows the right world day, moon phase and time of day on recent Minecraft versions such as 26.4.',
    es_ES:
      '**Novedades**\n\n- La nueva comprobación de estado Players muestra quién está conectado y quién se fue recientemente. Indica un fallo cuando el servidor deja de responder a los comandos.\n\n**Mejoras**\n\n- Get Live Server Stats muestra un jugador conectado por línea, con un botón para copiar, y los jugadores que se fueron recientemente.\n\n**Correcciones**\n\n- Get Live Server Stats ya no muestra los jugadores como no disponibles en versiones antiguas de Minecraft como la 1.14.4.\n- Get Live Server Stats muestra ahora correctamente el día del mundo, la fase lunar y la hora del día en versiones recientes de Minecraft como la 26.4.',
    de_DE:
      '**Neu**\n\n- Die neue Zustandsprüfung Players zeigt, wer online ist und wer kürzlich gegangen ist. Sie meldet einen Fehler, wenn der Server nicht mehr auf Befehle antwortet.\n\n**Verbessert**\n\n- Get Live Server Stats listet verbundene Spieler zeilenweise auf, mit einer Schaltfläche zum Kopieren, sowie die Spieler, die kürzlich gegangen sind.\n\n**Fehlerbehebungen**\n\n- Get Live Server Stats zeigt Spieler bei älteren Minecraft-Versionen wie 1.14.4 nicht mehr als nicht verfügbar an.\n- Get Live Server Stats zeigt den Tag der Welt, die Mondphase und die Tageszeit bei neueren Minecraft-Versionen wie 26.4 jetzt korrekt an.',
    pl_PL:
      '**Nowości**\n\n- Nowy test stanu Players pokazuje, kto jest online i kto niedawno wyszedł. Zgłasza błąd, gdy serwer przestaje odpowiadać na polecenia.\n\n**Ulepszenia**\n\n- Get Live Server Stats wyświetla połączonych graczy po jednym w wierszu, z przyciskiem kopiowania, oraz graczy, którzy niedawno wyszli.\n\n**Poprawki**\n\n- Get Live Server Stats nie pokazuje już graczy jako niedostępnych w starszych wersjach Minecrafta, takich jak 1.14.4.\n- Get Live Server Stats teraz poprawnie pokazuje dzień świata, fazę księżyca i porę dnia w nowszych wersjach Minecrafta, takich jak 26.4.',
    fr_FR:
      '**Nouveautés**\n\n- Le nouveau contrôle de santé Players indique qui est en ligne et qui est parti récemment. Il signale un échec quand le serveur ne répond plus aux commandes.\n\n**Améliorations**\n\n- Get Live Server Stats affiche un joueur connecté par ligne, avec un bouton de copie, ainsi que les joueurs partis récemment.\n\n**Corrections**\n\n- Get Live Server Stats n’affiche plus les joueurs comme indisponibles sur d’anciennes versions de Minecraft comme la 1.14.4.\n- Get Live Server Stats affiche désormais correctement le jour du monde, la phase de la lune et l’heure de la journée sur les versions récentes de Minecraft comme la 26.4.',
  },
  migrations: {},
})
