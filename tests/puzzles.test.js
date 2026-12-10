// Puzzles com os erros do usuário: geração, revisão espaçada (Leitner), API e isolamento entre usuários.
//   node --test "tests/*.test.js"   (Node 22.5+)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseGame, gameHash } from '../core.js';
import { abrirBanco, salvarPartida, salvarAnalise, garantirConta, criarUsuario, ligarConta, desligarConta } from '../servidor/db.js';
import {
  puzzlesDaPartida, sincronizarPartida, sincronizarConta, regerarSeMudou, respostaCerta, agendar, lanceLegal,
  proximoPuzzle, responderPuzzle, resumoPuzzles, PUZZLES_VERSAO, INTERVALOS_DIAS,
} from '../servidor/puzzles.js';
import { criarRoteador } from '../servidor/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SENHA = 'cavalo-em-f3!';
const AGORA = 1_800_000_000;

// "ana" (brancas) x "bruno" (pretas): 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6?? 4. Qxf7#
// Avaliações sintéticas (sempre do ponto de vista das brancas):
//   ply 1 (e5, bruno)   imprecisão com solução clara  -> não vira puzzle (classe)
//   ply 2 (Qh5, ana)    erro com solução clara        -> puzzle só para quem acompanha a ana
//   ply 3 (Nc6, bruno)  erro, mas duas linhas boas    -> não vira puzzle (solução não é clara)
//   ply 5 (Nf6, bruno)  capivarada, solução clara     -> puzzle do bruno (o lance permitia mate)
const PGN = '[White "ana"]\n[Black "Bruno"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
const DADOS = {
  p: [
    [{ cp: 20 }, 'e2e4', [[{ cp: 20 }, 'e2e4 e7e5', 20], [{ cp: 15 }, 'd2d4', 20]]],
    [{ cp: 20 }, 'c7c5', [[{ cp: 20 }, 'c7c5 g1f3', 20], [{ cp: 300 }, 'e7e5', 20]]],
    [{ cp: 40 }, 'g1f3', [[{ cp: 40 }, 'g1f3 b8c6', 20], [{ cp: -200 }, 'd1h5 b8c6', 20]]],
    [{ cp: 50 }, 'g8f6', [[{ cp: 50 }, 'g8f6 h5e5', 20], [{ cp: 60 }, 'b8c6 f1c4', 20]]],
    [{ cp: 60 }, 'f1c4', [[{ cp: 60 }, 'f1c4 g7g6', 20]]],
    [{ cp: 0 }, 'g7g6', [[{ cp: 0 }, 'g7g6 h5f3 g8f6', 20], [{ cp: 300 }, 'd8f6 b1c3', 20], [{ cp: 1 }, 'd8e7 b1c3', 20]]],
    [{ mate: 1 }, 'h5f7', [[{ mate: 1 }, 'h5f7', 20]]],
    [{ result: 'w' }, null, []],
  ],
};
const LANCES = [
  { ply: 0, cor: 'w', san: 'e4', peca: 'p', classe: 'melhor' },
  { ply: 1, cor: 'b', san: 'e5', peca: 'p', classe: 'imprecisao' },
  { ply: 2, cor: 'w', san: 'Qh5', peca: 'q', classe: 'erro' },
  { ply: 3, cor: 'b', san: 'Nc6', peca: 'n', classe: 'erro' },
  { ply: 4, cor: 'w', san: 'Bc4', peca: 'b', classe: 'melhor' },
  { ply: 5, cor: 'b', san: 'Nf6', peca: 'n', classe: 'capivarada' },
  { ply: 6, cor: 'w', san: 'Qxf7#', peca: 'q', classe: 'melhor' },
];

