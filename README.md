# opencode-multiaccount

Plugin do [OpenCode](https://opencode.ai) V2 que alterna entre as credenciais de um provedor quando a
ativa recebe rate limit (HTTP 429). Inspirado em
[rahadiana/opencode-multi-account](https://github.com/rahadiana/opencode-multi-account), mas usando as
várias credenciais por integração que o OpenCode V2 já guarda no próprio cofre: sem `accounts.json` e
sem copiar chaves.

## Como funciona

1. No envio (`http.request`), o plugin anota qual credencial estava ativa. Quando a resposta 429 passa
   pelo `http.response`, ele recupera essa credencial e lê os headers de reset, sem ler o corpo.
2. No hook `retry` da sessão, essa credencial entra em cooldown até o reset informado pelo provedor
   (`retryAfterMs`, `anthropic-ratelimit-*`, `retry-after`, `x-ratelimit-*`). Sem essa informação, o
   cooldown dura `defaultCooldownMs`, que por padrão é de 5 minutos.
3. O plugin ativa a próxima credencial elegível do mesmo provedor, na ordem do cofre e de forma
   circular, e pede retry imediato (`delay: 0`).
4. Quando todas estão em cooldown ou pedem login, a decisão do OpenCode fica como está e a sessão
   recebe um aviso em pt-BR, uma vez por episódio.
5. Quando o cooldown termina, a credencial volta a ser elegível.

O plugin nunca lê o segredo de uma credencial. Ele trabalha só com id, rótulo e método, e troca a
credencial ativa por `ctx.credential.activate`. Os cooldowns ficam no `ctx.storage` do próprio plugin.

> A troca é **global**: a credencial ativa do provedor muda para todas as sessões do OpenCode.

## Requisitos

- OpenCode **V2** (`opencode --version` → `2.x`; testado com 2.4.2).
- Mais de uma credencial cadastrada no mesmo provedor.

## Instalação

```jsonc title="opencode.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:nandobfer/opencode-multiaccount"]
}
```

Um checkout local também funciona: use o caminho absoluto da pasta em `plugins`.

### Opções

```jsonc title="opencode.jsonc"
{
  "plugins": [
    {
      "package": "github:nandobfer/opencode-multiaccount",
      "options": {
        "defaultCooldownMs": 300000, // sem reset informado pelo provedor (padrão: 5 min)
        "maxCooldownMs": 604800000, // teto de qualquer cooldown (padrão: 7 dias)
        "providers": ["anthropic", "openai"], // onde a rotação atua (padrão: todos)
        "notify": true, // aviso na sessão quando todas esgotam (padrão: true)
      },
    },
  ],
}
```

Se uma opção for inválida ou desconhecida, o plugin não carrega e mostra uma mensagem em pt-BR.

## Status e troca manual

- Comando `/multiaccount` mostra as credenciais por provedor, qual está ativa e quais estão em
  cooldown, e até quando.
- `/multiaccount status <provedor>` mostra o status de um provedor só.
- `/multiaccount usar <provedor> <id|rótulo>` ativa uma credencial salva e limpa o cooldown dela.
- O agente tem as mesmas operações nas ferramentas `multiaccount_status` e `multiaccount_switch`.

## Limitações

- Os hooks `retry`, `http.request` e `http.response` são experimentais no OpenCode V2 e podem mudar.
- O limite de tentativas do próprio OpenCode continua valendo (cerca de 10 retries por requisição).
- A fila de rotação vale dentro de um processo do OpenCode. Entre processos diferentes, o plugin
  confere a credencial ativa antes de trocar, o que reduz a corrida sem eliminá-la.
- Para o OpenCode Go, o formato do reset ainda não é conhecido. Valem os headers genéricos ou o
  cooldown padrão.
- Qualquer 429 gira a credencial, inclusive um que não seja de cota (por exemplo, o "fast mode" da
  Anthropic).

## Desenvolvimento

```bash
pnpm install
pnpm typecheck
pnpm exec vitest run <arquivos>
```

### Servidor de health

O repositório traz um servidor HTTP mínimo usado só no deploy pelo Opex. Ele responde
`GET /api/health` na porta `PORT` (4014 neste host).

```bash
cp .env.example .env
pnpm dev                                         # local
docker compose --profile dev up app-dev --watch  # Docker (dev)
docker compose up -d app                         # Docker (produção)
```

## Licença

MIT
