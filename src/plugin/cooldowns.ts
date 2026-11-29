import type { Host, StoredCooldown } from "./host.ts"
import type { Cooldown, CooldownSource } from "./reset.ts"

export interface CooldownRecord extends Cooldown {
  readonly credentialID: string
  readonly setAt: number
}

const PREFIX = "cooldown/"
const SOURCES: ReadonlySet<string> = new Set<CooldownSource>(["retry-after", "reset-header", "default"])

function integrationPrefix(integrationID: string): string {
  return `${PREFIX}${encodeURIComponent(integrationID)}/`
}

function cooldownKey(integrationID: string, credentialID: string): string {
  return `${integrationPrefix(integrationID)}${encodeURIComponent(credentialID)}`
}

function parseStored(value: unknown): StoredCooldown | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const { until, source, setAt } = record
  if (typeof until !== "number" || !Number.isFinite(until)) return undefined
  if (typeof setAt !== "number" || !Number.isFinite(setAt)) return undefined
  if (typeof source !== "string" || !SOURCES.has(source)) return undefined
  return { until, source, setAt }
}

function decodeCredentialID(encoded: string): string | undefined {
  if (encoded === "" || encoded.includes("/")) return undefined
  try {
    return decodeURIComponent(encoded)
  } catch {
    return undefined
  }
}

function toRecord(credentialID: string, stored: StoredCooldown): CooldownRecord {
  return { credentialID, until: stored.until, source: stored.source as CooldownSource, setAt: stored.setAt }
}

export interface CooldownStore {
  /** Cooldowns vigentes da integração. Registros vencidos ou inválidos são removidos na leitura. */
  active(integrationID: string, now: number): Promise<ReadonlyMap<string, CooldownRecord>>
  /** Grava o cooldown; se já houver um mais longo vigente, mantém o mais longo. */
  set(integrationID: string, credentialID: string, cooldown: Cooldown, now: number): Promise<CooldownRecord>
  clear(integrationID: string, credentialID: string): Promise<void>
}

export function createCooldownStore(storage: Host["storage"]): CooldownStore {
  return {
    async active(integrationID, now) {
      const prefix = integrationPrefix(integrationID)
      const result = new Map<string, CooldownRecord>()
      for (const item of await storage.scan(prefix)) {
        const stored = parseStored(item.value)
        const credentialID = decodeCredentialID(item.key.slice(prefix.length))
        if (stored === undefined || stored.until <= now || credentialID === undefined) {
          await storage.remove(item.key)
          continue
        }
        result.set(credentialID, toRecord(credentialID, stored))
      }
      return result
    },
    async set(integrationID, credentialID, cooldown, now) {
      const key = cooldownKey(integrationID, credentialID)
      const existing = parseStored(await storage.get(key))
      if (existing !== undefined && existing.until >= cooldown.until && existing.until > now) {
        return toRecord(credentialID, existing)
      }
      const stored: StoredCooldown = { until: cooldown.until, source: cooldown.source, setAt: now }
      await storage.set(key, { until: stored.until, source: stored.source, setAt: stored.setAt })
      return toRecord(credentialID, stored)
    },
    async clear(integrationID, credentialID) {
      await storage.remove(cooldownKey(integrationID, credentialID))
    },
  }
}
