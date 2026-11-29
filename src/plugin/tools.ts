import type { Plugin } from "@opencode/plugin"
import type { CooldownStore } from "./cooldowns.ts"
import type { Host } from "./host.ts"
import type { RotationConfigStore } from "./rotation-config.ts"
import { collectStatus, formatStatus, switchCredential, UserFacingError } from "./status.ts"

export const TOOL_NAMESPACE = "multiaccount"

export interface ToolDeps {
  readonly host: Host
  readonly store: CooldownStore
  /** Ordem e conjunto da rotação; sem ele, o status mostra a ordem do cofre com todas em uso. */
  readonly config?: RotationConfigStore
  readonly onSwitch: (integrationID: string) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readOptionalString(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") {
    throw new UserFacingError(`"${key}" deve ser um texto não vazio.`)
  }
  return value.trim()
}

function readRequiredString(input: Record<string, unknown>, key: string): string {
  const value = readOptionalString(input, key)
  if (value === undefined) throw new UserFacingError(`"${key}" é obrigatório.`)
  return value
}

function readInput(input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {}
  if (!isRecord(input)) throw new UserFacingError("A entrada deve ser um objeto.")
  return input
}

export async function registerTools(tool: Plugin.Context["tool"], deps: ToolDeps) {
  return tool.transform((editor) => {
    editor.namespace({
      name: TOOL_NAMESPACE,
      description: "Credenciais por provedor do opencode-multiaccount: status, cooldowns e troca manual da ativa.",
    })
    editor.add({
      name: "status",
      description:
        "Mostra as credenciais de cada provedor (rótulo, id, método), qual está ativa e quais estão em cooldown por rate limit, e até quando.",
      input: {
        type: "object",
        properties: {
          provider: { type: "string", description: "Id do provedor (ex.: anthropic). Omita para listar todos." },
        },
        additionalProperties: false,
      },
      options: { namespace: TOOL_NAMESPACE },
      execute: async (input) => {
        const provider = readOptionalString(readInput(input), "provider")
        const statuses = await collectStatus(deps.host, deps.store, Date.now(), provider, deps.config)
        return { content: formatStatus(statuses) }
      },
    })
    editor.add({
      name: "switch",
      description:
        "Torna ativa uma credencial já salva do provedor (por id ou rótulo exato) e limpa o cooldown dela. Não cria nem altera credenciais.",
      input: {
        type: "object",
        properties: {
          provider: { type: "string", description: "Id do provedor (ex.: anthropic)." },
          credential: { type: "string", description: "Id (ex.: cred_...) ou rótulo exato da credencial." },
        },
        required: ["provider", "credential"],
        additionalProperties: false,
      },
      options: { namespace: TOOL_NAMESPACE },
      execute: async (input) => {
        const record = readInput(input)
        const provider = readRequiredString(record, "provider")
        const credential = readRequiredString(record, "credential")
        const result = await switchCredential(deps.host, deps.store, Date.now(), provider, credential)
        deps.onSwitch(result.integrationID)
        return { content: result.message }
      },
    })
  })
}
