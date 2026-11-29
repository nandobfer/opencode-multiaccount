# Use Para Atualizar Containers e Deploy

## Estado

**Implementado**: Dockerfile multi-stage e Compose com o serviço `app` (produção) e `app-dev` (perfil
`dev`). O container roda só o servidor de health (`GET /api/health`). O plugin não roda em container:
ele é carregado pelo OpenCode.

## Dockerfile

- Estágios: `base` → `deps` → `dev` → `builder` → `prod-deps` → `runner`.
- Imagem base `node:22-alpine`; pnpm via corepack (`packageManager` do `package.json`), instalação com
  `--frozen-lockfile --ignore-scripts`.
- O `builder` compila `src/server` com `pnpm exec tsc -p tsconfig.build.json` para `dist/` (sem script
  `build` no `package.json`; ver `AGENTS.md`). O `runner` leva só
  `dist/`, as dependências de produção e o `package.json` (lido para nome e versão do health).
- Executa como `node`, sem privilégios.
- `.env*`, `.git`, `node_modules`, `dist` e `worktrees` ficam fora do contexto (`.dockerignore`).
- Segredos nunca entram em build args.

## Compose

- Projeto `opencode-multiaccount-${PORT}`, sem `container_name` fixo.
- Serviços: `app` e `app-dev` (perfil `dev`, com `develop.watch`). Não adicione serviços sem
  necessidade concreta.
- Porta publicada: `${PORT}:${PORT}` (padrão `4014`, registrada em `/home/used_ports` como
  `4014 -> opencode-multiaccount`).
- Sem redes externas: o projeto não usa serviços compartilhados. Se um dia usar, declare só a rede do
  serviço consumido, com `external: true`.
- `app` usa `restart: unless-stopped`, `init: true`, `read_only` com `/tmp` em tmpfs,
  `no-new-privileges` e limite de 0,5 CPU / 256 MB.
- O `healthcheck` chama `/api/health` com `node -e fetch` e não depende de serviço externo.

## Ambiente

- `.env.example` é o contrato versionado; `.env` é local, com permissão 600, e está no `.gitignore`.
- Não há banco, usuário nem bucket do projeto nos serviços compartilhados.

## Comandos

```sh
docker compose config --quiet
docker compose --profile dev up app-dev --watch
docker compose up -d --build app
```

Build, `up` e deploy só com pedido explícito. O deploy é feito pelo Opex.

## Validação

1. `docker compose config --quiet`.
2. Subir o serviço (quando autorizado) e conferir que o health check fica `healthy`.
3. `curl -fsS http://localhost:${PORT}/api/health` responde
   `{"status":"ok","name":"opencode-multiaccount","version":"<versão>"}`.
4. Confirmar que nenhum segredo aparece no contexto nem nas camadas da imagem.
