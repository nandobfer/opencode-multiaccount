# AGENTS.md

Guia normativo para qualquer IA que trabalhe neste repositório.

O **opencode-multiaccount** é um plugin do OpenCode V2 que troca para a próxima credencial do mesmo
provedor quando a ativa recebe rate limit (429), com cooldown por credencial. As chaves ficam no cofre
do próprio OpenCode: o plugin nunca guarda segredos nem usa `accounts.json`. O repositório também
tem um servidor mínimo de health, que existe só para o deploy do Opex.

## 1. Ordem obrigatória de leitura

Antes de implementar, leia nesta ordem:

1. `aicontext/README.md`
2. `aicontext/use-sempre-que-desenvolver.md`
3. `aicontext/use-diretrizes-do-projeto.md` quando houver decisão técnica ou arquitetural envolvida
4. O guia específico da tarefa:
   - Módulos: `aicontext/modules/*.md`
   - Docker, Compose, porta e deploy: `aicontext/use-para-atualizar-containers-e-deploy.md`

Quando um arquivo obrigatório ainda não existir, registre a lacuna antes de implementar. Não invente
uma regra silenciosamente.

## 2. Estado atual

`index.ts` define o plugin e delega a `src/plugin/setup.ts`, que implementa a rotação de credenciais
no 429 (hooks `http.request`, `http.response` e `retry`, cooldown em `ctx.storage`, ferramenta `multiaccount_*` e
comando `/multiaccount`). O contrato está em `aicontext/modules/rotacao.md`. O servidor em `src/server`
responde só `GET /api/health`.
Preserve nos documentos a distinção entre `Implementado`, `Planejado` e `TBD`; não descreva estrutura
planejada como código existente.

## 3. Regras não negociáveis

- TypeScript `strict`; sem `any` nem `@ts-ignore` sem justificativa.
- Mantenha separação de responsabilidades:
  - `index.ts` e o código do plugin: integração com o OpenCode (`@opencode/plugin`).
  - `src/server`: health check do deploy. Nunca importa o plugin nem o SDK do OpenCode.
- O plugin nunca lê, copia, persiste nem registra em log o segredo de uma credencial; trabalha só com
  id, rótulo e provedor, e troca a ativa por `ctx.credential.activate`.
- Estado do plugin (cooldowns) fica em `ctx.storage`. Não crie arquivo de contas, banco ou serviço
  externo para isso.
- Use só APIs que existem nos tipos de `@opencode/plugin` instalados; confira antes de usar.
- Segredos nunca entram no Git, na imagem, em build args ou em logs.
- Mensagens para o usuário, avisos do plugin e erros acionáveis em pt-BR.
- Logging estruturado com Pino no servidor; nunca `console.log`.
- A seção 6 é a stack adotada. Novas bibliotecas podem entrar quando necessárias, mas não adicione
  uma que duplique a função de outra já adotada.
- Use pnpm exclusivamente; o repositório é um pacote único (não vire monorepo sem pedido).
- Scripts avulsos rodam com `npx tsx`; o `package.json` só tem `dev`, `start`, `typecheck` e `test`.
  **Não há script `build`**: na instalação por `github:`, ele dispara o *git-prepare* do npm, que roda
  `install` com o binário do `opencode` e falha ("Unrecognized flag: --force"). O Dockerfile compila o
  servidor de health com `pnpm exec tsc -p tsconfig.build.json`.
- Nunca execute comandos de build (`tsc -p tsconfig.build.json`, `docker build`, `docker compose build`) sem
  solicitação explícita do usuário. Valide com `pnpm typecheck` e testes focados.
- **Nunca execute a suíte completa de testes sem solicitação explícita do usuário.** Rode só os testes
  do código afetado, selecionados por arquivo ou caso.
- Não use filas, Redis nem workers; trabalho periódico roda no próprio processo.
- **Toda tarefa de desenvolvimento segue o fluxo obrigatório da seção 5**: implementar → documentar em
  `aicontext/` → cobrir com testes. Não encerre com testes ou documentação pendentes sem justificativa
  explícita.

## 4. Padrões operacionais

### Plugin

- Distribuído pelo GitHub (`"plugins": ["github:nandobfer/opencode-multiaccount"]`), sem npm.
- O `exports` `.` aponta para `index.ts`; o OpenCode carrega o TypeScript direto.
- Opções do usuário chegam por `ctx.options` e são validadas em runtime.

