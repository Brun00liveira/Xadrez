# Conta principal do Chess.com

## Qual o problema

Depois de entrar e ligar o seu usuário do Chess.com, a página continua abrindo vazia:

- na aba Análise, é preciso digitar o usuário e buscar as partidas de novo;
- em "Minhas estatísticas", é preciso preencher o usuário e clicar em gerar.

Quem acompanha mais de uma conta também não tem como dizer qual é a sua.

## Como reproduzir

1. Entrar e ligar `brunobromo`.
2. Recarregar a página: a lista de partidas e as estatísticas estão vazias.

## Qual a solução

- Cada usuário tem **uma** conta principal. A primeira conta ligada vira principal sozinha.
  Se a principal for removida, a próxima mais antiga assume.
- Na janela da conta, a principal mostra uma estrela "★ Principal". As outras têm um botão
  "☆" para virarem principal.
- Ao abrir a página logado:
  - a aba Análise já busca as partidas da principal;
  - "Minhas estatísticas" já gera as estatísticas da principal, usando as análises que o
    servidor já fez (só as partidas que o servidor não tem são analisadas no navegador).
- Trocar a principal recarrega as duas telas.

## Como vai ficar

### Backend
- Migração 3: `usuario_contas.principal` (0 ou 1), com índice único parcial (no máximo uma
  principal por usuário) e preenchimento das contas que já existem: a mais antiga de cada
  usuário vira principal.
- `GET /api/auth/eu` devolve também `principal`.
- `POST /api/contas/<apelido>/principal` (só para conta ligada ao próprio usuário).

### Tela
- `conta.js`: estrela e botão na lista; guarda a principal e avisa a página quando ela muda.
- `app.js` e `stats.js`: carregam a principal ao abrir e quando ela muda.

## Quais arquivos serão alterados

`servidor/db.js`, `servidor/http.js`, `core.js`, `conta.js`, `app.js`, `stats.js`,
`style.css`, `tests/auth.test.js`.

## Como testar

- A primeira conta ligada vira principal, e a segunda não.
- Trocar a principal deixa só uma marcada. Remover a principal promove outra.
- O usuário B não consegue marcar como principal uma conta do usuário A (404).
- Um banco na versão 2, com contas já ligadas, ganha a principal ao migrar.
- No navegador: recarregar a página logado já mostra a lista e as estatísticas da principal.
