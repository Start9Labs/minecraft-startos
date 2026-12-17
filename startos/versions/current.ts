import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.4:4',
  releaseNotes: {
    en_US:
      'Fixed a connection fallback that could send the Minecraft RCON password to another service.',
    es_ES:
      'Se corrigió un fallo que podía enviar la contraseña de RCON de Minecraft a otro servicio.',
    de_DE:
      'Ein Fehler wurde behoben, durch den das RCON-Passwort von Minecraft an einen anderen Dienst gesendet werden konnte.',
    pl_PL:
      'Naprawiono błąd, przez który hasło RCON serwera Minecraft mogło zostać wysłane do innej usługi.',
    fr_FR:
      'Correction d’un problème qui pouvait envoyer le mot de passe RCON de Minecraft à un autre service.',
  },
  migrations: {},
})
