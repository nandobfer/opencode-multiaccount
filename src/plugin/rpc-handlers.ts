import type { Plugin } from "@opencode/plugin"
import { RotationRuleError } from "./rotation-config.ts"
import { readRotationState, UnknownIntegrationError, writeRotationOrder, writeRotationSelection, type RotationStateDeps } from "./rotation-state.ts"
import { Multiaccount, PLUGIN_VERSION } from "./rpc.ts"

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** O JSON Schema já validou a entrada; aqui só se estreita o tipo `unknown`. */
function readInput(input: unknown) {
  const record = isRecord(input) ? input : {}
  return {
    integrationID: typeof record.integrationID === "string" ? record.integrationID : undefined,
    credentialID: typeof record.credentialID === "string" ? record.credentialID : "",
    selected: record.selected === true,
    order: Array.isArray(record.order) ? record.order.filter((item): item is string => typeof item === "string") : [],
  }
}

/**
 * Registra o RPC `nandobfer.opencode-multiaccount` e devolve o aviso de mudança (evento `updated`),
 * usado pela rotação automática, pela troca manual e pelas gravações do próprio RPC.
 */
export async function registerRpc(rpc: Plugin.Context["rpc"], deps: RotationStateDeps) {
  let emit: (integrationID: string) => void = () => undefined
  const registration = await rpc.register(Multiaccount, {
    state: async (input, context) => {
      const { integrationID } = readInput(input)
      try {
        return { version: PLUGIN_VERSION, integrations: await readRotationState(deps, integrationID) }
      } catch (error) {
        if (error instanceof UnknownIntegrationError) return context.error("unknown_integration", error.message, { integrationID: error.integrationID })
        throw error
      }
    },
    setOrder: async (input, context) => {
      const { integrationID = "", order } = readInput(input)
      try {
        const state = await writeRotationOrder(deps, integrationID, order)
        emit(integrationID)
        return state
      } catch (error) {
        if (error instanceof UnknownIntegrationError) return context.error("unknown_integration", error.message, { integrationID: error.integrationID })
        if (error instanceof RotationRuleError && error.code === "unknown_credential") return context.error("unknown_credential", error.message, { credentialID: error.credentialID })
        throw error
      }
    },
    setSelected: async (input, context) => {
      const { integrationID = "", credentialID, selected } = readInput(input)
      try {
        const state = await writeRotationSelection(deps, integrationID, credentialID, selected)
        emit(integrationID)
        return state
      } catch (error) {
        if (error instanceof UnknownIntegrationError) return context.error("unknown_integration", error.message, { integrationID: error.integrationID })
        if (error instanceof RotationRuleError) return context.error(error.code, error.message, { credentialID: error.credentialID })
        throw error
      }
    },
  })
  emit = (integrationID) => {
    // Evento é só um aviso: falhar ao emitir nunca derruba a rotação nem a gravação.
    registration.events.emit("updated", { integrationID }).catch(() => undefined)
  }
  return { registration, notify: (integrationID: string) => emit(integrationID) }
}
