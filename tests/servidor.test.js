// Servidor: banco, fila, coletor do Chess.com, workers e HTTP. Precisa do Node 22.5+ (SQLite embutido).
//   node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseGame, gameHash, REGRAS_VERSAO } from '../core.js';
import {
  abrirBanco, garantirConta, salvarPartida, enfileirar, pegarDaFila, falhaNaFila, recuperarFila, estadoDaFila,
  listarPartidas, buscarAnalise, estatisticas, cacheDePosicoes,
} from '../servidor/db.js';
import { Coletor, proximoIntervalo, mesUrl } from '../servidor/coletor.js';
import { Analisadores } from '../servidor/analisador.js';
import { criarRoteador } from '../servidor/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOTOR_FALSO = { nome: 'MotorFalso', comando: process.execPath, args: [path.join(ROOT, 'tests', 'motor-falso.js')] };
const PGN = '[White "Ana"]\n[Black "Bruno"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
const AGORA = 1_800_000_000;

function partidaCC(n, fim, extra = {}) {
  return {
    url: `https://www.chess.com/game/live/${n}`, pgn: PGN, rules: 'chess', time_class: 'rapid', end_time: fim,
    white: { username: 'Ana', rating: 600, result: 'win' }, black: { username: 'Bruno', rating: 520, result: 'checkmated' },
    ...extra,
  };
}

function salvar(db, n = 1, fim = AGORA) {
  return salvarPartida(db, {
    hash: gameHash(parseGame(PGN)) + n, url: `u${n}`, pgn: PGN, brancas: 'ana', pretas: 'bruno', fim,
    resultado_brancas: 'win', resultado_pretas: 'checkmated', ritmo: 'rapid',
  });
}

test('fila: prioridade, recentes primeiro, não enfileira o que já tem análise boa', () => {
  const db = abrirBanco(':memory:');
  const velha = salvar(db, 1, AGORA - 5000), nova = salvar(db, 2, AGORA), urgente = salvar(db, 3, AGORA - 9000);
  enfileirar(db, velha, 'normal', 2, 0);
  enfileirar(db, nova, 'normal', 2, 0);
  enfileirar(db, urgente, 'normal', 2, 1);
  assert.equal(pegarDaFila(db).partida_id, urgente);
  assert.equal(pegarDaFila(db).partida_id, nova);
  assert.equal(estadoDaFila(db).rodando, 2);
  assert.equal(recuperarFila(db), 2, 'o que estava rodando volta quando o servidor reinicia');

  // falha 3x = desiste
  const j = pegarDaFila(db);
  falhaNaFila(db, j.partida_id, 'x');
  assert.equal(estadoDaFila(db).erro, undefined);
  db.prepare('UPDATE fila SET tentativas = 3').run();
  falhaNaFila(db, j.partida_id, 'x');
  assert.equal(estadoDaFila(db).erro, 1);

  db.prepare(`INSERT INTO analises (partida_id, motor, nivel, rank, regras, dados, resumo) VALUES (?, 'm', 'forte', 3, 1, '{}', '{}')`).run(velha);
  db.prepare('DELETE FROM fila').run();
  assert.equal(enfileirar(db, velha, 'normal', 2), false, 'já tem análise melhor');
  assert.equal(enfileirar(db, velha, 'maxima', 4), true, 'nível maior reanalisa');
});

test('cache de posições respeita o nível', () => {
  const db = abrirBanco(':memory:');
  const c = cacheDePosicoes(db, 'SF');
  c.set('k', 2, { best: 'e2e4', lines: [] });
  assert.equal(c.get('k', 3), null, 'pediu nível maior: não serve');
  assert.equal(c.get('k', 1).best, 'e2e4');
  c.set('k', 1, { best: 'd2d4', lines: [] });
  assert.equal(c.get('k', 2).best, 'e2e4', 'nível menor não sobrescreve');
  assert.equal(cacheDePosicoes(db, 'Outro').get('k', 0), null, 'cada motor tem o seu');
});

test('intervalo de consulta se adapta a quanto a pessoa joga', () => {
  assert.equal(proximoIntervalo(AGORA - 600, AGORA), 60);
  assert.equal(proximoIntervalo(AGORA - 86400, AGORA), 300);
  assert.equal(proximoIntervalo(null, AGORA), 1200);
  assert.match(mesUrl('bruno', Date.UTC(2026, 0, 5) / 1000), /\/games\/2026\/01$/);
});

test('coletor: importa, usa ETag (304) e põe só partidas novas na fila', async () => {
  const db = abrirBanco(':memory:');
  garantirConta(db, 'Bruno');
  const pedidos = [];
  let jogos = [partidaCC(1, AGORA - 100), partidaCC(2, AGORA - 86400 * 30)];   // a segunda é velha demais
  const mes = mesUrl('bruno', AGORA);
  const fetchFn = async (url, { headers }) => {
    pedidos.push({ url, etag: headers['If-None-Match'] });
    const resp = (status, body, h = {}) => ({ status, ok: status === 200, json: async () => body, headers: new Map(Object.entries(h)) });
    if (url.endsWith('/archives')) return resp(200, { archives: [mes] });
    if (url === mes) {
      const etag = `"v${jogos.length}"`;
      if (headers['If-None-Match'] === etag) return resp(304);
      return resp(200, { games: jogos }, { etag });
    }
    return resp(404);
  };
  let avisos = 0;
  let agora = AGORA;
  const col = new Coletor(db, { nivel: 'normal', diasParaTras: 7, fetchFn, agora: () => agora, aoEnfileirar: () => avisos++ });

  assert.equal(await col.ciclo(), 1);
  assert.equal(avisos, 1);
  assert.equal(pegarDaFila(db).prioridade, 1, 'acabou de terminar: prioridade alta');
  const conta = db.prepare('SELECT * FROM contas').get();
  assert.equal(conta.importada, 1);
  assert.equal(conta.proxima_consulta, AGORA + 60, 'jogou há pouco: volta em 1 min');

  assert.equal(await col.ciclo(), 0, 'antes da hora não consulta');
  agora += 61;
  assert.equal(await col.ciclo(), 0);
  assert.equal(pedidos.at(-1).etag, '"v2"', 'mandou o ETag');
  assert.equal(col.pedidos.naoMudou, 1);

  jogos = [...jogos, partidaCC(3, agora - 10)];
  agora += 61;
  assert.equal(await col.ciclo(), 1, 'partida nova entra');
});

