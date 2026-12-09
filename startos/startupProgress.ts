import type { healthFns } from '@start9labs/start-sdk'
import { StringDecoder } from 'node:string_decoder'
import { i18n } from './i18n'

const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g
const BOOT_RE = /^\[init\] Image info: /
const CHAT_RE =
  /\/INFO\](?: \[[^\]]+\])?: (?:\[Not Secure\] )?(?:<[^>]+>|\[[^\]]+\]|\* )/
const PARTIAL_LINE_MAX_CHARS = 8_192

type MilestoneRule = readonly [RegExp, (match: RegExpMatchArray) => string]

const milestones: readonly MilestoneRule[] = [
  [/\[init\] Resolving type given/, () => i18n('Preparing server files')],
  [
    /\[mc-image-helper\].*Download/,
    () => i18n('Downloading server files and mods'),
  ],
  [
    /\[mc-image-helper\].*(?:modpack|mrpack)/i,
    () => i18n('Installing modpack'),
  ],
  [
    /Running NeoForge (\S+) installer/,
    ([, build]) => i18n('Installing NeoForge ${build}', { build }),
  ],
  [
    /\[init\] (?:Starting the Minecraft server|Using Forge supplied run\.sh)/,
    () => i18n('Launching Java'),
  ],
  [
    /Installing Fabric Loader ([^\s(]+)/,
    ([, build]) => i18n('Installing Fabric Loader ${build}', { build }),
  ],
  [/Mod List:|NeoForge mod loading/, () => i18n('Loading mods')],
  [
    /Loading (\d+) mods:/,
    ([, count]) => i18n('Loading ${count} mods', { count }),
  ],
  [
    /Starting minecraft server version (\S+)/,
    ([, version]) => i18n('Starting Minecraft ${version}', { version }),
  ],
  [
    /Preparing level "([^"]+)"/,
    ([, name]) => i18n('Loading world "${name}"', { name }),
  ],
  [
    /Preparing spawn area: (?<percent>\d+)%/,
    ([, percent]) => i18n('Preparing spawn area (${percent}%)', { percent }),
  ],
  [
    /Done \(([\d.]+)s\)!/,
    ([, seconds]) =>
      i18n('Started in ${seconds}s, waiting for RCON', { seconds }),
  ],
]

type Milestone = { step: number; percent: number; message: string }

const milestoneFor = (line: string): Milestone | null => {
  for (let step = milestones.length - 1; step >= 0; step--) {
    const [pattern, message] = milestones[step]
    const match = line.match(pattern)
    if (match) {
      return {
        step,
        percent: Number(match.groups?.percent ?? 0),
        message: message(match),
      }
    }
  }
  return null
}

const watchOutput = (
  stream: NodeJS.WriteStream,
  inspect: (line: string) => void,
) => {
  let decoder = new StringDecoder()
  let partial = ''
  return {
    onChunk: (chunk: Buffer | string) => {
      stream.write(chunk)
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
      const lines = (partial + text).split(/\r\n?|\n/)
      partial = (lines.pop() ?? '').slice(0, PARTIAL_LINE_MAX_CHARS)
      for (const line of lines) {
        const raw = line.replace(ANSI_RE, '').trim()
        if (raw) inspect(raw)
      }
    },
    reset: () => {
      decoder = new StringDecoder()
      partial = ''
    },
  }
}

class ServerBoot {
  private readonly startedAt = performance.now()
  private progress: Milestone | null = null
  private ready = false

  constructor(private readonly gracePeriod: number) {}

  observe(line: string) {
    if (this.ready || CHAT_RE.test(line)) return
    const next = milestoneFor(line)
    if (
      next &&
      (!this.progress ||
        next.step > this.progress.step ||
        (next.step === this.progress.step &&
          next.percent >= this.progress.percent))
    ) {
      this.progress = next
    }
  }

  markReady() {
    this.ready = true
  }

  /** Progress applies only before readiness and within the startup grace period. */
  starting(fallback: string): healthFns.HealthCheckResult | undefined {
    if (this.ready || performance.now() - this.startedAt >= this.gracePeriod) {
      return
    }
    return { result: 'starting', message: this.progress?.message ?? fallback }
  }
}

/** Reads the server's output for startup milestones until it is ready. */
export class StartupProgress {
  private currentBoot: ServerBoot | null | undefined
  private readonly stderr = watchOutput(process.stderr, (line) =>
    this.boot?.observe(line),
  )
  private readonly stdout = watchOutput(process.stdout, (line) => {
    if (BOOT_RE.test(line)) {
      this.currentBoot = new ServerBoot(this.gracePeriod)
    } else {
      this.boot?.observe(line)
    }
  })
  readonly onStderr = this.stderr.onChunk
  readonly onStdout = this.stdout.onChunk

  constructor(private readonly gracePeriod: number) {}

  /** The first boot's grace excludes time spent waiting for prerequisites. */
  get boot() {
    if (this.currentBoot === undefined) {
      this.currentBoot = new ServerBoot(this.gracePeriod)
    }
    return this.currentBoot
  }

  /** Ends progress for an exited attempt during daemon retry backoff. */
  clearBoot() {
    this.currentBoot = null
    this.stdout.reset()
    this.stderr.reset()
  }

  unavailable(reason?: string | null): healthFns.HealthCheckResult {
    const message = reason ?? i18n('Minecraft server is not ready')
    return this.boot?.starting(message) ?? { result: 'failure', message }
  }
}
