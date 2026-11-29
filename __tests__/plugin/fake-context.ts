import type { Plugin } from "@opencode/plugin"
import { setupMultiaccount } from "../../src/plugin/setup.ts"

/** Valor que nunca pode aparecer em storage, avisos, ferramentas ou comandos. */
export const SECRET = "sk-ant-SEGREDO-NAO-PODE-VAZAR"

export interface FakeCredential {
  readonly id: string
  readonly label: string
  readonly method?: "key" | "oauth" | "external"
  readonly status?: { status: "needs_auth"; message: string }
}

export interface FakeIntegration {
  readonly id: string
  readonly name?: string
  readonly credentials: readonly FakeCredential[]
  readonly env?: readonly string[]
  readonly active?: string
}

type HookCallback = (event: Record<string, unknown>) => Promise<void> | void

interface FakeTool {
  readonly name: string
  readonly input: unknown
  readonly options?: { readonly namespace?: string }
  readonly execute: (input: unknown, context: unknown) => Promise<{ content?: unknown }>
}

interface FakeCommand {
  readonly name: string
  readonly execute: (input: { sessionID: string; prompt: { text: string }; delivery: string }) => Promise<void>
}

export interface RetryEvent {
  sessionID: string
  agent: string
  model: { providerID: string; id: string }
  error: { type: string; message: string; status?: number; retryAfterMs?: number }
  attempt: number
  decision: { retry: false } | { retry: true; delay: number }
}

