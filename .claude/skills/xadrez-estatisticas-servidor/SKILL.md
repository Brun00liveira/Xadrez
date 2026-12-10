---
name: xadrez-estatisticas-servidor
description: Tarefa do Xadrez: a tela "Minhas estatísticas" passa a usar os números agregados pelo servidor (SQL sobre a tabela lances) em vez de analisar no navegador, e pede ao servidor as partidas que faltam. Use ao mexer em stats.js com o servidor ou em /api/estatisticas.
---

# Estatísticas calculadas pelo servidor

Antes de começar, carregue a skill `xadrez-projeto`. A especificação completa está em
`docs/tasks/estatisticas-pelo-servidor.md`. Ao terminar, marque como feito no backlog. O usuário
testa a tela: rode só `node --test` e diga o que conferir.

## Resumo
- Logado, `stats.js` chama `/api/estatisticas/<apelido>?ritmo=&limite=` e desenha na hora.
  Esse endpoint devolve tudo o que o `compute()` monta hoje: fases, peças, relógio, situação,
  categorias, aberturas, rating, piores lances e insights.
- As partidas que faltam (o usuário pediu 100 e o servidor tem 66) entram na fila com
  **prioridade 0**, e a tela mostra "N partidas ainda na fila". O coletor pode buscar mais meses
  para isso, respeitando o limite por usuário.
- Sem login, continua o caminho atual (análise no navegador).
- A conta principal já abre as estatísticas sozinha (`carregarEstatisticas` em `stats.js`).
  Essa skill troca a fonte desses dados.

## Cuidados
- Para não haver duas regras, a agregação que não couber em SQL vai para uma função do `core.js`
  usada pelos dois lados.
- O teste compara o resultado da API com o `compute()` atual para o mesmo conjunto de partidas
  (tem que bater).
- Isolamento: o usuário A não vê as estatísticas do B (403).
