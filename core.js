// Núcleo compartilhado: motor, leitura de PGN, classificação, cache e Chess.com.
import { Chess } from './lib/chess.js';
export { Chess };

// Stockfish 19 Lite. Com a página isolada (sw.js), usa a versão com várias threads.
// Este arquivo roda no navegador e também no Node (servidor/).
// No servidor, o motor é o Stockfish nativo (servidor/motor.js).
const IN_BROWSER = typeof window !== 'undefined';
const MULTI = typeof SharedArrayBuffer !== 'undefined' && typeof self !== 'undefined' && self.crossOriginIsolated === true;
const ENGINE_PATH = MULTI ? 'engine/stockfish-19-lite.js' : 'engine/stockfish-19-lite-single.js';
const CORES = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
export const ENGINE = {
  name: 'Stockfish 19 Lite',
  threads: MULTI ? Math.max(1, Math.min(4, CORES - 1)) : 1,
  lines: 3,
};
const LS = typeof localStorage !== 'undefined' ? localStorage : null;

// Quanto o motor pensa em cada posição (o que chegar primeiro: profundidade ou tempo).
export const LEVELS = {
  lote:   { rank: 0, go: 'depth 12 movetime 300',  label: 'Lote' },
  rapida: { rank: 1, go: 'depth 16 movetime 500',  label: 'Rápida (até 0,5 s por lance)' },
  normal: { rank: 2, go: 'depth 24 movetime 1000', label: 'Normal (até 1 s por lance)' },
  forte:  { rank: 3, go: 'depth 30 movetime 3000', label: 'Forte (até 3 s por lance)' },
  maxima: { rank: 4, go: 'depth 40 movetime 5000', label: 'Máxima (até 5 s por lance)' },
};

/* ------------------------------------------------------------------ */
/* Categorias                                                          */
/* ------------------------------------------------------------------ */
export const CATS = {
  brilhante:  { label: 'Brilhante',      sym: '!!', color: '#1fb79d' },
  otima:      { label: 'Ótima',          sym: '!',  color: '#4a8de0' },
  melhor:     { label: 'Melhor',         sym: '★',  color: '#6aab3c' },
  excelente:  { label: 'Excelente',      sym: '✓',  color: '#8db640' },
  boa:        { label: 'Boa',            sym: '✓',  color: '#8b9b7d' },
  forcado:    { label: 'Forçado',        sym: '→',  color: '#8b9b7d' },
  imprecisao: { label: 'Imprecisão',     sym: '?!', color: '#e8b53f' },
  erro:       { label: 'Erro',           sym: '?',  color: '#e5822a' },
  perdida:    { label: 'Chance perdida', sym: '✗',  color: '#de5c46' },
  capivarada: { label: 'Capivarada',     sym: '??', color: '#cf3636' },
};
export const ORDER = Object.keys(CATS);
export const BAD = new Set(['erro', 'capivarada', 'perdida']);   // "erros graves"

export const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const pieceImg = (color, type) => `pieces/${color}${type.toUpperCase()}.svg`;
export const PIECE_NAME = { p: 'Peão', n: 'Cavalo', b: 'Bispo', r: 'Torre', q: 'Dama', k: 'Rei' };

export function badge(cls) {
  const c = CATS[cls];
  return `<span class="badge" style="background:${c.color}" title="${c.label}">${c.sym}</span>`;
}

export function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const EN_TO_PT = { N: 'C', Q: 'D', R: 'T', K: 'R' };
export const fmtSan = (san, pt) => (pt ? san.replace(/[NQRK]/g, c => EN_TO_PT[c]) : san);

/* ------------------------------------------------------------------ */
/* Motor (Stockfish em Web Worker) — um só, compartilhado              */
/* ------------------------------------------------------------------ */
// "Transporte" = como falar com o motor: Web Worker no navegador, processo filho no Node.
function workerTransport(path) {
  const w = new Worker(path);
  return {
    post: cmd => w.postMessage(cmd),
    onLine: cb => { w.onmessage = e => cb(String(e.data)); },
    onError: cb => { w.onerror = e => cb(new Error(e.message || 'não foi possível carregar o motor')); },
    close: () => w.terminate(),
  };
}

class Engine {
  // opts: { threads, hash (MB), lines (MultiPV) }. O servidor usa vários motores ao mesmo tempo.
  constructor(transport, opts = {}) {
    const threads = opts.threads ?? ENGINE.threads;
    const hash = opts.hash ?? 32;
    const multiPv = opts.lines ?? ENGINE.lines;
    this.handlers = new Set();
    this.queue = Promise.resolve();
    this.t = transport;
    this.ready = new Promise((resolve, reject) => {
      transport.onError(reject);
      transport.onLine(line => {
        for (const h of [...this.handlers]) h(line);
      });
      this.waitFor(l => l.startsWith('uciok'))
        .then(() => {
          if (threads > 1) this.send(`setoption name Threads value ${threads}`);
          this.send(`setoption name Hash value ${hash}`);
          this.send(`setoption name MultiPV value ${multiPv}`);
          this.send('isready');
          return this.waitFor(l => l.startsWith('readyok'));
        })
        .then(resolve);
      this.send('uci');
    });
  }

  send(cmd) { this.t.post(cmd); }

  waitFor(pred) {
    return new Promise(res => {
      const h = l => { if (pred(l)) { this.handlers.delete(h); res(l); } };
      this.handlers.add(h);
    });
  }

