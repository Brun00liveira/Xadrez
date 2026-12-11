# Backlog: Xadrez

> Última atualização: 2026-12-10

Cada tarefa tem uma **skill** em `.claude/skills/`: num chat novo, chame a skill (por exemplo,
`/xadrez-puzzles`) e comece por ela. A skill `xadrez-projeto` tem as regras gerais e vale
para todas.

## Funcionalidades (primeiro)

| # | Tarefa | Skill | Situação |
|---|---|---|---|
| 1 | ⭐ Puzzles com os seus erros (revisão espaçada) | `xadrez-puzzles` | **feito** |
| 2 | ⭐ Revisão por momentos-chave | `xadrez-momentos-chave` | **feito** |
| 4 | Tabuleiro interativo: arrastar, sons, variantes, jogar contra o Stockfish | `xadrez-tabuleiro-interativo` | **feito** |
| 5 | Lances de teoria (📖) e saída da teoria | `xadrez-teoria-aberturas` | a fazer |
| 6 | Mais táticas com nome (cravada, descoberto, sobrecarga, corredor) | `xadrez-taticas` | a fazer |
| 7 | Estatísticas avançadas: relógio, conversão de vantagem, evolução | `xadrez-estatisticas-avancadas` | a fazer |
| 8 | Exportar partida (GIF) e posição (imagem) | `xadrez-exportar` | a fazer |
| 9 | App no celular (PWA) e layout para tela pequena | `xadrez-app-celular` | a fazer |
| 10 | Suporte ao Lichess | `xadrez-lichess` | a fazer |
| 3 | Aviso no Discord + relatório semanal (por último, a pedido) | `xadrez-aviso-discord` | a fazer |

Mover peças fica em `tabuleiro.js`: `ligarMovimento()` é uma camada que se encaixa em qualquer
tabuleiro (arrastar e clicar, mouse e toque, promoção); `criarTabuleiro()` é o tabuleiro do Treino.

## Infraestrutura (depois)

| # | Tarefa | Skill | Detalhe | Situação |
|---|---|---|---|---|
| 11 | Verificar que a conta do Chess.com é da pessoa | `xadrez-verificar-conta` | [tarefa](verificar-dono-da-conta-chesscom.md) | a fazer |
| 12 | Estatísticas calculadas pelo servidor | `xadrez-estatisticas-servidor` | [tarefa](estatisticas-pelo-servidor.md) | a fazer |
| 13 | Migrar do SQLite para o Postgres | `xadrez-postgres` | [tarefa](migrar-para-postgres.md) | quando hospedar |
| 14 | Workers em processos ou máquinas separados | `xadrez-workers-redis` | [tarefa](fila-redis-workers-separados.md) | quando uma máquina não der conta |
| 15 | Hospedar o site para outras pessoas | `xadrez-hospedagem` | [tarefa](hospedar-em-servidor.md) | depois de 11 e 13 |

## Feito

| Tarefa | Detalhe |
|---|---|
| Servidor único em Node 22, SQLite, fila, Stockfish nativo, testes | commit `1d7ba00` |
| Login com token de acesso | [tarefa](login-com-token.md) |
| Conta principal do Chess.com | [tarefa](conta-principal.md) |
| Puzzles com os seus erros, revisão espaçada e aba "Treino" | `servidor/puzzles.js`, `treino.js`, `tabuleiro.js` |
| Revisão por momentos-chave (botão "Revisar", pontos no gráfico) | `momentosChave()` no `core.js`, `app.js` |
| Tabuleiro interativo: arrastar/clicar, sons, variantes e jogar contra o Stockfish | `tabuleiro.js`, `jogo.js`, `app.js` |
