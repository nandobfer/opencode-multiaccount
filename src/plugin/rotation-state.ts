import type { CooldownStore } from "./cooldowns.ts"
import { activeCredentialID, credentialRefs } from "./credentials.ts"
import type { Host, IntegrationSummary } from "./host.ts"
import { withIntegrationLock } from "./lock.ts"
import { applyOrder, applySelection, rotationList, type RotationConfig, type RotationConfigStore } from "./rotation-config.ts"

/** Estado da rotação de uma integração, como o RPC devolve: só ids, ordem e cooldowns. */
export interface IntegrationRotationState {
  readonly integrationID: string
  readonly configured: boolean
  readonly order: string[]
  readonly excluded: string[]
  readonly activeID: string | null
  readonly cooldowns: { credentialID: string; until: number; source: string }[]
}

export class UnknownIntegrationError extends Error {
  constructor(readonly integrationID: string) {
    super(`Integração "${integrationID}" não encontrada.`)
    this.name = "UnknownIntegrationError"
  }
}

export interface RotationStateDeps {
  readonly host: Host
  readonly store: CooldownStore
  readonly config: RotationConfigStore
  readonly now?: () => number
}

async function describe(deps: RotationStateDeps, integration: IntegrationSummary, config: RotationConfig | undefined, now: number): Promise<IntegrationRotationState> {
  const credentials = credentialRefs(integration.connections)
  const rotation = rotationList(credentials, config)
  const activeID = activeCredentialID(await deps.host.activeConnection(integration.id)) ?? null
  const cooldowns = await deps.store.active(integration.id, now)
  return {
    integrationID: integration.id,
    configured: config !== undefined,
    order: rotation.list.map((credential) => credential.id),
    excluded: rotation.list.map((credential) => credential.id).filter((id) => rotation.excluded.has(id)),
    activeID,
    cooldowns: [...cooldowns.values()].map((record) => ({ credentialID: record.credentialID, until: record.until, source: record.source })),
  }
}

async function requireIntegration(host: Host, integrationID: string): Promise<IntegrationSummary> {
  const integration = await host.getIntegration(integrationID)
  if (integration === undefined) throw new UnknownIntegrationError(integrationID)
  return integration
}

/** Estado de uma integração ou, sem id, de todas que têm credenciais salvas. */
export async function readRotationState(deps: RotationStateDeps, integrationID?: string): Promise<IntegrationRotationState[]> {
  const now = (deps.now ?? Date.now)()
  const integrations =
    integrationID === undefined
      ? (await deps.host.listIntegrations()).filter((integration) => credentialRefs(integration.connections).length > 0)
      : [await requireIntegration(deps.host, integrationID)]
  const result: IntegrationRotationState[] = []
  for (const integration of integrations) result.push(await describe(deps, integration, await deps.config.get(integration.id), now))
  return result
}

/** Grava a ordem (na fila da integração, a mesma da rotação automática) e devolve o estado. */
export async function writeRotationOrder(deps: RotationStateDeps, integrationID: string, order: readonly string[]): Promise<IntegrationRotationState> {
  return withIntegrationLock(integrationID, async () => {
    const now = (deps.now ?? Date.now)()
    const integration = await requireIntegration(deps.host, integrationID)
    const next = applyOrder(credentialRefs(integration.connections), await deps.config.get(integrationID), order, now)
    await deps.config.save(integrationID, next)
    return describe(deps, integration, next, now)
  })
}

/** Põe ou tira uma credencial da rotação (na fila da integração) e devolve o estado. */
export async function writeRotationSelection(deps: RotationStateDeps, integrationID: string, credentialID: string, selected: boolean): Promise<IntegrationRotationState> {
  return withIntegrationLock(integrationID, async () => {
    const now = (deps.now ?? Date.now)()
    const integration = await requireIntegration(deps.host, integrationID)
    const activeID = activeCredentialID(await deps.host.activeConnection(integrationID))
    const next = applySelection(credentialRefs(integration.connections), await deps.config.get(integrationID), activeID, credentialID, selected, now)
    await deps.config.save(integrationID, next)
    return describe(deps, integration, next, now)
  })
}
