# Use Sempre Que Desenvolver

Regras gerais do opencode-multiaccount. Leia antes de qualquer implementação.

| Situação | Arquivo |
| --- | --- |
| Por que algo foi feito de determinada forma | `use-diretrizes-do-projeto.md` |
| Docker, Compose, `.env`, porta ou deploy | `use-para-atualizar-containers-e-deploy.md` |
| Módulo específico | `modules/*.md` |

## Princípios

- Comece com a menor implementação correta.
- Crie módulos e abstrações só quando houver código que justifique a separação.
- Descreva e preserve o sistema existente antes de propor uma arquitetura ideal.
- Não esconda incerteza: use `TBD` em vez de inventar contratos do SDK do OpenCode. Confira os tipos
  em `node_modules/@opencode/plugin` antes de usar uma API.
- Mensagens ao usuário, erros acionáveis e avisos do plugin em pt-BR.

## Estrutura atual

```text
index.ts              # entrada do plugin (Plugin.define -> src/plugin/setup.ts)
src/plugin/           # rotação de credenciais (hooks, cooldowns, ferramenta e comando)
src/server/           # servidor de health para o deploy do Opex
  app.ts              # servidor HTTP e rotas
  config.ts           # PORT e LOG_LEVEL validados
  logger.ts           # Pino
  index.ts            # startup e encerramento
__tests__/plugin/     # testes Vitest do plugin (ctx simulado em fake-context.ts)
__tests__/server/     # testes Vitest do servidor
aicontext/            # documentação para IA
```

`src/server` é independente: não importa o plugin nem `@opencode/plugin`.

## Linguagem e tipos

- TypeScript `strict`, com `noUncheckedIndexedAccess` e `exactOptionalPropertyTypes`.
- Sem `any`, `@ts-ignore` ou cast para silenciar erro sem justificativa em comentário.
- Imports relativos com extensão `.ts` (`verbatimModuleSyntax`; o build reescreve para `.js`).
- Dados externos (respostas do provedor, `options` do plugin, `ctx.storage`) são validados em
  runtime antes do uso. Um cast `as Tipo` não valida dados.

## Nomenclatura

- Funções e variáveis em camelCase, tipos em PascalCase, constantes em UPPER_SNAKE_CASE.
- Arquivos e pastas em kebab-case.

## Erros e logs

- Respostas de erro HTTP no envelope `{ success: false, code, message }`.
- Lance instâncias de `Error` (ou subclasses), nunca strings.
- No servidor, logs estruturados com Pino; nunca `console.log`.
- Nunca registre chaves, tokens, IDs secretos de credencial, headers de autorização ou bodies de
  provedor inteiros.

## Segurança

- O plugin nunca lê, copia nem persiste o segredo de uma credencial: usa só o id e o rótulo.
- Segredos só em variáveis de ambiente não versionadas (`.env`); `.env.example` só com nomes e
  placeholders.

## Testes

- Runner: Vitest (config em `vitest.config.ts`), testes em `__tests__/` com o padrão `*.test.ts`.
- Teste comportamento e contratos públicos, não detalhes internos.
- Feature: caminho feliz + ao menos um caso de borda. Fix: ao menos um teste de regressão que falharia
  antes da correção.
- O contexto do OpenCode (`ctx`) e os provedores são sempre simulados; nenhum teste usa rede externa,
  OpenCode real ou credencial real.
- Rode só os testes afetados: `pnpm exec vitest run <arquivos>` ou
  `pnpm exec vitest related --run <arquivos-de-src>`. Não rode a suíte completa nem build sem pedido
  explícito.

## Fluxo obrigatório

1. **Implementar** seguindo este guia e o módulo afetado.
2. **Documentar** em `aicontext/`: módulo afetado em `modules/` (crie e registre no `README.md` se for
   novo); guias de topo só se uma regra geral mudou.
3. **Testar** com Vitest conforme a seção "Testes".

## Checklist de encerramento

1. Inputs novos têm validação em runtime.
2. Erros e logs não vazam segredos nem detalhes internos.
3. Testes foram adicionados (ou a ausência foi justificada) e os afetados passam.
4. `pnpm typecheck` passa.
5. `aicontext/` foi atualizado se comportamento, contrato ou configuração mudou.
6. Variáveis novas constam no `.env.example` e em `use-diretrizes-do-projeto.md`.
7. Nenhum segredo ou valor real de ambiente foi versionado.