  stop() { this.send('stop'); }

  analyze(fen, go) {
    const run = () => new Promise(res => {
      const lines = {};
      const h = l => {
        if (l.startsWith('info') && l.includes(' score ') && l.includes(' pv ')) {
          const t = l.split(' ');
          if (t.includes('lowerbound') || t.includes('upperbound')) return;
          const at = k => { const i = t.indexOf(k); return i >= 0 ? t[i + 1] : null; };
          const si = t.indexOf('score');
          const pi = t.indexOf('pv');
          const mpv = +(at('multipv') || 1);
          lines[mpv] = {
            depth: +at('depth'),
            cp: t[si + 1] === 'cp' ? +t[si + 2] : null,
            mate: t[si + 1] === 'mate' ? +t[si + 2] : null,
            pv: t.slice(pi + 1),
          };
        } else if (l.startsWith('bestmove')) {
          this.handlers.delete(h);
          res({ best: l.split(' ')[1], lines });
        }
      };
      this.handlers.add(h);
      this.send('position fen ' + fen);
      this.send('go ' + go);
    });
    const p = this.queue.then(() => this.ready).then(run);
    this.queue = p.catch(() => {});
    return p;
  }
}

let engine = null;
let transportFactory = () => workerTransport(ENGINE_PATH);
function getEngine() {
  if (!engine) engine = new Engine(transportFactory());
  return engine;
}
// O Node troca o transporte por um processo filho.
export function useEngineTransport(factory) { transportFactory = factory; engine = null; }
// Motor independente (o servidor roda vários em paralelo, cada um com sua partida).
export const createEngine = (transport, opts) => new Engine(transport, opts);
// Motor próprio da página, separado do da análise (jogar contra o Stockfish não mexe nos jobs).
export const createPageEngine = opts => new Engine(transportFactory(), opts);
export function closeEngine() {
  if (engine && engine.t.close) engine.t.close();
  engine = null;
}

// Só uma análise usa o motor por vez: pedir um novo "token" interrompe a anterior.
let jobCounter = 0;
export const jobs = {
  claim() { jobCounter++; if (engine) engine.stop(); return jobCounter; },
  alive(t) { return t === jobCounter; },
};

/* ------------------------------------------------------------------ */
/* Leitura da partida                                                  */
/* ------------------------------------------------------------------ */
const PT_TO_EN = { C: 'N', D: 'Q', T: 'R', R: 'K', B: 'B' };

function ptToEn(tok) {
  return tok
    .replace(/^([CDTRB])/, c => PT_TO_EN[c])
    .replace(/=?([CDTB])([+#]?)$/, (_, p, s) => '=' + PT_TO_EN[p] + s);
}

function tokenize(text) {
  const headers = {};
  text.replace(/\[(\w+)\s+"([^"]*)"\]/g, (_, k, v) => { headers[k] = v; return ''; });

  let body = text
    .replace(/\[\w+\s+"[^"]*"\]/g, ' ')
    // comentários somem, mas o relógio [%clk h:mm:ss] vira um marcador "§décimos"
    .replace(/\{([^}]*)\}/g, (_, c) => {
      const m = c.match(/\[%clk\s+([\d:.]+)\]/);
      if (!m) return ' ';
      const secs = m[1].split(':').reduce((a, v) => a * 60 + +v, 0);
      return ` §${Math.round(secs * 10)} `;
    })
    .replace(/;[^\n]*/g, ' ');
  while (/\([^()]*\)/.test(body)) body = body.replace(/\([^()]*\)/g, ' ');
  body = body
    .replace(/\$\d+/g, ' ')
    .replace(/0-0-0/g, 'O-O-O')
    .replace(/0-0(?!-)/g, 'O-O')
    .replace(/e\.p\./g, ' ')
    .replace(/(\d+)\s*(\.\.\.|…|\.)/g, ' ');   // "12." "12..." "12…"

  const tokens = body.split(/\s+/)
    .map(t => t.replace(/[!?]+$/, '').replace(/^\.+/, ''))
    .filter(t => t && !/^(1-0|0-1|1\/2-1\/2|½-½|\*|\d+)$/.test(t));

  return { headers, tokens };
}

function phaseOf(fen, num) {
  if (num <= 12) return 'abertura';
  let mat = 0;
  for (const ch of fen.split(' ')[0]) mat += { q: 9, r: 5, b: 3, n: 3 }[ch.toLowerCase()] || 0;
  return mat <= 26 ? 'final' : 'meio';
}

// Foto da posição atual de um Chess (o formato de game.positions[i]).
function snapOf(g) {
  return {
    fen: g.fen(),
    stm: g.turn(),
    legal: g.moves().length,
    result: g.isCheckmate() ? (g.turn() === 'w' ? 'b' : 'w')
          : g.isDraw() ? 'draw' : null,
  };
}

// Lance do chess.js no formato de game.moves[i].
function moveOf(mv) {
  const num = +mv.before.split(' ')[5];
  return {
    san: mv.san, lan: mv.lan, from: mv.from, to: mv.to, color: mv.color,
    piece: mv.piece, captured: mv.captured || null, promotion: mv.promotion || null,
    num, phase: phaseOf(mv.before, num), clock: null,
  };
}

function tryPlay(tokens, mode, startFen) {
  let g;
  try { g = startFen ? new Chess(startFen) : new Chess(); }
  catch { return { ok: false, idx: 0, token: '[FEN]' }; }

  const snap = () => snapOf(g);

  const positions = [snap()];
  const moves = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i][0] === '§') {
      if (moves.length) moves[moves.length - 1].clock = +tokens[i].slice(1) / 10;
      continue;
    }
    const tok = mode === 'pt' ? ptToEn(tokens[i]) : tokens[i];
    let mv;
    try { mv = g.move(tok); } catch { mv = null; }
    if (!mv) return { ok: false, idx: i, token: tokens[i], fullmove: +g.fen().split(' ')[5], color: g.turn() };
    moves.push(moveOf(mv));
    positions.push(snap());
  }
  return { ok: true, positions, moves };
}

