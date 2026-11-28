import { describe, expect, it } from "vitest"
import { ConfigError, loadConfig } from "../../src/server/config.ts"

describe("loadConfig", () => {
  it("lê PORT e usa info como LOG_LEVEL padrão", () => {
    expect(loadConfig({ PORT: "4014" })).toEqual({ port: 4014, logLevel: "info" })
  })

  it("exige PORT", () => {
    expect(() => loadConfig({})).toThrow(ConfigError)
  })

  it("recusa PORT fora do intervalo", () => {
    expect(() => loadConfig({ PORT: "70000" })).toThrow(/PORT inválida/)
  })

  it("recusa LOG_LEVEL desconhecido", () => {
    expect(() => loadConfig({ PORT: "4014", LOG_LEVEL: "verbose" })).toThrow(/LOG_LEVEL inválido/)
  })
})
