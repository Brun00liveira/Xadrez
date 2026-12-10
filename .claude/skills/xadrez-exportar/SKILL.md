---
name: xadrez-exportar
description: Tarefa do Xadrez: exportar a partida como GIF animado e a posição atual como imagem PNG (com setas e selo do lance), para mandar para alguém. Use ao mexer em exportar, compartilhar, GIF ou imagem do tabuleiro.
---

# Exportar partida (GIF) e posição (imagem)

Antes de começar, carregue a skill `xadrez-projeto`. Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## Objetivo
- **Imagem da posição** (PNG): o tabuleiro como está na tela, com as setas, o selo do lance e
  a avaliação. Botões "Baixar" e "Copiar" (área de transferência).
- **GIF da partida**: um quadro por lance (0,8 s; o último fica 3 s), com o selo da
  classificação de cada lance, opcionalmente só um trecho (do lance X ao Y).

## Como fazer
1. `exportar.js`: desenha num `<canvas>` (casas com as cores de `--light`/`--dark`, peças dos SVGs
   de `pieces/`, que são do mesmo site e não "sujam" o canvas, setas e selo).
2. PNG: `canvas.toBlob`. Para copiar: `navigator.clipboard.write([new ClipboardItem(...)])`,
   com aviso se o navegador não deixar.
3. GIF: **sem dependência externa**, com um codificador GIF89a próprio e pequeno (LZW). Paleta
   fixa (cores do tabuleiro + peças + cores das categorias, até 256), sem quantização
   complicada. Gere em pedaços (`await` entre quadros) ou num Web Worker, para não travar a
   página. Mostre o progresso.
4. Nome do arquivo: `brancas-vs-pretas-AAAA-MM-DD.gif` (sem caracteres estranhos).

## Segurança e cuidados
- Tudo na página, sem rota nova. Se usar Web Worker, ele vem do próprio site (`worker-src 'self'`
  já permite); nada de `blob:` para scripts além do que a CSP já aceita.
- Nomes de jogadores no nome do arquivo e na imagem passam por limpeza (só letras, números,
  `-` e `_`).

## Testes
- O codificador GIF gera um arquivo válido: cabeçalho `GIF89a`, quadros e terminador `;`.
  Teste com um quadro de 2×2 conhecido.
- O nome do arquivo é limpo a partir de cabeçalhos com caracteres estranhos.
