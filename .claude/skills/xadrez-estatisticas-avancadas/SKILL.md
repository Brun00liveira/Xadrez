---
name: xadrez-estatisticas-avancadas
description: Tarefa do Xadrez: estatísticas novas: uso do relógio (tempo por lance, pensou muito e errou, jogou rápido demais em posição crítica), conversão de vantagem (de posições ganhas, quantas venceu) e evolução ao longo do tempo (precisão por semana, erros graves por partida, rating). Use ao mexer nesses gráficos ou números.
---

# Estatísticas avançadas: relógio, conversão e evolução

Antes de começar, carregue a skill `xadrez-projeto` e, para os gráficos, a skill `dataviz`
(paleta validada, um eixo só, tooltip). Ao terminar, marque como feito em
`docs/tasks/backlog.md`. O usuário testa a tela: rode só `node --test` e diga o que conferir.

## O que já existe
- `lances.relogio`: segundos restantes **depois** do lance (vem do `[%clk]` do PGN).
- `lances.precisao`, `perda`, `classe`, `fase`, e `partidas` com `fim`, `ritmo`, ratings e
  resultados. O cabeçalho `TimeControl` do PGN tem a base e o incremento (`600+5`).
- `stats.js` desenha os gráficos de hoje (barras, rating), e `/api/estatisticas/<apelido>` já
  agrega por fase e peça em SQL.

## Como fazer
1. **Uso do relógio**:
   - tempo gasto no lance = relógio anterior da mesma cor − relógio atual + incremento;
   - gráfico do tempo por lance dentro da partida, na tela de análise, com os erros marcados;
   - padrões nas estatísticas: "pensou mais de 2 min e errou (N vezes)" e "jogou em menos de
     5 s numa posição crítica (N)". Posição crítica = diferença ≥ 15 pontos de % de vitória
     entre a 1ª e a 2ª linha do motor;
   - tempo médio por fase e erro grave por faixa de tempo restante (já existe em parte).
2. **Conversão de vantagem**: das partidas em que você esteve com ≥ 80% de vitória (cerca de
   +3), quantas venceu. Faça o mesmo para a defesa: estando ≤ 20%, quantas salvou. Mostra se o
   problema é criar a vantagem ou fechar a partida.
3. **Evolução no tempo**: por semana, a precisão média, os erros graves por partida e o rating.
   Uma linha por métrica, em **gráficos separados** (nada de dois eixos).
4. Prefira calcular no servidor (SQL sobre `lances`/`partidas`) quando o usuário estiver logado
   e mostrar na hora. Sem login, use o cálculo atual do navegador.

## Segurança
As rotas novas exigem token e filtram pelas contas do usuário. Faça o teste do usuário A sem
acesso aos dados do B.

## Testes
- O tempo gasto por lance com incremento e sem incremento, e PGN sem `[%clk]` não quebra.
- A conversão com partidas de exemplo bate com a conta feita à mão.
- As semanas são agrupadas no fuso local e as semanas sem partidas aparecem vazias (sem
  interpolar).
