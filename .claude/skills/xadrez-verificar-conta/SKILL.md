---
name: xadrez-verificar-conta
description: Tarefa do Xadrez: provar que a conta do Chess.com ligada é mesmo da pessoa (código no campo Localização do perfil, lido pela API pública), antes de mostrar e analisar as partidas dela. Use ao mexer em verificação de conta, posse do apelido ou contas pendentes.
---

# Verificar que a conta do Chess.com é da pessoa

Antes de começar, carregue a skill `xadrez-projeto`. A especificação completa está em
`docs/tasks/verificar-dono-da-conta-chesscom.md`: leia antes. Ao terminar, marque como feito no
backlog. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## Resumo
- Hoje qualquer usuário liga qualquer apelido e vê as análises dele. É preciso fechar isso antes
  de hospedar o site.
- Fluxo:
  1. ligar a conta gera um código aleatório (`xadrez-xxxxxx`, válido por 30 min, guardado como
     hash);
  2. a pessoa cola o código no campo **Localização** do perfil do Chess.com;
  3. "Verificar" lê `GET https://api.chess.com/pub/player/<apelido>` (campo `location`) pelo
     servidor e marca `usuario_contas.verificada_em`.
- Enquanto a conta estiver pendente, o servidor não mostra nem analisa as partidas dela. As
  contas do `config.json` (modo local) não precisam de verificação.
- Se for feito depois do Lichess (`xadrez-lichess`): lá, o código vai na bio
  (`GET https://lichess.org/api/user/<user>`, campo `profile.bio`).

## Cuidados
- Migração nova (`verificada_em`, `codigo_hash`, `codigo_expira_em`), com preenchimento: quem já
  tem conta ligada hoje (só o dono local) fica verificado.
- Limite de tentativas de verificação (429). Comparação do código em tempo constante.
- A conta principal só pode ser uma conta verificada.

## Testes
Código errado, vencido ou ausente; limite de tentativas; antes de verificar, `/api/partidas` não
traz nada daquela conta; com `fetch` falso devolvendo o código no `location`, a conta é
verificada; o usuário B não verifica a conta do A.