test('vários workers em paralelo nunca pegam a mesma partida', async () => {
  const db = abrirBanco(':memory:');
  const ids = [1, 2, 3, 4, 5].map(n => salvar(db, n, AGORA - n));
  ids.forEach(id => enfileirar(db, id, 'lote', 0));
  const prontas = [];
  const a = new Analisadores(db, MOTOR_FALSO, { quantidade: 3, aoTerminar: r => prontas.push(r.job.partida_id) });
  a.iniciar();
  const t0 = Date.now();
  while (prontas.length < 5 && Date.now() - t0 < 20000) await new Promise(r => setTimeout(r, 50));
  await a.parar();
  assert.deepEqual([...prontas].sort(), [...ids].sort(), 'cada partida exatamente uma vez');
  assert.equal(db.prepare('SELECT count(*) n FROM analises').get().n, 5);
});

test('workers analisam a fila com um motor (falso) e gravam análise, lances e resumo', async () => {
  const db = abrirBanco(':memory:');
  garantirConta(db, 'bruno');
  const ids = [salvar(db, 1), salvar(db, 2, AGORA - 10)];
  ids.forEach(id => enfileirar(db, id, 'lote', 0));
  const prontas = [];
  // 1 worker: a segunda partida (mesmas posições) roda depois da primeira e tem que achar o cache.
  const a = new Analisadores(db, MOTOR_FALSO, { quantidade: 1, aoTerminar: r => prontas.push(r.job.partida_id) });
  a.iniciar();
  a.avisar();
  const t0 = Date.now();
  while (prontas.length < 2 && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 50));
  await a.parar();
  assert.equal(prontas.length, 2);
  assert.deepEqual(estadoDaFila(db), {}, 'fila vazia');

  const lista = listarPartidas(db, { apelido: 'bruno' });
  assert.equal(lista.length, 2);
  assert.equal(lista[0].cor, 'b');
  assert.equal(lista[0].resultado, 'D');
  assert.equal(lista[0].adversario, 'Ana', 'nome como no Chess.com, não em minúsculas');
  assert.equal(lista[0].motor, 'MotorFalso');
  const an = buscarAnalise(db, lista[0].hash);
  assert.equal(an.p.length, 8);
  assert.equal(db.prepare('SELECT count(*) n FROM lances').get().n, 14);
  assert.equal(db.prepare('SELECT max(regras) r FROM analises').get().r, REGRAS_VERSAO);
  assert.ok(a.cache.stats.acertos > 0, 'a segunda partida (mesmas posições) usou o cache');
  const st = estatisticas(db, 'bruno');
  assert.equal(st.partidas, 2);
  assert.equal(st.lances, 6);
});

// Sobe o roteador numa porta qualquer e devolve uma função de pedido.
async function servidorDeTeste(db) {
  const srv = http.createServer(criarRoteador({ db, raiz: ROOT, estado: () => ({ ok: 1 }) }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pedir = (p, opts = {}) => fetch(base + p, opts);
  return { srv, pedir };
}

test('HTTP: serve a página isolada e esconde banco, config e código do servidor', async () => {
  const db = abrirBanco(':memory:');
  const { srv, pedir } = await servidorDeTeste(db);
  try {
    const r = await pedir('/');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal((await pedir('/engine/stockfish-19-lite.wasm', { method: 'HEAD' })).headers.get('content-type'), 'application/wasm');

    for (const p of ['/data/xadrez.db', '/servidor/config.json', '/servidor/http.js', '/lib/%2e%2e/servidor/http.js',
      '/lib/..%2fservidor/db.js', '/.git/config', '/package.json', '/engine/nativo/stockfish.exe', '/tests/core.test.js',
      '/SERVIDOR/http.js', '/..%2f..%2fwindows/win.ini']) {
      assert.notEqual((await pedir(p)).status, 200, `não pode servir ${p}`);
    }
  } finally { srv.close(); }
});

test('API: sem login, os dados ficam fechados e os POST continuam protegidos', async () => {
  const db = abrirBanco(':memory:');
  const { srv, pedir } = await servidorDeTeste(db);
  try {
    assert.equal((await pedir('/api/partidas')).status, 401);
    assert.equal((await pedir('/api/estado')).status, 401);
    const json = { 'Content-Type': 'application/json' };
    assert.equal((await pedir('/api/contas', { method: 'POST', body: '{"apelido":"bruno"}' })).status, 403, 'sem JSON: recusa');
    assert.equal((await pedir('/api/contas', { method: 'POST', headers: { ...json, Origin: 'https://site-malicioso.com' },
      body: '{"apelido":"bruno"}' })).status, 403, 'outro site: recusa');
    assert.equal((await pedir('/api/contas', { method: 'POST', headers: json, body: '{"apelido":"bruno"}' })).status, 401);
    assert.equal(db.prepare('SELECT count(*) n FROM contas').get().n, 0, 'nada foi criado');
  } finally { srv.close(); }
});
