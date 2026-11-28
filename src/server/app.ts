import { createServer, type Server, type ServerResponse } from "node:http"
import type { Logger } from "pino"

export const HEALTH_PATH = "/api/health"

export interface HealthBody {
  readonly status: "ok"
  readonly name: string
  readonly version: string
}

export interface AppInfo {
  readonly name: string
  readonly version: string
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(body))
}

export function createApp(info: AppInfo, logger: Logger): Server {
  return createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname

    if (path === HEALTH_PATH) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.setHeader("allow", "GET, HEAD")
        sendJson(res, 405, { success: false, code: "METHOD_NOT_ALLOWED", message: "Método não permitido." })
        return
      }
      const body: HealthBody = { status: "ok", name: info.name, version: info.version }
      sendJson(res, 200, body)
      return
    }

    logger.debug({ method: req.method, path }, "rota não encontrada")
    sendJson(res, 404, { success: false, code: "NOT_FOUND", message: "Rota não encontrada." })
  })
}
