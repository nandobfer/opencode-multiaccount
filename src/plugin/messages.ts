import type { CooldownSource } from "./reset.ts"

const SOURCE_LABEL: Record<CooldownSource, string> = {
  "retry-after": "retry-after do provedor",
  "reset-header": "reset informado pelo provedor",
  default: "cooldown padrão",
}

export function formatInstant(epochMs: number): string {
  return new Date(epochMs).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function sourceLabel(source: CooldownSource): string {
  return SOURCE_LABEL[source]
}

export function credentialName(credential: { readonly label: string; readonly id: string }): string {
  return `"${credential.label}" [${credential.id}]`
}

export function allExhaustedNotice(integrationID: string, earliestUntil: number | undefined): string {
  const back =
    earliestUntil === undefined
      ? "Nenhuma credencial elegível está disponível."
      : `A primeira volta a ficar disponível em ${formatInstant(earliestUntil)}.`
  return [
    `opencode-multiaccount: todas as credenciais de "${integrationID}" estão em rate limit (429) ou indisponíveis.`,
    `${back} O OpenCode segue com o retry padrão.`,
    "Use /multiaccount para ver o status ou conecte outra credencial nesse provedor.",
  ].join(" ")
}

export function activationFailedNotice(integrationID: string, target: { label: string; id: string }): string {
  return [
    `opencode-multiaccount: não consegui ativar a credencial ${credentialName(target)} de "${integrationID}" depois de um 429.`,
    "O OpenCode segue com o retry padrão.",
    "Confira a credencial com /multiaccount e, se preciso, troque manualmente com /multiaccount usar <provedor> <id|rótulo>.",
  ].join(" ")
}

export const COMMAND_HELP = [
  "Uso do /multiaccount:",
  "  /multiaccount — status das credenciais por provedor",
  "  /multiaccount usar <provedor> <id|rótulo> — ativa essa credencial e limpa o cooldown dela",
].join("\n")
