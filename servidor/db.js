// Banco de dados (SQLite embutido no Node 22+). Pensado para vários usuários:
//   contas      contas do Chess.com acompanhadas (de qualquer usuário do site)
//   partidas    cada partida uma vez só, mesmo que os dois jogadores usem o site
//   analises    avaliações do motor (o dado "caro") + resumo calculado pelas regras atuais
//   lances      um registro por lance, para estatísticas virarem consultas SQL
//   posicoes    cache de avaliações por posição (aberturas se repetem entre partidas)
//   fila        partidas esperando o motor, com prioridade
//   http_cache  ETag das respostas do Chess.com (para ele responder só "nada mudou")
//
// O SQL é simples de propósito: dá para trocar por Postgres sem reescrever a lógica.

import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';

const MIGRACOES = [
  // 1: estrutura inicial
  `
  CREATE TABLE usuarios (
    id         INTEGER PRIMARY KEY,
    nome       TEXT,
    criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE contas (
    id                INTEGER PRIMARY KEY,
    usuario_id        INTEGER REFERENCES usuarios(id),
    plataforma        TEXT NOT NULL DEFAULT 'chesscom',
    apelido           TEXT NOT NULL,              -- sempre em minúsculas
    ativa             INTEGER NOT NULL DEFAULT 1,
    importada         INTEGER NOT NULL DEFAULT 0, -- 1 depois da primeira busca do histórico
    ultima_partida    INTEGER,                    -- fim da partida mais recente (unix)
    proxima_consulta  INTEGER NOT NULL DEFAULT 0, -- quando consultar o Chess.com de novo (unix)
    criada_em         TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (plataforma, apelido)
  );

  CREATE TABLE partidas (
    id               INTEGER PRIMARY KEY,
    hash             TEXT NOT NULL UNIQUE,        -- gameHash() do core.js
    url              TEXT UNIQUE,
    plataforma       TEXT NOT NULL DEFAULT 'chesscom',
    pgn              TEXT NOT NULL,
    brancas          TEXT,                        -- apelido em minúsculas
    pretas           TEXT,
    rating_brancas   INTEGER,
    rating_pretas    INTEGER,
    resultado_brancas TEXT,                       -- win, resigned, timeout, agreed...
    resultado_pretas  TEXT,
    ritmo            TEXT,                        -- bullet, blitz, rapid, daily
    fim              INTEGER,                     -- unix
    criada_em        TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX partidas_brancas ON partidas(brancas, fim);
  CREATE INDEX partidas_pretas  ON partidas(pretas, fim);

  CREATE TABLE analises (
    partida_id    INTEGER PRIMARY KEY REFERENCES partidas(id) ON DELETE CASCADE,
    motor         TEXT NOT NULL,                  -- ex.: "Stockfish 19 (nativo)"
    nivel         TEXT NOT NULL,
    rank          INTEGER NOT NULL,
    regras        INTEGER NOT NULL,               -- REGRAS_VERSAO usada no resumo e nos lances
    dados         TEXT NOT NULL,                  -- JSON de serializeAnalysis()
    resumo        TEXT NOT NULL,                  -- JSON de gameSummary()
    duracao_ms    INTEGER,
    analisada_em  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE lances (
    partida_id  INTEGER NOT NULL REFERENCES partidas(id) ON DELETE CASCADE,
    ply         INTEGER NOT NULL,                 -- 0 = primeiro lance das brancas
    cor         TEXT NOT NULL,                    -- w | b
    san         TEXT NOT NULL,
    peca        TEXT NOT NULL,                    -- p n b r q k
    fase        TEXT,                             -- abertura | meio | final
    classe      TEXT,
    perda       REAL,                             -- pontos de % de vitória perdidos
    precisao    REAL,
    relogio     REAL,                             -- segundos restantes depois do lance
    PRIMARY KEY (partida_id, ply)
  );
  CREATE INDEX lances_classe ON lances(classe);

  CREATE TABLE posicoes (
    chave   TEXT NOT NULL,                        -- fenKey()
    motor   TEXT NOT NULL,
    rank    INTEGER NOT NULL,
    dados   TEXT NOT NULL,                        -- JSON { best, lines }
    PRIMARY KEY (chave, motor)
  );

  CREATE TABLE fila (
    partida_id  INTEGER PRIMARY KEY REFERENCES partidas(id) ON DELETE CASCADE,
    nivel       TEXT NOT NULL,
    prioridade  INTEGER NOT NULL DEFAULT 0,       -- maior primeiro (1 = acabou de terminar)
    estado      TEXT NOT NULL DEFAULT 'pendente', -- pendente | rodando | erro
    tentativas  INTEGER NOT NULL DEFAULT 0,
    erro        TEXT,
    criada_em   TEXT NOT NULL DEFAULT (datetime('now')),
    pega_em     TEXT
  );
  CREATE INDEX fila_ordem ON fila(estado, prioridade);

  CREATE TABLE http_cache (
    url            TEXT PRIMARY KEY,
    etag           TEXT,
    last_modified  TEXT,
    consultado_em  TEXT
  );
  `,
  // 2: login (e-mail + senha), tokens de acesso e contas por usuário
  `
  ALTER TABLE usuarios ADD COLUMN email TEXT;
  ALTER TABLE usuarios ADD COLUMN senha_hash TEXT;            -- scrypt$N$r$p$sal$hash
  CREATE UNIQUE INDEX usuarios_email ON usuarios(email);

  CREATE TABLE tokens (
    id          INTEGER PRIMARY KEY,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    hash        TEXT NOT NULL UNIQUE,                         -- SHA-256 do token (o token nunca é guardado)
    criado_em   INTEGER NOT NULL,                             -- unix
    expira_em   INTEGER NOT NULL,
    usado_em    INTEGER,
    aparelho    TEXT                                          -- User-Agent resumido
  );
  CREATE INDEX tokens_usuario ON tokens(usuario_id);

  CREATE TABLE usuario_contas (
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    conta_id    INTEGER NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
    criada_em   TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (usuario_id, conta_id)
  );
  CREATE INDEX usuario_contas_conta ON usuario_contas(conta_id);

  ALTER TABLE contas ADD COLUMN do_config INTEGER NOT NULL DEFAULT 0;   -- listada no config.json (modo local)
  `,
  // 3: conta principal de cada usuário (no máximo uma, garantido pelo índice)
  `
  ALTER TABLE usuario_contas ADD COLUMN principal INTEGER NOT NULL DEFAULT 0;
  UPDATE usuario_contas SET principal = 1
    WHERE rowid IN (SELECT min(rowid) FROM usuario_contas GROUP BY usuario_id);
  CREATE UNIQUE INDEX usuario_contas_principal ON usuario_contas(usuario_id) WHERE principal = 1;
  `,
  // 4: puzzles feitos com os erros do usuário e a revisão espaçada (Leitner) de cada um
  `
  CREATE TABLE puzzles (
    id           INTEGER PRIMARY KEY,
    usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    partida_id   INTEGER NOT NULL REFERENCES partidas(id) ON DELETE CASCADE,
    ply          INTEGER NOT NULL,                 -- o lance errado; a posição é a de antes dele
    fen          TEXT NOT NULL,
    solucao_uci  TEXT NOT NULL,                    -- melhor lance do motor
    linha        TEXT,                             -- linha do motor em UCI, começando pela solução
    classe       TEXT NOT NULL,                    -- erro | capivarada | perdida
    tema         TEXT,                             -- mate | material | defesa | posicional
    criado_em    INTEGER NOT NULL,                 -- unix
    UNIQUE (usuario_id, partida_id, ply)
  );
  CREATE INDEX puzzles_partida ON puzzles(partida_id);

  CREATE TABLE revisoes (
    puzzle_id   INTEGER PRIMARY KEY REFERENCES puzzles(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    caixa       INTEGER NOT NULL DEFAULT 1 CHECK (caixa BETWEEN 1 AND 5),
    proxima_em  INTEGER NOT NULL,                  -- unix; vencido quando proxima_em <= agora
    acertos     INTEGER NOT NULL DEFAULT 0,
    erros       INTEGER NOT NULL DEFAULT 0,
    ultima_em   INTEGER
  );
  CREATE INDEX revisoes_vencidas ON revisoes(usuario_id, proxima_em);

  -- histórico de respostas (sequência de acertos)
  CREATE TABLE puzzle_respostas (
    id          INTEGER PRIMARY KEY,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    puzzle_id   INTEGER NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
    uci         TEXT NOT NULL,
    certo       INTEGER NOT NULL,
    em          INTEGER NOT NULL
  );
  CREATE INDEX puzzle_respostas_usuario ON puzzle_respostas(usuario_id, id);
  `,
];

