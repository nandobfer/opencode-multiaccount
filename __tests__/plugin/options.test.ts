import { describe, expect, it } from "vitest"
import {
  DEFAULT_COOLDOWN_MS,
  DEFAULT_MAX_COOLDOWN_MS,
  isProviderEnabled,
  OptionsError,
  parseOptions,
} from "../../src/plugin/options.ts"

describe("parseOptions", () => {
  it("usa os padrões sem opções", () => {
    const options = parseOptions(undefined)
    expect(options.defaultCooldownMs).toBe(DEFAULT_COOLDOWN_MS)
    expect(options.defaultCooldownMs).toBe(5 * 60 * 1000)
    expect(options.maxCooldownMs).toBe(DEFAULT_MAX_COOLDOWN_MS)
    expect(options.providers).toBeUndefined()
    expect(options.notify).toBe(true)
    expect(isProviderEnabled(options, "qualquer")).toBe(true)
  })

  it("aceita valores válidos", () => {
    const options = parseOptions({
      defaultCooldownMs: 60_000,
      maxCooldownMs: 3_600_000,
      providers: ["anthropic", " openai "],
      notify: false,
    })
    expect(options.defaultCooldownMs).toBe(60_000)
    expect(options.maxCooldownMs).toBe(3_600_000)
    expect(options.notify).toBe(false)
    expect(isProviderEnabled(options, "anthropic")).toBe(true)
    expect(isProviderEnabled(options, "openai")).toBe(true)
    expect(isProviderEnabled(options, "opencode-go")).toBe(false)
  })

  it("eleva o teto padrão quando o cooldown padrão é maior que ele", () => {
    const options = parseOptions({ defaultCooldownMs: DEFAULT_MAX_COOLDOWN_MS * 2 })
    expect(options.maxCooldownMs).toBe(DEFAULT_MAX_COOLDOWN_MS * 2)
  })

  it.each([
    [{ defaultCooldownMs: 0 }, "defaultCooldownMs"],
    [{ defaultCooldownMs: -5 }, "defaultCooldownMs"],
    [{ defaultCooldownMs: 1.5 }, "defaultCooldownMs"],
    [{ defaultCooldownMs: "300000" }, "defaultCooldownMs"],
    [{ defaultCooldownMs: 600_000, maxCooldownMs: 60_000 }, "não pode ser menor"],
    [{ providers: [] }, "providers"],
    [{ providers: "anthropic" }, "providers"],
    [{ providers: ["anthropic", ""] }, "providers"],
    [{ notify: "sim" }, "notify"],
    [{ cooldown: 1000 }, "desconhecida"],
  ])("recusa %j com mensagem em pt-BR", (raw, fragment) => {
    expect(() => parseOptions(raw)).toThrow(OptionsError)
    expect(() => parseOptions(raw)).toThrow(fragment)
    expect(() => parseOptions(raw)).toThrow("opção inválida no opencode.jsonc")
  })

  it("recusa options que não sejam objeto", () => {
    expect(() => parseOptions(["x"])).toThrow('"options" deve ser um objeto')
  })
})
