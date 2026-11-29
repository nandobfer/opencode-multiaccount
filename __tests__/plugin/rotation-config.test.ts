import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CredentialRef } from "../../src/plugin/credentials.ts"
import { pickNext } from "../../src/plugin/credentials.ts"
import { applyOrder, applySelection, parseRotationConfig, rotationList, RotationRuleError } from "../../src/plugin/rotation-config.ts"
import { createFakeContext, SECRET, type FakeIntegration } from "./fake-context.ts"

const NOW = Date.UTC(2026, 10, 28, 18, 0, 0)

const ref = (id: string, needsAttention = false): CredentialRef => ({ id, label: id.toUpperCase(), method: "oauth", needsAttention })
const vault = [ref("a"), ref("b"), ref("c")]
const ids = (list: readonly CredentialRef[]) => list.map((credential) => credential.id)

describe("rotationList", () => {
  it("sem configuração, é a ordem do cofre com todas em uso", () => {
    const rotation = rotationList(vault, undefined)
    expect(ids(rotation.list)).toEqual(["a", "b", "c"])
    expect([...rotation.excluded]).toEqual([])
  })

  it("aplica a ordem gravada, põe as novas no fim (em uso) e descarta ids que sumiram", () => {
    const rotation = rotationList([...vault, ref("d")], { order: ["c", "x", "a"], excluded: ["a", "x"], updatedAt: NOW })
    expect(ids(rotation.list)).toEqual(["c", "a", "b", "d"])
    expect([...rotation.excluded]).toEqual(["a"])
  })

  it("descarta configuração inválida no storage", () => {
    expect(parseRotationConfig({ order: "a", excluded: [], updatedAt: NOW })).toBeUndefined()
    expect(parseRotationConfig({ order: ["a", "a"], excluded: [], updatedAt: NOW })).toEqual({ order: ["a"], excluded: [], updatedAt: NOW })
  })
})

describe("pickNext com a rotação", () => {
  it("segue circular a partir da ativa pulando as fora da rotação", () => {
    const rotation = rotationList(vault, { order: ["c", "b", "a"], excluded: ["b"], updatedAt: NOW })
    expect(pickNext(rotation.list, "c", new Set(), rotation.excluded)?.id).toBe("a")
    expect(pickNext(rotation.list, "a", new Set(), rotation.excluded)?.id).toBe("c")
  })

  it("parte da posição da ativa mesmo quando ela está fora da rotação", () => {
    const rotation = rotationList(vault, { order: ["a", "b", "c"], excluded: ["b"], updatedAt: NOW })
    expect(pickNext(rotation.list, "b", new Set(), rotation.excluded)?.id).toBe("c")
  })

  it("pula cooldown e as que pedem atenção; sem elegível, nenhuma", () => {
    const list = [ref("a"), ref("b", true), ref("c")]
    expect(pickNext(list, "a", new Set(["c"]), new Set())).toBeUndefined()
  })
})

describe("regras de ordem e seleção", () => {
  it("nova ordem mantém as que faltaram no fim e as excluídas", () => {
    const config = applyOrder(vault, { order: ["a", "b", "c"], excluded: ["c"], updatedAt: 1 }, ["b"], NOW)
    expect(config).toEqual({ order: ["b", "a", "c"], excluded: ["c"], updatedAt: NOW })
  })

  it("recusa ordem com credencial desconhecida", () => {
    expect(() => applyOrder(vault, undefined, ["z"], NOW)).toThrow(RotationRuleError)
  })

  it("tira e põe da rotação, recusando a ativa e a última em uso", () => {
    const out = applySelection(vault, undefined, "a", "b", false, NOW)
    expect(out.excluded).toEqual(["b"])
    expect(applySelection(vault, out, "a", "b", true, NOW).excluded).toEqual([])
    expect(() => applySelection(vault, undefined, "a", "a", false, NOW)).toThrow(expect.objectContaining({ code: "active_credential" }))
    const onlyC = { order: ["a", "b", "c"], excluded: ["a", "b"], updatedAt: NOW }
    expect(() => applySelection(vault, onlyC, undefined, "c", false, NOW)).toThrow(expect.objectContaining({ code: "last_credential" }))
  })
})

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

