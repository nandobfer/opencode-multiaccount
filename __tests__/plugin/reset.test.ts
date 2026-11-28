import { describe, expect, it } from "vitest"
import { computeCooldown, parseGoDuration, resetFromHeaders } from "../../src/plugin/reset.ts"

const NOW = Date.UTC(2026, 10, 28, 18, 0, 0)
const options = { defaultCooldownMs: 300_000, maxCooldownMs: 7 * 24 * 3_600_000 }
const seconds = (ms: number) => String(Math.floor(ms / 1000))

describe("resetFromHeaders", () => {
  it("lê o reset unificado da assinatura Anthropic (epoch em segundos)", () => {
    const reset = NOW + 3 * 3_600_000
    const headers = new Headers({ "anthropic-ratelimit-unified-reset": seconds(reset) })
    expect(resetFromHeaders(headers, NOW)).toBe(reset)
  })

  it("sem reset unificado, usa a janela rejeitada (5h ou 7d)", () => {
    const fiveHours = NOW + 2 * 3_600_000
    const sevenDays = NOW + 4 * 24 * 3_600_000
    const headers = new Headers({
      "anthropic-ratelimit-unified-5h-reset": seconds(fiveHours),
      "anthropic-ratelimit-unified-5h-status": "allowed",
      "anthropic-ratelimit-unified-7d-reset": seconds(sevenDays),
      "anthropic-ratelimit-unified-7d-status": "rejected",
    })
    expect(resetFromHeaders(headers, NOW)).toBe(sevenDays)
  })

  it("sem status das janelas, fica com a janela mais próxima", () => {
    const fiveHours = NOW + 2 * 3_600_000
    const headers = new Headers({
      "anthropic-ratelimit-unified-5h-reset": seconds(fiveHours),
      "anthropic-ratelimit-unified-7d-reset": seconds(NOW + 4 * 24 * 3_600_000),
    })
    expect(resetFromHeaders(headers, NOW)).toBe(fiveHours)
  })

  it("lê os resets RFC 3339 da API key Anthropic só dos limites esgotados", () => {
    const tokens = new Date(NOW + 40_000).toISOString()
    const requests = new Date(NOW + 90_000).toISOString()
    const headers = new Headers({
      "anthropic-ratelimit-tokens-remaining": "0",
      "anthropic-ratelimit-tokens-reset": tokens,
      "anthropic-ratelimit-requests-remaining": "12",
      "anthropic-ratelimit-requests-reset": requests,
    })
    expect(resetFromHeaders(headers, NOW)).toBe(Date.parse(tokens))
  })

  it("lê retry-after em segundos e em data HTTP", () => {
    expect(resetFromHeaders(new Headers({ "retry-after": "30" }), NOW)).toBe(NOW + 30_000)
    const date = new Date(NOW + 120_000).toUTCString()
    expect(resetFromHeaders(new Headers({ "retry-after": date }), NOW)).toBe(Date.parse(date))
  })

  it("lê as durações da OpenAI", () => {
    const headers = new Headers({
      "x-ratelimit-remaining-requests": "0",
      "x-ratelimit-reset-requests": "6m0s",
      "x-ratelimit-remaining-tokens": "100",
      "x-ratelimit-reset-tokens": "1h",
    })
    expect(resetFromHeaders(headers, NOW)).toBe(NOW + 6 * 60_000)
  })

  it("lê x-ratelimit-reset como epoch ou segundos relativos", () => {
    expect(resetFromHeaders(new Headers({ "x-ratelimit-reset": seconds(NOW + 60_000) }), NOW)).toBe(NOW + 60_000)
    expect(resetFromHeaders(new Headers({ "x-ratelimit-reset": "45" }), NOW)).toBe(NOW + 45_000)
  })

  it("fica com o maior instante entre os formatos", () => {
    const headers = new Headers({
      "retry-after": "10",
      "anthropic-ratelimit-unified-reset": seconds(NOW + 3_600_000),
    })
    expect(resetFromHeaders(headers, NOW)).toBe(NOW + 3_600_000)
  })

  it("ignora headers ausentes, inválidos ou no passado", () => {
    expect(resetFromHeaders(new Headers(), NOW)).toBeUndefined()
    const headers = new Headers({
      "retry-after": "logo",
      "anthropic-ratelimit-unified-reset": seconds(NOW - 60_000),
      "x-ratelimit-reset-requests": "abc",
    })
    expect(resetFromHeaders(headers, NOW)).toBeUndefined()
  })
})

describe("parseGoDuration", () => {
  it.each([
    ["1s", 1000],
    ["6m0s", 360_000],
    ["20ms", 20],
    ["1h2m3.5s", 3_723_500],
  ])("%s = %d ms", (value, expected) => {
    expect(parseGoDuration(value)).toBe(expected)
  })

  it("recusa texto fora do formato", () => {
    expect(parseGoDuration("5 minutos")).toBeUndefined()
    expect(parseGoDuration("")).toBeUndefined()
  })
})

describe("computeCooldown", () => {
  it("sem fonte, usa o cooldown padrão", () => {
    expect(computeCooldown({ now: NOW, options })).toEqual({ until: NOW + 300_000, source: "default" })
  })

  it("usa o retryAfterMs do OpenCode", () => {
    expect(computeCooldown({ now: NOW, retryAfterMs: 45_000, options })).toEqual({
      until: NOW + 45_000,
      source: "retry-after",
    })
  })

  it("entre retryAfterMs e headers, vale o maior", () => {
    expect(computeCooldown({ now: NOW, retryAfterMs: 45_000, headerUntil: NOW + 3_600_000, options })).toEqual({
      until: NOW + 3_600_000,
      source: "reset-header",
    })
    expect(computeCooldown({ now: NOW, retryAfterMs: 7_200_000, headerUntil: NOW + 3_600_000, options })).toEqual({
      until: NOW + 7_200_000,
      source: "retry-after",
    })
  })

  it("limita por maxCooldownMs", () => {
    const cooldown = computeCooldown({
      now: NOW,
      headerUntil: NOW + 30 * 24 * 3_600_000,
      options: { defaultCooldownMs: 300_000, maxCooldownMs: 3_600_000 },
    })
    expect(cooldown).toEqual({ until: NOW + 3_600_000, source: "reset-header" })
  })
})
