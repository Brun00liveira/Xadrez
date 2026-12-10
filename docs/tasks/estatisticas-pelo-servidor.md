# Estatísticas calculadas pelo servidor

## Qual o problema

A tela "Minhas estatísticas" (`stats.js`) baixa os arquivos do Chess.com e analisa no
navegador as partidas que ainda não estão no servidor, no nível "lote". Para 100 partidas,
isso leva minutos e ocupa o processador de quem está usando a página. O servidor já tem a
tabela `lances`, com classe, fase, peça e relógio de cada lance, e responde
`/api/estatisticas/<apelido>`, mas a tela não usa nada disso.

## Qual a solução

- Com login e com a conta ligada, a tela pede ao servidor as estatísticas já agregadas
  (em SQL) e mostra na hora.
- Se o usuário pedir mais partidas do que o servidor tem, a API põe as que faltam na fila com
  prioridade baixa (0), e a tela mostra "N partidas ainda na fila do servidor".
- Sem login, a tela continua como hoje (análise no navegador).

## Como vai ficar

- `/api/estatisticas/<apelido>?ritmo=rapid&limite=100` devolve tudo o que `compute()` monta
  hoje: fases, peças, relógio, situação, categorias, aberturas, rating e piores lances.
- A lógica de agregação sai do `stats.js` e vai para SQL. O que não couber em SQL vai para
  uma função do `core.js` compartilhada pelos dois lados.

## Quais arquivos serão alterados

`servidor/db.js`, `servidor/http.js`, `stats.js`, `core.js`, `tests/servidor.test.js`.

## Como testar

- Para o mesmo conjunto de partidas, o resultado da API é igual ao do `compute()` atual
  (teste comparando os dois).
- Partidas que faltam entram na fila com prioridade 0, sem passar na frente das recentes.
