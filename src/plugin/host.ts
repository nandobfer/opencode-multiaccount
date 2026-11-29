import type { Plugin } from "@opencode/plugin"

/**
 * Conexão de uma integração como o OpenCode a descreve: só id, rótulo, método e status. Nunca contém o
 * valor da credencial.
 */
export type ConnectionLike =
  | {
      readonly type: "credential"
      readonly id: string
      readonly label: string
      readonly method: string
      readonly status?: unknown
    }
  | {
      readonly type: "env"
      readonly name: string
      readonly status?: unknown
    }

export interface IntegrationSummary {
  readonly id: string
  readonly name: string
  readonly connections: readonly ConnectionLike[]
}

export interface StorageItem {
  readonly key: string
  readonly value: unknown
}

/** Valor JSON aceito pelo `ctx.storage` do OpenCode. */
export type StorageJson = null | boolean | number | string | readonly StorageJson[] | { readonly [key: string]: StorageJson }

export interface StoredCooldown {
  readonly until: number
  readonly source: string
  readonly setAt: number
}

/**
 * Subconjunto do `ctx` do OpenCode que o plugin usa. Deliberadamente não expõe
 * `integration.connection.resolve` nem `credential.list`: os dois devolvem o segredo.
 */
export interface Host {
  providerIntegrationID(providerID: string): Promise<string | undefined>
  listIntegrations(): Promise<readonly IntegrationSummary[]>
  getIntegration(integrationID: string): Promise<IntegrationSummary | undefined>
  activeConnection(integrationID: string): Promise<ConnectionLike | undefined>
  activate(credentialID: string): Promise<void>
  notify(sessionID: string, text: string): Promise<void>
  readonly storage: {
    get(key: string): Promise<unknown>
    set(key: string, value: StorageJson): Promise<void>
    remove(key: string): Promise<void>
    scan(prefix: string): Promise<readonly StorageItem[]>
  }
}

const SCAN_PAGE = 200

function toConnection(connection: ConnectionLike): ConnectionLike {
  if (connection.type === "credential") {
    return {
      type: "credential",
      id: connection.id,
      label: connection.label,
      method: connection.method,
      ...(connection.status === undefined ? {} : { status: connection.status }),
    }
  }
  return {
    type: "env",
    name: connection.name,
    ...(connection.status === undefined ? {} : { status: connection.status }),
  }
}

export function createHost(ctx: Plugin.Context): Host {
  return {
    async providerIntegrationID(providerID) {
      try {
        const provider = await ctx.provider.get({ providerID })
        return provider.data.integrationID
      } catch {
        return undefined
      }
    },
    async listIntegrations() {
      const result = await ctx.integration.list()
      return result.data.map((integration) => ({
        id: integration.id,
        name: integration.name,
        connections: integration.connections.map(toConnection),
      }))
    },
    async getIntegration(integrationID) {
      try {
        const result = await ctx.integration.get({ integrationID })
        return {
          id: result.data.id,
          name: result.data.name,
          connections: result.data.connections.map(toConnection),
        }
      } catch {
        return undefined
      }
    },
    async activeConnection(integrationID) {
      const connection = await ctx.integration.connection.active(integrationID)
      return connection === undefined ? undefined : toConnection(connection)
    },
    async activate(credentialID) {
      await ctx.credential.activate({ credentialID })
    },
    async notify(sessionID, text) {
      await ctx.session.synthetic({ sessionID, text, description: "opencode-multiaccount", resume: false })
    },
    storage: {
      get: (key) => ctx.storage.get(key),
      set: (key, value) => ctx.storage.set(key, value),
      remove: (key) => ctx.storage.remove(key),
      async scan(prefix) {
        const items: StorageItem[] = []
        let after: string | undefined
        do {
          const page = await ctx.storage.scan({ prefix, limit: SCAN_PAGE, ...(after === undefined ? {} : { after }) })
          items.push(...page.entries)
          after = page.next
        } while (after !== undefined)
        return items
      },
    },
  }
}
