---
name: xadrez-aviso-discord
description: Tarefa do Xadrez: aviso no Discord (webhook) quando o servidor termina de analisar uma partida, e relatório semanal no mesmo canal. Use ao começar ou continuar avisos, notificações, Discord ou relatório semanal. Só Discord (decisão do usuário, sem Telegram nem WhatsApp).
---

# Aviso no Discord (⭐ prioridade 3)

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.
**Só Discord**: o usuário decidiu, sem Telegram nem WhatsApp.

## Objetivo
Quando o servidor termina de analisar uma partida de uma conta do usuário, chega uma mensagem no
Discord:

> **Derrota** contra Fulano (rápida) · precisão 66% · 1 capivarada no lance 14 · [ver análise]

Toda segunda de manhã, no mesmo canal, vem o **relatório da semana**: partidas, saldo, precisão
média comparada com a semana anterior, erro mais comum e o pior lance.

## Como fazer
1. **Webhook por usuário**: o usuário cria um webhook no canal dele (Configurações do canal →
   Integrações → Webhooks) e cola a URL na janela da conta (`conta.js`, seção "Avisos no
   Discord"), com um botão "Mandar teste".
2. **Migração nova**: `avisos (usuario_id PK, discord_webhook, ativo, por_partida, semanal,
   ultimo_semanal, criado_em)`.
3. **API** (com token):
   - `GET /api/avisos`: devolve se está configurado e a URL **mascarada** (`…/1234…abcd`),
     nunca a URL inteira;
   - `PUT /api/avisos {discord_webhook, por_partida, semanal}`;
   - `POST /api/avisos/teste`;
   - `DELETE /api/avisos`.
4. **Envio** (`servidor/avisos.js`):
   - o gancho em `aoTerminar` (`analisador.js` / `servidor.js`) avisa **cada usuário que
     acompanha** uma das contas da partida. Use o resumo de `gameSummary` e o lance da pior
     capivarada. Não avise partidas do histórico importado: só as que terminaram há menos de
     6 horas;
   - usa `fetch` POST JSON `{ content, embeds: [...] }`, com cor do embed pelo resultado
     (vitória verde, derrota vermelha, empate cinza);
   - fila de envio em memória, um por vez. Em 429, respeite `retry_after`. Erro 404/401 do
     Discord = webhook apagado: desative e mostre isso na tela.
5. **Relatório semanal**: um temporizador no servidor verifica de hora em hora; na segunda,
   depois das 9h (horário do servidor), manda para quem tem `semanal = 1` e ainda não recebeu
   nessa semana (`ultimo_semanal`). Os números vêm das tabelas `lances` e `partidas` (SQL).
6. O link "ver análise" aponta para `http://localhost:8765/#partida=<hash>`; a página precisa
   abrir a partida por esse `#`. Quando hospedar, a URL base vem da configuração.

## Segurança (importante: SSRF e segredo)
- **Só aceite** URLs `https://discord.com/api/webhooks/<id>/<token>` (ou `discordapp.com`), com
  regex rígida: `^https://(discord|discordapp)\.com/api/webhooks/\d{17,20}/[\w-]{60,80}$`.
  Qualquer outra coisa dá 400. Sem isso, o servidor vira um "proxy" que faz pedidos para
  qualquer endereço (SSRF).
- `redirect: 'error'` no fetch e tempo limite de 10 s.
- A URL do webhook é um segredo: nunca no log, nunca inteira na API, nunca no git.
- Limite de testes: no máximo 5 por hora por usuário.
- O texto da mensagem: nomes vêm do Chess.com. Evite menções acidentais (`allowed_mentions:
  { parse: [] }`).

## Testes (`tests/avisos.test.js`, com `fetch` falso)
- URL de outro host, `http://` ou caminho estranho dá 400.
- O aviso sai uma vez por usuário que acompanha a conta, e não sai para partida antiga.
- Um 429 espera o `retry_after`; um 404 desativa o webhook.
- A API nunca devolve a URL inteira, e o usuário B não lê nem troca o webhook do A.
- O relatório semanal sai uma vez por semana, na hora certa (relógio falso).
