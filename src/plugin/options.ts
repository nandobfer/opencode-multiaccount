export interface MultiaccountOptions {
  readonly defaultCooldownMs: number
  readonly maxCooldownMs: number
  /** Provedores onde a rotação atua; `undefined` significa todos. */
  readonly providers: ReadonlySet<string> | undefined
  readonly notify: boolean
}

export const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000
export const DEFAULT_MAX_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

const KNOWN_KEYS = new Set(["defaultCooldownMs", "maxCooldownMs", "providers", "notify"])

export class OptionsError extends Error {
  constructor(message: string) {
    super(`opencode-multiaccount: opção inválida no opencode.jsonc. ${message}`)
    this.name = "OptionsError"
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readPositiveInteger(raw: Record<string, unknown>, key: string, fallback: number): number {
  const value = raw[key]
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new OptionsError(`"${key}" deve ser um inteiro positivo em milissegundos (recebido: ${JSON.stringify(value)}).`)
  }
  return value
}

export function parseOptions(raw: unknown): MultiaccountOptions {
  if (raw === undefined || raw === null) raw = {}
  if (!isRecord(raw)) {
    throw new OptionsError('"options" deve ser um objeto.')
  }

  const unknown = Object.keys(raw).filter((key) => !KNOWN_KEYS.has(key))
  if (unknown.length > 0) {
    throw new OptionsError(
      `Chave(s) desconhecida(s): ${unknown.join(", ")}. Use apenas defaultCooldownMs, maxCooldownMs, providers e notify.`,
    )
  }

  const defaultCooldownMs = readPositiveInteger(raw, "defaultCooldownMs", DEFAULT_COOLDOWN_MS)
  const maxCooldownMs = readPositiveInteger(
    raw,
    "maxCooldownMs",
    Math.max(DEFAULT_MAX_COOLDOWN_MS, defaultCooldownMs),
  )
  if (maxCooldownMs < defaultCooldownMs) {
    throw new OptionsError(
      `"maxCooldownMs" (${maxCooldownMs}) não pode ser menor que "defaultCooldownMs" (${defaultCooldownMs}).`,
    )
  }

  let providers: ReadonlySet<string> | undefined
  if (raw.providers !== undefined) {
    const value = raw.providers
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      !value.every((item): item is string => typeof item === "string" && item.trim().length > 0)
    ) {
      throw new OptionsError('"providers" deve ser uma lista não vazia de ids de provedor (ex.: ["anthropic", "openai"]).')
    }
    providers = new Set(value.map((item) => item.trim()))
  }

  const notify = raw.notify === undefined ? true : raw.notify
  if (typeof notify !== "boolean") {
    throw new OptionsError(`"notify" deve ser true ou false (recebido: ${JSON.stringify(raw.notify)}).`)
  }

  return { defaultCooldownMs, maxCooldownMs, providers, notify }
}

export function isProviderEnabled(options: MultiaccountOptions, providerID: string): boolean {
  return options.providers === undefined || options.providers.has(providerID)
}
