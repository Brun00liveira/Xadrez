# Verificar que a conta do Chess.com é mesmo da pessoa

## Qual o problema

Depois do login ([login-com-token.md](login-com-token.md)), qualquer usuário pode ligar
**qualquer** apelido do Chess.com à própria conta e ver as partidas e as estatísticas dessa
pessoa. As partidas são públicas no Chess.com, mas a análise e o resumo dos erros são nossos.
Isso também abre espaço para gastar motor do servidor com contas de terceiros.

## Como reproduzir

1. Entrar com o usuário A.
2. `POST /api/contas {"apelido": "hikaru"}`: a conta é ligada sem nenhuma prova.

## Qual a solução

Fazer a pessoa provar que controla o perfil, sem precisar de login no Chess.com:

1. Ao ligar a conta, o servidor gera um código curto e aleatório (`xadrez-7f3k9q`), com
   validade de 30 minutos.
2. A pessoa cola o código no campo **Localização** do perfil do Chess.com, que a API pública
   `/pub/player/<apelido>` devolve como `location`.
3. Ela clica em "Verificar". O servidor lê o perfil e, se o código estiver lá, marca o vínculo
   como verificado. Depois disso, ela pode tirar o código do perfil.

Enquanto não estiver verificada, a conta aparece como "pendente", e o servidor **não**
analisa nem mostra as partidas dela.

## Como vai ficar

- `usuario_contas` ganha `verificada_em`, `codigo_hash` e `codigo_expira_em`.
- `POST /api/contas/<apelido>/verificar` lê o perfil e compara o código. Tem limite de
  tentativas, e o código é guardado como hash.
- A tela mostra o passo a passo, com um botão para copiar o código.
- As contas do `config.json` (modo local) continuam valendo sem verificação.

## Quais arquivos serão alterados

`servidor/db.js` (migração), `servidor/http.js`, `servidor/coletor.js` (só coleta contas
verificadas ou do config), `conta.js`, `tests/auth.test.js`.

## Como testar

- Um código errado, vencido ou ausente não verifica, e passar do limite de tentativas dá 429.
- Antes de verificar, `/api/partidas` não traz as partidas da conta.
- Com um Chess.com de mentira devolvendo o código no `location`, a conta é verificada.
