import type { Plugin } from "@opencode/plugin"
import { registerCommands } from "./commands.ts"
import { createCooldownStore } from "./cooldowns.ts"
import { createHost } from "./host.ts"
import { parseOptions } from "./options.ts"
import { createRotation } from "./rotation.ts"
import { registerTools, type ToolDeps } from "./tools.ts"

export async function setupMultiaccount(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
  const options = parseOptions(ctx.options)
  const host = createHost(ctx)
  const store = createCooldownStore(host.storage)
  const rotation = createRotation({ host, store, options })
  const deps: ToolDeps = { host, store, onSwitch: (integrationID) => rotation.resetNotices(integrationID) }

  const registrations = [
    await ctx.session.hook("http.request", async (event) => {
      try {
        await rotation.recordRequest({
          sessionID: event.sessionID,
          providerID: event.model.providerID,
          kind: event.kind,
          request: event.request,
        })
      } catch {
        // Sem o registro, o http.response lê a credencial ativa no momento da resposta.
      }
    }),
    await ctx.session.hook("http.response", async (event) => {
      if (event.response.status !== 429) return
      try {
        await rotation.recordRateLimitResponse({
          sessionID: event.sessionID,
          providerID: event.model.providerID,
          kind: event.kind,
          request: event.request,
          headers: event.response.headers,
        })
      } catch {
        // Sem o registro, o hook `retry` usa a credencial ativa como a que falhou.
      }
    }),
    await ctx.session.hook("retry", async (event) => {
      const decision = await rotation.handleRetry({
        sessionID: event.sessionID,
        providerID: event.model.providerID,
        status: event.error.status,
        retryAfterMs: event.error.retryAfterMs,
      })
      if (decision !== undefined) event.decision = { retry: true, delay: decision.delay }
    }),
    await registerTools(ctx.tool, deps),
    await registerCommands(ctx.command, deps),
  ]

  return async () => {
    for (const registration of registrations.reverse()) await registration.dispose()
  }
}
