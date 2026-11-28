import { describe, expect, it } from "vitest"
import { createCooldownStore } from "../../src/plugin/cooldowns.ts"
import { createHost } from "../../src/plugin/host.ts"
import { createFakeContext } from "./fake-context.ts"

const NOW = 1_800_000_000_000

function makeStore() {
  const fake = createFakeContext({ integrations: [] })
  return { fake, store: createCooldownStore(createHost(fake.ctx).storage) }
}

describe("cooldown store", () => {
  it("grava no formato documentado e lista os vigentes", async () => {
    const { fake, store } = makeStore()
    await store.set("anthropic", "cred_a", { until: NOW + 60_000, source: "retry-after" }, NOW)

    expect(fake.storage.get("cooldown/anthropic/cred_a")).toEqual({ until: NOW + 60_000, source: "retry-after", setAt: NOW })
    const active = await store.active("anthropic", NOW)
    expect([...active.keys()]).toEqual(["cred_a"])
    expect(active.get("cred_a")).toMatchObject({ until: NOW + 60_000, source: "retry-after" })
    expect((await store.active("openai", NOW)).size).toBe(0)
  })

  it("expira na leitura e remove o registro vencido", async () => {
    const { fake, store } = makeStore()
    await store.set("anthropic", "cred_a", { until: NOW + 60_000, source: "default" }, NOW)

    expect((await store.active("anthropic", NOW + 59_999)).has("cred_a")).toBe(true)
    expect((await store.active("anthropic", NOW + 60_000)).has("cred_a")).toBe(false)
    expect(fake.storage.has("cooldown/anthropic/cred_a")).toBe(false)
  })

  it("mantém o cooldown mais longo já vigente", async () => {
    const { store } = makeStore()
    await store.set("anthropic", "cred_a", { until: NOW + 3_600_000, source: "reset-header" }, NOW)
    const kept = await store.set("anthropic", "cred_a", { until: NOW + 60_000, source: "default" }, NOW + 1000)
    expect(kept).toMatchObject({ until: NOW + 3_600_000, source: "reset-header" })
  })

  it("descarta registro inválido no storage", async () => {
    const { fake, store } = makeStore()
    fake.storage.set("cooldown/anthropic/cred_x", { until: "amanhã", source: "default", setAt: NOW })
    fake.storage.set("cooldown/anthropic/cred_y", { until: NOW + 1000, source: "outro", setAt: NOW })
    expect((await store.active("anthropic", NOW)).size).toBe(0)
    expect(fake.storage.size).toBe(0)
  })

  it("remove chave com percent-encoding inválido e continua a leitura", async () => {
    const { fake, store } = makeStore()
    fake.storage.set("cooldown/anthropic/%", { until: NOW + 1000, source: "default", setAt: NOW })
    await store.set("anthropic", "cred_ok", { until: NOW + 1000, source: "default" }, NOW)

    const active = await store.active("anthropic", NOW)

    expect([...active.keys()]).toEqual(["cred_ok"])
    expect(fake.storage.has("cooldown/anthropic/%")).toBe(false)
  })

  it("codifica ids com caracteres especiais e limpa", async () => {
    const { store } = makeStore()
    await store.set("org/x", "cred/1", { until: NOW + 1000, source: "default" }, NOW)
    expect([...(await store.active("org/x", NOW)).keys()]).toEqual(["cred/1"])
    await store.clear("org/x", "cred/1")
    expect((await store.active("org/x", NOW)).size).toBe(0)
  })

  it("percorre todas as páginas do scan", async () => {
    const { store } = makeStore()
    for (let index = 0; index < 450; index++) {
      await store.set("anthropic", `cred_${String(index).padStart(3, "0")}`, { until: NOW + 1000, source: "default" }, NOW)
    }
    expect((await store.active("anthropic", NOW)).size).toBe(450)
  })
})