/* ------------------------------------------------------------------ */
/* Variantes: "e se eu tivesse jogado outro lance?"                    */
/* ------------------------------------------------------------------ */
// Uma variante tem o mesmo formato de uma partida (positions, moves, headers), então
// analyzeGame, classify e explainMove funcionam nela. A partida original não é tocada:
// a primeira posição é uma cópia (com a avaliação que já tinha).
//   base: índice da posição da partida de onde a variante sai · cur: posição mostrada
export function criarVariante(game, ply, uci) {
  const P = game.positions[ply];
  if (!P) return null;
  const v = { base: ply, headers: game.headers, startFen: P.fen, positions: [{ ...P }], moves: [], cur: 0 };
  return adicionarLance(v, 0, uci) ? v : null;
}

// Joga `uci` a partir da posição idx da variante (o que vinha depois de idx é descartado).
export function adicionarLance(v, idx, uci) {
  const P = v.positions[idx];
  if (!P || typeof uci !== 'string') return false;
  const g = new Chess(P.fen);
  let mv;
  try { mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return false; }
  if (!mv) return false;
  v.moves.length = idx;
  v.positions.length = idx + 1;
  v.moves.push(moveOf(mv));
  v.positions.push(snapOf(g));
  v.cur = idx + 1;
  return true;
}

