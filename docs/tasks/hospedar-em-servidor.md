# Hospedar o site para outras pessoas

## Qual o problema

O servidor roda no PC do usuário, escuta só em `localhost` e sobe pelo Agendador do Windows.
Para outras pessoas usarem, ele precisa estar num servidor na internet, com HTTPS, e protegido
contra abuso.

## Pré-requisitos

- [login-com-token.md](login-com-token.md) e [verificar-dono-da-conta-chesscom.md](verificar-dono-da-conta-chesscom.md) prontos.
- Banco: [migrar-para-postgres.md](migrar-para-postgres.md). Para começar pequeno, um SQLite
  numa máquina só serve.

## Qual a solução

- **Máquina**: Linux com systemd. O serviço `xadrez.service` roda com um usuário sem
  privilégios e reinicia sozinho se cair. O `baixar-stockfish.js` já escolhe o binário
  certo para Linux.
- **HTTPS**: Caddy ou nginx na frente, com certificado automático. O Node continua
  escutando só em `127.0.0.1`.
- **IP real do cliente**: atrás do proxy, o limite de tentativas tem que usar o
  `X-Forwarded-For` **só** quando o pedido vier do proxy (configuração `proxyConfiavel`).
  Sem isso, todos os pedidos parecem vir do mesmo IP.
- **Cabeçalhos**: `Strict-Transport-Security` (só com HTTPS) e `Origin` checado contra o
  domínio público.
- **Limites**: pedidos por minuto por token e por IP em todas as rotas, contas do Chess.com
  por usuário e partidas na fila por usuário.
- **Segredos**: nada sensível no repositório. A configuração vem de variáveis de ambiente
  ou de arquivo fora do git, com permissão 600.
- **Backup** diário do banco, com teste de restauração.
- **Logs** sem senha, sem token e sem e-mail completo.
- **Licença**: o site usa o Stockfish (GPL v3). Oferecer o código-fonte a quem usa o site
  (o repositório já é público) e manter os créditos no rodapé.

## Quais arquivos serão alterados

Novos: `deploy/xadrez.service`, `deploy/Caddyfile`, `docs/deploy.md`. Alterados:
`servidor/servidor.js` (endereço e porta por variável de ambiente, `proxyConfiavel`) e
`servidor/http.js` (HSTS e origem pública).

## Como testar

- `curl -I https://<domínio>/` mostra HSTS, CSP, COOP e COEP.
- Com o proxy, o limite de tentativas de login conta por IP real.
- Derrubar o processo: o systemd sobe de novo, e a fila retoma do ponto em que parou.
- Restaurar o backup numa máquina limpa e abrir uma análise antiga.
