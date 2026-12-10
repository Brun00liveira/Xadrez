---
name: xadrez-tabuleiro-interativo
description: Tarefa do Xadrez: tabuleiro interativo, com arrastar e clicar para mover, sons de lance, testar variantes com o motor avaliando na hora ("e se eu tivesse jogado Cf3?") e jogar contra o Stockfish a partir de qualquer posição, com nível ajustável. Use ao mexer em arrastar peças, sons, variantes ou "jogar a partir daqui".
---

# Tabuleiro interativo: arrastar, sons, variantes e jogar contra o Stockfish

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar cada fase, atualize
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.
Faça por fases e entregue cada uma funcionando.

## O que já existe
- `app.js`: tabuleiro com peças animadas (`syncPieces`, `.piece` com `transform`), setas em SVG
  (`#arrows`, viewBox 0 0 8 8), virar tabuleiro, navegação por lance e motor compartilhado
  (`analyzeGame`, `jobs.claim()`/`jobs.alive()`; só uma análise por vez).
- `core.js` exporta `Chess` (chess.js), `fmtSan` e `pvToSan`.

## Fase 1: mover peças (base para tudo, inclusive os puzzles)
- Um módulo `tabuleiro.js`, reaproveitável pela análise e pelos puzzles:
  - Pointer Events (mouse e toque): arrastar **e** clicar origem + destino;
  - destaque dos lances legais (pontinhos) e da casa de origem; lance ilegal volta a peça;
  - janela de promoção (D, T, B, C);
  - funciona com o tabuleiro virado.
- **Sons** sem arquivos externos: gerados com WebAudio (lance, captura, xeque, fim de partida),
  com um botão de som ligado/desligado salvo no `localStorage`. A CSP atual permite.

## Fase 2: testar variantes
- Na análise, mover uma peça fora da partida cria uma **variante** a partir daquele lance.
  - Lista de lances com a variante recuada, entre parênteses.
  - Botão "Voltar à partida".
- O motor avalia cada posição da variante na hora (nível rápido), mostra a barra de avaliação e
  as 3 linhas, e classifica o lance da variante com as mesmas regras (`classify`).
- Usar o motor na variante interrompe só a análise em segundo plano das estatísticas, nunca a
  análise principal pela metade. Respeite o sistema de `jobs`.

## Fase 3: jogar contra o Stockfish a partir daqui
- Botão "Jogar daqui" em qualquer posição: você escolhe a cor e o nível.
- Nível: `setoption name UCI_LimitStrength value true` + `UCI_Elo` (de 1320 a 3190) ou
  `Skill Level` (0 a 20). Pense pouco (`go movetime 300`) nos níveis baixos. Use um motor
  **separado** do da análise (`createEngine` com outro worker), para não brigar com o `jobs`.
- Fim de jogo: mate, afogamento, repetição. Depois, um botão "Analisar esta partida" (vira PGN).

## Segurança e cuidados
- Tudo roda na página; não há rota nova no servidor.
- Toque no celular: `touch-action: none` só no tabuleiro, para a página continuar rolando.
- Acessibilidade: as casas e as peças têm `aria-label`.

## Testes
- Funções puras em `core.js` ou `tabuleiro.js` sem DOM (lances legais de uma casa, promoção,
  montar uma variante) com `node --test`.
- Uma variante não altera a partida original (`game.moves` continua igual).
