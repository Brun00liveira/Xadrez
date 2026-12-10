---
name: xadrez-postgres
description: Tarefa do Xadrez: migrar o banco de SQLite (node:sqlite) para Postgres mantendo as mesmas funções de servidor/db.js, com migrações, script de cópia e testes rodando nos dois bancos. Use ao mexer em Postgres, driver pg ou troca de banco. Só faz sentido quando for hospedar.
---

# Migrar do SQLite para o Postgres

Antes de começar, carregue a skill `xadrez-projeto`. A especificação completa está em
`docs/tasks/migrar-para-postgres.md`. Ao terminar, marque como feito no backlog.
**Quando fazer**: junto com a hospedagem (`xadrez-hospedagem`) ou quando os workers forem para
outra máquina. Antes disso, o SQLite dá conta. Confirme com o usuário antes de começar.

## Resumo
- Mesma interface: as funções de `servidor/db.js` mantêm o nome e os parâmetros; só a
  implementação muda (`servidor/db/sqlite.js` e `servidor/db/postgres.js`). As funções viram
  `async` nos dois (atualize quem chama).
- Driver `pg` (primeira dependência npm: fixe a versão, revise e rode `npm audit`).
- As migrações numeradas continuam as mesmas, adaptadas (`SERIAL`/`IDENTITY`, `now()`,
  índices parciais funcionam igual).
- A fila usa `SELECT … FOR UPDATE SKIP LOCKED`.
- Script de cópia SQLite → Postgres, conferindo a contagem de linhas por tabela.
- A conexão vem de variável de ambiente (`DATABASE_URL`), nunca do git.

## Testes
A suíte inteira roda com `BANCO=sqlite` e `BANCO=postgres`. A cópia de um banco real preserva
uma análise aberta antes e depois.