describe("RPC nandobfer.opencode-multiaccount", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  async function setup(integrations = [anthropic()]) {
    const fake = createFakeContext({ integrations })
    await fake.setup()
    return fake
  }

  it("state devolve ordem, excluídas, ativa e cooldowns sem segredo", async () => {
    const fake = await setup()
    fake.storage.set("cooldown/anthropic/cred_b", { until: NOW + 60_000, source: "retry-after", setAt: NOW })
    const result = await fake.rpc("state", {})
    expect(result).toEqual({
      version: "0.3.0",
      integrations: [
        {
          integrationID: "anthropic",
          configured: false,
          order: ["cred_a", "cred_b", "cred_c"],
          excluded: [],
          activeID: "cred_a",
          cooldowns: [{ credentialID: "cred_b", until: NOW + 60_000, source: "retry-after" }],
        },
      ],
    })
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it("setOrder e setSelected gravam no storage e emitem updated", async () => {
    const fake = await setup()
    await fake.rpc("setOrder", { integrationID: "anthropic", order: ["cred_c", "cred_a"] })
    const state = await fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_b", selected: false })
    expect(state).toMatchObject({ configured: true, order: ["cred_c", "cred_a", "cred_b"], excluded: ["cred_b"] })
    expect(fake.storage.get("rotation/anthropic")).toEqual({ order: ["cred_c", "cred_a", "cred_b"], excluded: ["cred_b"], updatedAt: NOW })
    expect(fake.rpcEvents).toEqual([
      { name: "updated", data: { integrationID: "anthropic" } },
      { name: "updated", data: { integrationID: "anthropic" } },
    ])
  })

  it("setSelected recusa tirar a ativa com erro declarado", async () => {
    const fake = await setup()
    const result = await fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_a", selected: false })
    expect(result).toMatchObject({ error: { type: "active_credential", data: { credentialID: "cred_a" } } })
    expect(fake.storage.has("rotation/anthropic")).toBe(false)
  })

  it("gravações seguidas não se sobrescrevem", async () => {
    const fake = await setup()
    await Promise.all([
      fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_b", selected: false }),
      fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_c", selected: false }),
    ])
    expect(fake.storage.get("rotation/anthropic")).toMatchObject({ excluded: ["cred_b", "cred_c"] })
  })

  it("integração desconhecida volta como erro declarado", async () => {
    const fake = await setup()
    expect(await fake.rpc("state", { integrationID: "nada" })).toMatchObject({ error: { type: "unknown_integration" } })
  })

  it("a rotação no 429 respeita a ordem e pula as fora da rotação", async () => {
    const fake = await setup()
    await fake.rpc("setOrder", { integrationID: "anthropic", order: ["cred_a", "cred_c", "cred_b"] })
    await fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_c", selected: false })
    const event = await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(event.decision).toEqual({ retry: true, delay: 0 })
    expect(fake.activations).toEqual(["cred_b"])
    expect(fake.rpcEvents.at(-1)).toEqual({ name: "updated", data: { integrationID: "anthropic" } })
  })

  it("/multiaccount mostra a ordem da rotação e marca as fora dela", async () => {
    const fake = await setup()
    await fake.rpc("setOrder", { integrationID: "anthropic", order: ["cred_c"] })
    await fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_b", selected: false })
    const text = await fake.command("status")
    expect(text.indexOf("Pessoa C")).toBeLessThan(text.indexOf("Pessoa A"))
    expect(text).toMatch(/Pessoa B.*fora da rotação/)
  })

  it("só com a ativa em uso, o 429 não troca para uma fora da rotação", async () => {
    const fake = await setup()
    await fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_b", selected: false })
    await fake.rpc("setSelected", { integrationID: "anthropic", credentialID: "cred_c", selected: false })
    await fake.retry({ sessionID: "ses_1", providerID: "anthropic" })
    expect(fake.activations).toEqual([])
  })
})
