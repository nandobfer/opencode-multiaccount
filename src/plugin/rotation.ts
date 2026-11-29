import type { CooldownRecord, CooldownStore } from "./cooldowns.ts"
import { activeCredentialID, credentialRefs, pickNext, resolveIntegrationID } from "./credentials.ts"
import type { Host } from "./host.ts"
import { withIntegrationLock } from "./lock.ts"
import { activationFailedNotice, allExhaustedNotice } from "./messages.ts"
import { isProviderEnabled, type MultiaccountOptions } from "./options.ts"
import { computeCooldown, resetFromHeaders } from "./reset.ts"
import { rotationList, type RotationConfigStore } from "./rotation-config.ts"

export interface RetryDecision {
  readonly retry: true
  readonly delay: number
}

export interface RotationDeps {
  readonly host: Host
  readonly store: CooldownStore
  readonly options: MultiaccountOptions
  /** Ordem e conjunto da rotação gravados pelo RPC; sem ele (ou sem configuração), todas na ordem do cofre. */
  readonly config?: RotationConfigStore
  /** Avisado quando o estado de uma integração muda (cooldown gravado ou credencial trocada). */
  readonly onChange?: (integrationID: string) => void
  readonly now?: () => number
}

interface PendingRateLimit {
  readonly credentialID: string | undefined
  readonly headerUntil: number | undefined
  readonly at: number
}

type NoticeKind = "exhausted" | "activation" | "error"

/** Tempo que o 429 visto no `http.response` espera pelo hook `retry` da mesma sessão. */
export const PENDING_TTL_MS = 2 * 60 * 1000

interface SentRequest {
  readonly credentialID: string | undefined
  readonly at: number
}

function earliestUntil(cooldowns: ReadonlyMap<string, CooldownRecord>): number | undefined {
  let earliest: number | undefined
  for (const record of cooldowns.values()) {
    if (earliest === undefined || record.until < earliest) earliest = record.until
  }
  return earliest
}

export interface Rotation {
  /**
   * Anota, no `http.request`, qual credencial estava ativa quando a requisição saiu. É ela que leva
   * o cooldown se a resposta for 429, mesmo que outra sessão troque a ativa antes da resposta.
   */
  recordRequest(input: {
    readonly sessionID: string
    readonly providerID: string
    readonly kind: string
    readonly request: object
  }): Promise<void>
  /** Registra um 429 visto no `http.response`: qual credencial falhou e o reset dos headers. */
  recordRateLimitResponse(input: {
    readonly sessionID: string
    readonly providerID: string
    readonly kind: string
    readonly request: object
    readonly headers: { get(name: string): string | null }
  }): Promise<void>
  /** Trata o hook `retry`. Devolve a nova decisão ou `undefined` para manter a do OpenCode. */
  handleRetry(input: {
    readonly sessionID: string
    readonly providerID: string
    readonly status: number | undefined
    readonly retryAfterMs: number | undefined
  }): Promise<RetryDecision | undefined>
  /** Reinicia os avisos de uma integração (ex.: depois de troca manual). */
  resetNotices(integrationID: string): void
}

