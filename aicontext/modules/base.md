# Módulo: Base

## Estado

**Implementado**: entrada do plugin e servidor de health. A lógica de rotação está em
`modules/rotacao.md`.

## Arquivos

- `index.ts`: `Plugin.define` com id `opencode-multiaccount`; o `setup` delega a
  `setupMultiaccount` (`src/plugin/setup.ts`). O `files` do `package.json` inclui `index.ts` e
  `src/plugin` para a instalação via `github:`.
- `src/server/app.ts`: servidor HTTP (`node:http`) e rota de health.
- `src/server/config.ts`: carga e validação de `PORT` e `LOG_LEVEL`.
- `src/server/logger.ts`: logger Pino central.
- `src/server/index.ts`: startup, leitura de nome/versão do `package.json` e encerramento em
  `SIGTERM`/`SIGINT`.

## Rotas

| Método | Caminho | Uso |
| --- | --- | --- |
| `GET`, `HEAD` | `/api/health` | Saúde do processo |

## Health check

- Resposta: `200 { status: "ok", name, version }`.
- Verifica somente o processo. Usado pelo `healthcheck` do Compose.
- Outro método em `/api/health` responde `405` com header `allow: GET, HEAD`.
- Qualquer outra rota responde `404 { success: false, code: "NOT_FOUND", message }`.

## Configuração e startup

- `PORT` ausente ou fora de 1–65535, ou `LOG_LEVEL` desconhecido, encerra o processo com código 1 e
  mensagem em pt-BR.
- O servidor escuta em `0.0.0.0:${PORT}`.

## Regras

- O health check nunca chama serviços externos nem o OpenCode.
- Erros seguem o envelope `{ success: false, code, message }`: `code` estável em inglês, `message` em
  pt-BR.

## Testes

- `__tests__/server/health.test.ts`: 200 do health, 405 em método inválido e 404 em rota desconhecida.
- `__tests__/server/config.test.ts`: default de `LOG_LEVEL` e recusa de `PORT`/`LOG_LEVEL` inválidos.
