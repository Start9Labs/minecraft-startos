import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '26.4.1:1',
  releaseNotes: {
    en_US:
      'Other services on your server can no longer connect to Minecraft’s remote console port. The Web Admin and all actions work as before.',
    es_ES:
      'Otros servicios de tu servidor ya no pueden conectarse al puerto de la consola remota de Minecraft. La administración web y todas las acciones funcionan como antes.',
    de_DE:
      'Andere Dienste auf Ihrem Server können sich nicht mehr mit dem Port der Minecraft-Fernkonsole verbinden. Die Webverwaltung und alle Aktionen funktionieren wie bisher.',
    pl_PL:
      'Inne usługi na Twoim serwerze nie mogą już łączyć się z portem zdalnej konsoli Minecrafta. Panel administracyjny i wszystkie akcje działają jak dotychczas.',
    fr_FR:
      'Les autres services de votre serveur ne peuvent plus se connecter au port de la console à distance de Minecraft. L’administration web et toutes les actions fonctionnent comme avant.',
  },
  migrations: {},
})
