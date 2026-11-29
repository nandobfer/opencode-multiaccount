import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createFakeContext, SECRET, type FakeIntegration } from "./fake-context.ts"

const NOW = Date.UTC(2026, 10, 28, 18, 0, 0)

const anthropic = (overrides: Partial<FakeIntegration> = {}): FakeIntegration => ({
  id: "anthropic",
  active: "cred_a",
  credentials: [
    { id: "cred_a", label: "Pessoa A", method: "oauth" },
    { id: "cred_b", label: "Pessoa B", method: "oauth" },
    { id: "cred_c", label: "Pessoa C", method: "key" },
  ],
  ...overrides,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

async function setup(
  integrations: FakeIntegration[],
  extra: { providers?: Record<string, string>; options?: Record<string, unknown> } = {},
) {
  const fake = createFakeContext({ integrations, ...extra })
  const cleanup = await fake.setup()
  return { fake, cleanup }
}

describe("rotação no 429", () => {
  it("põe a ativa em cooldown, ativa a próxima e pede retry imediato", async () => {
    const { fake } = await setup([anthropic()])

    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })

    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_b"])
    expect(fake.active.get("anthropic")).toBe("cred_b")
    expect(fake.storage.get("cooldown/anthropic/cred_a")).toEqual({
      until: NOW + 5 * 60 * 1000,
      source: "default",
      setAt: NOW,
    })
    expect(fake.messages).toEqual([])
  })

  it("é circular: da última volta para a primeira", async () => {
    const { fake } = await setup([anthropic({ active: "cred_c" })])
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_a"])
  })

  it("pula conexões env, credenciais que pedem login e as em cooldown", async () => {
    const { fake } = await setup([
      anthropic({
        env: ["ANTHROPIC_API_KEY"],
        credentials: [
          { id: "cred_a", label: "A" },
          { id: "cred_b", label: "B", status: { status: "needs_auth", message: "login" } },
          { id: "cred_c", label: "C" },
          { id: "cred_d", label: "D" },
        ],
      }),
    ])
    fake.storage.set("cooldown/anthropic/cred_c", { until: NOW + 60_000, source: "default", setAt: NOW })

    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })

    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_d"])
  })

  it("respeita o reset dos headers capturados no http.response e o retryAfterMs (vale o maior)", async () => {
    const { fake } = await setup([anthropic()])
    const reset = NOW + 3 * 3_600_000
    await fake.response({
      sessionID: "ses_1",
      providerID: "anthropic",
      headers: { "anthropic-ratelimit-unified-reset": String(reset / 1000) },
    })

    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 30_000 })

    expect(fake.storage.get("cooldown/anthropic/cred_a")).toMatchObject({ until: reset, source: "reset-header" })
  })

  it("usa o retryAfterMs quando não há header de reset", async () => {
    const { fake } = await setup([anthropic()])
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 90_000 })
    expect(fake.storage.get("cooldown/anthropic/cred_a")).toMatchObject({ until: NOW + 90_000, source: "retry-after" })
  })

  it("aplica defaultCooldownMs e maxCooldownMs das opções", async () => {
    const { fake } = await setup([anthropic()], { options: { defaultCooldownMs: 60_000, maxCooldownMs: 600_000 } })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(fake.storage.get("cooldown/anthropic/cred_a")).toMatchObject({ until: NOW + 60_000 })

    await fake.retry({ sessionID: "ses_2", providerID: "anthropic", retryAfterMs: 24 * 3_600_000 })
    expect(fake.storage.get("cooldown/anthropic/cred_b")).toMatchObject({ until: NOW + 600_000, source: "retry-after" })
  })

  it("sobrescreve a decisão base retry:false quando há credencial elegível", async () => {
    const { fake } = await setup([anthropic()])
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic", decision: { retry: false } })
    expect(event.decision).toEqual({ retry: true, delay: 0 })
  })

  it("resolve a integração pelo provedor (ProviderInfo.integrationID)", async () => {
    const { fake } = await setup([anthropic({ id: "anthropic-vault" })], { providers: { anthropic: "anthropic-vault" } })
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.storage.has("cooldown/anthropic-vault/cred_a")).toBe(true)
  })
})

