# Workers de análise em processos (ou máquinas) separados

## Qual o problema

Hoje o servidor HTTP, o coletor e os workers do Stockfish rodam no mesmo processo. Com muitos
usuários:

- o motor disputa o processador com quem está navegando no site;
- não dá para pôr mais máquinas só para analisar;
- se um worker travar o processo, o site cai junto.

## Qual a solução

- Separar em dois programas:
  - `servidor.js`, com HTTP e coletor, que só **põe** na fila;
  - `analisador.js`, que **consome** a fila e pode rodar em quantas máquinas for preciso.
- A fila sai da tabela `fila` e vai para o **Redis** (lista com prioridade, ou BullMQ),
  ou fica no Postgres com `SKIP LOCKED`. É preciso decidir entre os dois.
- Cada worker manda um sinal de vida ("heartbeat"). Um job "rodando" sem sinal há mais de
  N minutos volta para a fila.
- Limite justo por usuário: ninguém ocupa todos os workers com 500 partidas de histórico.
  As partidas recém-terminadas de qualquer usuário passam na frente.

## Quando fazer

Depois do Postgres ([migrar-para-postgres.md](migrar-para-postgres.md)), quando uma máquina
não der conta da fila. Hoje, uma máquina de 8 núcleos analisa da ordem de 20 mil partidas
por dia no nível normal (estimativa, não medida).

## Quais arquivos serão alterados

`servidor/servidor.js`, `servidor/analisador.js` (vira um programa próprio), `servidor/db.js`
(ou um módulo `fila.js`), scripts de inicialização.

## Como testar

- Dois processos analisadores em paralelo nunca pegam a mesma partida (teste com fila real).
- Matar um analisador no meio de uma partida: ela volta para a fila depois do tempo de
  heartbeat.
- Um usuário com 300 partidas na fila não atrasa a partida recém-terminada de outro.
