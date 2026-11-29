# Módulo: Rotação de credenciais

## Estado

**Implementado** (OM-1): rotação no 429, cooldown por credencial, aviso de esgotamento, ferramenta e
comando de status e troca manual. Coberto por testes em `__tests__/plugin/`.

**Implementado** (OPE-224 do Opex, versão 0.3.0): ordem e conjunto da rotação configuráveis por
clientes do servidor OpenCode (o Opex) pelo RPC `nandobfer.opencode-multiaccount`, guardados em
`ctx.storage`. Sem configuração, vale o comportamento anterior (todas, na ordem do cofre).

**Pendente de verificação manual no host**: confirmar que a credencial ativada dentro do hook `retry`
já vale na repetição da mesma requisição. A leitura do bundle do OpenCode 2.4.2 indica que sim:
`SessionRunner.runStep` remonta a requisição a cada volta do retry, e o
`@ex-machina/opencode-anthropic-auth` lê `connection.active` a cada `http.request`.

## Arquivos

- `src/plugin/setup.ts`: `setupMultiaccount(ctx)`. Valida as opções, registra os hooks, a ferramenta e
  o comando, e devolve o cleanup que faz `dispose` de tudo.
- `src/plugin/host.ts`: `createHost(ctx)`, o adaptador do `ctx` para o subconjunto que o plugin usa
  (`Host`). Não expõe `integration.connection.resolve` nem `credential.list`.
- `src/plugin/options.ts`: `parseOptions(ctx.options)`.
- `src/plugin/reset.ts`: `resetFromHeaders` e `computeCooldown`.
- `src/plugin/cooldowns.ts`: store de cooldowns sobre o `ctx.storage`.
- `src/plugin/credentials.ts`: credenciais elegíveis, a ativa, provedor → integração e `pickNext`.
- `src/plugin/rotation.ts`: `createRotation`, com o registro do 429, o tratamento do retry, a fila por
  integração e os avisos.
- `src/plugin/status.ts`: status por provedor e troca manual (`switchCredential`).
- `src/plugin/tools.ts`, `src/plugin/commands.ts`: ferramentas `multiaccount_*` e comando
  `/multiaccount`.
- `src/plugin/rotation-config.ts`: configuração da rotação (`rotation/<integrationID>`), a lista efetiva
  (`rotationList`) e as regras de ordem e seleção (`applyOrder`, `applySelection`).
- `src/plugin/rotation-state.ts`: leitura do estado e gravações da configuração, na fila da integração.
- `src/plugin/rpc.ts`: contrato do RPC (`Rpc.define`, exportado em `./rpc`); `rpc-handlers.ts` o registra.
- `src/plugin/lock.ts`: fila por integração, compartilhada pela rotação e pela troca manual.
- `src/plugin/messages.ts`: textos em pt-BR.

## Fluxo no 429

0. **`http.request`**, com provedor habilitado: anota a credencial ativa (`connection.active`, só id e
   rótulo) no momento do envio. A anotação fica no próprio `Request` (WeakMap) e na última requisição
   do fluxo `sessionID|providerID|kind` (TTL de 2 min). Assim, se outra sessão trocar a ativa antes
   da resposta, o cooldown ainda vai para a credencial que realmente recebeu o 429. A entrada do fluxo
   é apagada logo no início do hook, antes de qualquer chamada: se a captura falhar, a resposta não
   herda a credencial da requisição anterior.
1. **`http.response`**, com `status === 429` e provedor habilitado:
   - pega a credencial anotada no envio: primeiro pelo mesmo `Request`; se outro plugin trocou o
     objeto, pela última requisição do fluxo; só sem nenhuma das duas, pela ativa naquele momento;
   - consome a captura (remove do Request e do fluxo), para que ela não valha para outra resposta;
   - calcula o reset a partir dos headers;
   - guarda `{ credentialID, headerUntil }` em memória, com a chave `sessionID|providerID` e TTL de
     2 min.
   - O corpo da resposta nunca é lido.
2. **`retry`**, com `error.status === 429` e provedor habilitado, dentro da fila da integração:
   1. A credencial que falhou é a capturada no `http.response`; se não houver captura, é a ativa atual.
   2. Ela entra em cooldown (`computeCooldown`). Se já houver um cooldown vigente mais longo, ele é
      mantido.
   3. Se a ativa já mudou e a nova ativa está elegível, o plugin só define
      `decision = { retry: true, delay: 0 }`, sem trocar de novo.
   4. Caso contrário, monta a lista efetiva da rotação (`rotationList`), chama `pickNext`, `credential.activate` e define
      `decision = { retry: true, delay: 0 }`. Essa decisão sobrescreve inclusive uma base
      `{ retry: false }`, como a que o `x-should-retry: false` do plugin da Anthropic produz.
   5. Se não houver credencial elegível, a decisão do OpenCode fica intacta e a sessão recebe o aviso
      de esgotamento.
   6. Se o `activate` falhar, a decisão fica intacta e a sessão recebe o aviso de falha.