describe("corrida entre sessões", () => {
  it("dois 429 simultâneos da mesma credencial fazem um único activate", async () => {
    const { fake } = await setup([anthropic()])
    fake.failures.activateDelayMs = 20
    await fake.response({ sessionID: "ses_1", providerID: "anthropic" })
    await fake.response({ sessionID: "ses_2", providerID: "anthropic" })

    const [first, second] = await Promise.all([
      fake.retry({ sessionID: "ses_1", providerID: "anthropic" }),
      fake.retry({ sessionID: "ses_2", providerID: "anthropic" }),
    ])

    expect(fake.activations).toEqual(["cred_b"])
    expect(first.decision).toEqual({ retry: true, delay: 0 })
    expect(second.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.storage.has("cooldown/anthropic/cred_b")).toBe(false)
  })

  it("o cooldown vai para a credencial usada no envio, mesmo que outra sessão troque a ativa antes da resposta", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    const sentByA = await fake.request({ sessionID: "ses_a", providerID: "anthropic" })

    const sentByB = await fake.request({ sessionID: "ses_b", providerID: "anthropic" })
    await fake.response({ sessionID: "ses_b", providerID: "anthropic", request: sentByB })
    await fake.retry({ sessionID: "ses_b", providerID: "anthropic" })
    expect(fake.active.get("anthropic")).toBe("cred_b")

    await fake.response({ sessionID: "ses_a", providerID: "anthropic", request: sentByA })
    const event = await fake.retry({ sessionID: "ses_a", providerID: "anthropic" })

    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_b"])
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(true)
    expect(fake.storage.has("cooldown/anthropic/cred_b")).toBe(false)
    expect(fake.messages).toEqual([])
  })

  it("quando outro plugin troca o Request, usa a última requisição do mesmo fluxo", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    await fake.request({ sessionID: "ses_a", providerID: "anthropic" })
    fake.active.set("anthropic", "cred_b")

    await fake.response({ sessionID: "ses_a", providerID: "anthropic", request: new Request("https://outro.test/") })
    await fake.retry({ sessionID: "ses_a", providerID: "anthropic" })

    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(true)
    expect(fake.storage.has("cooldown/anthropic/cred_b")).toBe(false)
    expect(fake.activations).toEqual([])
  })

  it("se a captura do envio falhar, não herda a credencial de uma requisição anterior do fluxo", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    await fake.request({ sessionID: "ses_a", providerID: "anthropic" })
    fake.active.set("anthropic", "cred_b")

    fake.failures.activeConnection = true
    await fake.request({ sessionID: "ses_a", providerID: "anthropic" })
    fake.failures.activeConnection = false

    await fake.response({ sessionID: "ses_a", providerID: "anthropic", request: new Request("https://outro.test/") })
    await fake.retry({ sessionID: "ses_a", providerID: "anthropic" })

    expect(fake.storage.has("cooldown/anthropic/cred_b")).toBe(true)
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(false)
    expect(fake.activations).toEqual(["cred_a"])
  })

  it("a captura do envio é consumida pela resposta e não vale para a próxima", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    await fake.request({ sessionID: "ses_a", providerID: "anthropic" })
    await fake.response({ sessionID: "ses_a", providerID: "anthropic", request: new Request("https://outro.test/") })
    await fake.retry({ sessionID: "ses_a", providerID: "anthropic" })
    expect(fake.active.get("anthropic")).toBe("cred_b")

    await fake.response({ sessionID: "ses_a", providerID: "anthropic", request: new Request("https://outro.test/") })
    await fake.retry({ sessionID: "ses_a", providerID: "anthropic" })

    expect(fake.storage.has("cooldown/anthropic/cred_b")).toBe(true)
  })

  it("não troca de novo quando a ativa já mudou por outro caminho", async () => {
    const { fake } = await setup([anthropic()])
    await fake.response({ sessionID: "ses_1", providerID: "anthropic" })
    fake.active.set("anthropic", "cred_c")

    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })

    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual([])
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(true)
  })
})

describe("expiração", () => {
  it("credencial que sai do cooldown volta a ser elegível", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 60_000 })
    expect(fake.active.get("anthropic")).toBe("cred_b")

    vi.setSystemTime(NOW + 61_000)
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 60_000 })

    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_b", "cred_a"])
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(false)
  })
})

