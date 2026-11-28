import type { MultiaccountOptions } from "./options.ts"

export type CooldownSource = "retry-after" | "reset-header" | "default"

export interface Cooldown {
  readonly until: number
  readonly source: CooldownSource
}

interface HeaderReader {
  get(name: string): string | null
}

const UNIX_SECONDS_FLOOR = 1_000_000_000
const UNIX_MILLISECONDS_FLOOR = 1_000_000_000_000

function parseNumber(value: string | null): number | undefined {
  if (value === null) return undefined
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

function epochSecondsToMs(value: string | null): number | undefined {
  const parsed = parseNumber(value)
  if (parsed === undefined || parsed <= 0) return undefined
  return parsed >= UNIX_MILLISECONDS_FLOOR ? parsed : parsed * 1000
}

function parseDate(value: string | null): number | undefined {
  if (value === null) return undefined
  const parsed = Date.parse(value.trim())
  return Number.isNaN(parsed) ? undefined : parsed
}

/** Duração no formato da OpenAI: "1s", "6m0s", "20ms", "1h2m3.5s". */
export function parseGoDuration(value: string | null): number | undefined {
  if (value === null) return undefined
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  const pattern = /(\d+(?:\.\d+)?)(ms|h|m|s)/gy
  let total = 0
  let consumed = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(trimmed)) !== null) {
    const amount = Number(match[1])
    const unit = match[2]
    const factor = unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : unit === "s" ? 1000 : 1
    total += amount * factor
    consumed = pattern.lastIndex
  }
  if (consumed !== trimmed.length || consumed === 0) return undefined
  return total
}

function isExhausted(headers: HeaderReader, remainingHeader: string): boolean {
  const remaining = parseNumber(headers.get(remainingHeader))
  return remaining === undefined || remaining <= 0
}

function maxOf(values: ReadonlyArray<number | undefined>): number | undefined {
  let result: number | undefined
  for (const value of values) {
    if (value === undefined) continue
    if (result === undefined || value > result) result = value
  }
  return result
}

function anthropicUnifiedReset(headers: HeaderReader): number | undefined {
  const unified = epochSecondsToMs(headers.get("anthropic-ratelimit-unified-reset"))
  if (unified !== undefined) return unified

  const windows = ["5h", "7d"].map((window) => ({
    reset: epochSecondsToMs(headers.get(`anthropic-ratelimit-unified-${window}-reset`)),
    status: headers.get(`anthropic-ratelimit-unified-${window}-status`)?.trim().toLowerCase(),
  }))
  const rejected = windows.filter((window) => window.reset !== undefined && window.status === "rejected")
  if (rejected.length > 0) return maxOf(rejected.map((window) => window.reset))

  // Sem indicação de qual janela estourou, fica com a mais próxima para não tirar a credencial de jogo demais.
  const known = windows.map((window) => window.reset).filter((reset): reset is number => reset !== undefined)
  return known.length > 0 ? Math.min(...known) : undefined
}

function anthropicApiReset(headers: HeaderReader): number | undefined {
  return maxOf(
    ["requests", "tokens", "input-tokens", "output-tokens"].map((kind) =>
      isExhausted(headers, `anthropic-ratelimit-${kind}-remaining`)
        ? parseDate(headers.get(`anthropic-ratelimit-${kind}-reset`))
        : undefined,
    ),
  )
}

function genericReset(headers: HeaderReader, now: number): number | undefined {
  const parsed = parseNumber(headers.get("x-ratelimit-reset"))
  if (parsed === undefined || parsed <= 0) return undefined
  if (parsed >= UNIX_MILLISECONDS_FLOOR) return parsed
  if (parsed >= UNIX_SECONDS_FLOOR) return parsed * 1000
  return now + parsed * 1000
}

function retryAfter(headers: HeaderReader, now: number): number | undefined {
  const milliseconds = parseNumber(headers.get("retry-after-ms"))
  const fromMs = milliseconds !== undefined && milliseconds >= 0 ? now + milliseconds : undefined

  const raw = headers.get("retry-after")
  const seconds = parseNumber(raw)
  const fromHeader = seconds !== undefined ? (seconds >= 0 ? now + seconds * 1000 : undefined) : parseDate(raw)

  return maxOf([fromMs, fromHeader])
}

function openAiReset(headers: HeaderReader, now: number): number | undefined {
  return maxOf(
    ["requests", "tokens"].map((kind) => {
      if (!isExhausted(headers, `x-ratelimit-remaining-${kind}`)) return undefined
      const duration = parseGoDuration(headers.get(`x-ratelimit-reset-${kind}`))
      return duration === undefined ? undefined : now + duration
    }),
  )
}

/**
 * Instante (ms) em que o provedor diz que o limite volta, lido só dos headers da resposta 429.
 * Devolve o maior instante futuro entre os formatos conhecidos, ou `undefined` sem informação.
 */
export function resetFromHeaders(headers: HeaderReader, now: number): number | undefined {
  const candidates = [
    anthropicUnifiedReset(headers),
    anthropicApiReset(headers),
    genericReset(headers, now),
    retryAfter(headers, now),
    openAiReset(headers, now),
  ].filter((value): value is number => value !== undefined && value > now)
  return maxOf(candidates)
}

export function computeCooldown(input: {
  readonly now: number
  readonly retryAfterMs?: number | undefined
  readonly headerUntil?: number | undefined
  readonly options: Pick<MultiaccountOptions, "defaultCooldownMs" | "maxCooldownMs">
}): Cooldown {
  const { now, options } = input
  const fromRetryAfter =
    input.retryAfterMs !== undefined && Number.isFinite(input.retryAfterMs) && input.retryAfterMs > 0
      ? now + input.retryAfterMs
      : undefined
  const fromHeaders = input.headerUntil !== undefined && input.headerUntil > now ? input.headerUntil : undefined

  let cooldown: Cooldown
  if (fromHeaders !== undefined && (fromRetryAfter === undefined || fromHeaders >= fromRetryAfter)) {
    cooldown = { until: fromHeaders, source: "reset-header" }
  } else if (fromRetryAfter !== undefined) {
    cooldown = { until: fromRetryAfter, source: "retry-after" }
  } else {
    cooldown = { until: now + options.defaultCooldownMs, source: "default" }
  }

  const ceiling = now + options.maxCooldownMs
  return cooldown.until > ceiling ? { until: ceiling, source: cooldown.source } : cooldown
}
