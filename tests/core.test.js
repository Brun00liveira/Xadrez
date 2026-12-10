// Regras do core.js: leitura de PGN, classificação, explicações e precisão.
//   node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGame, applyAnalysis, explainMove, playerAccuracy, winPct, gameHash, fenKey, gameSummary, serializeAnalysis,
} from '../core.js';

// Monta uma "análise" sintética: uma avaliação (do ponto de vista das brancas) e o melhor lance por posição.
function analisar(pgn, evals) {
  const game = parseGame(pgn);
  assert.equal(evals.length, game.positions.length, 'uma avaliação por posição');
  const p = evals.map(([ev, best, second]) => {
    if (ev.result) return [ev, null, []];
    const lines = [[ev, best || '', 20]];
    if (second) lines.push([second, '', 20]);
    return [ev, best || null, lines];
  });
  assert.ok(applyAnalysis(game, { p }));
  return game;
}

const MATE_PASTOR = '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#';
const evalsPastor = () => [
  [{ cp: 30 }, 'e2e4', { cp: 25 }],
  [{ cp: 30 }, 'e7e5'],
  [{ cp: 25 }, 'g1f3'],
  [{ cp: 0 }, 'b8c6'],
  [{ cp: 0 }, 'f1c4'],
  [{ cp: 0 }, 'g7g6', { cp: 20 }],
  [{ mate: 1 }, 'h5f7'],
  [{ result: 'w' }],
];

test('lê notação em inglês, português, roque com zero e relógio', () => {
  const en = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. O-O');
  const pt = parseGame('1. e4 e5 2. Cf3 Cc6 3. Bb5 a6 4. 0-0');
  assert.equal(pt.mode, 'pt');
  assert.deepEqual(pt.moves.map(m => m.san), en.moves.map(m => m.san));
  assert.equal(en.moves.at(-1).san, 'O-O');
  assert.equal(gameHash(en), gameHash(pt), 'mesma partida, mesmo hash');

  const clk = parseGame('[Event "x"]\n\n1. e4 {[%clk 0:09:58.5]} 1... e5 {[%clk 0:09:59]} 2. Nf3 {um comentário} (2. f4 exf4) 2... Nc6 $1 *');
  assert.equal(clk.moves.length, 4);
  assert.equal(clk.moves[0].clock, 598.5);
  assert.equal(clk.moves[1].clock, 599);
  assert.equal(clk.moves[0].phase, 'abertura');
});

test('lance inválido dá erro em português com o número do lance', () => {
  assert.throws(() => parseGame('1. e4 e5 2. Ke3'), /Lance inválido: "Ke3" \(lance 2 das brancas\)/);
  assert.throws(() => parseGame('{só comentário}'), /Não encontrei nenhum lance/);
});

test('xeque-mate vira resultado na última posição', () => {
  const g = parseGame(MATE_PASTOR);
  assert.equal(g.positions.at(-1).result, 'w');
  assert.equal(g.positions.length, 8);
});

test('classifica o mate do pastor', () => {
  const g = analisar(MATE_PASTOR, evalsPastor());
  const cls = g.moves.map(m => m.cls);
  assert.equal(cls[0], 'melhor');          // e4
  assert.equal(cls[5], 'capivarada');      // Nf6?? permite mate
  assert.equal(cls[6], 'melhor');          // Qxf7#
  assert.equal(g.moves[5].bestSan, 'g6');
  assert.ok(g.moves[5].loss >= 45);
});

test('explica o lance que permite mate, do ponto de vista de quem jogou', () => {
  const g = analisar(MATE_PASTOR, evalsPastor());
  const why = explainMove(g, 5, false);
  assert.ok(why, 'tem explicação');
  assert.match(why.text, /Permite mate em 1/);
  assert.equal(why.threat, true);
  assert.match(why.text, /Qxf7#/);
});

test('precisão: só lances perfeitos dá perto de 100, erro grave derruba', () => {
  const perfeito = analisar('1. e4 e5 2. Nf3 Nc6', [
    [{ cp: 30 }, 'e2e4'], [{ cp: 30 }, 'e7e5'], [{ cp: 30 }, 'g1f3'], [{ cp: 30 }, 'b8c6'], [{ cp: 30 }, 'f1b5'],
  ]);
  assert.ok(playerAccuracy(perfeito, 'w') > 98);
  const g = analisar(MATE_PASTOR, evalsPastor());
  const pretas = playerAccuracy(g, 'b');
  assert.ok(pretas < playerAccuracy(g, 'w'), 'quem levou o mate tem precisão menor');
  assert.ok(pretas >= 0 && pretas <= 100);
});

test('curva de vitória e chave de posição', () => {
  assert.equal(winPct({ cp: 0 }), 50);
  assert.ok(winPct({ cp: 300 }) > 75 && winPct({ cp: 300 }) < 80);
  assert.equal(winPct({ mate: -2 }), 0);
  assert.equal(winPct({ result: 'draw' }), 50);
  assert.equal(fenKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'),
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -');
});

test('resumo e serialização fazem ida e volta sem perder a classificação', () => {
  const g = analisar(MATE_PASTOR, evalsPastor());
  const resumo = gameSummary(g);
  assert.equal(resumo.b.contagem.capivarada, 1);
  assert.equal(resumo.w.contagem.capivarada, 0);
  const g2 = parseGame(MATE_PASTOR);
  assert.ok(applyAnalysis(g2, JSON.parse(JSON.stringify(serializeAnalysis(g)))));
  assert.deepEqual(g2.moves.map(m => m.cls), g.moves.map(m => m.cls));
});
