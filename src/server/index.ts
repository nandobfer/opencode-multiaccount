import { readFileSync } from "node:fs"
import { createApp, HEALTH_PATH, type AppInfo } from "./app.ts"
import { ConfigError, loadConfig } from "./config.ts"
import { createLogger } from "./logger.ts"

function readAppInfo(): AppInfo {
  const pkg: unknown = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"))
  if (typeof pkg === "object" && pkg !== null && "name" in pkg && "version" in pkg) {
    return { name: String(pkg.name), version: String(pkg.version) }
  }
  return { name: "opencode-multiaccount", version: "0.0.0" }
}

function main(): void {
  let config
  try {
    config = loadConfig()
  } catch (error) {
    if (error instanceof ConfigError) {
      createLogger("error").fatal(error.message)
      process.exit(1)
    }
    throw error
  }

  const logger = createLogger(config.logLevel)
  const server = createApp(readAppInfo(), logger)

  server.listen(config.port, "0.0.0.0", () => {
    logger.info({ port: config.port, health: HEALTH_PATH }, "servidor no ar")
  })

  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info({ signal }, "encerrando servidor")
    server.close(() => process.exit(0))
  }
  process.on("SIGTERM", shutdown)
  process.on("SIGINT", shutdown)
}

main()
