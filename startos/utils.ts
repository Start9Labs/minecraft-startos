import type { T } from '@start9labs/start-sdk'

export const minecraftDaemonId = 'minecraft-server'
export const gamePort = 25565
export const rconPort = 25575
export const webAdminPort = 4326
export const webAdminWsPort = 4327
export const webAdminProxyPort = 8080

export const actionRow = (
  name: string,
  value: string,
  description: string | null = null,
): Extract<T.ActionResultMember, { type: 'single' }> => ({
  name,
  description,
  type: 'single',
  value,
  copyable: false,
  qr: false,
  launchable: false,
  masked: false,
})

/** StartOS draws warnings, footnotes and results as Markdown. */
export const plainText = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\\`*_~[\]<>&]/g, '\\$&')