function partida(db, n = 1, { brancas = 'ana', pretas = 'bruno', fim = AGORA - 3600 } = {}) {
  const pgn = PGN.replace('"ana"', `"${brancas}"`).replace('"Bruno"', `"${pretas}"`);
  const id = salvarPartida(db, {
    hash: gameHash(parseGame(pgn)) + 'p' + n, url: 'u' + n, pgn, brancas, pretas, fim,
    resultado_brancas: 'win', resultado_pretas: 'checkmated', ritmo: 'blitz',
  });
  salvarAnalise(db, id, {
    motor: 'M', nivel: 'normal', rank: 2, regras: 1, dados: DADOS,
    resumo: { w: { precisao: 90, contagem: {} }, b: { precisao: 40, contagem: {} } }, lances: LANCES,
  });
  return id;
}

const usuario = (db, email, ...apelidos) => {
  const id = criarUsuario(db, { email, senhaHash: 'x' });
  for (const a of apelidos) ligarConta(db, id, a);
  return id;
};
const puzzlesDe = (db, uid) => db.prepare('SELECT ply, classe, solucao_uci, tema FROM puzzles WHERE usuario_id = ? ORDER BY partida_id, ply').all(uid);

/* ------------------------------------------------------------------ */
/* Geração                                                             */
/* ------------------------------------------------------------------ */
test('gera só dos erros de quem joga, e só com solução clara', () => {
  const game = parseGame(PGN);
  const pretas = puzzlesDaPartida(game, DADOS, LANCES, 'b');
  assert.deepEqual(pretas.map(p => p.ply), [5], 'imprecisão e erro sem solução clara ficam de fora');
  assert.equal(pretas[0].solucao_uci, 'g7g6');
  assert.equal(pretas[0].fen, game.positions[5].fen, 'posição de antes do lance');
  assert.equal(pretas[0].tema, 'defesa', 'o lance jogado permitia mate');
  assert.deepEqual(puzzlesDaPartida(game, DADOS, LANCES, 'w').map(p => p.ply), [2]);

  // sem best, com uma linha só ou com best diferente da 1ª linha: não vira puzzle
  const semBest = structuredClone(DADOS); semBest.p[5][1] = null;
  assert.equal(puzzlesDaPartida(game, semBest, LANCES, 'b').length, 0);
  const umaLinha = structuredClone(DADOS); umaLinha.p[5][2] = umaLinha.p[5][2].slice(0, 1);
  assert.equal(puzzlesDaPartida(game, umaLinha, LANCES, 'b').length, 0);
  const outroBest = structuredClone(DADOS); outroBest.p[5][1] = 'd8e7';
  assert.equal(puzzlesDaPartida(game, outroBest, LANCES, 'b').length, 0);
});

test('no banco: puzzle só para o usuário que acompanha quem errou, nunca do adversário', () => {
  const db = abrirBanco(':memory:');
  const doBruno = usuario(db, 'b@exemplo.invalid', 'bruno');
  const daAna = usuario(db, 'a@exemplo.invalid', 'ana');
  const ninguem = usuario(db, 'n@exemplo.invalid', 'outra');
  const id = partida(db);
  assert.equal(sincronizarPartida(db, id, AGORA), 2);
  assert.deepEqual(puzzlesDe(db, doBruno).map(p => p.ply), [5]);
  assert.deepEqual(puzzlesDe(db, daAna).map(p => p.ply), [2]);
  assert.deepEqual(puzzlesDe(db, ninguem), []);
  const rev = db.prepare('SELECT * FROM revisoes WHERE usuario_id = ?').get(doBruno);
  assert.equal(rev.caixa, 1);
  assert.ok(rev.proxima_em <= AGORA, 'puzzle novo entra vencido hoje');
});

