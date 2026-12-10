---
name: xadrez-teoria-aberturas
description: Tarefa do Xadrez: marcar lances de teoria/de livro (📖), dar o nome da abertura e mostrar em que lance o usuário saiu da teoria. Use ao mexer em aberturas, ECO, lances de livro ou "saiu da teoria".
---

# Lances de teoria (📖) e saída da teoria

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## Objetivo
- Na análise, os lances de abertura conhecidos aparecem como **📖 Teoria**, em vez de
  "melhor" ou "boa".
- O cartão mostra o nome da abertura e "Você saiu da teoria no lance 7 (…Cf6). O mais jogado
  era …Bc5".
- Nas estatísticas, por abertura: em que lance você costuma sair da teoria e como vai depois.

## Fonte dos dados (decidir no começo)
- **Recomendado: base local** `lichess-org/chess-openings` (TSV, domínio público/CC0, cerca de
  3.500 aberturas com ECO, nome e lances). Gere um arquivo compacto
  `lib/aberturas.json` (posição EPD → {eco, nome}) com um script em `servidor/`. Funciona offline,
  sem depender de API e sem mudar a CSP.
- Opcional: o "opening explorer" do Lichess (lances mais jogados). **Confira antes se a API
  exige login hoje.** Se usar, faça pelo servidor (com cache), não pelo navegador: assim a CSP
  continua fechada.

## Como fazer
1. `core.js`: `marcarTeoria(game, aberturas)`. Percorre do começo enquanto a posição
   (`fenKey`) estiver na base; esses lances ganham `m.teoria = true` e a partida ganha
   `game.abertura = { eco, nome, ultimoPly }`.
2. Categoria nova `teoria` em `CATS` (📖, cor neutra). Quando houver mudança de regra de
   classificação: **suba `REGRAS_VERSAO`**, e o servidor reclassifica tudo sozinho.
   Decida (e escreva no código) se os lances de teoria entram na precisão. Sugestão: entram com
   o valor real, só mudam o rótulo.
3. Tela: selo 📖 na lista de lances, nome da abertura no topo, aviso de "saiu da teoria".
4. Estatísticas: a tabela de aberturas usa o nome da base (mais confiável que o slug do
   ECOUrl de hoje) e ganha a coluna "sai da teoria no lance (média)".

## Testes
- Uma partida da Ruy Lopez marca os primeiros lances como teoria e para no primeiro lance fora
  da base.
- Uma posição inicial diferente (`[FEN]` no PGN) não quebra: nada é teoria.
- `REGRAS_VERSAO` subiu e o teste de reclassificação continua passando.
