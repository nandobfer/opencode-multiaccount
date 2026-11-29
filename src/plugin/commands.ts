import type { Plugin } from "@opencode/plugin"
import { COMMAND_HELP } from "./messages.ts"
import { collectStatus, formatStatus, switchCredential, UserFacingError } from "./status.ts"
import type { ToolDeps } from "./tools.ts"

export const COMMAND_NAME = "multiaccount"

export async function runCommand(deps: ToolDeps, text: string): Promise<string> {
  const args = text.trim().split(/\s+/).filter((part) => part !== "")
  const [action, provider, ...rest] = args
  if (action === undefined || action === "status") {
    const statuses = await collectStatus(deps.host, deps.store, Date.now(), provider, deps.config)
    return formatStatus(statuses)
  }
  if (action === "usar") {
    const credential = rest.join(" ")
    if (provider === undefined || credential === "") {
      throw new UserFacingError(`Faltou o provedor ou a credencial.\n${COMMAND_HELP}`)
    }
    const result = await switchCredential(deps.host, deps.store, Date.now(), provider, credential)
    deps.onSwitch(result.integrationID)
    return result.message
  }
  throw new UserFacingError(`Ação "${action}" desconhecida.\n${COMMAND_HELP}`)
}

export async function registerCommands(command: Plugin.Context["command"], deps: ToolDeps) {
  return command.transform((editor) => {
    editor.add({
      name: COMMAND_NAME,
      description: "Status das credenciais por provedor e troca manual da ativa (opencode-multiaccount).",
      execute: async ({ sessionID, prompt }) => {
        let text: string
        try {
          text = await runCommand(deps, prompt.text)
        } catch (error) {
          text =
            error instanceof UserFacingError
              ? `opencode-multiaccount: ${error.message}`
              : "opencode-multiaccount: não foi possível concluir o comando. Tente de novo ou confira as credenciais no OpenCode."
        }
        await deps.host.notify(sessionID, text)
      },
    })
  })
}
