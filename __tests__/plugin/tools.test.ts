import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createFakeContext, SECRET } from "./fake-context.ts"

const NOW = Date.UTC(2026, 10, 28, 18, 0, 0)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

async function setup() {
  const fake = createFakeContext({
    integrations: [
      {
        id: "anthropic",
        active: "cred_a",
        credentials: [
          { id: "cred_a", label: "Pessoa A", method: "oauth" },
          { id: "cred_b", label: "Pessoa B", method: "key" },
          { id: "cred_c", label: "Duplicado" },
          { id: "cred_d", label: "Duplicado" },
        ],
      },
      { id: "openai", active: "cred_x", credentials: [{ id: "cred_x", label: "Conta X" }] },
      { id: "github", credentials: [] },
    ],
  })
  await fake.setup()
  return fake
}

const context = {}

describe("catálogo de ferramentas", () => {
  it("registra só status e switch no namespace multiaccount", async () => {
    const fake = await setup()
    expect(fake.namespaces.map((namespace) => namespace.name)).toEqual(["multiaccount"])
    expect(fake.tools.map((tool) => tool.name).sort()).toEqual(["status", "switch"])
    expect(fake.tools.every((tool) => tool.options?.namespace === "multiaccount")).toBe(true)
  })

  it("não oferece operação que cria credencial, convite ou permissão", async () => {
    const fake = await setup()
    const forbidden = /create|criar|connect|conectar|invite|convid|grant|conced|register|registr|remove|delete|login|oauth/i
    expect(fake.tools.filter((tool) => forbidden.test(tool.name))).toEqual([])
  })
})

describe("multiaccount_status", () => {
  it("lista credenciais por provedor, a ativa e os cooldowns", async () => {
    const fake = await setup()
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic", retryAfterMs: 600_000 })

    const result = await fake.tool("status").execute({}, context)
    const text = String(result.content)

    expect(text).toContain("anthropic (4 credenciais)")
    expect(text).toContain('● "Pessoa B" [cred_b] key — ativa')
    expect(text).toMatch(/○ "Pessoa A" \[cred_a\] oauth — em cooldown até .+ \(retry-after do provedor\)/)
    expect(text).toContain("openai (1 credencial)")
    expect(text).not.toContain("github")
    expect(text).not.toContain(SECRET)
  })

  it("filtra por provedor e recusa provedor inexistente", async () => {
    const fake = await setup()
    const text = String((await fake.tool("status").execute({ provider: "openai" }, context)).content)
    expect(text).toContain("openai")
    expect(text).not.toContain("anthropic")

    await expect(fake.tool("status").execute({ provider: "nada" }, context)).rejects.toThrow(
      'Provedor "nada" não encontrado',
    )
    await expect(fake.tool("status").execute({ provider: 3 }, context)).rejects.toThrow('"provider" deve ser um texto')
  })
})

describe("multiaccount_switch", () => {
  it("troca por id e por rótulo", async () => {
    const fake = await setup()
    const byID = await fake.tool("switch").execute({ provider: "anthropic", credential: "cred_b" }, context)
    expect(String(byID.content)).toContain('"Pessoa B" [cred_b] ativada em "anthropic"')
    expect(fake.active.get("anthropic")).toBe("cred_b")

    await fake.tool("switch").execute({ provider: "anthropic", credential: "Pessoa A" }, context)
    expect(fake.active.get("anthropic")).toBe("cred_a")
  })

  it("limpa o cooldown e avisa quando a credencial estava em cooldown", async () => {
    const fake = await setup()
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(true)

    const result = await fake.tool("switch").execute({ provider: "anthropic", credential: "cred_a" }, context)

    expect(String(result.content)).toContain("estava em cooldown")
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(false)
    expect(fake.active.get("anthropic")).toBe("cred_a")
  })

  it("devolve erro acionável para provedor, credencial ou rótulo ambíguo", async () => {
    const fake = await setup()
    const run = (input: unknown) => fake.tool("switch").execute(input, context)

    await expect(run({ provider: "nada", credential: "cred_a" })).rejects.toThrow('Provedor "nada" não encontrado')
    await expect(run({ provider: "anthropic", credential: "cred_z" })).rejects.toThrow(
      'Credencial "cred_z" não encontrada em "anthropic". Disponíveis:',
    )
    await expect(run({ provider: "anthropic", credential: "Duplicado" })).rejects.toThrow("cred_c, cred_d")
    await expect(run({ provider: "anthropic" })).rejects.toThrow('"credential" é obrigatório')
    expect(fake.activations).toEqual([])
  })

  it("a troca manual espera a rotação em andamento e não é desfeita por ela", async () => {
    const fake = await setup()
    fake.failures.activateDelayFor = { cred_b: 40 }

    const rotation = fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    while (!fake.activationsStarted.includes("cred_b")) await new Promise((resolve) => setTimeout(resolve, 1))
    const manual = fake.tool("switch").execute({ provider: "anthropic", credential: "cred_c" }, context)

    const [event] = await Promise.all([rotation, manual])

    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_b", "cred_c"])
    expect(fake.active.get("anthropic")).toBe("cred_c")
    expect(fake.storage.has("cooldown/anthropic/cred_c")).toBe(false)
  })

  it("reinicia o aviso de esgotamento depois da troca manual", async () => {
    const fake = createFakeContext({
      integrations: [{ id: "openai", active: "cred_x", credentials: [{ id: "cred_x", label: "X" }] }],
    })
    await fake.setup()
    await fake.retry({ sessionID: "ses_1", providerID: "openai" })
    await fake.retry({ sessionID: "ses_1", providerID: "openai" })
    expect(fake.messages).toHaveLength(1)

    await fake.tool("switch").execute({ provider: "openai", credential: "cred_x" }, context)
    await fake.retry({ sessionID: "ses_1", providerID: "openai" })
    expect(fake.messages).toHaveLength(2)
  })
})
