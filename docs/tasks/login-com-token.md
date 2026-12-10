# Login com token de acesso

## Qual o problema

O servidor já guarda partidas e análises de várias contas do Chess.com, mas não sabe
**quem** está pedindo. Hoje qualquer pessoa que alcance a porta 8765 vê todas as partidas,
as estatísticas e a lista de contas acompanhadas, e pode adicionar contas. Isso só é aceitável
porque o servidor escuta em `localhost`. Antes de abrir o site para outras pessoas, cada
pedido à API precisa estar ligado a um usuário, e cada usuário só pode ver os dados das
contas dele.

## Como reproduzir

1. Com o servidor no ar, rodar `curl http://localhost:8765/api/partidas`: a lista vem
   inteira, sem nenhuma identificação.
2. Rodar `curl -X POST -H "Content-Type: application/json" -d '{"apelido":"qualquer"}' http://localhost:8765/api/contas`:
   a conta passa a ser acompanhada, e o servidor começa a gastar motor com ela.

## Qual a solução

Cadastro e login com e-mail e senha. O login devolve um **token de acesso**, que a página
manda em todo pedido no cabeçalho `Authorization: Bearer <token>`.

### Regras de segurança (obrigatórias)

- **Senha**: guardada só como hash **scrypt** (`node:crypto`, sem dependência externa), com
  sal aleatório por usuário. A comparação usa `timingSafeEqual`. Mínimo de 8 caracteres e
  máximo de 200, para não abrir espaço a ataque de negação de serviço com senhas enormes.
- **Token**: 32 bytes aleatórios (`randomBytes`), no formato `xa_<base64url>`. O banco
  guarda **só o SHA-256** do token: se o banco vazar, os tokens não servem. Validade de
  30 dias. "Sair" apaga o token; "Sair de todos os aparelhos" apaga todos. Trocar a senha
  derruba os outros tokens.
- **Mensagem de erro genérica** no login ("E-mail ou senha incorretos"), com tempo de resposta
  parecido mesmo quando o e-mail não existe (calcula um hash falso). Assim não dá para
  descobrir quais e-mails têm cadastro.
- **Limite de tentativas**: depois de 5 falhas por e-mail ou 20 por IP em 15 minutos, a
  resposta é **429** com `Retry-After`. O cadastro também tem limite por IP.
- **Autorização em toda rota** de dados: partidas, análise, estatísticas, estado e contas
  exigem token, e cada usuário só vê as contas do Chess.com ligadas a ele
  (tabela `usuario_contas`). A análise de uma partida só sai se uma das contas do usuário
  jogou aquela partida.
- **Cabeçalhos**:
  - `Content-Security-Policy` restrita: só scripts do próprio site, `wasm-unsafe-eval` para
    o Stockfish, `worker-src 'self' blob:` para as threads, `connect-src` só para o próprio
    site e para `api.chess.com`;
  - `frame-ancestors 'none'`;
  - `Referrer-Policy: no-referrer`.

  O token fica no `localStorage`, então a CSP é a principal proteção contra roubo por XSS.
- **Erros**: um erro interno vira um 500 com mensagem genérica (o detalhe só vai para o log),
  e um JSON inválido vira 400.
- O POST continua exigindo `Content-Type: application/json` e a mesma origem.

### Fora do escopo (tarefas próprias)

- Provar que a conta do Chess.com é mesmo da pessoa: [verificar-dono-da-conta-chesscom.md](verificar-dono-da-conta-chesscom.md).
- Recuperar a senha por e-mail (não temos envio de e-mail ainda).

## Como vai ficar

### Backend
- Migração 2 do banco:
  - `usuarios` ganha `email` (único) e `senha_hash`;
  - tabelas novas `tokens` (hash, usuário, criação, validade, último uso, aparelho) e
    `usuario_contas` (qual usuário acompanha qual conta).
- `servidor/auth.js`: hash e verificação de senha, emissão e validação de token, limite de
  tentativas.
- Rotas novas:

  | Rota | O que faz |
  |---|---|
  | `POST /api/auth/cadastro` `{email, senha, nome}` | Cria o usuário e devolve o token |
  | `POST /api/auth/entrar` `{email, senha}` | Devolve um token novo |
  | `POST /api/auth/sair` | Apaga o token atual |
  | `POST /api/auth/sair-de-todos` | Apaga todos os tokens do usuário |
  | `POST /api/auth/senha` `{senhaAtual, novaSenha}` | Troca a senha e derruba os outros tokens |
  | `GET /api/auth/eu` | Usuário e contas ligadas |
  | `DELETE /api/contas/<apelido>` | Desliga a conta do usuário |

- `POST /api/contas` passa a ligar a conta ao usuário logado (no máximo 5 por usuário).
  Uma conta que fica sem ninguém, e que não está no `config.json`, deixa de ser consultada.

### Tela
- Botão "Entrar" no topo, que abre uma janela com as abas Entrar e Criar conta.
- Logado, o botão mostra o nome. A janela passa a mostrar as contas do Chess.com ligadas
  (adicionar e remover), "Trocar senha", "Sair" e "Sair de todos os aparelhos".
- Sem login, a análise no navegador (colar PGN e importar do Chess.com) continua
  funcionando. Só as análises automáticas do servidor pedem login.

## Quais arquivos serão alterados

- `servidor/db.js`: migração 2 e consultas filtradas por usuário.
- `servidor/auth.js`: novo.
- `servidor/http.js`: rotas de autenticação, checagem de token, cabeçalhos de segurança e
  tratamento de erros.
- `servidor/servidor.js`: liga o `auth` e marca as contas do config.
- `core.js`: `apiFetch` com o token e tratamento do 401.
- `conta.js`: novo (janela de login e da conta).
- `index.html`, `style.css`, `app.js`: botão, janela e uso das contas ligadas.
- `tests/auth.test.js`: novo.

## Como testar

### Automático (`npm test`)
- Cadastro: e-mail inválido, senha curta ou e-mail repetido são recusados; o banco não
  guarda a senha nem o token em texto.
- Login: senha errada dá 401 genérico; a 6ª falha dá 429; o token válido funciona; um token
  vencido, apagado ou malformado dá 401.
- "Sair" invalida o token; trocar a senha derruba os outros tokens.
- Isolamento: o usuário A não vê as partidas, as análises nem as estatísticas das contas do
  usuário B, e um `?usuario=` de outra pessoa dá 403.
- Sem token, toda rota de dados dá 401.
- A CSP e os outros cabeçalhos aparecem na página.

### Manual
1. Abrir a página sem login: colar um PGN e analisar continua funcionando.
2. Criar a conta, ligar o usuário do Chess.com e ver as partidas com "✓".
3. Sair: as marcas "✓" somem e a API responde 401.
