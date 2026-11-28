const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const

export type LogLevel = (typeof LOG_LEVELS)[number]

export interface ServerConfig {
  readonly port: number
  readonly logLevel: LogLevel
}

export class ConfigError extends Error {
  override readonly name = "ConfigError"
}

function isLogLevel(value: string): value is LogLevel {
  return (LOG_LEVELS as readonly string[]).includes(value)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawPort = env.PORT
  if (!rawPort) throw new ConfigError("Defina PORT no .env (porta HTTP do servidor).")

  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`PORT inválida: "${rawPort}". Use um inteiro entre 1 e 65535.`)
  }

  const rawLevel = env.LOG_LEVEL ?? "info"
  if (!isLogLevel(rawLevel)) {
    throw new ConfigError(`LOG_LEVEL inválido: "${rawLevel}". Use um de: ${LOG_LEVELS.join(", ")}.`)
  }

  return { port, logLevel: rawLevel }
}
