---
name: xadrez-projeto
description: Mapa e regras do analisador de xadrez (c:\xampp\htdocs\Xadrez): servidor Node 22 com SQLite, fila, coletor do Chess.com, Stockfish nativo, login com token, página em JS puro. Use sempre que for mexer em qualquer arquivo deste projeto, criar rota de API, mudar o banco, a classificação dos lances ou a autenticação, ou registrar/atualizar uma tarefa em docs/tasks.
---

# Analisador de Xadrez: mapa e regras

Converse em português do Brasil, com termos simples. O backlog fica em `docs/tasks/backlog.md`.
**Cada tarefa tem uma skill própria** (`xadrez-puzzles`, `xadrez-momentos-chave`,
`xadrez-aviso-discord`, `xadrez-tabuleiro-interativo`, `xadrez-teoria-aberturas`,
`xadrez-taticas`, `xadrez-estatisticas-avancadas`, `xadrez-exportar`, `xadrez-app-celular`,
`xadrez-lichess`, `xadrez-verificar-conta`, `xadrez-estatisticas-servidor`, `xadrez-postgres`,
`xadrez-workers-redis`, `xadrez-hospedagem`). As funcionalidades vêm antes da infraestrutura.
As tarefas maiores também têm um arquivo em `docs/tasks/`. As seções são: Qual o problema,
Como reproduzir, Qual a solução, Como vai ficar, Quais arquivos serão alterados e Como testar.
Ao terminar uma tarefa, atualize a situação dela no backlog.

## Mapa

| Arquivo | Papel |
|---|---|
| `core.js` | Regras compartilhadas por página e servidor: PGN, classificação, explicações, precisão, `analyzeGame`, `REGRAS_VERSAO`. Roda no navegador **e** no Node: nada de DOM nem de `fs` aqui. |
| `app.js`, `stats.js`, `conta.js`, `treino.js`, `jogo.js` | Telas (JS puro, módulos ES). Sem framework. `jogo.js` = jogar contra o Stockfish (motor próprio, `createPageEngine`). |
| `tabuleiro.js` | Mover peças (`ligarMovimento`: arrastar/clicar, promoção), sons (WebAudio) e o tabuleiro simples do Treino e do Jogo. |
| `servidor/servidor.js` | Sobe tudo: HTTP, coletor, workers. Sai quieto se a porta já estiver em uso. |
| `servidor/http.js` | Roteador: arquivos estáticos (com lista de pastas bloqueadas), API, cabeçalhos de segurança. |
| `servidor/auth.js` | Senha (scrypt), tokens (só o SHA-256 vai para o banco), limite de tentativas. |
| `servidor/db.js` | SQLite (`node:sqlite`), migrações numeradas em `MIGRACOES`, todas as consultas. |
| `servidor/coletor.js` | Chess.com: um pedido por vez, ETag, frequência adaptativa, põe na fila. |
| `servidor/analisador.js` | Workers: cada um com o seu Stockfish, consomem a fila, gravam análise e lances. |
| `servidor/puzzles.js` | Puzzles dos erros do usuário e revisão espaçada (Leitner), com as consultas deles. Mudou a regra de geração? Suba `PUZZLES_VERSAO`. |
| `servidor/motor.js` | Stockfish nativo (`engine/nativo/`, fora do git), com reserva na versão WASM. |
| `tests/` | `node --test`. `motor-falso.js` simula um motor UCI. |

Dados em `data/` (fora do git): `xadrez.db` e `servidor.log`. A configuração local fica em
`servidor/config.json` (fora do git; o modelo é `config.exemplo.json`).

## Ambiente

- O Node global da máquina é o **16**, e o projeto precisa do **22.5+**. Não troque a versão
  global sem o usuário pedir. Use `C:/Users/Cliente/AppData/Local/nvm/v22.14.0/node.exe`.
- Testes: `"<node22>" --disable-warning=ExperimentalWarning --test "tests/*.test.js"`
  (ou `npm test` com o nvm no 22).
- O servidor em uso fica no ar pela tarefa "Xadrez - servidor" do Agendador. Para aplicar uma
  mudança de código: mate o `node.exe` cujo comando contém `servidor.js` (e os `stockfish.exe`)
  e rode `wscript servidor\rodar-oculto.vbs`. A partida que estava no meio volta para a fila
  sozinha. Confira em `data/servidor.log` e em `GET /api/estado`.

## Regras que não se negociam

### Segurança
1. **Toda rota de dados exige token** (`Authorization: Bearer xa_...`) e filtra pelo usuário,
   via `usuario_contas`. Rota nova sem teste de "usuário A não vê dados do B" não está pronta.
2. **Senha** só com scrypt + sal, comparada com `timingSafeEqual`. **Token** só como SHA-256
   no banco. Nunca registre senha, token ou e-mail completo no log.
3. **Erro de login genérico**, com tempo parecido para e-mail que existe e que não existe.
   Limite de tentativas por e-mail e por IP (429 + `Retry-After`).
4. **Validar toda entrada**: tamanho máximo, formato (apelido `^[a-z0-9_-]{2,30}$`, e-mail),
   tipo. Corpo JSON limitado a 10 KB. JSON inválido dá 400, não 500.
5. **SQL só com parâmetros** (`prepare(...).run(?)`). Nunca concatenar texto do usuário em SQL.
6. **HTML**: todo dado que vem de fora (PGN, Chess.com, API, nome do usuário) passa por `esc()`
   antes de ir para `innerHTML`. Prefira `textContent` quando não precisar de HTML.
7. **CSP** sem `unsafe-eval` nem script inline. Precisa de exceção? Justifique no código.
   O token fica no `localStorage`, e a CSP é a proteção principal contra XSS.
8. **Arquivos estáticos**: a checagem é feita sobre o caminho **normalizado**. `data/`,
   `servidor/`, `tests/`, `engine/nativo/` e arquivos ocultos nunca são servidos. Há testes
   com `%2e%2e`; mantenha-os.
9. POST/DELETE exigem `Content-Type: application/json` e a mesma origem. O servidor escuta só
   em `127.0.0.1`.
10. Erro interno: 500 com mensagem genérica; o detalhe só vai para o log.
11. Nunca commitar `servidor/config.json`, `data/`, `engine/nativo/`, `.env` nem credenciais.

### Sem bugs
1. **Teste antes de dar como pronto.** Toda mudança no servidor ou no `core.js` vem com teste
   em `tests/`. Rode a suíte inteira, não só o teste novo.
2. **Mudou a classificação, a precisão ou as explicações? Suba `REGRAS_VERSAO`** no `core.js`.
   O servidor reclassifica tudo a partir das avaliações salvas.
3. **Mudou o banco? Migração nova** no fim de `MIGRACOES` (nunca edite uma que já rodou),
   com teste abrindo um banco na versão anterior.
4. O banco guarda **avaliações do motor**, não classificações. Classificação se recalcula.
5. Depois de reiniciar o servidor, confira o log e a `/api/estado`. Diga ao usuário o que foi
   e o que **não** foi verificado (por exemplo: "não testei no navegador").
6. **O usuário testa a tela.** Não abra navegador (nem Chrome headless) sem ele pedir. Rode os
   testes de código e diga, em passos curtos, o que ele deve conferir na página.
7. Nunca crie dados de teste no banco real (`data/xadrez.db`). Se for inevitável, use e-mails
   `@exemplo.invalid` e apague no fim.

## Commits

Só com pedido do usuário. Use a skill `commit-duplo` (GitHub em `origin`; o Bitbucket ainda
não tem remoto configurado, e falta a URL). Adicione os arquivos pelo nome; mensagem em
português.
