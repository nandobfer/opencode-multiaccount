# Diretrizes do Projeto

## Objetivo

O **opencode-multiaccount** é um plugin do OpenCode V2. Quando a credencial ativa de um provedor
recebe rate limit (429), ele a coloca em cooldown e ativa a próxima credencial do mesmo provedor, para
a sessão repetir na hora. As chaves continuam no cofre do próprio OpenCode: o plugin não guarda
segredos nem usa `accounts.json`. A inspiração é `rahadiana/opencode-multi-account`.

## Estado implementado

```text
OpenCode V2 -> plugin (index.ts -> src/plugin/setup.ts)
  hooks session "http.request" + "http.response" + "retry" -> rotação com cooldown em ctx.storage
  ferramentas multiaccount_status/multiaccount_switch e comando /multiaccount
Opex/Docker -> servidor de health (src/server, porta 4014) -> GET /api/health
```

O plugin faz a rotação de credenciais no 429; o contrato completo está em `modules/rotacao.md`. O
servidor de health existe só para o deploy do Opex (container, porta e health check) e não conversa
com o plugin nem com o OpenCode.

## Lógica do plugin

**Implementado** (OM-1):

1. No `http.request`, o plugin anota a credencial ativa no envio. No `http.response` de um 429, ele
   recupera essa credencial e o reset dos headers, sem ler o corpo.
2. No hook `retry` (`error.status === 429`), a credencial que falhou entra em cooldown até o reset do
   provedor; sem ele, até `defaultCooldownMs`.
3. O plugin ativa a próxima credencial elegível do mesmo provedor (`ctx.credential.activate`) e
   define `decision = { retry: true, delay: 0 }`.
4. Quando todas estão em cooldown, a decisão do OpenCode fica intacta e a sessão recebe um aviso
   (`ctx.session.synthetic`), uma vez por episódio.
5. O estado de cooldown fica em `ctx.storage`. Status e troca manual entram como ferramenta
   (`ctx.tool`) e comando (`ctx.command`).

**Pendente de verificação manual no host**: se a credencial ativada no `retry` já vale na repetição.
Pela leitura do bundle do OpenCode 2.4.2, vale.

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
do `opencode.jsonc`, não pelo `.env`:

| Opção do plugin | Default | Finalidade |
| --- | --- | --- |
| `defaultCooldownMs` | `300000` (5 min) | Cooldown quando o provedor não informa reset |
| `maxCooldownMs` | `604800000` (7 dias) | Teto de qualquer cooldown |
| `providers` | todos | Provedores onde a rotação atua |
| `notify` | `true` | Aviso na sessão quando todas esgotam ou a troca falha |

Opção desconhecida ou inválida faz o plugin falhar na carga com mensagem em pt-BR.

## Decisões

- TypeScript, não Go: o OpenCode carrega plugins como módulos JS/TS.
- Distribuição pelo GitHub (`github:nandobfer/opencode-multiaccount` em `plugins`), como o
  `opencode-htop`; sem publicação no npm.
- Nenhum serviço compartilhado (Mongo, Redis, MinIO…): o estado fica em `ctx.storage`.
- Servidor de health separado do plugin, só para o deploy do Opex.
- Ordem de rotação: a do cofre (`ctx.integration.get`), circular, a partir da ativa.
- Reset do rate limit: maior instante entre `error.retryAfterMs` e os headers conhecidos
  (`anthropic-ratelimit-*`, `retry-after`, `x-ratelimit-*`), com teto em `maxCooldownMs`.
- Ativação global: isolar por sessão exigiria ler o segredo, o que é proibido. A troca vale para todas
  as sessões.
- Aviso ao usuário por mensagem sintética na sessão, só no esgotamento ou na falha da troca.
- Sem logs no plugin: o stdout do OpenCode atrapalharia o TUI, e o Pino fica restrito ao servidor.

## Pendências

- Formato do reset do OpenCode Go: TBD (hoje caem os headers genéricos ou o cooldown padrão).
- Verificação manual no host de que a credencial ativada no `retry` vale na repetição.
