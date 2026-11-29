import { Rpc } from "@opencode/plugin/rpc"

/**
 * Contrato RPC do opencode-multiaccount, chamado por clientes do servidor OpenCode (ex.: o Opex) para
 * ler o estado da rotação e gravar a ordem e as credenciais em uso. Só ids, rótulos não entram: o
 * cliente lê as credenciais pela API do OpenCode. Nenhum segredo trafega aqui.
 */

const integrationState = {
  type: "object",
  properties: {
    integrationID: { type: "string" },
    configured: { type: "boolean" },
    order: { type: "array", items: { type: "string" } },
    excluded: { type: "array", items: { type: "string" } },
    activeID: { type: ["string", "null"] },
    cooldowns: {
      type: "array",
      items: {
        type: "object",
        properties: {
          credentialID: { type: "string" },
          until: { type: "number" },
          source: { type: "string" },
        },
        required: ["credentialID", "until", "source"],
        additionalProperties: false,
      },
    },
  },
  required: ["integrationID", "configured", "order", "excluded", "activeID", "cooldowns"],
  additionalProperties: false,
} as const

const credentialError = {
  type: "object",
  properties: { credentialID: { type: "string" } },
  required: ["credentialID"],
  additionalProperties: false,
} as const

export const MULTIACCOUNT_RPC_ID = "nandobfer.opencode-multiaccount"
/** Versão do plugin devolvida em `state` (acompanha o `package.json`). */
export const PLUGIN_VERSION = "0.3.0"

export const Multiaccount = Rpc.define({
  id: MULTIACCOUNT_RPC_ID,
  methods: {
    state: {
      input: {
        type: "object",
        properties: { integrationID: { type: "string" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          version: { type: "string" },
          integrations: { type: "array", items: integrationState },
        },
        required: ["version", "integrations"],
        additionalProperties: false,
      },
      errors: { unknown_integration: { type: "object", properties: { integrationID: { type: "string" } }, required: ["integrationID"], additionalProperties: false } },
    },
    setOrder: {
      input: {
        type: "object",
        properties: {
          integrationID: { type: "string", minLength: 1 },
          order: { type: "array", items: { type: "string", minLength: 1 } },
        },
        required: ["integrationID", "order"],
        additionalProperties: false,
      },
      output: integrationState,
      errors: {
        unknown_integration: { type: "object", properties: { integrationID: { type: "string" } }, required: ["integrationID"], additionalProperties: false },
        unknown_credential: credentialError,
      },
    },
    setSelected: {
      input: {
        type: "object",
        properties: {
          integrationID: { type: "string", minLength: 1 },
          credentialID: { type: "string", minLength: 1 },
          selected: { type: "boolean" },
        },
        required: ["integrationID", "credentialID", "selected"],
        additionalProperties: false,
      },
      output: integrationState,
      errors: {
        unknown_integration: { type: "object", properties: { integrationID: { type: "string" } }, required: ["integrationID"], additionalProperties: false },
        unknown_credential: credentialError,
        active_credential: credentialError,
        last_credential: credentialError,
      },
    },
  },
  events: {
    updated: {
      schema: {
        type: "object",
        properties: { integrationID: { type: "string" } },
        required: ["integrationID"],
        additionalProperties: false,
      },
    },
  },
})
