# Migrar do SQLite para o Postgres

## Qual o problema

O SQLite aguenta bem um servidor numa máquina só, mas tem limites:

- só uma escrita por vez;
- não permite vários servidores ou workers em máquinas diferentes usando o mesmo banco;
- o `node:sqlite` ainda é experimental no Node 22.

Com muitos usuários, as tabelas `lances` e `posicoes` crescem rápido: cerca de 80 linhas
por partida em `lances`.

## Quando fazer

Quando o site for hospedado para outras pessoas ([hospedar-em-servidor.md](hospedar-em-servidor.md)),
ou quando os workers precisarem rodar em outra máquina.

## Qual a solução

- Uma camada fina de acesso ao banco: as funções de `servidor/db.js` continuam com os mesmos
  nomes, e só a implementação muda. O SQL de hoje foi escrito simples para isso:
  `INSERT ... ON CONFLICT`, sem funções específicas do SQLite além de `datetime('now')`.
- Driver `pg`, que vira a primeira dependência npm (fixar a versão e revisar).
- Migrações numeradas iguais às de hoje, e um script de cópia SQLite → Postgres.
- A fila passa a usar `SELECT ... FOR UPDATE SKIP LOCKED`, para vários workers pegarem
  trabalho sem conflito, ou passa para o Redis ([fila-redis-workers-separados.md](fila-redis-workers-separados.md)).
- Índices: `lances (partida_id)`, `partidas (brancas, fim)`, `partidas (pretas, fim)` e
  `posicoes (chave, motor)`.

## Quais arquivos serão alterados

`servidor/db.js` (ou `servidor/db/sqlite.js` + `servidor/db/postgres.js`), `servidor/servidor.js`,
`package.json`, testes rodando contra os dois bancos.

## Como testar

- A mesma suíte (`npm test`) passa com SQLite e com Postgres (variável `BANCO=postgres`).
- A cópia de um banco real confere a contagem de linhas de cada tabela e uma análise
  aberta antes e depois.
