# Diretrizes do Projeto

## Objetivo

O **opencode-multiaccount** é um plugin do OpenCode V2. Quando a credencial ativa de um provedor
recebe rate limit (429), ele a coloca em cooldown e ativa a próxima credencial do mesmo provedor, para
a sessão repetir na hora. As chaves continuam no cofre do próprio OpenCode: o plugin não guarda
segredos nem usa `accounts.json`. A inspiração é `rahadiana/opencode-multi-account`.

## Estado implementado

```text
OpenCode V2 -> plugin (index.ts, sem comportamento ainda)
Opex/Docker -> servidor de health (src/server, porta 4014) -> GET /api/health
```

O repositório está em bootstrap: o pacote do plugin carrega no OpenCode, mas ainda não registra
nenhum hook. O servidor de health existe só para o deploy do Opex (container, porta e health check);
ele não conversa com o plugin nem com o OpenCode.

## Lógica planejada do plugin

**Planejado** (descrito pelo dono, não implementado):

1. Um 429 chega no hook de retry da sessão (`ctx.session`), com o status do erro e o número da
   tentativa.
2. O plugin marca a credencial ativa em cooldown, usando o reset informado pelo provedor quando houver.
3. Ele ativa a próxima credencial do mesmo provedor (`ctx.credential.activate`) e pede retry sem
   espera.
4. Quando todas estão em cooldown, mantém o retry normal e avisa.
5. O estado de cooldown fica em `ctx.storage`; status e troca manual entram como ferramenta/comando
   (`ctx.tool`, `ctx.command`).

**TBD**: como ler os headers de reset do provedor (hooks de HTTP citados pelo dono; confirme o nome e
o formato nos tipos de `@opencode/plugin` antes de usar).

## Stack

| Camada | Escolha | Versão |
| --- | --- | --- |
| Linguagem | TypeScript (strict) | 7.0.2 |
| Plugin | `@opencode/plugin` (OpenCode V2) | 2.4.2 |
| Servidor de health | `node:http` (Node 22 no container) | — |
| Logs | Pino | 10.4.0 |
| Testes | Vitest | 5.1.2 |
| Execução em dev | tsx | 4.23.15 |
| Gerenciador | pnpm | 11.4.0 (lockfile versionado) |

Não adicione uma biblioteca que duplique a função de outra já adotada.

## Arquitetura de pastas

- `index.ts`: entrada do plugin (export `.` do pacote). O OpenCode carrega o TypeScript direto.
- `src/server/`: servidor de health. Não importa nada do plugin nem do SDK do OpenCode.
- Código novo do plugin fica fora de `src/server/` e o servidor nunca depende dele.

## Configuração

| Variável | Default | Finalidade |
| --- | --- | --- |
| `PORT` | obrigatória (`4014` no host) | Porta HTTP do servidor de health |
| `LOG_LEVEL` | `info` | Nível do Pino (`fatal`…`trace`, `silent`) |

Variáveis obrigatórias ausentes ou inválidas encerram o startup com mensagem em pt-BR. Variável nova
entra no `.env.example` e nesta tabela no mesmo commit. O plugin recebe configuração pelas `options`
do `opencode.jsonc`, não pelo `.env`.

## Decisões

- TypeScript, não Go: o OpenCode carrega plugins como módulos JS/TS.
- Distribuição pelo GitHub (`github:nandobfer/opencode-multiaccount` em `plugins`), como o
  `opencode-htop`; sem publicação no npm.
- Nenhum serviço compartilhado (Mongo, Redis, MinIO…): o estado fica em `ctx.storage`.
- Servidor de health separado do plugin, só para o deploy do Opex.

## Pendências

- Formato e origem do reset do rate limit por provedor: TBD.
- Ordem de rotação entre credenciais (ordem do cofre ou configurável): TBD.
