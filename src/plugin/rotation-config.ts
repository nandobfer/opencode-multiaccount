import type { CredentialRef } from "./credentials.ts"
import type { Host } from "./host.ts"

/**
 * Configuração da rotação de uma integração, gravada por clientes (ex.: Opex) pelo RPC: a ordem das
 * credenciais e as que ficam FORA da rotação. Guarda as excluídas, não as selecionadas, para que uma
 * credencial nova (criada no TUI, por exemplo) entre no fim da lista já em uso. Só ids, nunca segredos.
 */
export interface RotationConfig {
  readonly order: readonly string[]
  readonly excluded: readonly string[]
  readonly updatedAt: number
}

export interface EffectiveRotation {
  /** Todas as credenciais, na ordem da rotação (configurada; sem configuração, a do cofre). */
  readonly list: readonly CredentialRef[]
  /** Credenciais fora da rotação (só ids que ainda existem). */
  readonly excluded: ReadonlySet<string>
}

export type RotationRuleCode = "unknown_credential" | "active_credential" | "last_credential"

export class RotationRuleError extends Error {
  constructor(
    readonly code: RotationRuleCode,
    message: string,
    readonly credentialID: string,
  ) {
    super(message)
    this.name = "RotationRuleError"
  }
}

const PREFIX = "rotation/"

export function rotationKey(integrationID: string): string {
  return `${PREFIX}${encodeURIComponent(integrationID)}`
}

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item !== "")

export function parseRotationConfig(value: unknown): RotationConfig | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const { order, excluded, updatedAt } = value as Record<string, unknown>
  if (!isStringList(order) || !isStringList(excluded)) return undefined
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return undefined
  return { order: [...new Set(order)], excluded: [...new Set(excluded)], updatedAt }
}

/**
 * Lista efetiva: aplica a ordem gravada, põe as credenciais que a configuração não conhece no fim (na
 * ordem do cofre) e descarta ids que não existem mais. Sem configuração, é a ordem do cofre com todas
 * em uso (o comportamento de antes da configuração).
 */
export function rotationList(credentials: readonly CredentialRef[], config: RotationConfig | undefined): EffectiveRotation {
  if (config === undefined) return { list: [...credentials], excluded: new Set() }
  const byID = new Map(credentials.map((credential) => [credential.id, credential]))
  const ordered: CredentialRef[] = []
  for (const id of config.order) {
    const credential = byID.get(id)
    if (credential === undefined) continue
    ordered.push(credential)
    byID.delete(id)
  }
  ordered.push(...credentials.filter((credential) => byID.has(credential.id)))
  const known = new Set(credentials.map((credential) => credential.id))
  return { list: ordered, excluded: new Set(config.excluded.filter((id) => known.has(id))) }
}

function assertKnown(credentials: readonly CredentialRef[], credentialID: string) {
  if (!credentials.some((credential) => credential.id === credentialID)) {
    throw new RotationRuleError("unknown_credential", `Credencial "${credentialID}" não encontrada.`, credentialID)
  }
}

/** Nova ordem: todos os ids precisam existir; os que faltarem seguem no fim, na ordem atual. */
export function applyOrder(
  credentials: readonly CredentialRef[],
  config: RotationConfig | undefined,
  order: readonly string[],
  now: number,
): RotationConfig {
  for (const id of order) assertKnown(credentials, id)
  const current = rotationList(credentials, config)
  const wanted = [...new Set(order)]
  const rest = current.list.map((credential) => credential.id).filter((id) => !wanted.includes(id))
  return { order: [...wanted, ...rest], excluded: [...current.excluded], updatedAt: now }
}

/**
 * Põe ou tira uma credencial da rotação. Tirar a ativa é recusado (`active_credential`), assim como
 * deixar a integração sem nenhuma credencial em uso (`last_credential`).
 */
export function applySelection(
  credentials: readonly CredentialRef[],
  config: RotationConfig | undefined,
  activeID: string | undefined,
  credentialID: string,
  selected: boolean,
  now: number,
): RotationConfig {
  assertKnown(credentials, credentialID)
  const current = rotationList(credentials, config)
  const excluded = new Set(current.excluded)
  if (selected) excluded.delete(credentialID)
  else {
    if (credentialID === activeID) {
      throw new RotationRuleError(
        "active_credential",
        "Esta é a credencial ativa: ative outra antes de tirá-la da rotação.",
        credentialID,
      )
    }
    const remaining = current.list.filter((credential) => credential.id !== credentialID && !excluded.has(credential.id))
    if (remaining.length === 0) {
      throw new RotationRuleError("last_credential", "A integração ficaria sem nenhuma credencial em uso.", credentialID)
    }
    excluded.add(credentialID)
  }
  return {
    order: current.list.map((credential) => credential.id),
    excluded: current.list.map((credential) => credential.id).filter((id) => excluded.has(id)),
    updatedAt: now,
  }
}

export interface RotationConfigStore {
  get(integrationID: string): Promise<RotationConfig | undefined>
  save(integrationID: string, config: RotationConfig): Promise<void>
}

export function createRotationConfigStore(storage: Host["storage"]): RotationConfigStore {
  return {
    async get(integrationID) {
      return parseRotationConfig(await storage.get(rotationKey(integrationID)))
    },
    async save(integrationID, config) {
      await storage.set(rotationKey(integrationID), {
        order: [...config.order],
        excluded: [...config.excluded],
        updatedAt: config.updatedAt,
      })
    },
  }
}
