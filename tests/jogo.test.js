// Jogar contra o Stockfish: níveis, fim de jogo e PGN (funções puras do jogo.js).
//   node --test "tests/*.test.js"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGame } from '../core.js';
import { NIVEIS_JOGO, comandosDoNivel, resultadoDoJogo, montarJogo, pgnDoJogo } from '../jogo.js';

test('níveis: Skill Level nos fracos, Elo limitado (1320 a 3190) nos outros, sem limite no máximo', () => {
  const fraco = comandosDoNivel('iniciante');
  assert.ok(fraco.cmds.includes('setoption name Skill Level value 0'));
  assert.ok(fraco.cmds.includes('setoption name UCI_LimitStrength value false'));
  assert.equal(fraco.go, 'movetime 100', 'pensa pouco');
  const elo = comandosDoNivel('elo1800');
  assert.ok(elo.cmds.includes('setoption name UCI_LimitStrength value true'));
  assert.ok(elo.cmds.includes('setoption name UCI_Elo value 1800'));
  const max = comandosDoNivel('maximo');
  assert.ok(max.cmds.includes('setoption name Skill Level value 20'));
  assert.ok(!max.cmds.some(c => c.includes('UCI_Elo')));
  assert.equal(comandosDoNivel('nao-existe').nivel.id, 'casual', 'nível desconhecido usa o padrão');
  for (const n of NIVEIS_JOGO) {
    const { cmds } = comandosDoNivel(n.id);
    const e = cmds.find(c => c.includes('UCI_Elo'));
    if (e) { const v = +e.split(' ').at(-1); assert.ok(v >= 1320 && v <= 3190, n.id); }
  }
});

test('fim de jogo: mate, afogamento, repetição e material insuficiente', () => {
  assert.deepEqual(resultadoDoJogo(montarJogo(null, ['f2f3', 'e7e5', 'g2g4', 'd8h4'])), { resultado: '0-1', motivo: 'Xeque-mate' });
  assert.deepEqual(resultadoDoJogo(montarJogo('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), { resultado: '1/2-1/2', motivo: 'Afogamento' });
  const vaiVem = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
  assert.deepEqual(resultadoDoJogo(montarJogo(null, vaiVem)), { resultado: '1/2-1/2', motivo: 'Repetição' });
  assert.deepEqual(resultadoDoJogo(montarJogo('8/8/8/4k3/8/8/8/4K3 w - - 0 1')).motivo, 'Material insuficiente');
  assert.equal(resultadoDoJogo(montarJogo(null, ['e2e4'])), null);
});

test('montar o jogo: refaz os lances da partida até a posição; lance inválido dá null', () => {
  const c = montarJogo(null, ['e2e4', 'e7e5', 'g1f3']);
  assert.equal(c.history().length, 3);
  assert.equal(c.turn(), 'b');
  assert.equal(montarJogo(null, ['e2e5']), null);
  assert.equal(montarJogo('fen quebrada', []), null);
  const promo = montarJogo('8/4P3/8/8/8/8/k7/4K3 w - - 0 1', ['e7e8n']);
  assert.equal(promo.get('e8').type, 'n');
});

test('PGN do jogo: nomes, resultado e posição inicial; a análise consegue ler', () => {
  const c = montarJogo(null, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  const pgn = pgnDoJogo(c, { cor: 'w', nivelNome: 'Clube', resultado: '0-1', data: new Date(2026, 11, 10) });
  assert.match(pgn, /\[White "Você"\]/);
  assert.match(pgn, /\[Black "Stockfish \(Clube\)"\]/);
  assert.match(pgn, /\[Result "0-1"\]/);
  assert.match(pgn, /\[Date "2026\.12\.10"\]/);
  assert.match(pgn, /0-1\s*$/);
  const g = parseGame(pgn);
  assert.equal(g.moves.length, 4);
  assert.equal(g.positions.at(-1).result, 'b');
  assert.notEqual(c.header().White, 'Você', 'o jogo em andamento não ganhou os cabeçalhos da cópia');

  // começando de uma posição montada (FEN): o PGN leva a posição e a análise abre certo
  const meio = montarJogo('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', ['f1c4']);
  const g2 = parseGame(pgnDoJogo(meio, { cor: 'b', nivelNome: 'Fácil' }));
  assert.equal(g2.startFen, 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
  assert.equal(g2.moves[0].san, 'Bc4');
});