export function parseGame(text) {
  const { headers, tokens } = tokenize(text);
  if (!tokens.some(t => t[0] !== '§')) throw new Error('Não encontrei nenhum lance. Cole a partida no campo acima.');

  const ptHint = tokens.some(t => /^[CDT][a-h1-8x]/.test(t) || /=?[CDT][+#]?$/.test(t) && /[a-h][18]/.test(t));
  const modes = ptHint ? ['pt', 'en'] : ['en', 'pt'];
  const startFen = headers.FEN || null;

  let worst = null;
  for (const mode of modes) {
    const r = tryPlay(tokens, mode, startFen);
    if (r.ok) return { ...r, headers, mode, startFen };
    if (!worst || r.idx > worst.idx) worst = r;
  }
  const quem = worst.color === 'w' ? 'das brancas' : 'das pretas';
  throw new Error(`Lance inválido: "${worst.token}" (lance ${worst.fullmove} ${quem}). Confira a anotação.`);
}

/* ------------------------------------------------------------------ */
/* Avaliação e classificação                                           */
/* ------------------------------------------------------------------ */
function toWhite(line, stm) {
  const s = stm === 'w' ? 1 : -1;
  return {
    cp: line.cp == null ? null : line.cp * s,
    mate: line.mate == null ? null : line.mate * s,
  };
}

// Probabilidade de vitória das brancas (0–100), mesma curva usada pelo Lichess.
export function winPct(ev) {
  if (!ev) return 50;
  if (ev.result) return ev.result === 'w' ? 100 : ev.result === 'b' ? 0 : 50;
  if (ev.mate != null) return ev.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, ev.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function fmtEval(ev) {
  if (!ev) return '…';
  if (ev.result) return ev.result === 'w' ? '1-0' : ev.result === 'b' ? '0-1' : '½-½';
  if (ev.mate != null) return (ev.mate > 0 ? '+M' : '-M') + Math.abs(ev.mate);
  const v = ev.cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

function isSacrifice(fenBefore, m) {
  if (m.piece === 'p' || m.piece === 'k') return false;
  const g = new Chess(fenBefore);
  g.move({ from: m.from, to: m.to, promotion: m.promotion || undefined });
  const opp = m.color === 'w' ? 'b' : 'w';
  const defenders = g.attackers(m.to, m.color);
  let attackers = g.attackers(m.to, opp).map(sq => g.get(sq).type);
  if (defenders.length) attackers = attackers.filter(t => t !== 'k');
  if (!attackers.length) return false;
  const pieceVal = VAL[m.promotion || m.piece];
  const gained = m.captured ? VAL[m.captured] : 0;
  const cheapest = Math.min(...attackers.map(t => VAL[t]));
  const lost = defenders.length ? pieceVal - cheapest : pieceVal;
  return lost - gained >= 2;
}

function moveAccuracy(loss) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

function classify(game, i) {
  const P = game.positions[i], Q = game.positions[i + 1], m = game.moves[i];
  if (!P.eval || !Q.eval) return;
  const mine = w => (m.color === 'w' ? w : 100 - w);
  const wBefore = mine(winPct(P.eval));
  const wAfter = mine(winPct(Q.eval));
  const isBest = !!P.best && m.lan === P.best;
  const loss = isBest ? 0 : Math.max(0, wBefore - wAfter);
  const prev = game.moves[i - 1];

  let cls;
  if (P.legal === 1) cls = 'forcado';
  else if (isBest) {
    cls = 'melhor';
    const isRecapture = m.captured && prev && prev.captured && prev.to === m.to;
    if (P.second && !isRecapture && wBefore - mine(winPct(P.second)) >= 15 && wAfter >= 35) cls = 'otima';
  }
  else if (loss < 2) cls = 'excelente';
  else if (loss < 5) cls = 'boa';
  else if (loss < 10) cls = 'imprecisao';
  else if (loss < 20) cls = 'erro';
  else cls = 'capivarada';

  if (['melhor', 'otima', 'excelente'].includes(cls) && wAfter >= 45 && wBefore < 97 && isSacrifice(P.fen, m)) {
    cls = 'brilhante';
  }

  if (prev && ['erro', 'capivarada'].includes(prev.cls) && ['imprecisao', 'erro', 'capivarada'].includes(cls)
      && wBefore >= 60 && loss >= 10 && wAfter >= 35) {
    cls = 'perdida';
  }

  m.cls = cls;
  m.loss = loss;
  m.wBefore = wBefore;
  m.acc = moveAccuracy(loss);
  m.bestSan = P.best && !isBest ? uciToSan(P.fen, P.best) : null;
}

function uciToSan(fen, uci) {
  try {
    const g = new Chess(fen);
    return g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch { return uci; }
}

export function pvToSan(fen, pv, pt, max = 6) {
  const g = new Chess(fen);
  const out = [];
  for (const uci of pv.slice(0, max)) {
    try {
      const mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      const n = +mv.before.split(' ')[5];
      out.push((mv.color === 'w' ? n + '. ' : (out.length ? '' : n + '... ')) + fmtSan(mv.san, pt));
    } catch { break; }
  }
  return out.join(' ');
}

/* ------------------------------------------------------------------ */
/* Explicar por que um lance é bom ou ruim                             */
/* ------------------------------------------------------------------ */
const PIECE_WORDS = {
  p: ['peão', 'peões', 'm'], n: ['cavalo', 'cavalos', 'm'], b: ['bispo', 'bispos', 'm'],
  r: ['torre', 'torres', 'f'], q: ['dama', 'damas', 'f'], k: ['rei', 'reis', 'm'],
};
const NUM = { m: ['', 'um', 'dois', 'três', 'quatro'], f: ['', 'uma', 'duas', 'três', 'quatro'] };

function countMaterial(fen) {
  const c = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) {
    const t = ch.toLowerCase();
    if (t in c.w) c[ch === t ? 'b' : 'w'][t]++;
  }
  return c;
}
const matValue = c => c.p + 3 * c.n + 3 * c.b + 5 * c.r + 9 * c.q;
export const balance = (fen, side) => {
  const c = countMaterial(fen);
  return matValue(c[side]) - matValue(c[side === 'w' ? 'b' : 'w']);
};

// Joga a linha do motor até a posição "acalmar" (sem capturas nem xeque pendentes).
export function playLine(fen, pv, minPlies = 3, maxPlies = 10) {
  const g = new Chess(fen);
  for (let k = 0; k < pv.length && k < maxPlies; k++) {
    const uci = pv[k];
    const isCapture = !!g.get(uci.slice(2, 4)) || (g.get(uci.slice(0, 2))?.type === 'p' && uci[0] !== uci[2]);
    if (k >= minPlies && !isCapture && !g.inCheck()) break;
    try { g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { break; }
  }
  return g.fen();
}

function piecesText(counts, withArticle = true) {
  const parts = [];
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    const n = counts[t] || 0;
    if (n <= 0) continue;
    const [sing, plur, gen] = PIECE_WORDS[t];
    if (n === 1) parts.push(withArticle && t !== 'p' ? `${gen === 'f' ? 'a' : 'o'} ${sing}` : `${NUM[gen][1]} ${sing}`);
    else parts.push(`${NUM[gen][n] || n} ${plur}`);
  }
  if (parts.length <= 1) return parts[0] || '';
  return parts.slice(0, -1).join(', ') + ' e ' + parts[parts.length - 1];
}

function lostPieces(fenA, fenB, side) {
  const a = countMaterial(fenA)[side], b = countMaterial(fenB)[side];
  const out = {};
  for (const t of Object.keys(a)) if (a[t] - b[t] > 0) out[t] = a[t] - b[t];
  return out;
}

// Que tática a resposta do adversário usa? (garfo, ataque duplo, peça sem defesa)
function tacticOf(fen, uci, victim) {
  const g = new Chess(fen);
  let mv;
  try { mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
  if (mv.captured) {
    const before = new Chess(fen);
    if (!before.attackers(mv.to, victim).length) return { kind: 'hanging', piece: mv.captured, sq: mv.to };
  }
  const attackerVal = VAL[mv.promotion || mv.piece] || 0;
  const targets = [];
  for (const row of g.board()) for (const p of row) {
    if (!p || p.color !== victim || !g.attackers(p.square, mv.color).includes(mv.to)) continue;
    if (p.type === 'k') { targets.push(p); continue; }
    if (VAL[p.type] >= 3 && (VAL[p.type] > attackerVal || !g.attackers(p.square, victim).length)) targets.push(p);
  }
  if (targets.length >= 2) {
    const check = targets.some(t => t.type === 'k');
    return { kind: mv.piece === 'n' ? 'garfo' : check ? 'duplo-xeque' : 'duplo' };
  }
  return null;
}

export function explainMove(game, i, pt) {
  const m = game.moves[i], P = game.positions[i], Q = game.positions[i + 1];
  if (!m || !m.cls || !P.eval || !Q.eval) return null;
  const side = m.color, opp = side === 'w' ? 'b' : 'w';
  const quem = side === 'w' ? 'as brancas' : 'as pretas';
  const mateFor = ev => (ev && ev.mate != null ? (ev.mate > 0 ? 'w' : 'b') : null);
  const good = ['brilhante', 'otima', 'melhor', 'excelente', 'boa', 'forcado'].includes(m.cls);
  const reply = Q.pv && Q.pv.length ? pvToSan(Q.fen, Q.pv, pt, 1) : '';
  const out = [];
  let threat = false;   // true = vale mostrar a seta vermelha com a resposta do adversário

  if (Q.eval.result) return null;   // xeque-mate ou empate: o comentário já diz

  // 1) Mates
  if (mateFor(Q.eval) === opp) {
    const n = Math.abs(Q.eval.mate);
    return { text: `Permite mate em ${n}: <span class="pv">${pvToSan(Q.fen, Q.pv, pt, n * 2 - 1)}</span>.`, threat: true };
  }
  if (mateFor(Q.eval) === side && good) return { text: `Força mate em ${Math.abs(Q.eval.mate)}.`, threat: false };
  if (mateFor(P.eval) === side && mateFor(Q.eval) !== side) {
    const n = Math.abs(P.eval.mate);
    out.push(`Havia mate em ${n}: <span class="pv">${pvToSan(P.fen, P.pv, pt, n * 2 - 1)}</span>.`);
  }

  // 2) Material
  const b0 = balance(P.fen, side);
  const endPlayed = Q.pv && Q.pv.length ? playLine(Q.fen, Q.pv) : Q.fen;
  const b1 = balance(endPlayed, side);
  const endBest = P.pv && P.pv.length ? playLine(P.fen, P.pv) : P.fen;
  const bBest = balance(endBest, side);

  if (good) {
    if (b1 - b0 >= 2) {
      const won = piecesText(lostPieces(P.fen, endPlayed, opp));
      if (won) out.push(`Ganha ${won}.`);
    }
    return out.length ? { text: out.join(' '), threat: false } : null;
  }

  if (b0 - b1 >= 2 && bBest - b1 >= 2) {
    threat = true;
    const lost = lostPieces(P.fen, endPlayed, side);
    const took = lostPieces(P.fen, endPlayed, opp);
    const lostTxt = piecesText(lost);
    const tookTxt = piecesText(took, false);
    const what = tookTxt ? `entregam ${lostTxt} e recebem só ${tookTxt}` : `perdem ${lostTxt}`;
    const t = Q.pv && Q.pv.length ? tacticOf(Q.fen, Q.pv[0], side) : null;
    if (t && t.kind === 'hanging') {
      const w = PIECE_WORDS[t.piece];
      out.push(`${w[2] === 'f' ? 'A' : 'O'} ${w[0]} em ${t.sq} fica sem defesa: depois de <b>${reply}</b>, ${quem} ${what}.`);
    } else if (t) {
      const nome = { garfo: 'um garfo de cavalo', duplo: 'um ataque duplo', 'duplo-xeque': 'um ataque duplo com xeque' }[t.kind];
      out.push(`<b>${reply}</b> é ${nome}: ${quem} ${what}.`);
    } else if (lostTxt) {
      out.push(`Depois de <b>${reply}</b>, ${quem} ${what}.`);
    }
  }

  if (bBest - b0 >= 2 && bBest - b1 >= 2 && m.bestSan) {
    const won = piecesText(lostPieces(P.fen, endBest, opp));
    if (won) out.push(`<b>${fmtSan(m.bestSan, pt)}</b> ganhava ${won}.`);
  }

  // 3) Rei e roque
  if (!out.length && m.piece === 'k' && !/O-O/.test(m.san)) {
    const rights = P.fen.split(' ')[2];
    if ((side === 'w' && /[KQ]/.test(rights)) || (side === 'b' && /[kq]/.test(rights))) {
      out.push('Mover o rei agora tira o direito de rocar e deixa ele mais exposto.');
    }
  }

  // 4) Sem material nem mate: fala do próprio lance (o melhor lance já aparece na linha de baixo)
  if (!out.length && m.loss >= 5) {
    // a avaliação é sempre do ponto de vista das brancas: lance ruim das pretas faz o número subir
    const drop = side === 'w'
      ? `a avaliação cai de ${fmtEval(P.eval)} para ${fmtEval(Q.eval)}`
      : `a avaliação sobe de ${fmtEval(P.eval)} para ${fmtEval(Q.eval)}, a favor das brancas`;
    if (m.cls === 'perdida') out.push(`O adversário tinha acabado de errar, mas este lance deixa a chance passar: ${drop}.`);
    else out.push(`Este lance piora a posição: ${drop}.`);
    // a resposta do adversário só entra se for forçante (xeque ou captura)
    if (reply && /[+#x]/.test(reply)) {
      out.push(`Agora ${side === 'w' ? 'as pretas' : 'as brancas'} têm <b>${reply}</b>.`);
      threat = true;
    }
  }
  return out.length ? { text: out.join(' '), threat } : null;
}

// Precisão da partida, mesma fórmula publicada pelo Lichess:
// média ponderada pela "volatilidade" da partida + média harmônica (que pune muito as capivaradas).
function lichessMoveAcc(before, after) {
  if (after >= before) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
  return Math.min(100, Math.max(0, raw + 1));
}

function stdDev(xs) {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length);
}

export function playerAccuracy(game, color) {
  // só as posições já avaliadas (durante a análise, vai crescendo)
  const vals = [];
  for (const p of game.positions) { if (!p.eval) break; vals.push(winPct(p.eval)); }
  const moves = vals.length - 1;
  if (moves < 1) return null;

  const ws = Math.min(8, Math.max(2, Math.floor(moves / 10)));
  const windows = [];
  for (let i = 0; i < Math.min(ws, vals.length) - 2; i++) windows.push(vals.slice(0, ws));
  for (let i = 0; i + ws <= vals.length; i++) windows.push(vals.slice(i, i + ws));
  if (vals.length < ws) windows.push(vals.slice());
  const weights = windows.map(w => Math.min(12, Math.max(0.5, stdDev(w))));

  let wSum = 0, wAcc = 0, inv = 0, n = 0;
  for (let i = 0; i < moves; i++) {
    if (game.moves[i].color !== color) continue;
    const before = color === 'w' ? vals[i] : 100 - vals[i];
    const after = color === 'w' ? vals[i + 1] : 100 - vals[i + 1];
    const acc = lichessMoveAcc(before, after);
    const w = weights[i] ?? 0.5;
    wSum += w; wAcc += acc * w;
    inv += 1 / Math.max(1, acc);
    n++;
  }
  if (!n) return null;
  return (wAcc / wSum + n / inv) / 2;
}

/* ------------------------------------------------------------------ */
/* Guardar análises: cache do navegador e arquivos JSON do servidor     */
/* ------------------------------------------------------------------ */
// Sobe este número sempre que mudar a classificação, a precisão ou as explicações:
// o servidor reclassifica as análises antigas a partir das avaliações salvas (sem rodar o motor).
export const REGRAS_VERSAO = 1;

// Chave de uma posição para o cache compartilhado: peças, vez, roques e en passant
// (sem os contadores de lances, que não mudam a avaliação do motor).
export const fenKey = fen => fen.split(' ').slice(0, 4).join(' ');

const CACHE_PREFIX = 'xa2:';   // xa2 = Stockfish 19 (as análises do 17.1 são descartadas)
if (LS) {
  try { Object.keys(LS).filter(k => k.startsWith('xa1:')).forEach(k => LS.removeItem(k)); } catch { /* ignora */ }
}

// Identidade de uma partida: a mesma no navegador e no servidor (coluna partidas.hash).
export function gameHash(game) {
  const s = (game.startFen || '') + '|' + game.moves.map(m => m.lan).join(' ');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36) + s.length.toString(36);
}

function setLines(P, lines) {
  P.lines = lines;
  P.eval = lines[0] ? lines[0].ev : P.eval;
  P.second = lines[1] ? lines[1].ev : null;
  P.pv = lines[0] ? lines[0].pv : [];
}

// Formato salvo (localStorage e analises.dados no banco): p = [[avaliação, melhor lance, linhas], ...]
export function serializeAnalysis(game) {
  return {
    p: game.positions.map(P => [P.eval, P.best || null,
      (P.lines || []).map(l => [l.ev, l.pv.slice(0, 10).join(' '), l.depth])]),
  };
}

export function applyAnalysis(game, data) {
  if (!data || !data.p || data.p.length !== game.positions.length) return false;
  data.p.forEach(([ev, best, lines], i) => {
    const P = game.positions[i];
    P.eval = ev; P.best = best;
    setLines(P, (lines || []).map(([lev, pv, depth]) => ({ ev: lev, pv: pv ? pv.split(' ') : [], depth })));
    if (!P.lines.length) { P.second = null; P.pv = []; }
  });
  for (let i = 0; i < game.moves.length; i++) classify(game, i);
  return true;
}

function loadCache(game, minRank) {
  if (!LS) return false;
  const key = CACHE_PREFIX + gameHash(game);
  const ranks = Object.values(LEVELS).map(l => l.rank).filter(r => r >= minRank).sort((a, b) => b - a);
  for (const r of ranks) {
    const raw = LS.getItem(key + ':' + r);
    if (!raw) continue;
    try { if (applyAnalysis(game, JSON.parse(raw))) return true; } catch { /* cache corrompido: ignora */ }
  }
  return false;
}

function saveCache(game, rank) {
  if (!LS) return;
  const data = JSON.stringify(serializeAnalysis(game));
  const key = CACHE_PREFIX + gameHash(game) + ':' + rank;
  try { LS.setItem(key, data); }
  catch {
    // sem espaço: apaga metade das análises antigas e tenta de novo
    const keys = Object.keys(LS).filter(k => k.startsWith(CACHE_PREFIX));
    keys.slice(0, Math.ceil(keys.length / 2)).forEach(k => LS.removeItem(k));
    try { LS.setItem(key, data); } catch { /* desiste */ }
  }
}

/* ------------------------------------------------------------------ */
/* API do servidor (login por token)                                   */
/* ------------------------------------------------------------------ */
// O token fica no localStorage; a CSP do servidor é o que protege contra XSS.
const TOKEN_KEY = 'xaToken';
export const auth = {
  token: () => (LS ? LS.getItem(TOKEN_KEY) : null),
  salvar(token, usuario) {
    if (!LS) return;
    LS.setItem(TOKEN_KEY, token);
    LS.setItem('xaUsuario', JSON.stringify(usuario || null));
    avisarAuth();
  },
  usuario() { try { return JSON.parse(LS.getItem('xaUsuario')); } catch { return null; } },
  // Só atualiza nome/e-mail guardados (sem avisar que o login mudou).
  guardarUsuario(usuario) { if (LS) LS.setItem('xaUsuario', JSON.stringify(usuario || null)); },
  // Conta principal do Chess.com. guardarPrincipal avisa ("principal-mudou") só quando muda.
  principal: () => (LS ? LS.getItem('xaPrincipal') : null),
  guardarPrincipal(apelido) {
    if (!LS || (apelido || null) === auth.principal()) return;
    if (apelido) LS.setItem('xaPrincipal', apelido); else LS.removeItem('xaPrincipal');
    if (IN_BROWSER) window.dispatchEvent(new CustomEvent('principal-mudou', { detail: apelido || null }));
  },
  limpar() {
    if (!LS) return;
    const tinha = LS.getItem(TOKEN_KEY);
    LS.removeItem(TOKEN_KEY);
    LS.removeItem('xaUsuario');
    LS.removeItem('xaPrincipal');
    if (tinha) avisarAuth();
  },
};
function avisarAuth() { if (IN_BROWSER) window.dispatchEvent(new CustomEvent('auth-mudou')); }

// fetch para a nossa API: põe o token e, se o servidor disser 401, sai da conta.
// json: corpo a enviar como JSON. Retorna { ok, status, dados }.
export async function api(caminho, { method, json } = {}) {
  const headers = {};
  const token = auth.token();
  if (token) headers.Authorization = 'Bearer ' + token;
  const m = method || (json !== undefined ? 'POST' : 'GET');
  if (m !== 'GET') headers['Content-Type'] = 'application/json';
  let r;
  try {
    r = await fetch('api/' + caminho, { method: m, headers, cache: 'no-store',
      body: json !== undefined ? JSON.stringify(json) : undefined });
  } catch { return { ok: false, status: 0, dados: { erro: 'Sem conexão com o servidor.' } }; }
  if (r.status === 401 && token) auth.limpar();
  let dados = null;
  try { dados = r.status === 204 ? null : await r.json(); } catch { /* sem corpo */ }
  return { ok: r.ok, status: r.status, dados };
}

// Análises feitas pelo servidor (servidor/servidor.js): /api/partidas lista o que já está pronto.
let serverIndex = new Map();   // hash -> entrada do índice
export async function loadServerIndex() {
  if (!IN_BROWSER || !auth.token()) { serverIndex = new Map(); return []; }
  try {
    const r = await api('partidas');
    if (!r.ok) { serverIndex = new Map(); return []; }
    const list = r.dados.partidas || [];
    serverIndex = new Map(list.map(e => [e.hash, e]));
    return list;
  } catch { return []; }
}

export async function fetchServerGame(hash) {
  const r = await api(`partidas/${encodeURIComponent(hash)}`);
  if (!r.ok) throw new Error(r.status === 401 ? 'Entre na sua conta para ver esta análise.' : 'Análise não encontrada no servidor.');
  return r.dados;
}

async function loadServer(game, minRank) {
  const entry = serverIndex.get(gameHash(game));
  if (!entry || (entry.rank ?? -1) < minRank) return false;
  try { return applyAnalysis(game, await fetchServerGame(entry.hash)); }
  catch { return false; }
}

/* ------------------------------------------------------------------ */
/* Analisar uma partida inteira                                        */
/* ------------------------------------------------------------------ */
// Retorna true se terminou, false se foi interrompida por outra análise.
// Ordem: cache do navegador → análise do servidor → motor.
// Opções do servidor:
//   engine         motor próprio (createEngine); sem isso usa o motor compartilhado da página
//   isAlive        () => bool; false interrompe (padrão: o token de jobs)
//   positionCache  { get(chave, rank), set(chave, rank, dados) } para posições repetidas entre partidas
//   cacheMaxPly    só usa o cache de posições até este lance (aberturas se repetem; o meio-jogo quase nunca)
//   skipEvaluated  não reavalia posições que já têm avaliação e linhas (variantes)
export async function analyzeGame(game, levelKey, {
  token, onStep = () => {}, useSaved = true, engine: ownEngine = null,
  isAlive = () => jobs.alive(token), positionCache = null, cacheMaxPly = 24, skipEvaluated = false,
} = {}) {
  const level = LEVELS[levelKey] || LEVELS.rapida;
  const N = game.positions.length;
  if (useSaved && loadCache(game, level.rank)) { onStep(N, N, true); return true; }
  if (useSaved && IN_BROWSER && await loadServer(game, level.rank)) {
    saveCache(game, serverIndex.get(gameHash(game)).rank);
    onStep(N, N, true);
    return true;
  }

  const eng = ownEngine || getEngine();
  try { await eng.ready; }
  catch (e) { if (!ownEngine) engine = null; throw e; }

  for (let i = 0; i < N; i++) {
    if (!isAlive()) return false;
    const P = game.positions[i];
    if (skipEvaluated && P.eval && (P.result || (P.lines && P.lines.length))) {
      if (i > 0) classify(game, i - 1);   // variante: só o que ainda não foi avaliado vai ao motor
      onStep(i + 1, N, false);
      continue;
    }
    if (P.result) {
      P.eval = { result: P.result };
      P.best = null; P.second = null; P.pv = []; P.lines = [];
    } else {
      const useCache = positionCache && i <= cacheMaxPly;
      const key = useCache ? fenKey(P.fen) : null;
      let hit = useCache ? await positionCache.get(key, level.rank) : null;
      if (!hit) {
        const r = await eng.analyze(P.fen, level.go);
        if (!isAlive()) return false;
        const lines = Object.keys(r.lines).sort((a, b) => a - b)
          .map(k => ({ ev: toWhite(r.lines[k], P.stm), pv: r.lines[k].pv.slice(0, 10), depth: r.lines[k].depth }));
        hit = { best: r.best && r.best !== '(none)' ? r.best : (lines[0] ? lines[0].pv[0] : null), lines };
        if (useCache) await positionCache.set(key, level.rank, hit);
      }
      P.eval = { cp: 0 };
      setLines(P, hit.lines);
      P.best = hit.best;
    }
    if (i > 0) classify(game, i - 1);
    onStep(i + 1, N, false);
  }
  if (useSaved) saveCache(game, level.rank);
  return true;
}

/* ------------------------------------------------------------------ */
/* Momentos-chave: os poucos lances que decidiram a partida            */
/* ------------------------------------------------------------------ */
export const CLASSES_CHAVE = new Set(['capivarada', 'erro', 'perdida', 'brilhante', 'otima']);
export const SALTO_MINIMO = 8;   // pontos de % de vitória para um lance comum contar como "salto"

// Lances que decidiram a partida, em ordem cronológica: [{ ply, cor, tipo, delta, motivo }].
//   delta = |% de vitória das brancas depois - antes| (0 a 100)
// Entram os lances com classe marcante (erros graves, brilhantes, ótimos) e, se faltar para
// chegar a `min`, os maiores saltos. Sobrando mais de `max`, ficam os de maior delta.
// Lance forçado nunca entra; partida sem nenhum salto devolve [].
export function momentosChave(game, { max = 5, min = 3 } = {}) {
  const todos = [];
  game.moves.forEach((m, i) => {
    const P = game.positions[i], Q = game.positions[i + 1];
    if (!m.cls || m.cls === 'forcado' || !P.eval || !Q.eval) return;
    const delta = Math.abs(winPct(Q.eval) - winPct(P.eval));
    todos.push({ ply: i, cor: m.color, tipo: m.cls, delta: +delta.toFixed(1), marcante: CLASSES_CHAVE.has(m.cls) });
  });
  const escolhidos = todos.filter(x => x.marcante);
  const saltos = todos.filter(x => !x.marcante && x.delta >= SALTO_MINIMO).sort((a, b) => b.delta - a.delta);
  while (escolhidos.length < min && saltos.length) escolhidos.push(saltos.shift());
  return escolhidos
    .sort((a, b) => b.delta - a.delta || a.ply - b.ply)
    .slice(0, Math.max(0, max))
    .sort((a, b) => a.ply - b.ply)
    .map(({ ply, cor, tipo, delta, marcante }) => ({
      ply, cor, tipo, delta, motivo: marcante ? CATS[tipo].label : 'Grande mudança na avaliação',
    }));
}

// Resumo por cor (precisão e quantos lances de cada categoria), para listas e estatísticas.
export function gameSummary(game) {
  const out = {};
  for (const side of ['w', 'b']) {
    const contagem = Object.fromEntries(ORDER.map(c => [c, 0]));
    game.moves.forEach(m => { if (m.color === side && m.cls) contagem[m.cls]++; });
    const acc = playerAccuracy(game, side);
    out[side] = { precisao: acc == null ? null : +acc.toFixed(1), contagem };
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Chess.com (API pública, sem login)                                  */
/* ------------------------------------------------------------------ */
export const CC_DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
export const CC_TIME = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rápida', daily: 'Diária' };
export const CC_END = {
  checkmated: 'Xeque-mate', resigned: 'Abandono', timeout: 'Tempo', abandoned: 'Saiu da partida',
  agreed: 'Acordo', repetition: 'Repetição', stalemate: 'Afogamento', insufficient: 'Material insuficiente',
  '50move': 'Regra dos 50 lances', timevsinsufficient: 'Tempo x material insuficiente', lose: 'Derrota',
};

export async function ccFetch(url) {
  let r;
  try { r = await fetch(url); }
  catch { throw new Error('Não consegui falar com o Chess.com. Confira sua internet.'); }
  if (r.status === 404) throw new Error('Usuário não encontrado no Chess.com.');
  if (!r.ok) throw new Error(`O Chess.com não respondeu (erro ${r.status}). Tente de novo.`);
  return r.json();
}

export const ccArchivesUrl = user => `https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`;
export const ccSide = (g, user) => (g.white.username.toLowerCase() === user ? 'w' : 'b');
export function ccOutcome(g, user) {
  const mine = ccSide(g, user) === 'w' ? g.white : g.black;
  return mine.result === 'win' ? 'V' : CC_DRAWS.has(mine.result) ? 'E' : 'D';
}
