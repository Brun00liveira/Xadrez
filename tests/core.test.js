// Regras do core.js: leitura de PGN, classificação, explicações e precisão.
//   node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGame, applyAnalysis, explainMove, playerAccuracy, winPct, gameHash, fenKey, gameSummary, serializeAnalysis,
  momentosChave, criarVariante, adicionarLance, analyzeGame,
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

/* ------------------------------------------------------------------ */
/* Momentos-chave                                                      */
/* ------------------------------------------------------------------ */
test('momentos-chave: no mate do pastor, o Nf6?? está entre eles', () => {
  const g = analisar(MATE_PASTOR, evalsPastor());
  const mom = momentosChave(g);
  assert.ok(mom.some(x => x.ply === 5 && x.tipo === 'capivarada' && x.cor === 'b'));
  assert.equal(mom.find(x => x.ply === 5).delta, 50, 'de 50% para 100% das brancas');
  assert.ok(!mom.some(x => x.ply === 6), 'o mate em si não muda nada (já era mate)');
});

// Partida em que a avaliação balança várias vezes: 9 lances, um salto grande a cada lance ímpar.
const GANGORRA = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O';
const BEST_GANGORRA = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7'];

test('momentos-chave: ordem cronológica, nunca mais que max, completa até o mínimo com saltos', () => {
  // cp por posição: os lances das pretas (ímpares) jogam fora a vantagem, os das brancas devolvem
  const cps = [0, 0, 400, -400, 400, -400, 400, -400, 400, 0];
  const g = analisar(GANGORRA, cps.map((cp, i) => [{ cp }, BEST_GANGORRA[i]]));
  const mom = momentosChave(g, { max: 5 });
  assert.ok(mom.length <= 5 && mom.length >= 3);
  assert.deepEqual(mom.map(x => x.ply), [...mom.map(x => x.ply)].sort((a, b) => a - b), 'ordem cronológica');
  assert.equal(momentosChave(g, { max: 2 }).length, 2);
  assert.equal(momentosChave(g, { max: 0 }).length, 0);
  for (const x of mom) assert.ok(x.delta > 0 && typeof x.motivo === 'string');

  // só saltos (sem classe marcante): completa até o mínimo e para
  // (todos jogam o melhor lance; a posição 7 vale +2: dois saltos de ~17 pontos, nenhum lance marcante)
  const g2 = analisar(GANGORRA, [0, 0, 0, 0, 0, 0, 0, 200, 0, 0].map((cp, i) => [{ cp }, BEST_GANGORRA[i]]));
  assert.deepEqual(momentosChave(g2, { min: 3 }).map(x => [x.ply, x.motivo]),
    [[6, 'Grande mudança na avaliação'], [7, 'Grande mudança na avaliação']], 'só os saltos que existem');
  assert.deepEqual(momentosChave(g2, { min: 1 }).length, 1, 'com mínimo 1, só o maior');
});

test('momentos-chave: partida sem saltos dá [] e lance forçado nunca entra', () => {
  const morna = analisar(GANGORRA, BEST_GANGORRA.map(b => [{ cp: 20 }, b]));
  assert.deepEqual(momentosChave(morna), []);

  // lance forçado (única saída do xeque) com salto enorme: não entra
  const g = analisar('1. e4 f5 2. Qh5+ g6', [
    [{ cp: 30 }, 'e2e4'], [{ cp: 30 }, 'e7e5'], [{ cp: 300 }, 'd1h5'], [{ cp: 300 }, 'g7g6'], [{ cp: -500 }, 'h5g6'],
  ]);
  assert.equal(g.moves[3].cls, 'forcado');
  assert.ok(!momentosChave(g).some(x => x.ply === 3));
});

/* ------------------------------------------------------------------ */
/* Variantes                                                           */
/* ------------------------------------------------------------------ */
test('variante: sai de um lance da partida sem alterar a partida original', () => {
  const g = analisar(MATE_PASTOR, evalsPastor());
  const antes = JSON.stringify({ moves: g.moves, positions: g.positions });
  const v = criarVariante(g, 5, 'g7g6');                 // em vez de 3...Nf6??, 3...g6
  assert.ok(v);
  assert.equal(v.base, 5);
  assert.equal(v.cur, 1);
  assert.deepEqual(v.moves.map(m => m.san), ['g6']);
  assert.equal(v.positions[0].fen, g.positions[5].fen);
  assert.deepEqual(v.positions[0].eval, g.positions[5].eval, 'a posição de saída leva a avaliação que já tinha');
  assert.ok(adicionarLance(v, 1, 'h5f3'));
  assert.ok(adicionarLance(v, 2, 'g8f6'));
  assert.deepEqual(v.moves.map(m => m.san), ['g6', 'Qf3', 'Nf6']);
  assert.equal(v.moves[1].num, 4);

  // voltar e jogar outro lance descarta o que vinha depois
  assert.ok(adicionarLance(v, 1, 'h5e5'));
  assert.deepEqual(v.moves.map(m => m.san), ['g6', 'Qxe5+']);
  assert.equal(v.positions.length, 3);
  assert.equal(v.cur, 2);

  v.positions[0].eval = { cp: 999 };                     // mexer na cópia não mexe na partida
  assert.equal(JSON.stringify({ moves: g.moves, positions: g.positions }), antes, 'game.moves e positions iguais');
  assert.equal(g.moves.length, 7);
});

test('variante: lance ilegal não entra', () => {
  const g = parseGame(MATE_PASTOR);
  assert.equal(criarVariante(g, 0, 'e2e5'), null);
  assert.equal(criarVariante(g, 99, 'e2e4'), null);
  const v = criarVariante(g, 0, 'd2d4');
  assert.equal(adicionarLance(v, 1, 'd4d5'), false, 'não é a vez das brancas');
  assert.equal(adicionarLance(v, 1, 'zz'), false);
  assert.deepEqual(v.moves.map(m => m.san), ['d4']);
});

test('variante: o motor avalia só as posições novas e o lance é classificado', async () => {
  const g = analisar(MATE_PASTOR, evalsPastor());
  const v = criarVariante(g, 5, 'd8e7');                 // 3...Qe7 também defende
  const pedidos = [];
  const motor = {
    ready: Promise.resolve(),
    analyze: async fen => {
      pedidos.push(fen);
      return { best: 'h5e5', lines: { 1: { depth: 12, cp: -10, mate: null, pv: ['h5e5'] } } };
    },
  };
  assert.equal(await analyzeGame(v, 'rapida', { engine: motor, useSaved: false, skipEvaluated: true, isAlive: () => true }), true);
  assert.deepEqual(pedidos, [v.positions[1].fen], 'a posição de saída já tinha avaliação');
  assert.ok(v.moves[0].cls, 'classificado com as mesmas regras');
  assert.equal(v.moves[0].bestSan, 'g6');
  assert.equal(g.moves[5].cls, 'capivarada', 'a partida continua como era');
});