test('regerar não duplica (UNIQUE) e mantém o histórico de revisão', async () => {
  const db = abrirBanco(':memory:');
  const uid = usuario(db, 'b@exemplo.invalid', 'bruno');
  const id = partida(db);
  sincronizarPartida(db, id, AGORA);
  db.prepare('UPDATE revisoes SET caixa = 3, acertos = 2').run();
  assert.equal(sincronizarPartida(db, id, AGORA + 10), 0, 'nada novo');
  assert.equal(await regerarSeMudou(db, () => {}, AGORA + 20), 0);
  assert.equal(db.prepare("SELECT valor FROM meta WHERE chave = 'puzzles_versao'").get().valor, String(PUZZLES_VERSAO));
  assert.equal(await regerarSeMudou(db, () => {}, AGORA + 30), 0, 'mesma versão: não roda de novo');
  assert.equal(db.prepare('SELECT count(*) n FROM puzzles').get().n, 1);
  assert.equal(db.prepare('SELECT caixa FROM revisoes').get().caixa, 3, 'a caixa não volta para 1');
  const pz = db.prepare('SELECT * FROM puzzles').get();
  assert.throws(() => db.prepare(`INSERT INTO puzzles (usuario_id, partida_id, ply, fen, solucao_uci, classe, criado_em)
    VALUES (?, ?, ?, 'x', 'e2e4', 'erro', 0)`).run(uid, pz.partida_id, pz.ply), /UNIQUE/);
});

test('reanálise que muda a classe tira o puzzle; desligar a conta tira os puzzles dela', async () => {
  const db = abrirBanco(':memory:');
  const uid = usuario(db, 'b@exemplo.invalid', 'bruno', 'ana');
  const id = partida(db);
  await sincronizarConta(db, uid, 'bruno', AGORA);
  assert.deepEqual(puzzlesDe(db, uid).map(p => p.ply), [2, 5], 'acompanha os dois lados: os dois erros');
  db.prepare("UPDATE lances SET classe = 'boa' WHERE partida_id = ? AND ply = 5").run(id);
  sincronizarPartida(db, id, AGORA);
  assert.deepEqual(puzzlesDe(db, uid).map(p => p.ply), [2]);
  desligarConta(db, uid, 'ana');
  await sincronizarConta(db, uid, 'ana', AGORA);
  assert.deepEqual(puzzlesDe(db, uid), []);
  assert.equal(db.prepare('SELECT count(*) n FROM revisoes').get().n, 0, 'a revisão sai junto');
});

/* ------------------------------------------------------------------ */
/* Regras de resposta e Leitner                                        */
/* ------------------------------------------------------------------ */
test('resposta: a solução, ou outra linha a até 2 pontos de % de vitória', () => {
  const linhas = [[{ cp: 300 }, 'a2a3'], [{ cp: 280 }, 'b2b3'], [{ cp: 150 }, 'c2c3']];
  assert.equal(respostaCerta('w', 'a2a3', linhas, 'a2a3'), true);
  assert.equal(respostaCerta('w', 'a2a3', linhas, 'b2b3'), true, '300 x 280 cp: menos de 2 pontos');
  assert.equal(respostaCerta('w', 'a2a3', linhas, 'c2c3'), false);
  assert.equal(respostaCerta('w', 'a2a3', linhas, 'h2h3'), false, 'fora das linhas salvas');
  assert.equal(respostaCerta('b', 'a7a6', [[{ cp: -300 }, 'a7a6'], [{ cp: -280 }, 'b7b6']], 'b7b6'), true, 'pretas');
  assert.equal(respostaCerta('w', 'a2a3', null, 'b2b3'), false);
});

test('lance: formato UCI e legalidade (com promoção)', () => {
  const fen = '8/4P3/8/8/8/8/k7/4K3 w - - 0 1';
  assert.equal(lanceLegal(fen, 'e7e8q'), true);
  assert.equal(lanceLegal(fen, 'e7e8n'), true);
  assert.equal(lanceLegal(fen, 'e7e8'), false, 'promoção sem a peça');
  assert.equal(lanceLegal(fen, 'e7e8k'), false);
  assert.equal(lanceLegal(fen, 'e1e3'), false);
  assert.equal(lanceLegal(fen, 'E1E2'), false);
  assert.equal(lanceLegal(fen, 'e1e2'), true);
});

