// Login com token: senha, tokens, limite de tentativas, isolamento entre usuários e cabeçalhos.
//   node --test "tests/*.test.js"   (Node 22.5+)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseGame, gameHash } from '../core.js';
import fs from 'fs';
import os from 'os';
import { abrirBanco, salvarPartida, salvarAnalise, sincronizarContasDoConfig, garantirConta } from '../servidor/db.js';
import {
  hashSenha, conferirSenha, novoToken, hashToken, tokenDoPedido, validarCadastro, Limitador, TOKEN_RE,
} from '../servidor/auth.js';
import { criarRoteador } from '../servidor/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JSON_H = { 'Content-Type': 'application/json' };
const SENHA = 'cavalo-em-f3!';

async function servidor({ limites = {}, agora } = {}) {
  const db = abrirBanco(':memory:');
  const generoso = { max: 1000, janelaMs: 60e3 };
  const roteador = criarRoteador({
    db, raiz: ROOT, agora,
    estado: () => ({ motor: 'X', contas: db.prepare('SELECT apelido FROM contas').all() }),
    limites: { loginEmail: generoso, loginIp: generoso, cadastroIp: generoso, senhaUsuario: generoso, ...limites },
  });
  const srv = http.createServer(roteador);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pedir = async (p, { token, json, method, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = 'Bearer ' + token;
    if (json !== undefined || (method && method !== 'GET')) Object.assign(h, JSON_H);
    const r = await fetch(base + p, { method: method || (json !== undefined ? 'POST' : 'GET'), headers: h,
      body: json !== undefined ? JSON.stringify(json) : undefined });
    const texto = await r.text();
    return { status: r.status, headers: r.headers, corpo: texto ? JSON.parse(texto) : null };
  };
  const cadastrar = async (email, senha = SENHA, nome = 'Fulano') => {
    const r = await pedir('/api/auth/cadastro', { json: { email, senha, nome } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.token;
  };
  return { db, srv, pedir, cadastrar, fechar: () => srv.close() };
}

// Uma partida analisada entre "ana" (brancas) e "bruno" (pretas).
function partidaAnalisada(db, n = 1, brancas = 'ana', pretas = 'bruno') {
  const pgn = `[White "${brancas}"]\n[Black "${pretas}"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;
  const hash = gameHash(parseGame(pgn)) + 'x' + n;
  const id = salvarPartida(db, { hash, url: 'u' + n, pgn, brancas, pretas, fim: 1000 + n, resultado_brancas: 'win', resultado_pretas: 'checkmated' });
  const resumo = { w: { precisao: 90, contagem: {} }, b: { precisao: 40, contagem: {} } };
  salvarAnalise(db, id, { motor: 'M', nivel: 'normal', rank: 2, regras: 1, dados: { p: [] }, resumo, lances: [
    { ply: 0, cor: 'w', san: 'e4', peca: 'p', fase: 'abertura', classe: 'melhor', perda: 0, precisao: 100 },
    { ply: 1, cor: 'b', san: 'e5', peca: 'p', fase: 'abertura', classe: 'capivarada', perda: 50, precisao: 5 },
  ] });
  return hash;
}

/* ------------------------------------------------------------------ */
/* Peças de segurança isoladas                                         */
/* ------------------------------------------------------------------ */
test('senha: scrypt com sal, confere certo e recusa errada', async () => {
  const a = await hashSenha(SENHA), b = await hashSenha(SENHA);
  assert.match(a, /^scrypt\$32768\$8\$1\$/);
  assert.notEqual(a, b, 'sal diferente a cada hash');
  assert.ok(!a.includes(SENHA));
  assert.equal(await conferirSenha(SENHA, a), true);
  assert.equal(await conferirSenha(SENHA + 'x', a), false);
  assert.equal(await conferirSenha(SENHA, 'lixo'), false);
  assert.equal(await conferirSenha(SENHA, 'scrypt$1$1$1$AA==$AA=='), false, 'hash malformado não quebra');
  // acentos compostos diferentes viram a mesma senha
  assert.equal(await conferirSenha('mágico123', await hashSenha('mágico123')), true);
});

test('token: formato, hash e leitura do cabeçalho', () => {
  const { token, hash } = novoToken();
  assert.match(token, TOKEN_RE);
  assert.equal(hash, hashToken(token));
  assert.equal(hash.length, 64);
  assert.notEqual(novoToken().token, token);
  assert.equal(tokenDoPedido({ headers: { authorization: 'Bearer ' + token } }), token);
  for (const h of [undefined, token, 'Bearer', 'Bearer xa_curto', 'Basic ' + token, `Bearer ${token} x`, 'bearer ' + token]) {
    assert.equal(tokenDoPedido({ headers: { authorization: h } }), null, String(h));
  }
});

test('validação do cadastro', () => {
  assert.equal(validarCadastro({ email: 'a@b.com', senha: SENHA }), null);
  assert.match(validarCadastro({ email: 'sem-arroba', senha: SENHA }), /E-mail/);
  assert.match(validarCadastro({ email: 'a@b.com', senha: 'curta' }), /pelo menos 8/);
  assert.match(validarCadastro({ email: 'a@b.com', senha: 'x'.repeat(201) }), /no máximo/);
  assert.match(validarCadastro({ email: 'a@b.com', senha: 12345678 }), /Senha/);
  assert.match(validarCadastro({ email: ['a@b.com'], senha: SENHA }), /E-mail/);
  assert.match(validarCadastro({ email: '<script>@x.com', senha: SENHA }), /E-mail/);
});

test('limitador: bloqueia depois do máximo e libera quando a janela passa', () => {
  let t = 0;
  const l = new Limitador({ max: 3, janelaMs: 1000, agora: () => t });
  for (let i = 0; i < 3; i++) { assert.equal(l.bloqueado('x'), 0); l.registrar('x'); }
  assert.ok(l.bloqueado('x') > 0);
  assert.equal(l.bloqueado('y'), 0, 'cada chave conta separado');
  t = 1001;
  assert.equal(l.bloqueado('x'), 0);
  l.registrar('x'); l.limpar('x');
  assert.equal(l.bloqueado('x'), 0);
});

/* ------------------------------------------------------------------ */
/* Fluxo completo pela API                                             */
/* ------------------------------------------------------------------ */
test('cadastro, login, eu, sair: o banco nunca guarda senha nem token', async () => {
  const s = await servidor();
  try {
    const token = await s.cadastrar('Bruno@Exemplo.com');
    assert.match(token, TOKEN_RE);
    assert.equal((await s.pedir('/api/auth/cadastro', { json: { email: 'bruno@exemplo.com', senha: SENHA } })).status, 409,
      'mesmo e-mail com outra caixa');
    assert.equal((await s.pedir('/api/auth/cadastro', { json: { email: 'x@y.com', senha: '123' } })).status, 400);

    const u = s.db.prepare('SELECT * FROM usuarios').get();
    assert.equal(u.email, 'bruno@exemplo.com');
    assert.ok(!JSON.stringify(u).includes(SENHA));
    const tk = s.db.prepare('SELECT * FROM tokens').all();
    assert.ok(tk.every(t => t.hash !== token && !JSON.stringify(t).includes(token)), 'token só como hash');

    const eu = await s.pedir('/api/auth/eu', { token });
    assert.equal(eu.status, 200);
    assert.deepEqual(eu.corpo, { usuario: { id: u.id, email: 'bruno@exemplo.com', nome: 'Fulano' }, contas: [], principal: null });

    const login = await s.pedir('/api/auth/entrar', { json: { email: ' BRUNO@exemplo.com ', senha: SENHA } });
    assert.equal(login.status, 200);
    assert.notEqual(login.corpo.token, token, 'cada login, um token');

    assert.equal((await s.pedir('/api/auth/sair', { token, method: 'POST' })).status, 204);
    assert.equal((await s.pedir('/api/auth/eu', { token })).status, 401, 'token apagado não vale mais');
    assert.equal((await s.pedir('/api/auth/eu', { token: login.corpo.token })).status, 200, 'o outro continua valendo');
  } finally { s.fechar(); }
});

test('login errado: mensagem genérica igual para e-mail existente ou não', async () => {
  const s = await servidor();
  try {
    await s.cadastrar('a@a.com');
    const senhaErrada = await s.pedir('/api/auth/entrar', { json: { email: 'a@a.com', senha: 'errada123' } });
    const naoExiste = await s.pedir('/api/auth/entrar', { json: { email: 'z@z.com', senha: 'errada123' } });
    assert.equal(senhaErrada.status, 401);
    assert.equal(naoExiste.status, 401);
    assert.deepEqual(senhaErrada.corpo, naoExiste.corpo);
    for (const corpo of [{}, { email: 'a@a.com' }, { email: 5, senha: [] }, { email: 'a@a.com', senha: 'x'.repeat(5000) }]) {
      assert.equal((await s.pedir('/api/auth/entrar', { json: corpo })).status, 401, JSON.stringify(corpo).slice(0, 40));
    }
  } finally { s.fechar(); }
});

test('força bruta: a 6ª senha errada do mesmo e-mail dá 429 com Retry-After, até com a senha certa', async () => {
  const s = await servidor({ limites: { loginEmail: { max: 5, janelaMs: 15 * 60e3 } } });
  try {
    await s.cadastrar('a@a.com');
    for (let i = 0; i < 5; i++) assert.equal((await s.pedir('/api/auth/entrar', { json: { email: 'a@a.com', senha: 'errada' + i + 'xx' } })).status, 401);
    const r = await s.pedir('/api/auth/entrar', { json: { email: 'a@a.com', senha: SENHA } });
    assert.equal(r.status, 429);
    assert.ok(+r.headers.get('retry-after') > 0);
  } finally { s.fechar(); }
});

test('limite de cadastros por IP', async () => {
  const s = await servidor({ limites: { cadastroIp: { max: 2, janelaMs: 3600e3 } } });
  try {
    await s.cadastrar('a@a.com');
    await s.cadastrar('b@b.com');
    assert.equal((await s.pedir('/api/auth/cadastro', { json: { email: 'c@c.com', senha: SENHA } })).status, 429);
  } finally { s.fechar(); }
});

test('token vencido, malformado ou inventado dá 401', async () => {
  let agora = 1_000_000;
  const s = await servidor({ agora: () => agora });
  try {
    const token = await s.cadastrar('a@a.com');
    assert.equal((await s.pedir('/api/auth/eu', { token })).status, 200);
    for (const t of ['xa_' + 'A'.repeat(43), 'abc', token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')]) {
      assert.equal((await s.pedir('/api/auth/eu', { token: t })).status, 401);
    }
    agora += 31 * 86400;
    const r = await s.pedir('/api/auth/eu', { token });
    assert.equal(r.status, 401, 'venceu depois de 30 dias');
    assert.equal(r.headers.get('www-authenticate'), 'Bearer');
  } finally { s.fechar(); }
});

test('trocar senha: exige a atual e derruba os outros aparelhos', async () => {
  const s = await servidor();
  try {
    const t1 = await s.cadastrar('a@a.com');
    const t2 = (await s.pedir('/api/auth/entrar', { json: { email: 'a@a.com', senha: SENHA } })).corpo.token;
    assert.equal((await s.pedir('/api/auth/senha', { token: t1, json: { senhaAtual: 'errada123', novaSenha: 'nova-senha-1' } })).status, 403);
    assert.equal((await s.pedir('/api/auth/senha', { token: t1, json: { senhaAtual: SENHA, novaSenha: 'curta' } })).status, 400);
    assert.equal((await s.pedir('/api/auth/senha', { token: t1, json: { senhaAtual: SENHA, novaSenha: 'nova-senha-1' } })).status, 200);
    assert.equal((await s.pedir('/api/auth/eu', { token: t1 })).status, 200, 'quem trocou continua logado');
    assert.equal((await s.pedir('/api/auth/eu', { token: t2 })).status, 401, 'o outro aparelho saiu');
    assert.equal((await s.pedir('/api/auth/entrar', { json: { email: 'a@a.com', senha: SENHA } })).status, 401);
    assert.equal((await s.pedir('/api/auth/entrar', { json: { email: 'a@a.com', senha: 'nova-senha-1' } })).status, 200);
    assert.equal((await s.pedir('/api/auth/sair-de-todos', { token: t1, method: 'POST' })).status, 204);
    assert.equal((await s.pedir('/api/auth/eu', { token: t1 })).status, 401);
  } finally { s.fechar(); }
});

test('sem token, toda rota de dados dá 401', async () => {
  const s = await servidor();
  try {
    for (const [p, opts] of [['/api/partidas'], ['/api/partidas/abc'], ['/api/estatisticas/bruno'], ['/api/estado'], ['/api'],
      ['/api/contas', { json: { apelido: 'bruno' } }], ['/api/contas/bruno', { method: 'DELETE' }],
      ['/api/contas/bruno/atualizar', { method: 'POST' }], ['/api/minhas-contas/atualizar', { method: 'POST' }]]) {
      assert.equal((await s.pedir(p, opts)).status, 401, p);
    }
  } finally { s.fechar(); }
});

test('isolamento: cada usuário só vê as partidas, análises e estatísticas das próprias contas', async () => {
  const s = await servidor();
  try {
    const hAnaBruno = partidaAnalisada(s.db, 1, 'ana', 'bruno');
    const hCarlaDavi = partidaAnalisada(s.db, 2, 'carla', 'davi');
    const tBruno = await s.cadastrar('bruno@x.com');
    const tCarla = await s.cadastrar('carla@x.com');
    assert.equal((await s.pedir('/api/contas', { token: tBruno, json: { apelido: 'Bruno' } })).status, 201);
    assert.equal((await s.pedir('/api/contas', { token: tBruno, json: { apelido: 'bruno' } })).status, 200, 'repetido não duplica');
    assert.equal((await s.pedir('/api/contas', { token: tCarla, json: { apelido: 'carla' } })).status, 201);

    const doBruno = (await s.pedir('/api/partidas', { token: tBruno })).corpo.partidas;
    assert.deepEqual(doBruno.map(p => p.hash), [hAnaBruno]);
    assert.equal(doBruno[0].cor, 'b');
    assert.deepEqual((await s.pedir('/api/partidas', { token: tCarla })).corpo.partidas.map(p => p.hash), [hCarlaDavi]);

    assert.equal((await s.pedir('/api/partidas/' + hAnaBruno, { token: tBruno })).status, 200);
    assert.equal((await s.pedir('/api/partidas/' + hAnaBruno, { token: tCarla })).status, 404, 'análise de outro: 404');
    assert.equal((await s.pedir('/api/partidas?usuario=bruno', { token: tCarla })).status, 403);
    assert.equal((await s.pedir('/api/estatisticas/bruno', { token: tCarla })).status, 403);
    assert.equal((await s.pedir('/api/estatisticas/bruno', { token: tBruno })).corpo.lances, 1, 'só os lances do Bruno');
    assert.equal((await s.pedir('/api/contas/bruno/atualizar', { token: tCarla, method: 'POST' })).status, 404);
    assert.equal((await s.pedir('/api/contas/bruno', { token: tCarla, method: 'DELETE' })).status, 404);

    const estado = (await s.pedir('/api/estado', { token: tCarla })).corpo;
    assert.deepEqual(estado.contas.map(c => c.apelido), ['carla'], 'estado não revela contas dos outros');

    assert.deepEqual((await s.pedir('/api/auth/eu', { token: tBruno })).corpo.contas, ['bruno']);
    assert.equal((await s.pedir('/api/contas/bruno', { token: tBruno, method: 'DELETE' })).status, 204);
    assert.deepEqual((await s.pedir('/api/partidas', { token: tBruno })).corpo.partidas, []);
    assert.equal(s.db.prepare("SELECT ativa FROM contas WHERE apelido = 'bruno'").get().ativa, 0, 'sem ninguém: para de consultar');
  } finally { s.fechar(); }
});

test('contas: limite por usuário, apelido validado, conta do config continua ativa', async () => {
  const s = await servidor();
  try {
    sincronizarContasDoConfig(s.db, ['local']);
    const t = await s.cadastrar('a@a.com');
    for (const ruim of ['a', 'x y', '../etc', 'a'.repeat(31), 5, null]) {
      assert.equal((await s.pedir('/api/contas', { token: t, json: { apelido: ruim } })).status, 400, String(ruim));
    }
    for (const a of ['c1', 'c2', 'c3', 'c4', 'local']) assert.equal((await s.pedir('/api/contas', { token: t, json: { apelido: a } })).status, 201);
    assert.equal((await s.pedir('/api/contas', { token: t, json: { apelido: 'c6' } })).status, 409);
    await s.pedir('/api/contas/local', { token: t, method: 'DELETE' });
    assert.equal(s.db.prepare("SELECT ativa FROM contas WHERE apelido = 'local'").get().ativa, 1);
  } finally { s.fechar(); }
});

test('pedidos malformados não viram erro 500', async () => {
  const s = await servidor();
  try {
    const t = await s.cadastrar('a@a.com');
    const base = `http://127.0.0.1:${s.srv.address().port}`;
    const bruto = (p, body, headers = JSON_H) => fetch(base + p, { method: 'POST', headers: { ...headers, Authorization: 'Bearer ' + t }, body });
    assert.equal((await bruto('/api/contas', '{quebrado')).status, 400);
    assert.equal((await bruto('/api/contas', '[1,2]')).status, 400);
    assert.equal((await bruto('/api/contas', 'null')).status, 400);
    assert.equal((await bruto('/api/contas', JSON.stringify({ apelido: 'x'.repeat(20000) }))).status, 413);
    assert.equal((await bruto('/api/contas', '{"apelido":"ok"}', { 'Content-Type': 'text/plain' })).status, 403);
    assert.equal((await bruto('/api/contas', '{"apelido":"ok"}', { ...JSON_H, Origin: 'https://malicioso.com' })).status, 403);
    assert.equal((await fetch(base + '/api/partidas/%E0%A4%A')).status, 400);
    assert.equal((await s.pedir('/api/partidas/' + 'a'.repeat(100), { token: t })).status, 404);
    assert.equal((await s.pedir('/api/partidas?limite=-5&usuario=a%27--', { token: t })).status, 400);
  } finally { s.fechar(); }
});

test('cabeçalhos de segurança na página e na API', async () => {
  const s = await servidor();
  try {
    for (const p of ['/', '/api/auth/eu']) {
      const h = (await fetch(`http://127.0.0.1:${s.srv.address().port}${p}`)).headers;
      const csp = h.get('content-security-policy');
      assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/, p);
      assert.ok(!/(^|[\s;])'unsafe-eval'/.test(csp) && !/script-src[^;]*'unsafe-inline'/.test(csp), 'sem eval nem script inline');
      assert.match(csp, /frame-ancestors 'none'/);
      assert.equal(h.get('x-frame-options'), 'DENY');
      assert.equal(h.get('referrer-policy'), 'no-referrer');
      assert.equal(h.get('cross-origin-embedder-policy'), 'require-corp');
    }
    assert.equal((await fetch(`http://127.0.0.1:${s.srv.address().port}/docs/tasks/backlog.md`)).status, 404);
  } finally { s.fechar(); }
});

