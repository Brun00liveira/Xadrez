---
name: xadrez-hospedagem
description: Tarefa do Xadrez: colocar o site na internet para outras pessoas: Linux com systemd, HTTPS com Caddy/nginx, IP real atrás do proxy para o limite de tentativas, HSTS, limites por usuário, segredos fora do git, backup e licença GPL do Stockfish. Use ao mexer em deploy, servidor de produção, domínio ou HTTPS.
---

# Hospedar o site para outras pessoas

Antes de começar, carregue a skill `xadrez-projeto`. A especificação completa está em
`docs/tasks/hospedar-em-servidor.md`. Ao terminar, marque como feito no backlog.

## Antes de começar (confirmar com o usuário)
- Pré-requisitos: `xadrez-verificar-conta` feita (sem ela, qualquer um vê a análise de qualquer
  conta) e decisão sobre o banco (`xadrez-postgres`, ou SQLite numa máquina só para começar).
- Onde hospedar, qual domínio e quem paga: são decisões do usuário. Não crie conta em serviço
  nenhum nem publique nada sem ele pedir.

## Resumo
- `deploy/xadrez.service` (systemd, usuário sem privilégios, reinício automático),
  `deploy/Caddyfile` (HTTPS automático) e `docs/deploy.md`. O Node continua escutando só em
  `127.0.0.1`.
- `servidor.js`: porta, endereço e URL pública por variável de ambiente. Opção
  `proxyConfiavel`: só então ler o IP de `X-Forwarded-For`, senão o limite de tentativas conta
  todo mundo como um IP só.
- `http.js`: `Strict-Transport-Security` (só com HTTPS) e `Origin` checado contra o domínio
  público.
- Limites por token e por IP em todas as rotas, e partidas na fila por usuário.
- Backup diário do banco com teste de restauração. Logs sem senha, token nem e-mail completo.
- `baixar-stockfish.js` já escolhe o binário do Linux.
- Licença: o Stockfish é GPL v3. Mantenha o código-fonte disponível (repositório público) e os
  créditos no rodapé.

## Testes
`curl -I` mostra HSTS, CSP, COOP e COEP. O limite de login conta o IP real atrás do proxy.
Derrubar o processo: o systemd sobe de novo e a fila continua.