test('Leitner: acertou sobe uma caixa (até a 5), errou volta para a 1; intervalos 1, 3, 7, 14, 30 dias', () => {
  const meiaNoite = dias => { const d = new Date(AGORA * 1000); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + dias); return d.getTime() / 1000; };
  assert.deepEqual(agendar(1, true, AGORA), { caixa: 2, proxima_em: meiaNoite(3) });
  assert.deepEqual(agendar(4, true, AGORA), { caixa: 5, proxima_em: meiaNoite(30) });
  assert.deepEqual(agendar(5, true, AGORA), { caixa: 5, proxima_em: meiaNoite(30) });
  assert.deepEqual(agendar(4, false, AGORA), { caixa: 1, proxima_em: meiaNoite(1) });
  assert.deepEqual(INTERVALOS_DIAS, [1, 3, 7, 14, 30]);
});

test('responder: acertar sobe de caixa e muda proxima_em; errar volta para a 1; fora do dia não conta', () => {
  const db = abrirBanco(':memory:');
  const uid = usuario(db, 'b@exemplo.invalid', 'bruno');
  sincronizarPartida(db, partida(db), AGORA);
  const p = proximoPuzzle(db, uid, AGORA);
  assert.equal(p.cor, 'b');
  assert.equal(p.solucao_uci, undefined, 'sem a solução');
  assert.equal(JSON.stringify(p).includes('g7g6'), false, 'nem escondida em outro campo');
  assert.deepEqual(p.ultimo, { from: 'f1', to: 'c4', san: 'Bc4' });

  const r = responderPuzzle(db, uid, p.id, 'g7g6', AGORA);
  assert.equal(r.certo, true);
  assert.equal(r.contou, true);
  assert.equal(r.caixa, 2);
  assert.equal(r.proximaEm, agendar(1, true, AGORA).proxima_em);
  assert.equal(r.solucao.san, 'g6');
  assert.match(r.explicacao, /mate/, 'explica o erro da partida');
  assert.equal(r.jogado.san, 'Cf6');
  assert.equal(proximoPuzzle(db, uid, AGORA), null, 'já respondido hoje');

  const repetida = responderPuzzle(db, uid, p.id, 'a7a6', AGORA + 60);
  assert.equal(repetida.contou, false, 'não estava vencido: não mexe na caixa');
  assert.equal(db.prepare('SELECT caixa FROM revisoes').get().caixa, 2);

  const depois = r.proximaEm + 1;
  assert.equal(proximoPuzzle(db, uid, depois).id, p.id, 'volta no dia marcado');
  const errada = responderPuzzle(db, uid, p.id, 'a7a6', depois);
  assert.equal(errada.certo, false);
  assert.equal(errada.caixa, 1);
  const rev = db.prepare('SELECT * FROM revisoes').get();
  assert.deepEqual([rev.caixa, rev.acertos, rev.erros], [1, 1, 1]);

  // Qe7 está nas linhas salvas a 1 centipeão da melhor: vale como acerto (tolerância de 2 pontos)
  const proxima = errada.proximaEm + 1;
  assert.equal(responderPuzzle(db, uid, p.id, 'd8e7', proxima).certo, true);
  assert.equal(resumoPuzzles(db, uid, proxima).sequencia, 1);
  db.prepare('UPDATE revisoes SET proxima_em = ?').run(proxima + 1);
  assert.equal(responderPuzzle(db, uid, p.id, 'a7a6', proxima + 1).certo, false);

  const resumo = resumoPuzzles(db, uid, proxima + 1);
  assert.equal(resumo.total, 1);
  assert.equal(resumo.hoje, 0);
  assert.equal(resumo.sequencia, 0, 'o último foi erro');
  assert.deepEqual(resumo.porTema.map(t => [t.tema, t.taxa]), [['defesa', 50]], '2 acertos e 2 erros');
});