test('conta principal: a primeira vira principal, dá para trocar, remover promove outra', async () => {
  const s = await servidor();
  try {
    const t = await s.cadastrar('a@a.com');
    const eu = async () => (await s.pedir('/api/auth/eu', { token: t })).corpo;
    await s.pedir('/api/contas', { token: t, json: { apelido: 'primeira' } });
    await s.pedir('/api/contas', { token: t, json: { apelido: 'segunda' } });
    await s.pedir('/api/contas', { token: t, json: { apelido: 'terceira' } });
    assert.equal((await eu()).principal, 'primeira');

    const r = await s.pedir('/api/contas/Terceira/principal', { token: t, method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal((await eu()).principal, 'terceira');
    assert.equal(s.db.prepare('SELECT count(*) n FROM usuario_contas WHERE principal = 1').get().n, 1, 'só uma marcada');

    await s.pedir('/api/contas/terceira', { token: t, method: 'DELETE' });
    assert.equal((await eu()).principal, 'primeira', 'a mais antiga assume');
    await s.pedir('/api/contas/segunda', { token: t, method: 'DELETE' });
    assert.equal((await eu()).principal, 'primeira', 'tirar uma que não é principal não mexe');
    await s.pedir('/api/contas/primeira', { token: t, method: 'DELETE' });
    assert.equal((await eu()).principal, null);
    await s.pedir('/api/contas', { token: t, json: { apelido: 'nova' } });
    assert.equal((await eu()).principal, 'nova', 'voltou a ter conta: ela vira principal');
  } finally { s.fechar(); }
});

test('conta principal: só de conta que o próprio usuário acompanha', async () => {
  const s = await servidor();
  try {
    const tA = await s.cadastrar('a@a.com');
    const tB = await s.cadastrar('b@b.com');
    await s.pedir('/api/contas', { token: tA, json: { apelido: 'daA' } });
    await s.pedir('/api/contas', { token: tB, json: { apelido: 'daB' } });
    assert.equal((await s.pedir('/api/contas/daa/principal', { token: tB, method: 'POST' })).status, 404);
    assert.equal((await s.pedir('/api/contas/naoexiste/principal', { token: tB, method: 'POST' })).status, 404);
    assert.equal((await s.pedir('/api/contas/x%20y/principal', { token: tB, method: 'POST' })).status, 400);
    assert.equal((await s.pedir('/api/contas/daa/principal', { method: 'POST' })).status, 401);
    assert.equal((await s.pedir('/api/auth/eu', { token: tB })).corpo.principal, 'dab');
    assert.equal((await s.pedir('/api/auth/eu', { token: tA })).corpo.principal, 'daa', 'B não mexeu na de A');
  } finally { s.fechar(); }
});

test('migração 3: banco na versão 2 com contas já ligadas ganha a principal', () => {
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xadrez-')), 'v2.db');
  const v2 = abrirBanco(arq, { ateVersao: 2 });
  const novoUsuario = email => Number(v2.prepare("INSERT INTO usuarios (email, senha_hash) VALUES (?, 'x')").run(email).lastInsertRowid);
  const u1 = novoUsuario('a@a.com'), u2 = novoUsuario('b@b.com'), u3 = novoUsuario('c@c.com');
  const ligar = (u, apelido) => v2.prepare('INSERT INTO usuario_contas (usuario_id, conta_id) VALUES (?, ?)').run(u, garantirConta(v2, apelido).id);
  ligar(u1, 'um'); ligar(u1, 'dois'); ligar(u2, 'tres');
  v2.close();

  const db = abrirBanco(arq, { ateVersao: 3 });
  assert.equal(db.prepare("SELECT valor FROM meta WHERE chave = 'schema'").get().valor, '3');
  const principais = db.prepare(`SELECT uc.usuario_id, c.apelido FROM usuario_contas uc JOIN contas c ON c.id = uc.conta_id
    WHERE principal = 1 ORDER BY uc.usuario_id`).all().map(r => [r.usuario_id, r.apelido]);
  assert.deepEqual(principais, [[u1, 'um'], [u2, 'tres']], 'a mais antiga de cada usuário; quem não tem conta fica sem');
  assert.throws(() => db.prepare('UPDATE usuario_contas SET principal = 1 WHERE usuario_id = ?').run(u1), /UNIQUE/,
    'o banco não deixa ter duas principais');
  void u3;
  db.close();
});
