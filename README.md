# Xadrez

Analisador de partidas de xadrez que roda inteiro no navegador. Cole um PGN ou busque suas
partidas no Chess.com e o Stockfish avalia cada lance: brilhante, ótima, melhor, excelente,
boa, imprecisão, erro, chance perdida ou capivarada.

## O que tem

- **Análise de partida**: tabuleiro animado, barra de avaliação, seta com o melhor lance,
  explicação de cada lance (peça sem defesa, garfo, mate permitido, chance perdida),
  as 3 melhores linhas do motor, precisão de cada jogador e gráfico da partida.
- **Importar do Chess.com**: digite o usuário e escolha a partida (API pública, sem login).
- **Minhas estatísticas**: analisa suas últimas partidas e mostra onde você mais erra:
  por fase do jogo, por peça, por tempo no relógio e por situação (ganhando, equilibrado,
  perdendo). Também mostra aberturas, rating e seus piores lances.
- Aceita notação em português (C, B, T, D, R) e em inglês (N, B, R, Q, K).
- As análises ficam salvas no navegador, então reabrir uma partida é instantâneo.

## Como rodar

A página precisa ser servida por HTTP (o motor roda num Web Worker). Qualquer servidor
estático serve. Com o PHP:

```
php -S localhost:8765
```

Depois abra http://localhost:8765/.

## Análise automática (cron)

O worker busca suas partidas novas no Chess.com, analisa com o Stockfish e salva em JSON.
Quando você abre a página, a partida já está pronta, e um aviso aparece quando uma nova
partida termina de ser analisada.

1. Copie `worker/config.exemplo.json` para `worker/config.json` e coloque seu usuário.
2. Teste uma vez: `node worker/analisar.js --max 1`
3. Agende para rodar a cada minuto (Windows): `worker\agendar.cmd`. Para parar: `worker\desagendar.cmd`.

Em `config.json`: `nivel` é a força do motor (`rapida`, `normal`, `forte`, `maxima`) e
`diasParaTras` diz até quantos dias atrás procurar partidas. Se uma execução ainda estiver
rodando, a seguinte sai na hora (arquivo `data/.lock`). O que cada execução fez fica em
`data/worker.log`.

Arquivos gerados (fora do git): `data/index.json` (lista das partidas analisadas) e
`data/partidas/<hash>.json` (análise completa de cada uma).

## Arquivos

| Arquivo | O que faz |
|---|---|
| `index.html`, `style.css` | Página e visual |
| `core.js` | Motor, leitura de PGN, classificação dos lances, cache e API do Chess.com |
| `app.js` | Tela de análise |
| `stats.js` | Tela de estatísticas |
| `engine/` | Stockfish 19 Lite (WebAssembly), com e sem várias threads |
| `sw.js`, `coi.js` | Liberam várias threads para o motor (cross-origin isolation) |
| `worker/` | Análise automática: `analisar.js`, configuração e scripts do agendador |
| `lib/chess.js` | Regras do xadrez (chess.js) |
| `pieces/` | Peças "cburnett" |

## Créditos

- [Stockfish 19](https://stockfishchess.org/) via [stockfish.js](https://github.com/nmrugg/stockfish.js), licença GPL v3.
- [chess.js](https://github.com/jhlywa/chess.js), licença BSD-2.
- Peças "cburnett" de Colin M.L. Burnett, licença GPL v2+.
