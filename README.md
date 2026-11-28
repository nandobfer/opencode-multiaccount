# opencode-multiaccount

Plugin do [OpenCode](https://opencode.ai) V2 que alterna entre as credenciais de um provedor quando a
ativa recebe rate limit (HTTP 429). Inspirado em
[rahadiana/opencode-multi-account](https://github.com/rahadiana/opencode-multi-account), mas usando as
várias credenciais por integração que o OpenCode V2 já guarda no próprio cofre: sem `accounts.json` e
sem copiar chaves.

> **Estado:** bootstrap. O plugin já carrega, mas ainda não faz a rotação.

## Como vai funcionar

1. Um 429 chega no hook de retry da sessão.
2. O plugin marca a credencial ativa em cooldown, usando o reset informado pelo provedor quando houver.
3. Ele ativa a próxima credencial do mesmo provedor e manda repetir na hora.
4. Quando todas estão em cooldown, mantém o retry normal e avisa.

## Requisitos

- OpenCode **V2** (`opencode --version` → `2.x`).
- Mais de uma credencial cadastrada no mesmo provedor.

## Instalação

```jsonc title="opencode.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:nandobfer/opencode-multiaccount"]
}
```

Um checkout local também funciona: use o caminho absoluto da pasta em `plugins`.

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
