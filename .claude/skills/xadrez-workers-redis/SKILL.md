---
name: xadrez-workers-redis
description: Tarefa do Xadrez: separar os workers do Stockfish do servidor HTTP (processos ou máquinas diferentes), com fila em Redis ou Postgres SKIP LOCKED, heartbeat e divisão justa entre usuários. Use ao mexer em escalar a análise, fila distribuída ou Redis. Só quando uma máquina não der conta.
---

# Workers de análise em processos ou máquinas separados

Antes de começar, carregue a skill `xadrez-projeto`. A especificação completa está em
`docs/tasks/fila-redis-workers-separados.md`. Ao terminar, marque como feito no backlog.
**Quando fazer**: depois do Postgres, e só quando a fila não der conta numa máquina (meça a fila
em `/api/estado` antes). Confirme com o usuário antes de começar.

## Resumo
- `servidor.js` (HTTP + coletor) só põe na fila. `servidor/analisador.js` vira um programa
  próprio (`node servidor/analisador.js`) e pode rodar em várias máquinas.
- Fila: Redis (BullMQ ou lista com prioridade) **ou** Postgres com `SKIP LOCKED`. Decida com o
  usuário; o Postgres evita um serviço a mais.
- Heartbeat por job. Um job "rodando" sem sinal há mais de N minutos volta para a fila.
- Divisão justa: as partidas recém-terminadas de qualquer usuário passam na frente, e ninguém
  ocupa todos os workers com o histórico.
- O cache de posições continua compartilhado (no banco).

## Testes
Dois analisadores nunca pegam a mesma partida. Matar um no meio devolve a partida depois do
heartbeat. Um usuário com 300 partidas na fila não atrasa a partida nova de outro.