/* ------------------------------------------------------------------ */
/* API: token, isolamento entre usuários, validação e limite           */
/* ------------------------------------------------------------------ */
async function servidor({ limites = {}, agora = () => AGORA } = {}) {
  const db = abrirBanco(':memory:');
  const generoso = { max: 1000, janelaMs: 60e3 };
  const roteador = criarRoteador({
    db, raiz: ROOT, agora,
    limites: { loginEmail: generoso, loginIp: generoso, cadastroIp: generoso, puzzleResposta: generoso, ...limites },
  });
  const srv = http.createServer(roteador);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pedir = async (p, { token, json, method } = {}) => {
    const h = {};
    if (token) h.Authorization = 'Bearer ' + token;
    if (json !== undefined || (method && method !== 'GET')) h['Content-Type'] = 'application/json';
    const r = await fetch(base + p, { method: method || (json !== undefined ? 'POST' : 'GET'), headers: h,
      body: json !== undefined ? JSON.stringify(json) : undefined });
    const texto = await r.text();
    return { status: r.status, headers: r.headers, corpo: texto ? JSON.parse(texto) : null };
  };
  const cadastrar = async (email, apelido) => {
    const r = await pedir('/api/auth/cadastro', { json: { email, senha: SENHA } });
    assert.equal(r.status, 201);
    if (apelido) assert.equal((await pedir('/api/contas', { token: r.corpo.token, json: { apelido } })).status, 201);
    return r.corpo.token;
  };
  return { db, pedir, cadastrar, fechar: () => srv.close() };
}

