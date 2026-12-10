---
name: xadrez-app-celular
description: Tarefa do Xadrez: instalar como app no celular (PWA: manifest, ícones, service worker com cache) e layout próprio para tela pequena. Use ao mexer em PWA, manifest, service worker, modo offline ou layout mobile/responsivo.
---

# App no celular (PWA) e layout para tela pequena

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## Atenção antes de começar
- O `sw.js` de hoje é um **desinstalador** do service worker antigo. O novo SW precisa
  substituí-lo (mesmo nome `sw.js`, para quem ainda tem o antigo atualizar) ou usar outro nome e
  manter o desinstalador por um tempo. Escolha um e explique no código.
- A página é "cross-origin isolated" (COOP/COEP vêm do servidor). Respostas servidas do cache
  pelo SW precisam **manter esses cabeçalhos**, senão as threads do Stockfish param. Guarde a
  resposta inteira (`cache.put(req, res.clone())`) e teste `crossOriginIsolated` depois.
- O app instalado só funciona com HTTPS ou em `localhost`: no celular, isso só vale depois da
  hospedagem (`xadrez-hospedagem`). Antes disso, dá para fazer o layout e testar no PC.

## Como fazer
1. `manifest.webmanifest` (nome, cores do tema escuro, `display: standalone`, ícones 192/512 e
   maskable). O servidor precisa servir `.webmanifest` (`application/manifest+json`) em `TIPOS`
   no `http.js` e os ícones PNG (já servidos).
2. Service worker:
   - cache dos arquivos da página e do motor (o WASM é grande: guarde uma vez, por versão);
   - rede primeiro para `/api/*`, e **nunca** guardar respostas da API em cache (têm dados do
     usuário). Também não guarde nada com `Authorization`;
   - versão no nome do cache, com limpeza dos caches antigos no `activate`.
3. Layout para celular (largura até 700 px): tabuleiro ocupando a largura, controles grandes
   (mínimo de 44 px), lista de lances em faixa horizontal, abas embaixo, janela da conta em
   tela cheia.
4. Botão "Instalar app" quando o navegador oferecer (`beforeinstallprompt`).

## Testes
- `http.js` serve o manifest com o tipo certo (teste no `servidor.test.js`).
- Funções puras do SW (escolher estratégia por URL: API → rede, estático → cache) testáveis
  com `node --test`.
