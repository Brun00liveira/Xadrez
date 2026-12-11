// Tabuleiro: as funções puras de mover peças (sem DOM).
//   node --test "tests/*.test.js"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lancesDaCasa, precisaPromocao, casaDoPonto, xyDaCasa, tipoDeSom, som } from '../tabuleiro.js';

const INICIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('lances legais de uma casa', () => {
  assert.deepEqual(lancesDaCasa(INICIAL, 'e2').map(m => m.to).sort(), ['e3', 'e4']);
  assert.deepEqual(lancesDaCasa(INICIAL, 'g1').map(m => m.to).sort(), ['f3', 'h3']);
  assert.deepEqual(lancesDaCasa(INICIAL, 'e7'), [], 'não é a vez das pretas');
  assert.deepEqual(lancesDaCasa(INICIAL, 'e4'), [], 'casa vazia');
  assert.deepEqual(lancesDaCasa('fen quebrada', 'e2'), []);
  const captura = lancesDaCasa('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', 'e4');
  assert.deepEqual(captura.find(m => m.to === 'd5'), { to: 'd5', captura: true, promocao: false });
});

test('promoção: as 4 peças viram um destino só, e o lance pede a escolha', () => {
  const fen = '3n4/4P3/8/8/8/8/k7/4K3 w - - 0 1';
  const lances = lancesDaCasa(fen, 'e7');
  assert.deepEqual(lances.map(m => m.to).sort(), ['d8', 'e8']);
  assert.ok(lances.every(m => m.promocao));
  assert.equal(lances.find(m => m.to === 'd8').captura, true);
  assert.equal(precisaPromocao(fen, 'e7', 'e8'), true);
  assert.equal(precisaPromocao(fen, 'e1', 'e2'), false);
  assert.equal(precisaPromocao(fen, 'e7', 'f8'), false, 'lance ilegal não pede promoção');
});

test('casa debaixo do ponto, com o tabuleiro normal e virado', () => {
  assert.equal(casaDoPonto(0.01, 0.99, false), 'a1');
  assert.equal(casaDoPonto(0.99, 0.01, false), 'h8');
  assert.equal(casaDoPonto(0.01, 0.99, true), 'h8');
  assert.equal(casaDoPonto(0.99, 0.01, true), 'a1');
  assert.equal(casaDoPonto(4.5 / 8, 4.5 / 8, false), 'e4');
  assert.equal(casaDoPonto(4.5 / 8, 4.5 / 8, true), 'd5');
  for (const [x, y] of [[-0.01, 0.5], [0.5, 1], [1, 0], [NaN, 0.5]]) assert.equal(casaDoPonto(x, y, false), null);
  // ida e volta com a posição na tela
  for (const virado of [false, true]) {
    for (const sq of ['a1', 'e4', 'h8', 'c6']) {
      const [x, y] = xyDaCasa(sq, virado);
      assert.equal(casaDoPonto((x + 0.5) / 8, (y + 0.5) / 8, virado), sq);
    }
  }
});

test('som de cada lance', () => {
  assert.equal(tipoDeSom({ san: 'e4' }), 'lance');
  assert.equal(tipoDeSom({ san: 'O-O' }), 'lance');
  assert.equal(tipoDeSom({ san: 'Nxe5', captured: 'p' }), 'captura');
  assert.equal(tipoDeSom({ san: 'Bxf7+', captured: 'p' }), 'xeque', 'xeque vale mais que captura');
  assert.equal(tipoDeSom({ san: 'Qxf7#', captured: 'p' }), 'fim');
  assert.equal(tipoDeSom({ san: 'Kh1' }, true), 'fim', 'afogamento ou empate também encerra');
  assert.equal(tipoDeSom(null), null);
  assert.doesNotThrow(() => som.tocar('lance'), 'sem navegador, o som só não toca');
});

test('casaEmXeque acha o rei do lado que joga quando ele está em xeque', async () => {
  const { casaEmXeque } = await import('../tabuleiro.js');
  assert.equal(casaEmXeque('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), null, 'posição inicial: ninguém em xeque');
  assert.equal(casaEmXeque('rnbqkbnr/ppp2ppp/3p4/1B2p3/4P3/8/PPPP1PPP/RNBQK1NR b KQkq - 1 3'), 'e8', 'Bb5+ nas pretas');
  assert.equal(casaEmXeque('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'), 'e1', 'mate do louco: rei branco');
  assert.equal(casaEmXeque('8/8/8/8/8/8/8/k6K w - - 0 1 lixo'), null, 'FEN estranho não quebra');
  assert.equal(casaEmXeque('isso não é fen'), null);
});
