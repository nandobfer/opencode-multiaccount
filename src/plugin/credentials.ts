import type { ConnectionLike, Host } from "./host.ts"

export interface CredentialRef {
  readonly id: string
  readonly label: string
  readonly method: string
  /** Problema reportado pelo OpenCode (ex.: login necessário); credencial com status não é elegível. */
  readonly needsAttention: boolean
}

export function credentialRefs(connections: readonly ConnectionLike[]): CredentialRef[] {
  const refs: CredentialRef[] = []
  for (const connection of connections) {
    if (connection.type !== "credential") continue
    refs.push({
      id: connection.id,
      label: connection.label,
      method: connection.method,
      needsAttention: connection.status !== undefined,
    })
  }
  return refs
}

export function activeCredentialID(connection: ConnectionLike | undefined): string | undefined {
  return connection?.type === "credential" ? connection.id : undefined
}

/** Integração dona do provedor; sem vínculo declarado, o id do provedor é o da integração. */
export async function resolveIntegrationID(host: Host, providerID: string): Promise<string> {
  return (await host.providerIntegrationID(providerID)) ?? providerID
}

/**
 * Próxima credencial elegível na ordem da rotação (lista efetiva, completa), circular, começando depois
 * de `currentID`. Ignora a própria `currentID`, as bloqueadas (cooldown), as fora da rotação
 * (`excluded`) e as que pedem atenção. A posição de partida vale mesmo que `currentID` esteja fora da
 * rotação.
 */
export function pickNext(
  credentials: readonly CredentialRef[],
  currentID: string | undefined,
  blocked: ReadonlySet<string>,
  excluded: ReadonlySet<string> = new Set(),
): CredentialRef | undefined {
  if (credentials.length === 0) return undefined
  const start = currentID === undefined ? -1 : credentials.findIndex((credential) => credential.id === currentID)
  for (let offset = 1; offset <= credentials.length; offset++) {
    const candidate = credentials[(start + offset + credentials.length) % credentials.length]
    if (candidate === undefined) continue
    if (candidate.id === currentID) continue
    if (blocked.has(candidate.id) || excluded.has(candidate.id) || candidate.needsAttention) continue
    return candidate
  }
  return undefined
}
