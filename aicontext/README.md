# Documentação de Contexto para IA — opencode-multiaccount

Esta pasta concentra as regras de desenvolvimento, as decisões técnicas e o estado verificado do
opencode-multiaccount. O `README.md` da raiz é voltado a quem instala e opera o plugin; este diretório
orienta o desenvolvimento assistido por IA.

Plugin do OpenCode V2 que, quando a credencial ativa de um provedor recebe rate limit (429), a coloca
em cooldown e ativa a próxima credencial do mesmo provedor, usando o cofre do próprio OpenCode.

## Estado atual

A rotação de credenciais no 429 está **Implementada** (OM-1, `modules/rotacao.md`), com cooldown,
aviso, ferramenta e comando de status. Falta só a verificação manual no host de que a credencial
ativada no retry já vale na repetição. O servidor de health responde em `/api/health`.

## Estado da documentação

- **Implementado**: presente em um caminho ativo do código (cobertura de teste informada à parte).
- **Verificado**: observado diretamente no código, configuração ou artefato do repositório.
- **Planejado**: decisão tomada, ainda não implementada.
- **TBD**: depende de decisão ou pesquisa.

Documentação planejada não prova que o código existe.

## Ordem de leitura

1. Este `README.md`.
2. `use-sempre-que-desenvolver.md` em toda alteração de código.
3. `use-diretrizes-do-projeto.md` para arquitetura, dependências ou decisão técnica.
4. O guia específico da tarefa.
5. Os módulos afetados em `modules/`.

## Guias

| Arquivo | Quando usar |
| --- | --- |
| `use-sempre-que-desenvolver.md` | Toda alteração de código |
| `use-diretrizes-do-projeto.md` | Stack, arquitetura, configuração, decisões e lógica planejada |
| `use-para-atualizar-containers-e-deploy.md` | Dockerfile, Compose, `.env`, porta e deploy |

## Módulos (`modules/`)

| Arquivo | Módulo | Quando consultar |
| --- | --- | --- |
| `modules/base.md` | Base | Entrada do plugin, servidor de health, configuração e logs |
| `modules/rotacao.md` | Rotação de credenciais | Hooks de 429, cooldown, opções, storage, ferramenta e comando |

## Convenções

- `use-sempre-*`: regras de toda tarefa.
- `use-quando-*`: regras de um contexto de desenvolvimento.
- `use-para-*`: procedimento de uma tarefa específica.
- `modules/*`: estado e contrato de um módulo.

## Atualização

Atualize esta documentação no mesmo commit quando houver:

- Módulo novo (crie `modules/<modulo>.md` e registre-o na tabela acima).
- Mudança em hook, ferramenta, comando, opção do plugin ou rota HTTP.
- Nova variável de ambiente, dependência de runtime, serviço no Compose ou mudança de porta.
- Mudança no formato persistido em `ctx.storage`.
- Decisão arquitetural ou troca de biblioteca.

Detalhes internos sem efeito observável não são documentados. Fix que muda comportamento documentado
atualiza a descrição para o comportamento correto (descreva o funcionamento atual, não o bug).
