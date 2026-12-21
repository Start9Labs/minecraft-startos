import type { T } from '@start9labs/start-sdk'
import { i18n } from '../../i18n'
import { connectToRcon } from '../../rcon'
import { sdk } from '../../sdk'
import { PlayerWatch } from '../../serverStatus'
import { actionRow } from '../../utils'

const parseInteger = (value: string | null): number | null => {
  if (!value) return null
  const match = value.match(/-?\d+/)
  if (!match) return null
  const parsed = Number.parseInt(match[0], 10)
  return Number.isNaN(parsed) ? null : parsed
}

/**
 * Reads a reply about the day's timeline, as Minecraft 26.3 and 26.4 give it:
 * "Timeline minecraft:day is at 1000 tick(s)" for the tick within the day, or
 * "Timeline minecraft:day has passed 2 repetition(s)" for the number of days.
 */
const parseDayTimeline = (
  reply: string | null,
  verb: 'is at' | 'has passed',
): number | null => {
  const match = reply?.match(
    /^Timeline minecraft:day (is at|has passed) (\d+) /,
  )
  return match?.[1] === verb ? Number.parseInt(match[2], 10) : null
}

const normalizeDaytimeTicks = (ticks: number): number =>
  ((ticks % 24_000) + 24_000) % 24_000

const describeTimeOfDay = (ticks: number | null): string => {
  if (ticks === null) return i18n('Unavailable')

  const normalized = normalizeDaytimeTicks(ticks)

  if (normalized < 1_000) return i18n('☀ Sunrise')
  if (normalized < 6_000) return i18n('☀ Morning')
  if (normalized < 12_000) return i18n('☀ Day')
  if (normalized < 13_000) return i18n('🌙 Dusk')
  if (normalized < 18_000) return i18n('🌙 Night')
  if (normalized < 23_000) return i18n('🌙 Midnight')
  return i18n('☀ Sunrise')
}

const toMinecraftClock = (ticks: number | null): string | null => {
  if (ticks === null) return null

  const normalized = normalizeDaytimeTicks(ticks)
  const totalHours = (normalized / 1_000 + 6) % 24
  const hours = Math.floor(totalHours)
  const minutes = Math.floor((totalHours - hours) * 60)

  return `${hours.toString().padStart(2, '0')}:${minutes
    .toString()
    .padStart(2, '0')}`
}

const describeMoonPhase = (worldDay: number | null): string => {
  if (worldDay === null) return i18n('Unavailable')

  const phase = ((worldDay % 8) + 8) % 8
  const phases = [
    i18n('🌕 Full Moon'),
    i18n('🌖 Waning Gibbous'),
    i18n('🌗 Last Quarter'),
    i18n('🌘 Waning Crescent'),
    i18n('🌑 New Moon'),
    i18n('🌒 Waxing Crescent'),
    i18n('🌓 First Quarter'),
    i18n('🌔 Waxing Gibbous'),
  ]

  return phases[phase]
}

/** A row with one name per line and a copy button, or `empty` when there are none. */
const nameRows = (
  name: string,
  names: string[],
  empty: string,
): T.ActionResultMember =>
  names.length
    ? {
        type: 'multiline',
        name,
        description: null,
        value: names.join('\n'),
        copyable: true,
        qr: false,
        masked: false,
        filename: null,
      }
    : actionRow(name, empty)

export const getLiveServerStats = sdk.Action.withoutInput(
  'get-live-server-stats',
  async () => ({
    name: i18n('Get Live Server Stats'),
    description: i18n(
      'Show live player and world stats from the running server',
    ),
    warning: null,
    allowedStatuses: 'only-running',
    group: i18n('Info'),
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const rcon = await connectToRcon(effects)
    if (!rcon.connection) {
      return {
        version: '1',
        title: i18n('Unable to Fetch Live Stats'),
        message: rcon.error,
        result: null,
      }
    }

    const connection = rcon.connection
    const unavailableStats: string[] = []
    const runCommand = (command: string) =>
      connection.command(command).catch(() => null)
    // Names a stat whose query got no reply, or a reply without the value.
    const read = <T>(label: string, value: T | null): T | null => {
      if (value === null) unavailableStats.push(label)
      return value
    }

    try {
      const reading = await PlayerWatch.current
        ?.read(connection)
        .catch(() => null)
      const players = read(i18n('player list'), reading?.players ?? null)
      const dayOutput = await runCommand('time query day')
      let worldDayFromDay: number | null
      let daytimeFromQuery: number | null
      if (dayOutput?.startsWith('Timeline ')) {
        // Minecraft 26.3 and 26.4 answer `time query day` with the tick within
        // the day, count days with `time query day repetition`, and have no
        // `time query daytime`.
        daytimeFromQuery = read(
          i18n('time of day'),
          parseDayTimeline(dayOutput, 'is at'),
        )
        worldDayFromDay = read(
          i18n('world day'),
          parseDayTimeline(
            await runCommand('time query day repetition'),
            'has passed',
          ),
        )
      } else {
        worldDayFromDay = read(i18n('world day'), parseInteger(dayOutput))
        daytimeFromQuery = read(
          i18n('time of day'),
          parseInteger(await runCommand('time query daytime')),
        )
      }
      const gameTime = read(
        i18n('game time'),
        parseInteger(await runCommand('time query gametime')),
      )

      const worldDay =
        worldDayFromDay ??
        (gameTime !== null ? Math.floor(gameTime / 24_000) : null)
      const daytimeTicks =
        daytimeFromQuery ??
        (gameTime !== null ? normalizeDaytimeTicks(gameTime) : null)
      const clock = toMinecraftClock(daytimeTicks)

      return {
        version: '1',
        title: i18n('Live Server Stats'),
        message:
          unavailableStats.length > 0
            ? i18n('Some stats were unavailable: ${stats}.', {
                stats: unavailableStats.join(', '),
              })
            : i18n('Live data fetched via RCON.'),
        result: {
          type: 'group',
          value: [
            actionRow(
              i18n('Players Online'),
              players
                ? `${players.online}/${players.max}`
                : i18n('Unavailable'),
            ),
            nameRows(
              i18n('Connected Players'),
              players?.names ?? [],
              players?.online === 0 ? i18n('None') : i18n('Unavailable'),
            ),
            nameRows(
              i18n('Recently Left'),
              reading?.leavers ?? [],
              players ? i18n('None') : i18n('Unavailable'),
            ),
            actionRow(i18n('Time of Day'), describeTimeOfDay(daytimeTicks)),
            actionRow(
              i18n('In-Game Clock'),
              clock ? `${clock}` : i18n('Unavailable'),
              i18n('Minecraft day starts at 06:00'),
            ),
            actionRow(
              i18n('Daytime Ticks'),
              daytimeTicks !== null
                ? daytimeTicks.toString()
                : i18n('Unavailable'),
            ),
            actionRow(
              i18n('World Day'),
              worldDay !== null ? worldDay.toString() : i18n('Unavailable'),
            ),
            actionRow(i18n('Moon Phase'), describeMoonPhase(worldDay)),
          ],
        },
      }
    } finally {
      connection.close()
    }
  },
)
