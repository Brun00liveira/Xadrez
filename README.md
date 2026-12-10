# Xadrez

Analisador de partidas de xadrez. Cole um PGN ou busque suas partidas no Chess.com e o
Stockfish avalia cada lance: brilhante, ótima, melhor, excelente,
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
- **Análise automática**: o servidor percebe quando você termina uma partida no Chess.com
  e analisa sozinho; quando você abre a página, ela já está pronta.
- As análises ficam salvas (no navegador e no banco), então reabrir uma partida é instantâneo.

## Como rodar

Precisa do **Node 22.5 ou mais novo** (o banco é o SQLite que já vem no Node). Com o nvm:
`nvm use 22.14.0` (a versão está em `.nvmrc`).

1. Copie `servidor/config.exemplo.json` para `servidor/config.json` e coloque seu usuário do Chess.com.
2. Baixe o Stockfish nativo (uma vez por máquina): `npm run baixar-stockfish`
3. Suba o servidor: `npm start` e abra http://localhost:8765/

Para ele subir sozinho ao ligar o PC (e voltar se cair): `servidor\agendar.cmd`. A tarefa
roda a cada minuto e, se o servidor já estiver no ar, sai na hora. Para tirar:
`servidor\desagendar.cmd`. O `rodar-oculto.vbs` acha o Node 22 do nvm sozinho, sem
mudar a versão global.

## Como funciona

```
Navegador ──► servidor/http.js (página + API) ──► data/xadrez.db (SQLite)
                                                     ▲
              servidor/coletor.js (Chess.com) ──► fila ──► servidor/analisador.js ×N
                                                          (Stockfish nativo)
```

- **Coletor**: consulta o Chess.com um pedido por vez, com ETag (se nada mudou, a resposta
  vem vazia) e com frequência adaptativa: quem jogou há pouco é consultado a cada minuto,
  quem está parado, a cada 5 ou 20 minutos. Com a página aberta, ela pede uma consulta na hora.
- **Fila com prioridade**: a partida que acabou de terminar passa na frente do histórico.
- **Workers**: cada um tem o seu Stockfish e analisa uma partida por vez
  (`analisadores` no config). Se o servidor cair, o que estava rodando volta para a fila.
- **Cache de posições**: avaliações das aberturas são reaproveitadas entre partidas
  (e entre usuários).
- **Versão das regras** (`REGRAS_VERSAO` no `core.js`): o banco guarda as avaliações do motor;
  ao mudar a classificação ou a precisão, suba esse número e o servidor reclassifica tudo
  sem rodar o motor de novo.
- A análise feita **no navegador** (colar PGN, partidas de outras pessoas) continua igual,
  com o Stockfish 19 Lite em várias threads.

Em `config.json`: `nivel` é a força do motor (`rapida`, `normal`, `forte`, `maxima`),
`diasParaTras` diz até quantos dias atrás buscar na primeira vez, `analisadores` é quantas
partidas analisar ao mesmo tempo (um núcleo cada). O log fica em `data/servidor.log`.

### Conta e login

As análises automáticas do servidor ficam atrás de login. Clique em **Entrar** no topo, crie
a conta e adicione o seu usuário do Chess.com. Sem login, a análise no navegador (colar PGN e
importar do Chess.com) funciona igual.

- A senha é guardada só como hash scrypt. O login devolve um **token de acesso** (30 dias), que
  a página manda no cabeçalho `Authorization: Bearer ...`. O banco guarda só o SHA-256 do token.
- Há limite de tentativas: 5 por e-mail e 20 por IP a cada 15 minutos.
- Cada usuário só vê as partidas das contas do Chess.com ligadas a ele (no máximo 5 contas).
- Os cabeçalhos de segurança são CSP restrita, `frame-ancestors 'none'`, `no-referrer`,
  COOP e COEP.

### API

Tudo, menos cadastro e login, exige `Authorization: Bearer <token>`.

| Rota | O que faz |
|---|---|
| `POST /api/auth/cadastro` `{email, senha, nome}` | Cria a conta e devolve o token |
| `POST /api/auth/entrar` `{email, senha}` | Devolve um token novo |
| `POST /api/auth/sair` · `POST /api/auth/sair-de-todos` | Apaga o token atual, ou todos |
| `POST /api/auth/senha` `{senhaAtual, novaSenha}` | Troca a senha e desconecta os outros aparelhos |
| `GET /api/auth/eu` | Usuário e contas ligadas |
| `POST /api/contas` `{apelido}` · `DELETE /api/contas/<apelido>` | Liga ou desliga uma conta do Chess.com |
| `GET /api/partidas?usuario=x` | Partidas analisadas das suas contas |
| `GET /api/partidas/<hash>` | Análise completa (só se uma conta sua jogou a partida) |
| `GET /api/estatisticas/<apelido>` | Erros graves e precisão por fase e por peça |
| `GET /api/estado` | Fila, workers e as suas contas |
| `POST /api/minhas-contas/atualizar` | Consulta o Chess.com agora |

O servidor só escuta em `localhost`. POST e DELETE exigem JSON vindo da própria página.

## Testes

`npm test` roda os testes de `tests/`: leitura de PGN, classificação, explicações, precisão,
fila, coletor (com um Chess.com de mentira), workers (com um motor de mentira), segurança do
HTTP e o login (força bruta, tokens vencidos e um usuário tentando ver dados de outro).

## Arquivos

| Arquivo | O que faz |
|---|---|
| `index.html`, `style.css` | Página e visual |
| `core.js` | Regras compartilhadas por página e servidor: PGN, classificação, explicações, precisão |
| `app.js` | Tela de análise |
| `stats.js` | Tela de estatísticas |
| `conta.js` | Janela de login e da conta |
| `servidor/` | Servidor: HTTP, login (`auth.js`), banco, coletor, workers, motor nativo e scripts do agendador |
| `docs/tasks/` | Backlog e tarefas detalhadas |
| `tests/` | Testes (`node --test`) |
| `engine/` | Stockfish 19 Lite (WebAssembly) para o navegador; `engine/nativo/` é baixado (fora do git) |
| `sw.js` | Só desinstala o service worker antigo (o isolamento agora vem do servidor) |
| `lib/chess.js` | Regras do xadrez (chess.js) |
| `pieces/` | Peças "cburnett" |

## Créditos

- [Stockfish 19](https://stockfishchess.org/) (nativo no servidor) e via [stockfish.js](https://github.com/nmrugg/stockfish.js) no navegador, licença GPL v3.
- [chess.js](https://github.com/jhlywa/chess.js), licença BSD-2.
- Peças "cburnett" de Colin M.L. Burnett, licença GPL v2+.