3. Status diferente de 429, provedor fora de `providers` ou integração sem credenciais salvas: nada
   muda.
4. Uma exceção inesperada no tratamento não derruba o retry: a decisão fica intacta e sai um aviso de
   erro genérico, sem a mensagem bruta.

## Regras

- **Provedor → integração:** `ctx.provider.get({ providerID }).data.integrationID`. Na falta desse
  vínculo, o id da integração é o do provedor.
- **Ordem de rotação:** a lista efetiva, circular, começando depois da ativa (D1 da OPE-224: ao sair do
  cooldown, uma conta mais acima **não** volta a ser a ativa; ela só volta quando chegar a vez). A lista
  efetiva é a ordem gravada pelo RPC; credenciais que a configuração não conhece (ex.: criadas no TUI)
  entram no fim, na ordem do cofre e **em uso**; ids que não existem mais são descartados. Sem
  configuração, é a ordem do cofre (`ctx.integration.get(...).data.connections`). A posição de partida
  vale mesmo que a ativa esteja fora da rotação. São puladas:
  - conexões `type: "env"`;
  - credenciais fora da rotação (`excluded`);
  - credenciais com `status` (por exemplo, `needs_auth`);
  - credenciais em cooldown;
  - a própria ativa.
- **Fim do cooldown:** o maior instante entre `now + error.retryAfterMs` e o reset dos headers,
  limitado a `now + maxCooldownMs`. Sem nenhuma fonte, vale `now + defaultCooldownMs`.
- **Headers lidos** (`resetFromHeaders`; vale o maior instante futuro):
  - `anthropic-ratelimit-unified-reset`, em epoch segundos. Sem ele, entram as janelas `-5h-reset` e
    `-7d-reset` cujo `-status` seja `rejected`. Sem status, entra a janela mais próxima.
  - `anthropic-ratelimit-{requests,tokens,input-tokens,output-tokens}-reset`, em RFC 3339, só quando
    o `-remaining` correspondente está ausente ou ≤ 0.
  - `x-ratelimit-reset`, em epoch segundos, epoch ms ou segundos relativos.
  - `retry-after` (segundos ou data HTTP) e `retry-after-ms`.
  - `x-ratelimit-reset-requests` e `x-ratelimit-reset-tokens`, em duração da OpenAI (`6m0s`, `1s`,
    `20ms`), só quando o `x-ratelimit-remaining-*` correspondente está ausente ou ≤ 0.
  - **OpenCode Go:** TBD. Valem os headers genéricos ou o padrão.
- **Expiração preguiçosa:** um registro com `until <= agora`, com valor inválido ou com chave que não
  decodifica (percent-encoding inválido) é removido na leitura, e a leitura continua. Não há timer.
- **Avisos:** saem por `ctx.session.synthetic({ resume: false })`, que aparece na conversa e também
  entra no contexto do modelo.
  - Só há aviso quando todas estão esgotadas, quando o `activate` falha ou quando ocorre um erro
    inesperado.
  - Cada aviso sai uma vez por episódio, por sessão e por integração. Só conta como enviado depois
    que o `synthetic` confirma; se o envio falhar, o retry seguinte tenta de novo.
  - O episódio reinicia depois de uma rotação bem-sucedida ou de uma troca manual.
  - Uma rotação bem-sucedida não gera mensagem.
  - `notify: false` desliga os avisos. A saída do comando continua sendo enviada.
- **Ativação global:** `ctx.credential.activate` muda a ativa da integração para todas as sessões.
  Essa troca foi aceita pelo dono.
- **Concorrência:** a fila por integração (`src/plugin/lock.ts`) vive no escopo do módulo e
  serializa as rotações das instâncias do plugin no mesmo processo. A troca manual
  (`switchCredential`) usa a mesma fila para ativar e limpar o cooldown: uma rotação em andamento
  termina antes, e a escolha manual não é desfeita depois. Entre processos não há trava; a comparação da ativa antes de
  trocar reduz a janela de corrida.
- **Logs:** o plugin não registra nada (o stdout do OpenCode atrapalharia o TUI). O canal do dono é o
  aviso na sessão e o status.
- **Segredos:** nada no plugin lê o valor da credencial. Storage, avisos, ferramentas e comando
  contêm só id, rótulo, método e instantes.

## Opções (`ctx.options`)

| Opção | Tipo | Padrão | Uso |
| --- | --- | --- | --- |
| `defaultCooldownMs` | inteiro > 0 | `300000` | Cooldown sem reset nem retry-after |
| `maxCooldownMs` | inteiro ≥ `defaultCooldownMs` | `604800000` (ou `defaultCooldownMs`, se maior) | Teto de qualquer cooldown |
| `providers` | `string[]` não vazio | todos | Provedores onde a rotação atua |
| `notify` | booleano | `true` | Liga ou desliga os avisos na sessão |

Uma chave desconhecida ou um valor inválido faz o `setup` lançar `OptionsError`, com mensagem em pt-BR.

## Storage (`ctx.storage`)