describe("todas esgotadas", () => {
  it("mantém a decisão do OpenCode e avisa uma única vez em pt-BR", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    fake.storage.set("cooldown/anthropic/cred_b", { until: NOW + 600_000, source: "reset-header", setAt: NOW })

    const first = await fake.retry({ sessionID: "ses_1", providerID: "anthropic", decision: { retry: true, delay: 4000 } })
    const second = await fake.retry({ sessionID: "ses_1", providerID: "anthropic", decision: { retry: false } })

    expect(first.decision).toEqual({ retry: true, delay: 4000 })
    expect(second.decision).toEqual({ retry: false })
    expect(fake.activations).toEqual([])
    expect(fake.messages).toHaveLength(1)
    expect(fake.messages[0]?.sessionID).toBe("ses_1")
    expect(fake.messages[0]?.text).toContain('todas as credenciais de "anthropic" estão em rate limit')
    expect(fake.messages[0]?.text).toContain("retry padrão")
  })

  it("se o envio do aviso falhar, o retry seguinte tenta avisar de novo", async () => {
    const { fake } = await setup([anthropic({ credentials: [{ id: "cred_a", label: "A" }] })])
    fake.failures.syntheticFailures = 1

    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(fake.messages).toEqual([])

    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(fake.messages).toHaveLength(1)
    expect(fake.messages[0]?.text).toContain("todas as credenciais")
  })

  it("não avisa com notify:false", async () => {
    const { fake } = await setup([anthropic({ credentials: [{ id: "cred_a", label: "A" }] })], {
      options: { notify: false },
    })
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(event.decision).toEqual({ retry: true, delay: 2000 })
    expect(fake.messages).toEqual([])
  })

  it("avisa de novo num novo episódio, depois de uma rotação bem-sucedida", async () => {
    const { fake } = await setup([
      anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] }),
    ])
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 60_000 })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 60_000 })
    expect(fake.messages).toHaveLength(1)

    vi.setSystemTime(NOW + 61_000)
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 60_000 })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 60_000 })
    expect(fake.messages).toHaveLength(2)
  })
})

describe("falha ao ativar", () => {
  it("mantém a decisão e avisa que a troca falhou", async () => {
    const { fake } = await setup([anthropic()])
    fake.failures.activate = true

    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic", decision: { retry: true, delay: 3000 } })

    expect(event.decision).toEqual({ retry: true, delay: 3000 })
    expect(fake.messages).toHaveLength(1)
    expect(fake.messages[0]?.text).toContain("não consegui ativar a credencial")
  })
})

describe("escopo", () => {
  it("ignora status diferente de 429", async () => {
    const { fake } = await setup([anthropic()])
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic", status: 529 })
    expect(event.decision).toEqual({ retry: true, delay: 2000 })
    expect(fake.activations).toEqual([])
    expect(fake.storage.size).toBe(0)
  })

  it("ignora provedor fora de options.providers", async () => {
    const { fake } = await setup([anthropic(), { id: "openai", active: "cred_x", credentials: [{ id: "cred_x", label: "X" }, { id: "cred_y", label: "Y" }] }], {
      options: { providers: ["openai"] },
    })
    await fake.response({ sessionID: "ses_1", providerID: "anthropic" })
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(event.decision).toEqual({ retry: true, delay: 2000 })
    expect(fake.activations).toEqual([])

    await fake.retry({ sessionID: "ses_1", providerID: "openai" })
    expect(fake.activations).toEqual(["cred_y"])
  })

  it("sem credenciais salvas (só env), não mexe em nada", async () => {
    const { fake } = await setup([{ id: "anthropic", credentials: [], env: ["ANTHROPIC_API_KEY"] }])
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(event.decision).toEqual({ retry: true, delay: 2000 })
    expect(fake.messages).toEqual([])
  })
})

describe("segredos e ciclo de vida", () => {
  it("nunca resolve o segredo nem o expõe", async () => {
    const { fake } = await setup([anthropic({ credentials: [{ id: "cred_a", label: "A" }, { id: "cred_b", label: "B" }] })])
    await fake.response({ sessionID: "ses_1", providerID: "anthropic" })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    await fake.command("")

    // connection.resolve lança no fake: se fosse chamado, a rotação falharia e emitiria o aviso de erro.
    expect(fake.messages.some((message) => message.text.includes("falha ao tratar o 429"))).toBe(false)
    expect(fake.activations).toEqual(["cred_b"])
    expect(fake.visibleOutput()).not.toContain(SECRET)
  })

  it("o cleanup desfaz todos os registros", async () => {
    const { fake, cleanup } = await setup([anthropic()])
    await cleanup?.()
    expect(fake.disposed.sort()).toEqual([
      "command",
      "hook:http.request",
      "hook:http.response",
      "hook:retry",
      "rpc:nandobfer.opencode-multiaccount",
      "tool",
    ])
  })
})