export function createRotation(deps: RotationDeps): Rotation {
  const { host, store, options } = deps
  const now = deps.now ?? Date.now
  const pending = new Map<string, PendingRateLimit>()
  const sentByRequest = new WeakMap<object, SentRequest>()
  const sentByFlow = new Map<string, SentRequest>()
  const notified = new Set<string>()

  const pendingKey = (sessionID: string, providerID: string) => `${sessionID}|${providerID}`
  const flowKey = (sessionID: string, providerID: string, kind: string) => `${sessionID}|${providerID}|${kind}`
  const noticeKey = (kind: NoticeKind, sessionID: string, integrationID: string) =>
    `${kind}|${sessionID}|${integrationID}`

  function prune(at: number) {
    for (const [key, entry] of pending) {
      if (at - entry.at > PENDING_TTL_MS) pending.delete(key)
    }
    for (const [key, entry] of sentByFlow) {
      if (at - entry.at > PENDING_TTL_MS) sentByFlow.delete(key)
    }
  }

  async function notifyOnce(kind: NoticeKind, sessionID: string, integrationID: string, text: string) {
    if (!options.notify) return
    const key = noticeKey(kind, sessionID, integrationID)
    if (notified.has(key)) return
    notified.add(key)
    try {
      await host.notify(sessionID, text)
    } catch {
      // Sem confirmação do envio, o próximo retry tenta avisar de novo. A decisão do OpenCode segue intacta.
      notified.delete(key)
    }
  }

  function clearNotices(sessionID: string, integrationID: string) {
    for (const kind of ["exhausted", "activation", "error"] as const) {
      notified.delete(noticeKey(kind, sessionID, integrationID))
    }
  }

  async function rotate(input: {
    sessionID: string
    integrationID: string
    captured: PendingRateLimit | undefined
    retryAfterMs: number | undefined
  }): Promise<RetryDecision | undefined> {
    const { sessionID, integrationID, captured } = input
    const at = now()
    const integration = await host.getIntegration(integrationID)
    if (integration === undefined) return undefined
    const credentials = credentialRefs(integration.connections)
    if (credentials.length === 0) return undefined

    const activeID = activeCredentialID(await host.activeConnection(integrationID))
    const failedID = captured?.credentialID ?? activeID
    if (failedID === undefined) return undefined

    const cooldown = computeCooldown({
      now: at,
      retryAfterMs: input.retryAfterMs,
      headerUntil: captured?.headerUntil,
      options,
    })
    await store.set(integrationID, failedID, cooldown, at)
    deps.onChange?.(integrationID)
    const cooldowns = await store.active(integrationID, at)
    const blocked = new Set(cooldowns.keys())

    if (activeID !== undefined && activeID !== failedID) {
      const active = credentials.find((credential) => credential.id === activeID)
      if (active !== undefined && !blocked.has(active.id) && !active.needsAttention) {
        clearNotices(sessionID, integrationID)
        return { retry: true, delay: 0 }
      }
    }

    const rotation = rotationList(credentials, await deps.config?.get(integrationID))
    const next = pickNext(rotation.list, activeID ?? failedID, blocked, rotation.excluded)
    if (next === undefined) {
      await notifyOnce("exhausted", sessionID, integrationID, allExhaustedNotice(integrationID, earliestUntil(cooldowns)))
      return undefined
    }

    try {
      await host.activate(next.id)
    } catch {
      await notifyOnce("activation", sessionID, integrationID, activationFailedNotice(integrationID, next))
      return undefined
    }
    deps.onChange?.(integrationID)
    clearNotices(sessionID, integrationID)
    return { retry: true, delay: 0 }
  }

  return {
    async recordRequest({ sessionID, providerID, kind, request }) {
      if (!isProviderEnabled(options, providerID)) return
      // Antes de qualquer await: se esta captura falhar, a resposta não pode herdar a da requisição anterior.
      const flow = flowKey(sessionID, providerID, kind)
      sentByFlow.delete(flow)
      const at = now()
      prune(at)
      const integrationID = await resolveIntegrationID(host, providerID)
      const sent: SentRequest = { credentialID: activeCredentialID(await host.activeConnection(integrationID)), at }
      sentByRequest.set(request, sent)
      sentByFlow.set(flow, sent)
    },

    async recordRateLimitResponse({ sessionID, providerID, kind, request, headers }) {
      if (!isProviderEnabled(options, providerID)) return
      const at = now()
      prune(at)
      // Outros plugins podem substituir o Request entre os hooks; sem o mesmo objeto, vale a última
      // requisição do mesmo fluxo (sessão, provedor e tipo). Só sem nenhuma das duas lê a ativa agora.
      const flow = flowKey(sessionID, providerID, kind)
      const sent = sentByRequest.get(request) ?? sentByFlow.get(flow)
      sentByRequest.delete(request)
      sentByFlow.delete(flow)
      const credentialID =
        sent !== undefined
          ? sent.credentialID
          : activeCredentialID(await host.activeConnection(await resolveIntegrationID(host, providerID)))
      pending.set(pendingKey(sessionID, providerID), {
        credentialID,
        headerUntil: resetFromHeaders(headers, at),
        at,
      })
    },

    async handleRetry({ sessionID, providerID, status, retryAfterMs }) {
      if (status !== 429 || !isProviderEnabled(options, providerID)) return undefined
      const at = now()
      prune(at)
      const key = pendingKey(sessionID, providerID)
      const captured = pending.get(key)
      pending.delete(key)

      let integrationID = providerID
      try {
        integrationID = await resolveIntegrationID(host, providerID)
        return await withIntegrationLock(integrationID, () =>
          rotate({ sessionID, integrationID, captured, retryAfterMs }),
        )
      } catch (error) {
        const reason = error instanceof Error ? error.name : "erro desconhecido"
        await notifyOnce(
          "error",
          sessionID,
          integrationID,
          `opencode-multiaccount: falha ao tratar o 429 de "${integrationID}" (${reason}). O OpenCode segue com o retry padrão; confira com /multiaccount.`,
        )
        return undefined
      }
    },

    resetNotices(integrationID) {
      const suffix = `|${integrationID}`
      for (const key of notified) {
        if (key.endsWith(suffix)) notified.delete(key)
      }
    },
  }
}
