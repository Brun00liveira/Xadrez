---
name: xadrez-puzzles
description: Tarefa do Xadrez: puzzles feitos com os erros do próprio usuário (capivarada, erro, chance perdida), com revisão espaçada. Use ao começar ou continuar a funcionalidade de puzzles/treino/exercícios, a tela "Treino" ou a tabela de puzzles.
---

# Puzzles dos seus erros (⭐ prioridade 1)

Antes de começar, carregue a skill `xadrez-projeto`: ela tem as regras de segurança, de testes e de
ambiente, que valem aqui. Ao terminar, marque como feito em `docs/tasks/backlog.md`. O usuário
testa a tela: rode só `node --test` e diga a ele o que conferir.

## Objetivo
Transformar cada erro grave do usuário num exercício: "ache o melhor lance". O que ele errar
volta depois (revisão espaçada). Esse é o treino que mais faz o rating subir.

## O que já existe (não refazer)
- `lances` (banco): `partida_id, ply, cor, san, peca, fase, classe, perda, precisao, relogio`.
- `analises.dados` = `{ p: [[ev, best, [[ev, pv, depth], ...]], ...] }`, uma entrada por posição.
  `parseGame(pgn).positions[ply].fen` dá a posição **antes** do lance `ply`; `best` é o lance UCI.
- `applyAnalysis(game, dados)` reclassifica; `explainMove(game, ply, pt)` explica o erro.
- O usuário vê só as contas dele: `usuario_contas`. Uma partida dele = `partidaDoUsuario()`.

## Como fazer
1. **Gerar** (servidor, `servidor/puzzles.js`): para cada lance do usuário com classe `erro`,
   `capivarada` ou `perdida`, a posição antes do lance vira um puzzle se:
   - houver `best`;
   - a solução for clara: a diferença de % de vitória entre a 1ª e a 2ª linha for ≥ 10
     (sem isso, o exercício tem duas respostas boas e frustra).
   Gere depois de `salvarAnalise` (gancho em `analisador.js`) e rode uma vez para as análises
   antigas. Guarde `PUZZLES_VERSAO`, para regerar se a regra mudar.
2. **Migração nova** em `MIGRACOES`:
   - `puzzles (id, usuario_id, partida_id, ply, fen, solucao_uci, linha, classe, tema, criado_em)`,
     com UNIQUE(usuario_id, partida_id, ply);
   - `revisoes (puzzle_id, usuario_id, caixa 1..5, proxima_em, acertos, erros, ultima_em)`.
3. **Revisão espaçada (Leitner)**: acertou, sobe uma caixa; errou, volta para a 1. Intervalos:
   1, 3, 7, 14 e 30 dias. Os puzzles novos entram como "vencidos hoje".
4. **API** (com token, filtrada pelo usuário):
   - `GET /api/puzzles/proximo`: devolve o próximo vencido, **sem a solução**;
   - `POST /api/puzzles/<id>/resposta {uci}`: o servidor confere a resposta e devolve
     certo/errado, a solução, a linha e a explicação. Aceite também um lance cuja avaliação
     nas linhas salvas fique a até 2 pontos de % de vitória da melhor;
   - `GET /api/puzzles/resumo`: quantos para hoje, sequência de acertos, taxa por tema.
5. **Tela "Treino"** (nova aba no topo, `treino.js`): tabuleiro com clique para mover, só lances
   legais, com escolha de promoção. Se a skill `xadrez-tabuleiro-interativo` já tiver feito o
   arrastar, reaproveite. Ao responder: verde ou vermelho, a seta da solução e a explicação.
   Botões "Ver na partida" (abre a análise no lance) e "Próximo".
6. Contador "N puzzles para hoje" no botão da aba.

## Segurança
- Toda rota com token, e o puzzle tem que ser do usuário (senão 404). Teste com dois usuários.
- Valide o `uci` (`^[a-h][1-8][a-h][1-8][qrbn]?$`) e se ele é legal na posição, com chess.js.
- Limite de respostas por minuto, para ninguém usar a rota para descobrir soluções no chute.

## Testes (`tests/puzzles.test.js`)
- Gera só de erros do usuário, nunca dos lances do adversário, e só com solução clara.
- Acertar sobe de caixa e muda `proxima_em`; errar volta para a caixa 1.
- O usuário B não vê nem responde puzzle do A. Um `uci` inválido ou ilegal dá 400.
- A regeração não duplica (UNIQUE).
