---
name: xadrez-taticas
description: Tarefa do Xadrez: reconhecer mais táticas com nome nas explicações (cravada, ataque descoberto, sobrecarga, mate do corredor, além de garfo e ataque duplo) e gerar a estatística "você mais perde para…". Use ao mexer em tacticOf/explainMove ou em táticas.
---

# Mais táticas com nome

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## O que já existe
`core.js`: `tacticOf(fen, uci, victim)` reconhece garfo de cavalo, ataque duplo, ataque duplo
com xeque e peça sem defesa, e `explainMove` usa isso. `playLine` e `balance` medem o material
perdido numa linha.

## Como fazer
1. Novas táticas em `tacticOf` (ou em `taticas.js`, importado pelo `core.js`), cada uma uma
   função pura `(fenAntes, lance, linha) → bool`:
   - **cravada**: a peça atacada não pode sair sem expor uma peça mais valiosa ou o rei, na
     mesma linha, coluna ou diagonal de uma peça de longo alcance;
   - **ataque descoberto**: o lance tira uma peça da frente e libera o ataque de outra (com
     xeque descoberto como caso especial);
   - **sobrecarga**: uma peça defende duas coisas, e a linha do motor explora isso;
   - **mate do corredor**: mate na última fileira com o rei preso pelos próprios peões;
   - **remoção do defensor** (opcional).
2. A explicação usa o nome: "Depois de …Bb4, o seu cavalo fica cravado".
3. **Migração nova**: coluna `lances.tatica` (texto). O analisador grava a tática do lance do
   adversário que explorou o erro (e a que o usuário perdeu).
4. **Suba `REGRAS_VERSAO`**: as análises antigas ganham a tática sem rodar o motor.
5. Estatística (tela e `/api/estatisticas`): "Você mais perde para: garfos (12), cravadas (7)…".

## Testes (`tests/taticas.test.js`)
- Uma posição FEN de cada tática dá `true`, e posições parecidas sem a tática dão `false`
  (falso positivo é pior do que não reconhecer).
- As explicações antigas (garfo, peça sem defesa) continuam iguais.
