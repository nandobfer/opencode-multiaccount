import type { CooldownRecord, CooldownStore } from "./cooldowns.ts"
import { activeCredentialID, credentialRefs, resolveIntegrationID, type CredentialRef } from "./credentials.ts"
import type { Host, IntegrationSummary } from "./host.ts"
import { withIntegrationLock } from "./lock.ts"
import { credentialName, formatInstant, sourceLabel } from "./messages.ts"
import { rotationList, type RotationConfigStore } from "./rotation-config.ts"

export class UserFacingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UserFacingError"
  }
}

export interface CredentialStatus extends CredentialRef {
  readonly active: boolean
  readonly cooldown: CooldownRecord | undefined
  /** Fora da rotação: o Opex (pelo RPC) tirou a credencial do rodízio. */
  readonly excluded: boolean
}

export interface IntegrationStatus {
  readonly integrationID: string
  readonly name: string
  readonly credentials: readonly CredentialStatus[]
}

async function describeIntegration(
  host: Host,
  store: CooldownStore,
  integration: IntegrationSummary,
  now: number,
  config: RotationConfigStore | undefined,
): Promise<IntegrationStatus> {
  const activeID = activeCredentialID(await host.activeConnection(integration.id))
  const cooldowns = await store.active(integration.id, now)
  const rotation = rotationList(credentialRefs(integration.connections), await config?.get(integration.id))
  return {
    integrationID: integration.id,
    name: integration.name,
    credentials: rotation.list.map((credential) => ({
      ...credential,
      active: credential.id === activeID,
      cooldown: cooldowns.get(credential.id),
      excluded: rotation.excluded.has(credential.id),
    })),
  }
}

async function requireIntegration(host: Host, provider: string): Promise<IntegrationSummary> {
  const integrationID = await resolveIntegrationID(host, provider)
  const integration = await host.getIntegration(integrationID)
  if (integration === undefined) {
    throw new UserFacingError(
      `Provedor "${provider}" não encontrado. Use /multiaccount para ver os provedores com credenciais conectadas.`,
    )
  }
  return integration
}

export async function collectStatus(
  host: Host,
  store: CooldownStore,
  now: number,
  provider?: string,
  config?: RotationConfigStore,
): Promise<IntegrationStatus[]> {
  const integrations =
    provider === undefined
      ? (await host.listIntegrations()).filter((integration) => credentialRefs(integration.connections).length > 0)
      : [await requireIntegration(host, provider)]
  const result: IntegrationStatus[] = []
  for (const integration of integrations) {
    result.push(await describeIntegration(host, store, integration, now, config))
  }
  return result
}

export function formatStatus(statuses: readonly IntegrationStatus[]): string {
  if (statuses.length === 0) {
    return "opencode-multiaccount: nenhum provedor com credenciais conectadas."
  }
  const lines: string[] = ["opencode-multiaccount — credenciais por provedor:"]
  for (const status of statuses) {
    const total = status.credentials.length
    lines.push("", `${status.integrationID} (${total} ${total === 1 ? "credencial" : "credenciais"})`)
    if (total === 0) lines.push("  nenhuma credencial salva")
    for (const credential of status.credentials) {
      const flags: string[] = []
      if (credential.active) flags.push("ativa")
      if (credential.excluded) flags.push("fora da rotação")
      if (credential.cooldown !== undefined) {
        flags.push(
          `em cooldown até ${formatInstant(credential.cooldown.until)} (${sourceLabel(credential.cooldown.source)})`,
        )
      }
      if (credential.needsAttention) flags.push("pede atenção no OpenCode (ex.: login)")
      if (flags.length === 0) flags.push("disponível")
      lines.push(
        `  ${credential.active ? "●" : "○"} ${credentialName(credential)} ${credential.method} — ${flags.join("; ")}`,
      )
    }
  }
  return lines.join("\n")
}

export interface SwitchResult {
  readonly integrationID: string
  readonly credential: CredentialRef
  readonly wasInCooldown: CooldownRecord | undefined
  readonly message: string
}

export async function switchCredential(
  host: Host,
  store: CooldownStore,
  now: number,
  provider: string,
  credential: string,
): Promise<SwitchResult> {
  const integration = await requireIntegration(host, provider)
  const credentials = credentialRefs(integration.connections)
  const wanted = credential.trim()
  let target = credentials.find((item) => item.id === wanted)
  if (target === undefined) {
    const byLabel = credentials.filter((item) => item.label === wanted)
    if (byLabel.length > 1) {
      throw new UserFacingError(
        `Há mais de uma credencial com o rótulo "${wanted}" em "${integration.id}": ${byLabel
          .map((item) => item.id)
          .join(", ")}. Informe o id.`,
      )
    }
    target = byLabel[0]
  }
  if (target === undefined) {
    const available = credentials.map((item) => credentialName(item)).join(", ") || "nenhuma"
    throw new UserFacingError(
      `Credencial "${wanted}" não encontrada em "${integration.id}". Disponíveis: ${available}.`,
    )
  }

  const chosen = target
  // Mesma fila da rotação automática: uma rotação em andamento termina antes, e a escolha manual
  // (ativação e limpeza do cooldown) não é desfeita nem vista pela metade.
  const wasInCooldown = await withIntegrationLock(integration.id, async () => {
    const cooldowns = await store.active(integration.id, now)
    const previous = cooldowns.get(chosen.id)
    await host.activate(chosen.id)
    await store.clear(integration.id, chosen.id)
    return previous
  })

  const notes = [`Credencial ${credentialName(target)} ativada em "${integration.id}".`]
  if (wasInCooldown !== undefined) {
    notes.push(
      `Atenção: ela estava em cooldown até ${formatInstant(wasInCooldown.until)}; o cooldown foi limpo e ela pode receber 429 de novo.`,
    )
  }
  if (target.needsAttention) {
    notes.push("Atenção: o OpenCode marcou essa credencial como pendente (ex.: login necessário).")
  }
  return { integrationID: integration.id, credential: target, wasInCooldown, message: notes.join(" ") }
}
