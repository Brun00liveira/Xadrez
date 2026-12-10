---
name: xadrez-lichess
description: Tarefa do Xadrez: suporte ao Lichess além do Chess.com: importar partidas na página, acompanhar contas do Lichess no servidor (coletor, fila, avisos) e estatísticas juntando as duas plataformas. Use ao mexer em Lichess ou em mais de uma plataforma.
---

# Suporte ao Lichess

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## O que já existe e ajuda
- As tabelas `contas` e `partidas` já têm a coluna `plataforma` (hoje sempre `chesscom`) e
  UNIQUE(plataforma, apelido).
- O coletor (`servidor/coletor.js`) já faz pedidos um por vez, com ETag e frequência adaptativa.
- `parseGame` lê PGN de qualquer lugar (o `[%clk]` do Lichess tem o mesmo formato).

## Como fazer
1. **API do Lichess** (pública para partidas): `GET https://lichess.org/api/games/user/<user>?since=<ms>&max=<n>&clocks=true&opening=true&pgnInJson=true`
   com `Accept: application/x-ndjson`. A resposta vem em NDJSON (uma partida por linha), em
   streaming. As regras deles: **um pedido por vez**, e em 429 espere 1 minuto inteiro. Use o
   User-Agent genérico `xadrez-analisador/1.0`, sem dado pessoal.
2. **Coletor**: separe a lógica por plataforma (`coletor-chesscom.js` e `coletor-lichess.js`,
   com a mesma interface). No Lichess, use `since` = fim da última partida conhecida, em vez de
   arquivos mensais.
3. **Mapeamento**: id da partida → `url` (`https://lichess.org/<id>`), ritmo (`speed`:
   bullet, blitz, rapid, classical), resultado (`winner`/`status`) para as mesmas letras V/E/D.
   Apelido do Lichess: `^[a-zA-Z0-9_-]{2,30}$`.
4. **Tela**: na janela da conta, escolher a plataforma ao adicionar (Chess.com | Lichess), com um
   ícone ao lado de cada conta. Na aba de importar, um seletor de plataforma. Para buscar no
   navegador, adicione `https://lichess.org` ao `connect-src` da CSP **apenas** se for preciso
   (melhor: buscar pelo servidor, que já tem cache).
5. As estatísticas juntam as plataformas ou filtram por uma (filtro na tela).
6. A conta principal (`usuario_contas.principal`) pode ser de qualquer plataforma.

## Segurança
- Valide o apelido por plataforma. As rotas recebem `plataforma` só de uma lista fixa
  (`chesscom`, `lichess`), nunca texto livre em URL.
- Teste de isolamento: o usuário A não vê a conta do Lichess do B.

## Testes (com `fetch` falso devolvendo NDJSON)
- Importa, não duplica e respeita o `since`.
- Um 429 pausa o coletor do Lichess sem travar o do Chess.com.
- O mapeamento de resultado e ritmo está certo para vitória, derrota, empate e abandono.
