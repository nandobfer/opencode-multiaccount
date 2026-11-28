import type { AddressInfo } from "node:net"
import type { Server } from "node:http"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createApp, HEALTH_PATH } from "../../src/server/app.ts"
import { createLogger } from "../../src/server/logger.ts"

let server: Server
let baseUrl: string

beforeEach(async () => {
  server = createApp({ name: "opencode-multiaccount", version: "0.1.0" }, createLogger("silent"))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`
})

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe("GET /api/health", () => {
  it("responde 200 com status, nome e versão", async () => {
    const res = await fetch(baseUrl + HEALTH_PATH)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: "ok", name: "opencode-multiaccount", version: "0.1.0" })
  })

  it("recusa métodos diferentes de GET/HEAD com 405", async () => {
    const res = await fetch(baseUrl + HEALTH_PATH, { method: "POST" })
    expect(res.status).toBe(405)
    expect(res.headers.get("allow")).toBe("GET, HEAD")
    expect(await res.json()).toMatchObject({ success: false, code: "METHOD_NOT_ALLOWED" })
  })

  it("devolve 404 em rota desconhecida", async () => {
    const res = await fetch(`${baseUrl}/nada`)
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ success: false, code: "NOT_FOUND" })
  })
})