export function createFakeContext(input: {
  integrations: readonly FakeIntegration[]
  providers?: Record<string, string>
  options?: Record<string, unknown>
}) {
  const integrations = new Map(input.integrations.map((integration) => [integration.id, integration]))
  const active = new Map<string, string>()
  for (const integration of input.integrations) {
    if (integration.active !== undefined) active.set(integration.id, integration.active)
  }
  const storage = new Map<string, unknown>()
  const hooks = new Map<string, HookCallback[]>()
  const tools: FakeTool[] = []
  const namespaces: { name: string; description: string }[] = []
  const commands: FakeCommand[] = []
  const messages: { sessionID: string; text: string }[] = []
  const activations: string[] = []
  const disposed: string[] = []
  const activationsStarted: string[] = []
  type RpcHandler = (input: unknown, context: unknown) => Promise<unknown>
  const rpcHandlers = new Map<string, RpcHandler>()
  const rpcEvents: { name: string; data: unknown }[] = []
  const failures = {
    activate: false,
    activateDelayMs: 0,
    /** Atraso por credencial; tem prioridade sobre `activateDelayMs`. */
    activateDelayFor: {} as Record<string, number>,
    syntheticFailures: 0,
    activeConnection: false,
  }

  const connectionsOf = (integration: FakeIntegration) => [
    ...integration.credentials.map((credential) => ({
      type: "credential" as const,
      id: credential.id,
      label: credential.label,
      method: credential.method ?? "key",
      ...(credential.status === undefined ? {} : { status: credential.status }),
    })),
    ...(integration.env ?? []).map((name) => ({ type: "env" as const, name })),
  ]

  const registration = (name: string) => ({
    dispose: async () => {
      disposed.push(name)
    },
  })

  const ctx = {
    options: input.options ?? {},
    provider: {
      get: async ({ providerID }: { providerID: string }) => {
        const integrationID = input.providers?.[providerID]
        return { data: { id: providerID, ...(integrationID === undefined ? {} : { integrationID }) } }
      },
    },
    integration: {
      list: async () => ({
        data: [...integrations.values()].map((integration) => ({
          id: integration.id,
          name: integration.name ?? integration.id,
          methods: [],
          connections: connectionsOf(integration),
        })),
      }),
      get: async ({ integrationID }: { integrationID: string }) => {
        const integration = integrations.get(integrationID)
        if (integration === undefined) throw new Error(`Integration not found: ${integrationID}`)
        return {
          data: {
            id: integration.id,
            name: integration.name ?? integration.id,
            methods: [],
            connections: connectionsOf(integration),
          },
        }
      },
      connection: {
        active: async (integrationID: string) => {
          if (failures.activeConnection) throw new Error("connection.active indisponível")
          const integration = integrations.get(integrationID)
          const id = active.get(integrationID)
          const credential = integration?.credentials.find((item) => item.id === id)
          if (integration === undefined || credential === undefined) return undefined
          return connectionsOf(integration).find((item) => item.type === "credential" && item.id === credential.id)
        },
        resolve: async () => {
          throw new Error(`connection.resolve foi chamado e devolveria ${SECRET}`)
        },
      },
    },
    credential: {
      activate: async ({ credentialID }: { credentialID: string }) => {
        activationsStarted.push(credentialID)
        const delay = failures.activateDelayFor[credentialID] ?? failures.activateDelayMs
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
        if (failures.activate) throw new Error("activate falhou")
        for (const integration of integrations.values()) {
          if (integration.credentials.some((credential) => credential.id === credentialID)) {
            active.set(integration.id, credentialID)
          }
        }
        activations.push(credentialID)
      },
    },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, structuredClone(value))
      },
      remove: async (key: string) => {
        storage.delete(key)
      },
      scan: async ({ prefix, after, limit }: { prefix: string; after?: string; limit?: number }) => {
        const keys = [...storage.keys()].filter((key) => key.startsWith(prefix) && (after === undefined || key > after)).sort()
        const page = keys.slice(0, limit ?? keys.length)
        const next = page.length < keys.length ? page.at(-1) : undefined
        return {
          entries: page.map((key) => ({ key, value: storage.get(key) })),
          ...(next === undefined ? {} : { next }),
        }
      },
    },
    session: {
      hook: async (name: string, callback: HookCallback) => {
        hooks.set(name, [...(hooks.get(name) ?? []), callback])
        return registration(`hook:${name}`)
      },
      synthetic: async ({ sessionID, text }: { sessionID: string; text: string }) => {
        if (failures.syntheticFailures > 0) {
          failures.syntheticFailures--
          throw new Error("synthetic indisponível")
        }
        messages.push({ sessionID, text })
        return { data: {} }
      },
    },
    rpc: {
      register: async (definition: { id: string }, handlers: Record<string, RpcHandler>) => {
        for (const [name, handler] of Object.entries(handlers)) rpcHandlers.set(name, handler)
        return {
          ...registration(`rpc:${definition.id}`),
          events: {
            emit: async (name: string, data: unknown) => {
              rpcEvents.push({ name, data })
            },
          },
        }
      },
    },
    tool: {
      transform: async (callback: (editor: unknown) => void) => {
        callback({
          namespace: (namespace: { name: string; description: string }) => namespaces.push(namespace),
          add: (tool: FakeTool) => tools.push(tool),
        })
        return registration("tool")
      },
    },
    command: {
      transform: async (callback: (editor: unknown) => void) => {
        callback({ add: (command: FakeCommand) => commands.push(command) })
        return registration("command")
      },
    },
  }

  async function runHook(name: string, event: Record<string, unknown>) {
    for (const callback of hooks.get(name) ?? []) await callback(event)
  }

  return {
    // O fake implementa só o subconjunto do ctx que o plugin usa; o cast concentra essa simplificação aqui.
    ctx: ctx as unknown as Plugin.Context,
    active,
    storage,
    tools,
    namespaces,
    commands,
    messages,
    activations,
    activationsStarted,
    disposed,
    failures,
    rpcEvents,
    /** Chama um método do RPC como um cliente; erros declarados voltam como `{ error: { type, message, data } }`. */
    async rpc(method: string, input: unknown): Promise<unknown> {
      const handler = rpcHandlers.get(method)
      if (handler === undefined) throw new Error(`método RPC ${method} não registrado`)
      return handler(input, {
        signal: new AbortController().signal,
        error: (type: string, message: string, data: unknown) => ({ error: { type, message, data } }),
      })
    },
    async setup() {
      const cleanup = await setupMultiaccount(this.ctx)
      return cleanup
    },
    /** Dispara o `http.request` e devolve o Request enviado, para correlacionar com a resposta. */
    async request(event: { sessionID: string; providerID: string; kind?: string }) {
      const request = new Request("https://provider.test/v1/messages")
      await runHook("http.request", {
        sessionID: event.sessionID,
        agent: "build",
        kind: event.kind ?? "primary",
        model: { providerID: event.providerID, id: "model" },
        request,
      })
      return request
    },
    async response(event: {
      sessionID: string
      providerID: string
      status?: number
      headers?: Record<string, string>
      request?: Request
      kind?: string
    }) {
      await runHook("http.response", {
        sessionID: event.sessionID,
        agent: "build",
        kind: event.kind ?? "primary",
        model: { providerID: event.providerID, id: "model" },
        request: event.request ?? new Request("https://provider.test/v1/messages"),
        response: new Response("{}", { status: event.status ?? 429, headers: event.headers ?? {} }),
      })
    },
    async retry(event: {
      sessionID: string
      providerID: string
      status?: number
      retryAfterMs?: number
      attempt?: number
      decision?: RetryEvent["decision"]
    }): Promise<RetryEvent> {
      const payload: RetryEvent = {
        sessionID: event.sessionID,
        agent: "build",
        model: { providerID: event.providerID, id: "model" },
        error: {
          type: "provider.rate-limit",
          message: "rate limited",
          ...(event.status === undefined && !("status" in event) ? { status: 429 } : {}),
          ...(event.status === undefined ? {} : { status: event.status }),
          ...(event.retryAfterMs === undefined ? {} : { retryAfterMs: event.retryAfterMs }),
        },
        attempt: event.attempt ?? 2,
        decision: event.decision ?? { retry: true, delay: 2000 },
      }
      await runHook("retry", payload as unknown as Record<string, unknown>)
      return payload
    },
    tool(name: string) {
      const tool = tools.find((item) => item.name === name)
      if (tool === undefined) throw new Error(`ferramenta ${name} não registrada`)
      return tool
    },
    async command(text: string, sessionID = "ses_cmd") {
      const command = commands.find((item) => item.name === "multiaccount")
      if (command === undefined) throw new Error("comando não registrado")
      await command.execute({ sessionID, prompt: { text }, delivery: "steer" })
      return messages.filter((message) => message.sessionID === sessionID).at(-1)?.text ?? ""
    },
    /** Tudo que o plugin produziu e que o usuário ou o storage pode ver. */
    visibleOutput(): string {
      return JSON.stringify({ storage: [...storage.entries()], messages })
    },
  }
}
