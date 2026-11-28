import { describe, expect, it } from "vitest"
import { createFakeContext, SECRET } from "./fake-context.ts"

async function setup() {
  const fake = createFakeContext({
    integrations: [
      {
        id: "anthropic",
        active: "cred_a",
        credentials: [
          { id: "cred_a", label: "Pessoa A" },
          { id: "cred_b", label: "Conta da Empresa" },
        ],
      },
    ],
  })
  await fake.setup()
  return fake
}

describe("/multiaccount", () => {
  it("registra o comando", async () => {
    const fake = await setup()
    expect(fake.commands.map((command) => command.name)).toEqual(["multiaccount"])
  })

  it("sem argumentos mostra o status na sessão", async () => {
    const fake = await setup()
    const text = await fake.command("")
    expect(text).toContain("credenciais por provedor")
    expect(text).toContain('● "Pessoa A" [cred_a]')
    expect(text).not.toContain(SECRET)
  })

  it("status com provedor filtra", async () => {
    const fake = await setup()
    expect(await fake.command("status anthropic")).toContain("anthropic (2 credenciais)")
  })

  it("usar troca a credencial, inclusive por rótulo com espaços", async () => {
    const fake = await setup()
    const text = await fake.command("usar anthropic Conta da Empresa")
    expect(text).toContain('"Conta da Empresa" [cred_b] ativada')
    expect(fake.active.get("anthropic")).toBe("cred_b")
  })

  it("responde com erro acionável em pt-BR", async () => {
    const fake = await setup()
    expect(await fake.command("usar anthropic")).toContain("Faltou o provedor ou a credencial")
    expect(await fake.command("usar nada cred_a")).toContain('Provedor "nada" não encontrado')
    expect(await fake.command("apagar tudo")).toContain('Ação "apagar" desconhecida')
    expect(fake.activations).toEqual([])
  })
})