### Servidor de health

- Rotas em `src/server/app.ts`; erro no envelope `{ success: false, code, message }`, com `code`
  estável em inglês e `message` em pt-BR.
- O health check nunca consulta serviços externos.

### Referências somente leitura

- `https://github.com/rahadiana/opencode-multi-account` e `~/code/opencode-htop` podem ser **lidos e
  copiados** (e adaptados). **Nunca importe** nem altere arquivos de lá.

### Git e Pull Requests

- Pull Requests entram na `main` por **merge commit** (`gh pr merge --merge`); não use squash nem
  rebase.
- Não altere a versão a cada commit; `package.json` é a única fonte da versão.

## 5. Fluxo obrigatório: implementar → documentar → testar

### Step 1 — Implementação

1. Classifique a mudança como **feature** ou **fix**.
2. Explore o código e leia o contexto pertinente em `aicontext/` antes de escrever código.
3. Implemente seguindo os padrões do projeto.
4. Registre quais arquivos/módulos foram tocados.

### Step 2 — Documentação em `aicontext/`

1. Infira o(s) módulo(s) pelos arquivos modificados.
2. Atualize o arquivo do módulo em `aicontext/modules/`, respeitando a estrutura existente:
   - **Feature nova**: nova entrada com comportamento, entradas, saídas e regras.
   - **Fix que muda comportamento documentado**: descreva o funcionamento correto.
   - **Fix interno sem mudança observável**: não altere a doc.
   - **Módulo sem doc**: crie `aicontext/modules/<modulo>.md` e registre no `aicontext/README.md`.

### Step 3 — Testes (Vitest)

1. Siga o padrão dos testes existentes em `__tests__/`.
2. Feature: caminho feliz + ao menos um caso de borda. Fix: teste de regressão.
3. Rode só os testes afetados (`pnpm exec vitest run <arquivos>`).

## 6. Stack adotada

- Linguagem: TypeScript 7.0.2 (strict)
- Plugin: `@opencode/plugin` 2.4.2 (OpenCode V2)
- Servidor de health: `node:http` no Node 22
- Logging: Pino 10.4.0
- Testes: Vitest 5.1.2
- Execução em dev: tsx 4.23.15
- Gerenciador: pnpm 11.4.0
- Build e execução: scripts do `package.json`; Docker (`Dockerfile` + `docker-compose.yml`)

## 7. Padrão de testes

- Escreva testes em `__tests__/`, espelhando a pasta do código (`__tests__/server/...`).
- Foque em comportamento e regra de negócio, não em detalhes de implementação.
- O `ctx` do OpenCode, as credenciais e as respostas dos provedores são sempre simulados; nenhum teste
  usa rede externa, OpenCode real ou credencial real.
- Comandos permitidos:
  - `pnpm exec vitest run <arquivos de teste>`
  - `pnpm exec vitest related --run <arquivos de src>`

## 8. Ambiente local, Docker e git worktree

- Copie `.env.example` para `.env` e preencha. Não há segredos no `.env` hoje.
- O projeto não usa serviços compartilhados do host nem redes Docker externas.
- Porta: `4014` (reservada em `/home/used_ports`), publicada pelo Compose a partir de `PORT`.
- Desenvolvimento: `pnpm dev` ou `docker compose --profile dev up app-dev --watch`. Produção:
  `docker compose up -d app` (o deploy é feito pelo Opex).
- Para testar o plugin num OpenCode local, aponte `plugins` do `opencode.jsonc` para o caminho
  absoluto do checkout.
- Ao criar um `git worktree`: copie o `.env` do repositório principal; **nunca** crie symlink do
  `node_modules` (rode `pnpm install` no worktree).

## 9. Checklist mínimo antes de encerrar

1. Li o contexto certo em `aicontext/`.
2. Mantive tipos, validação em runtime e logging quando aplicável.
3. Nenhum segredo de credencial foi lido, persistido ou registrado em log.
4. Segui o fluxo obrigatório (implementar → documentar → testar).
5. Escrevi testes cobrindo a mudança (ou justifiquei por que não) e rodei só os afetados; a suíte
   completa e o build só se o usuário pediu.
6. Usei só APIs existentes em `@opencode/plugin`, conferidas nos tipos instalados.