test('API: o usuário B não vê nem responde puzzle do A; tudo exige token', async () => {
  const s = await servidor();
  try {
    partida(s.db);                                          // analisada antes de alguém ligar a conta
    const tA = await s.cadastrar('a@exemplo.invalid', 'bruno');   // ligar a conta já gera os puzzles
    const tB = await s.cadastrar('b@exemplo.invalid', 'outra');

    const pA = await s.pedir('/api/puzzles/proximo', { token: tA });
    assert.equal(pA.status, 200);
    assert.equal(pA.corpo.hoje, 1);
    const id = pA.corpo.puzzle.id;
    assert.equal(JSON.stringify(pA.corpo).includes('g7g6'), false, 'a solução não vai antes da resposta');

    const pB = await s.pedir('/api/puzzles/proximo', { token: tB });
    assert.deepEqual(pB.corpo, { puzzle: null, hoje: 0 });
    assert.equal((await s.pedir('/api/puzzles/resumo', { token: tB })).corpo.total, 0);
    const rB = await s.pedir(`/api/puzzles/${id}/resposta`, { token: tB, json: { uci: 'g7g6' } });
    assert.equal(rB.status, 404);
    assert.equal(JSON.stringify(rB.corpo).includes('g7g6'), false);
    assert.equal((await s.pedir(`/api/puzzles/${id}/resposta`, { token: tB, json: { uci: 'zz' } })).status, 404,
      'puzzle de outro: 404 antes de validar o lance');
    assert.equal(s.db.prepare('SELECT caixa FROM revisoes').get().caixa, 1, 'B não mexeu na revisão do A');

    for (const rota of ['/api/puzzles/proximo', '/api/puzzles/resumo']) assert.equal((await s.pedir(rota)).status, 401);
    assert.equal((await s.pedir(`/api/puzzles/${id}/resposta`, { json: { uci: 'g7g6' } })).status, 401);
    assert.equal((await s.pedir('/api/puzzles/abc/resposta', { token: tA, json: { uci: 'g7g6' } })).status, 404);
    assert.equal((await s.pedir('/api/puzzles/999/resposta', { token: tA, json: { uci: 'g7g6' } })).status, 404);

    const ok = await s.pedir(`/api/puzzles/${id}/resposta`, { token: tA, json: { uci: 'g7g6' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.corpo.certo, true);
    assert.equal(ok.corpo.hoje, 0);
    assert.equal(ok.corpo.partida.hash.length > 0, true, 'para o botão "Ver na partida"');
    const resumo = (await s.pedir('/api/puzzles/resumo', { token: tA })).corpo;
    assert.equal(resumo.sequencia, 1);
    assert.equal(resumo.porCaixa[2], 1);

    // desligar a conta: os puzzles dela somem
    assert.equal((await s.pedir('/api/contas/bruno', { token: tA, method: 'DELETE' })).status, 204);
    assert.equal((await s.pedir('/api/puzzles/resumo', { token: tA })).corpo.total, 0);
  } finally { s.fechar(); }
});

test('API: lance inválido ou ilegal dá 400', async () => {
  const s = await servidor();
  try {
    partida(s.db);
    const t = await s.cadastrar('a@exemplo.invalid', 'bruno');
    const id = (await s.pedir('/api/puzzles/proximo', { token: t })).corpo.puzzle.id;
    for (const uci of ['zz', 'e2e9', 'G7G6', 'g7g6x', 'g7g6k', 123, null, ['g7g6'], 'a'.repeat(5000)]) {
      const r = await s.pedir(`/api/puzzles/${id}/resposta`, { token: t, json: { uci } });
      assert.equal(r.status, 400, JSON.stringify(uci).slice(0, 30));
    }
    assert.equal((await s.pedir(`/api/puzzles/${id}/resposta`, { token: t, json: {} })).status, 400, 'sem lance');
    assert.equal((await s.pedir(`/api/puzzles/${id}/resposta`, { token: t, json: { uci: 'e2e4' } })).status, 400, 'ilegal: peça das brancas');
    assert.equal((await s.pedir(`/api/puzzles/${id}/resposta`, { token: t, json: { uci: 'g8g6' } })).status, 400, 'ilegal');
    assert.equal(s.db.prepare('SELECT count(*) n FROM puzzle_respostas').get().n, 0, 'nada contou');
  } finally { s.fechar(); }
});

test('API: limite de respostas por minuto (429 com Retry-After)', async () => {
  const s = await servidor({ limites: { puzzleResposta: { max: 3, janelaMs: 60e3 } } });
  try {
    partida(s.db);
    const t = await s.cadastrar('a@exemplo.invalid', 'bruno');
    const outro = await s.cadastrar('b@exemplo.invalid', 'outra');
    const id = (await s.pedir('/api/puzzles/proximo', { token: t })).corpo.puzzle.id;
    for (let i = 0; i < 3; i++) {
      assert.notEqual((await s.pedir(`/api/puzzles/${id}/resposta`, { token: t, json: { uci: 'a7a6' } })).status, 429);
    }
    const r = await s.pedir(`/api/puzzles/${id}/resposta`, { token: t, json: { uci: 'g7g6' } });
    assert.equal(r.status, 429);
    assert.ok(+r.headers.get('retry-after') > 0);
    assert.equal((await s.pedir(`/api/puzzles/${id}/resposta`, { token: outro, json: { uci: 'g7g6' } })).status, 404,
      'o limite é por usuário');
  } finally { s.fechar(); }
});

test('migração 4: banco na versão 3 ganha as tabelas de puzzles sem perder dados', async () => {
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xadrez-')), 'v3.db');
  const v3 = abrirBanco(arq, { ateVersao: 3 });
  const uid = Number(v3.prepare("INSERT INTO usuarios (email, senha_hash) VALUES ('a@exemplo.invalid', 'x')").run().lastInsertRowid);
  v3.prepare('INSERT INTO usuario_contas (usuario_id, conta_id, principal) VALUES (?, ?, 1)').run(uid, garantirConta(v3, 'bruno').id);
  const id = partida(v3);
  assert.throws(() => v3.prepare('SELECT 1 FROM puzzles').get(), /no such table/);
  v3.close();

  const db = abrirBanco(arq);
  assert.equal(db.prepare("SELECT valor FROM meta WHERE chave = 'schema'").get().valor, '4');
  assert.equal(db.prepare('SELECT count(*) n FROM lances WHERE partida_id = ?').get(id).n, LANCES.length);
  assert.equal(await regerarSeMudou(db, () => {}, AGORA), 1, 'a primeira subida gera os puzzles das análises antigas');
  assert.deepEqual(puzzlesDe(db, uid).map(p => p.ply), [5]);
  db.close();
});