// ateVersao: só para testes de migração (abre o banco numa versão antiga).
export function abrirBanco(arquivo, { ateVersao = MIGRACOES.length } = {}) {
  if (arquivo !== ':memory:') fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS meta (chave TEXT PRIMARY KEY, valor TEXT)');
  const versao = +(db.prepare("SELECT valor FROM meta WHERE chave = 'schema'").get()?.valor || 0);
  for (let v = versao; v < ateVersao; v++) {
    transacao(db, () => {
      db.exec(MIGRACOES[v]);
      db.prepare("INSERT OR REPLACE INTO meta (chave, valor) VALUES ('schema', ?)").run(String(v + 1));
    });
  }
  return db;
}

export function transacao(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

/* ------------------------------------------------------------------ */
/* Contas                                                              */
/* ------------------------------------------------------------------ */
export function garantirConta(db, apelido, plataforma = 'chesscom') {
  apelido = apelido.trim().toLowerCase();
  db.prepare('INSERT OR IGNORE INTO contas (plataforma, apelido) VALUES (?, ?)').run(plataforma, apelido);
  return db.prepare('SELECT * FROM contas WHERE plataforma = ? AND apelido = ?').get(plataforma, apelido);
}

// Contas do config.json ficam sempre ativas; as demais só enquanto algum usuário acompanha.
export function sincronizarContasDoConfig(db, apelidos) {
  transacao(db, () => {
    db.prepare('UPDATE contas SET do_config = 0').run();
    for (const a of apelidos) {
      const c = garantirConta(db, a);
      db.prepare('UPDATE contas SET do_config = 1, ativa = 1 WHERE id = ?').run(c.id);
    }
    db.prepare(`UPDATE contas SET ativa = 0 WHERE do_config = 0
      AND NOT EXISTS (SELECT 1 FROM usuario_contas uc WHERE uc.conta_id = contas.id)`).run();
  });
}

export const contaPorApelido = (db, apelido, plataforma = 'chesscom') =>
  db.prepare('SELECT * FROM contas WHERE plataforma = ? AND apelido = ?').get(plataforma, apelido.toLowerCase());

export const contasParaConsultar = (db, agora) =>
  db.prepare('SELECT * FROM contas WHERE ativa = 1 AND proxima_consulta <= ? ORDER BY proxima_consulta').all(agora);

/* ------------------------------------------------------------------ */
/* Partidas e fila                                                     */
/* ------------------------------------------------------------------ */
// Grava a partida (se ainda não existe) e devolve o id.
export function salvarPartida(db, p) {
  db.prepare(`INSERT OR IGNORE INTO partidas
    (hash, url, plataforma, pgn, brancas, pretas, rating_brancas, rating_pretas,
     resultado_brancas, resultado_pretas, ritmo, fim)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    p.hash, p.url ?? null, p.plataforma || 'chesscom', p.pgn, p.brancas ?? null, p.pretas ?? null,
    p.rating_brancas ?? null, p.rating_pretas ?? null, p.resultado_brancas ?? null, p.resultado_pretas ?? null,
    p.ritmo ?? null, p.fim ?? null);
  return db.prepare('SELECT id FROM partidas WHERE hash = ?').get(p.hash).id;
}

// Põe na fila se ainda não tem análise com esse nível (ou melhor). Retorna true se entrou.
export function enfileirar(db, partidaId, nivel, rank, prioridade = 0) {
  const a = db.prepare('SELECT rank FROM analises WHERE partida_id = ?').get(partidaId);
  if (a && a.rank >= rank) return false;
  const r = db.prepare(`INSERT INTO fila (partida_id, nivel, prioridade) VALUES (?, ?, ?)
    ON CONFLICT (partida_id) DO UPDATE SET prioridade = max(prioridade, excluded.prioridade)`)
    .run(partidaId, nivel, prioridade);
  return r.changes > 0;
}

// Pega a próxima partida da fila (maior prioridade; empate: a que terminou por último).
export function pegarDaFila(db) {
  return transacao(db, () => {
    const job = db.prepare(`SELECT f.*, p.pgn, p.hash, p.url FROM fila f JOIN partidas p ON p.id = f.partida_id
      WHERE f.estado = 'pendente' ORDER BY f.prioridade DESC, p.fim DESC LIMIT 1`).get();
    if (!job) return null;
    db.prepare("UPDATE fila SET estado = 'rodando', pega_em = datetime('now'), tentativas = tentativas + 1 WHERE partida_id = ?")
      .run(job.partida_id);
    return job;
  });
}

export function falhaNaFila(db, partidaId, erro, maxTentativas = 3) {
  db.prepare(`UPDATE fila SET erro = ?, estado = CASE WHEN tentativas >= ? THEN 'erro' ELSE 'pendente' END
    WHERE partida_id = ?`).run(String(erro).slice(0, 500), maxTentativas, partidaId);
}

// Interrompida sem culpa da partida (servidor desligando): volta para a fila sem gastar tentativa.
export const devolverAFila = (db, partidaId) =>
  db.prepare("UPDATE fila SET estado = 'pendente', tentativas = max(0, tentativas - 1) WHERE partida_id = ?").run(partidaId);

// Ao subir o servidor: o que estava "rodando" quando ele caiu volta para a fila.
export const recuperarFila = db => db.prepare("UPDATE fila SET estado = 'pendente' WHERE estado = 'rodando'").run().changes;

export function estadoDaFila(db) {
  const rows = db.prepare('SELECT estado, count(*) n FROM fila GROUP BY estado').all();
  return Object.fromEntries(rows.map(r => [r.estado, r.n]));
}

/* ------------------------------------------------------------------ */
/* Análises e lances                                                   */
/* ------------------------------------------------------------------ */
// Grava análise + lances e tira da fila, tudo junto.
export function salvarAnalise(db, partidaId, { motor, nivel, rank, regras, dados, resumo, duracaoMs, lances }) {
  transacao(db, () => {
    db.prepare(`INSERT OR REPLACE INTO analises (partida_id, motor, nivel, rank, regras, dados, resumo, duracao_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(partidaId, motor, nivel, rank, regras, JSON.stringify(dados), JSON.stringify(resumo), duracaoMs ?? null);
    gravarLances(db, partidaId, lances);
    db.prepare('DELETE FROM fila WHERE partida_id = ?').run(partidaId);
  });
}

// Só o resultado das regras (reclassificação, sem motor).
export function atualizarResumo(db, partidaId, regras, resumo, lances) {
  transacao(db, () => {
    db.prepare('UPDATE analises SET regras = ?, resumo = ? WHERE partida_id = ?').run(regras, JSON.stringify(resumo), partidaId);
    gravarLances(db, partidaId, lances);
  });
}

function gravarLances(db, partidaId, lances) {
  db.prepare('DELETE FROM lances WHERE partida_id = ?').run(partidaId);
  const ins = db.prepare(`INSERT INTO lances (partida_id, ply, cor, san, peca, fase, classe, perda, precisao, relogio)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const l of lances) {
    ins.run(partidaId, l.ply, l.cor, l.san, l.peca, l.fase ?? null, l.classe ?? null,
      l.perda ?? null, l.precisao ?? null, l.relogio ?? null);
  }
}

export const analisesComRegrasAntigas = (db, regras) =>
  db.prepare(`SELECT a.partida_id, a.dados, p.pgn FROM analises a JOIN partidas p ON p.id = a.partida_id
    WHERE a.regras < ?`).all(regras);

/* ------------------------------------------------------------------ */
/* Cache de posições (por motor)                                       */
/* ------------------------------------------------------------------ */
export function cacheDePosicoes(db, motor) {
  const get = db.prepare('SELECT rank, dados FROM posicoes WHERE chave = ? AND motor = ?');
  const set = db.prepare(`INSERT INTO posicoes (chave, motor, rank, dados) VALUES (?, ?, ?, ?)
    ON CONFLICT (chave, motor) DO UPDATE SET rank = excluded.rank, dados = excluded.dados WHERE excluded.rank >= posicoes.rank`);
  const stats = { acertos: 0, faltas: 0 };
  return {
    stats,
    get(chave, rank) {
      const r = get.get(chave, motor);
      if (r && r.rank >= rank) { stats.acertos++; return JSON.parse(r.dados); }
      stats.faltas++;
      return null;
    },
    set(chave, rank, dados) { set.run(chave, motor, rank, JSON.stringify(dados)); },
  };
}

/* ------------------------------------------------------------------ */
/* Usuários, tokens e contas por usuário                               */
/* ------------------------------------------------------------------ */
export class ErroDeDados extends Error {
  constructor(codigo, msg) { super(msg); this.codigo = codigo; }
}

export const MAX_CONTAS_POR_USUARIO = 5;

export function criarUsuario(db, { email, nome, senhaHash }) {
  try {
    return Number(db.prepare('INSERT INTO usuarios (email, nome, senha_hash) VALUES (?, ?, ?)')
      .run(email, nome ?? null, senhaHash).lastInsertRowid);
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new ErroDeDados('email_em_uso', 'Este e-mail já tem cadastro.');
    throw e;
  }
}

export const usuarioPorEmail = (db, email) =>
  db.prepare('SELECT id, email, nome, senha_hash FROM usuarios WHERE email = ?').get(email);
export const usuarioPorId = (db, id) =>
  db.prepare('SELECT id, email, nome, senha_hash FROM usuarios WHERE id = ?').get(id);
export const trocarSenhaHash = (db, id, senhaHash) =>
  db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(senhaHash, id);

export function salvarToken(db, usuarioId, hash, { agora, expiraEm, aparelho }) {
  db.prepare('INSERT INTO tokens (usuario_id, hash, criado_em, expira_em, usado_em, aparelho) VALUES (?, ?, ?, ?, ?, ?)')
    .run(usuarioId, hash, agora, expiraEm, agora, aparelho ? String(aparelho).slice(0, 120) : null);
}

// Usuário dono de um token válido (ou undefined). Marca o uso no máximo uma vez por minuto.
export function usuarioDoToken(db, hash, agora) {
  const r = db.prepare(`SELECT t.id AS token_id, t.usado_em, u.id, u.email, u.nome
    FROM tokens t JOIN usuarios u ON u.id = t.usuario_id WHERE t.hash = ? AND t.expira_em > ?`).get(hash, agora);
  if (!r) return undefined;
  if (!r.usado_em || agora - r.usado_em > 60) db.prepare('UPDATE tokens SET usado_em = ? WHERE id = ?').run(agora, r.token_id);
  return { id: r.id, email: r.email, nome: r.nome };
}

export const apagarToken = (db, hash) => db.prepare('DELETE FROM tokens WHERE hash = ?').run(hash).changes;
export const apagarTokensDoUsuario = (db, usuarioId, excetoHash = null) =>
  db.prepare('DELETE FROM tokens WHERE usuario_id = ? AND hash IS NOT ?').run(usuarioId, excetoHash).changes;
export const apagarTokensVencidos = (db, agora) => db.prepare('DELETE FROM tokens WHERE expira_em <= ?').run(agora).changes;

export const contasDoUsuario = (db, usuarioId) => db.prepare(`SELECT c.apelido FROM usuario_contas uc
  JOIN contas c ON c.id = uc.conta_id WHERE uc.usuario_id = ? ORDER BY c.apelido`).all(usuarioId).map(r => r.apelido);

export const usuarioAcompanha = (db, usuarioId, apelido) => !!db.prepare(`SELECT 1 FROM usuario_contas uc
  JOIN contas c ON c.id = uc.conta_id WHERE uc.usuario_id = ? AND c.apelido = ?`).get(usuarioId, String(apelido).toLowerCase());

export function ligarConta(db, usuarioId, apelido) {
  return transacao(db, () => {
    const conta = garantirConta(db, apelido);
    const ja = db.prepare('SELECT 1 FROM usuario_contas WHERE usuario_id = ? AND conta_id = ?').get(usuarioId, conta.id);
    if (!ja) {
      const n = db.prepare('SELECT count(*) n FROM usuario_contas WHERE usuario_id = ?').get(usuarioId).n;
      if (n >= MAX_CONTAS_POR_USUARIO) {
        throw new ErroDeDados('limite_contas', `Você pode acompanhar no máximo ${MAX_CONTAS_POR_USUARIO} contas.`);
      }
      // a primeira conta do usuário já entra como principal
      db.prepare('INSERT INTO usuario_contas (usuario_id, conta_id, principal) VALUES (?, ?, ?)').run(usuarioId, conta.id, n === 0 ? 1 : 0);
    }
    if (!conta.ativa) db.prepare('UPDATE contas SET ativa = 1, proxima_consulta = 0 WHERE id = ?').run(conta.id);
    return { apelido: conta.apelido, nova: !ja };
  });
}

export function desligarConta(db, usuarioId, apelido) {
  return transacao(db, () => {
    const conta = contaPorApelido(db, apelido);
    if (!conta) return false;
    const r = db.prepare('DELETE FROM usuario_contas WHERE usuario_id = ? AND conta_id = ?').run(usuarioId, conta.id);
    // tirou a principal: a mais antiga das que sobraram assume
    db.prepare(`UPDATE usuario_contas SET principal = 1 WHERE usuario_id = ?
      AND NOT EXISTS (SELECT 1 FROM usuario_contas WHERE usuario_id = ? AND principal = 1)
      AND rowid = (SELECT min(rowid) FROM usuario_contas WHERE usuario_id = ?)`).run(usuarioId, usuarioId, usuarioId);
    db.prepare(`UPDATE contas SET ativa = 0 WHERE id = ? AND do_config = 0
      AND NOT EXISTS (SELECT 1 FROM usuario_contas WHERE conta_id = ?)`).run(conta.id, conta.id);
    return r.changes > 0;
  });
}

export const principalDoUsuario = (db, usuarioId) => db.prepare(`SELECT c.apelido FROM usuario_contas uc
  JOIN contas c ON c.id = uc.conta_id WHERE uc.usuario_id = ? AND uc.principal = 1`).get(usuarioId)?.apelido ?? null;

// Marca a conta como principal (só se for do usuário). Retorna false se ele não acompanha a conta.
export function definirPrincipal(db, usuarioId, apelido) {
  return transacao(db, () => {
    const conta = contaPorApelido(db, apelido);
    if (!conta || !db.prepare('SELECT 1 FROM usuario_contas WHERE usuario_id = ? AND conta_id = ?').get(usuarioId, conta.id)) return false;
    db.prepare('UPDATE usuario_contas SET principal = 0 WHERE usuario_id = ? AND principal = 1').run(usuarioId);
    db.prepare('UPDATE usuario_contas SET principal = 1 WHERE usuario_id = ? AND conta_id = ?').run(usuarioId, conta.id);
    return true;
  });
}

// A partida foi jogada por alguma conta que o usuário acompanha?
export const partidaDoUsuario = (db, usuarioId, hash) => !!db.prepare(`SELECT 1 FROM partidas p
  JOIN contas c ON c.apelido IN (p.brancas, p.pretas) AND c.plataforma = p.plataforma
  JOIN usuario_contas uc ON uc.conta_id = c.id
  WHERE p.hash = ? AND uc.usuario_id = ?`).get(hash, usuarioId);

/* ------------------------------------------------------------------ */
/* Consultas para a API                                                */
/* ------------------------------------------------------------------ */
const CC_EMPATES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const resultadoLetra = r => (r === 'win' ? 'V' : CC_EMPATES.has(r) ? 'E' : 'D');
// Nome como aparece no Chess.com (o banco guarda em minúsculas para comparar).
const nomeNoPgn = (pgn, tag, reserva) => (pgn.match(new RegExp(`\\[${tag} "([^"]*)"\\]`)) || [])[1] || reserva;

// Lista no formato que a página já usava (uma entrada por conta acompanhada em cada partida).
// usuarioId: só as contas que esse usuário acompanha (null = todas; uso interno e testes).
export function listarPartidas(db, { apelido = null, usuarioId = null, limite = 500 } = {}) {
  limite = Math.max(1, Math.min(1000, Math.floor(+limite) || 500));
  const rows = db.prepare(`
    SELECT p.*, a.nivel, a.rank, a.motor, a.resumo, a.analisada_em, c.apelido AS conta
    FROM partidas p
    JOIN analises a ON a.partida_id = p.id
    JOIN contas c ON c.apelido IN (p.brancas, p.pretas) AND c.plataforma = p.plataforma
    WHERE (? IS NULL OR c.apelido = ?)
      AND (? IS NULL OR c.id IN (SELECT conta_id FROM usuario_contas WHERE usuario_id = ?))
    ORDER BY p.fim DESC
    LIMIT ?`).all(apelido, apelido, usuarioId, usuarioId, limite);
  return rows.map(r => {
    const cor = r.brancas === r.conta ? 'w' : 'b';
    const adv = cor === 'w' ? 'b' : 'w';
    const resumo = JSON.parse(r.resumo);
    return {
      url: r.url, hash: r.hash, usuario: r.conta, fim: r.fim, ritmo: r.ritmo, cor,
      resultado: resultadoLetra(cor === 'w' ? r.resultado_brancas : r.resultado_pretas),
      rating: cor === 'w' ? r.rating_brancas : r.rating_pretas,
      adversario: cor === 'w' ? nomeNoPgn(r.pgn, 'Black', r.pretas) : nomeNoPgn(r.pgn, 'White', r.brancas),
      ratingAdv: cor === 'w' ? r.rating_pretas : r.rating_brancas,
      precisao: resumo[cor].precisao, precisaoAdv: resumo[adv].precisao, contagem: resumo[cor].contagem,
      nivel: r.nivel, rank: r.rank, motor: r.motor, analisadoEm: r.analisada_em,
    };
  });
}

export function buscarAnalise(db, hash) {
  const r = db.prepare(`SELECT p.url, p.hash, p.pgn, a.nivel, a.rank, a.motor, a.analisada_em, a.dados
    FROM partidas p JOIN analises a ON a.partida_id = p.id WHERE p.hash = ?`).get(hash);
  if (!r) return null;
  const { dados, analisada_em, ...rest } = r;
  return { ...rest, analisadoEm: analisada_em, ...JSON.parse(dados) };
}

// Erros graves por fase e por peça, por 100 lances (exemplo de estatística que agora é só SQL).
export function estatisticas(db, apelido) {
  apelido = apelido.toLowerCase();
  const base = `FROM lances l JOIN partidas p ON p.id = l.partida_id
    WHERE (p.brancas = ? AND l.cor = 'w') OR (p.pretas = ? AND l.cor = 'b')`;
  const grupo = col => db.prepare(`SELECT ${col} AS chave, count(*) AS lances,
      sum(l.classe IN ('erro','capivarada','perdida')) AS graves,
      round(avg(l.precisao), 1) AS precisao_media
    ${base} GROUP BY ${col}`).all(apelido, apelido);
  const total = db.prepare(`SELECT count(DISTINCT l.partida_id) AS partidas, count(*) AS lances ${base}`).get(apelido, apelido);
  const classes = db.prepare(`SELECT l.classe AS chave, count(*) AS n ${base} GROUP BY l.classe`).all(apelido, apelido);
  return { apelido, ...total, porFase: grupo('l.fase'), porPeca: grupo('l.peca'), classes };
}