- Cooldown: chave `cooldown/<integrationID>/<credentialID>`, com os dois ids passados por
  `encodeURIComponent`; valor `{ until: number, source: "retry-after" | "reset-header" | "default", setAt: number }`.
- Rotação: chave `rotation/<integrationID>` (id com `encodeURIComponent`); valor
  `{ order: string[], excluded: string[], updatedAt: number }`. Guarda as **excluídas**, não as
  selecionadas, para que uma credencial nova entre já em uso. Valor inválido é ignorado (equivale a sem
  configuração).

## RPC `nandobfer.opencode-multiaccount`

Chamável por HTTP (`client.rpc.call({ rpcID, method, input })`) ou por outro plugin. Só ids e instantes;
rótulos e métodos o cliente lê pela API do OpenCode.

| Método | Entrada | Saída | Erros declarados |
| --- | --- | --- | --- |
| `state` | `{ integrationID?: string }` | `{ version, integrations: [{ integrationID, configured, order, excluded, activeID, cooldowns: [{ credentialID, until, source }] }] }` (sem id: as integrações com credenciais salvas) | `unknown_integration` |
| `setOrder` | `{ integrationID, order: string[] }` | estado da integração | `unknown_integration`, `unknown_credential` |
| `setSelected` | `{ integrationID, credentialID, selected }` | estado da integração | `unknown_integration`, `unknown_credential`, `active_credential`, `last_credential` |

- `setOrder`: os ids informados vão para o início, na ordem dada; os que faltarem seguem no fim, na
  ordem atual. As excluídas continuam excluídas.
- `setSelected false`: recusa a credencial ativa (`active_credential`: ative outra antes) e a última em
  uso (`last_credential`), então a integração nunca fica sem credencial em uso.
- As gravações rodam na fila da integração (a mesma da rotação), então gravações seguidas não se
  sobrescrevem.
- Evento `updated` (`{ integrationID }`): emitido ao gravar um cooldown, ao trocar a ativa (rotação ou
  troca manual) e a cada gravação do RPC. É só aviso: falha ao emitir não afeta nada. O Opex não o
  assina (lê o estado por rotina de 15 s).

## Ferramentas (namespace `multiaccount`)

| Nome efetivo | Entrada | Saída |
| --- | --- | --- |
| `multiaccount_status` | `{ provider?: string }` | Texto com as credenciais por provedor: rótulo, id, método, ativa, cooldown até quando e origem, e se pede atenção |
| `multiaccount_switch` | `{ provider: string, credential: string }` (id ou rótulo exato) | Ativa a credencial, limpa o cooldown dela e reinicia os avisos. Avisa se ela estava em cooldown ou pendente |

- Erro acionável em pt-BR nestes casos:
  - provedor inexistente;
  - credencial inexistente (a mensagem lista as disponíveis);
  - rótulo ambíguo (a mensagem lista os ids);
  - entrada inválida.
- Só trocam qual credencial salva está ativa. Nenhuma ferramenta cria, conecta, remove ou altera
  credencial; um teste de catálogo garante isso.

## Comando `/multiaccount`

- `/multiaccount` ou `/multiaccount status [provedor]`: mostra o status, na ordem da rotação, com
  "fora da rotação" nas excluídas.
- `/multiaccount usar <provedor> <id|rótulo>`: troca a credencial. O rótulo pode ter espaços.
- A resposta, de sucesso ou de erro, vai para a sessão como mensagem sintética (`resume: false`).

## Limitações

- Os hooks `retry`, `http.request` e `http.response` são experimentais no V2 (`@opencode/plugin` 2.4.2).
- O limite de tentativas do OpenCode (cerca de 10 retries por requisição) continua valendo.
- Qualquer 429 gira a credencial, inclusive um que não seja de cota (por exemplo, "fast mode credits"
  da Anthropic).

## Testes

- `__tests__/plugin/fake-context.ts`: `ctx` simulado. Nele, `connection.resolve` lança erro e o valor
  `SECRET` nunca pode aparecer em storage nem em mensagens.
- `rotation.test.ts` cobre:
  - rotação circular e as credenciais puladas;
  - headers × `retryAfterMs`, opções e sobrescrita de `retry: false`;
  - corrida entre sessões, ativa trocada por fora e ativa trocada entre o envio e a resposta de outra
    sessão;
  - aviso que falha no envio e é tentado de novo;
  - expiração;
  - esgotamento, com aviso único e episódios;
  - falha no `activate`, escopo, segredos e cleanup.
- `reset.test.ts`, `cooldowns.test.ts` e `options.test.ts`: as funções puras e o storage.
- `rotation-config.test.ts`: lista efetiva, `pickNext` com excluídas, regras de ordem e seleção, o RPC
  (estado sem segredo, gravações, erros declarados, concorrência, evento) e a rotação respeitando a ordem.
- `tools.test.ts` e `commands.test.ts`: catálogo, status, troca por id e rótulo, cooldown limpo,
  erros acionáveis, reinício dos avisos e troca manual durante uma rotação em andamento.
