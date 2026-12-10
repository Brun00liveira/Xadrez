---
name: xadrez-momentos-chave
description: Tarefa do Xadrez: botão "Revisar" que pula direto para os 3 a 5 lances que decidiram a partida, com a explicação de cada um. Use ao começar ou continuar a revisão por momentos-chave na tela de análise.
---

# Revisão por momentos-chave (⭐ prioridade 2)

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## Objetivo
Depois da análise, um botão **"Revisar"** passa só pelos lances que decidiram a partida (de 3 a
5), em ordem, com a explicação de cada um. É bem mais rápido do que ir lance por lance.

## O que já existe
- Em cada lance, depois de `analyzeGame`: `m.cls`, `m.loss` (pontos de % de vitória perdidos),
  `m.wBefore` e `m.bestSan`. `winPct(P.eval)` dá a % de vitória de cada posição.
- `explainMove(game, i, pt)` devolve `{ text, threat }`. `renderComment` em `app.js` mostra isso
  no cartão do topo, e as setas (verde = melhor lance, vermelha = ameaça) já existem.

## Como fazer
1. **`core.js`: `momentosChave(game, { max = 5, min = 3 })`** (função pura, testável). Para cada
   lance, calcule a mudança de % de vitória da partida, `|win(depois) - win(antes)|`, e escolha:
   - os lances com classe `capivarada`, `erro`, `perdida`, `brilhante` ou `otima`;
   - mais os maiores saltos, até completar o mínimo;
   - corte nos `max` maiores e devolva em ordem cronológica: `[{ ply, tipo, delta, motivo }]`.

   Ignore lances "forçado". Se a partida não tiver salto nenhum (por exemplo, empate morno),
   devolva lista vazia e esconda o botão.
2. **Tela** (`app.js`): botão "Revisar momentos-chave (N)" no cartão de resumo.
   - No modo revisão, uma barra mostra "Momento 2 de 4" e os botões "Anterior", "Próximo" e
     "Sair". As setas do teclado andam entre os momentos.
   - Em cada momento, o tabuleiro fica na posição **antes** do lance, com a seta do lance jogado
     e a do melhor. O comentário diz quem jogou, o que mudou ("de +1,2 para -3,4") e a
     explicação.
   - Momentos do usuário e do adversário aparecem com cores diferentes.
3. No gráfico da partida, marque os momentos-chave com pontos (clicar vai para o momento).

## Segurança
Tudo é calculado na página. O texto vem de `explainMove` (SAN gerado pelo chess.js); continue
passando por `esc()` o que vier do PGN.

## Testes (`tests/core.test.js`)
- No mate do pastor, o `Nf6??` está entre os momentos.
- Os momentos saem em ordem cronológica e nunca passam de `max`.
- Uma partida sem saltos devolve `[]`, e um lance "forçado" nunca entra.
