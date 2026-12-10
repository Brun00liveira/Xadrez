// Núcleo compartilhado: motor, leitura de PGN, classificação, cache e Chess.com.
import { Chess } from './lib/chess.js';
export { Chess };

const ENGINE_PATH = 'engine/stockfish-17.1-lite-single-03e3232.js';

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
class Engine {
  constructor(path) {
    this.handlers = new Set();
    this.queue = Promise.resolve();
    this.worker = new Worker(path);
    this.ready = new Promise((resolve, reject) => {
      this.worker.onerror = e => reject(new Error(e.message || 'não foi possível carregar o motor'));
      this.worker.onmessage = e => {
        const line = String(e.data);
        for (const h of [...this.handlers]) h(line);
      };
      this.waitFor(l => l.startsWith('uciok'))
        .then(() => {
          this.send('setoption name MultiPV value 2');
          this.send('isready');
          return this.waitFor(l => l.startsWith('readyok'));
        })
        .then(resolve);
      this.send('uci');
    });
  }

  send(cmd) { this.worker.postMessage(cmd); }

  waitFor(pred) {
    return new Promise(res => {
      const h = l => { if (pred(l)) { this.handlers.delete(h); res(l); } };
      this.handlers.add(h);
    });
  }

  stop() { this.send('stop'); }

  analyze(fen, depth) {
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
      this.send('go depth ' + depth);
    });
    const p = this.queue.then(() => this.ready).then(run);
    this.queue = p.catch(() => {});
    return p;
  }
}

let engine = null;
function getEngine() {
  if (!engine) engine = new Engine(ENGINE_PATH);
  return engine;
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

function tryPlay(tokens, mode, startFen) {
  let g;
  try { g = startFen ? new Chess(startFen) : new Chess(); }
  catch { return { ok: false, idx: 0, token: '[FEN]' }; }

  const snap = () => ({
    fen: g.fen(),
    stm: g.turn(),
    legal: g.moves().length,
    result: g.isCheckmate() ? (g.turn() === 'w' ? 'b' : 'w')
          : g.isDraw() ? 'draw' : null,
  });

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
    const num = +mv.before.split(' ')[5];
    moves.push({
      san: mv.san, lan: mv.lan, from: mv.from, to: mv.to, color: mv.color,
      piece: mv.piece, captured: mv.captured || null, promotion: mv.promotion || null,
      num, phase: phaseOf(mv.before, num), clock: null,
    });
    positions.push(snap());
  }
  return { ok: true, positions, moves };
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

export function playerAccuracy(game, color) {
  const ms = game.moves.filter(m => m.color === color && m.cls);
  if (!ms.length) return null;
  return ms.reduce((s, m) => s + m.acc, 0) / ms.length;
}

/* ------------------------------------------------------------------ */
/* Cache das análises no navegador                                     */
/* ------------------------------------------------------------------ */
const CACHE_PREFIX = 'xa1:';
const CACHE_DEPTHS = [22, 18, 14, 10];

function gameKey(game) {
  const s = (game.startFen || '') + '|' + game.moves.map(m => m.lan).join(' ');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return CACHE_PREFIX + h.toString(36) + s.length.toString(36);
}

function loadCache(game, minDepth) {
  const key = gameKey(game);
  for (const d of CACHE_DEPTHS) {
    if (d < minDepth) continue;
    const raw = localStorage.getItem(key + ':' + d);
    if (!raw) continue;
    try {
      const data = JSON.parse(raw);
      if (data.p.length !== game.positions.length) continue;
      data.p.forEach(([ev, best, second, pv], i) => {
        const P = game.positions[i];
        P.eval = ev; P.best = best; P.second = second; P.pv = pv ? pv.split(' ') : [];
      });
      for (let i = 0; i < game.moves.length; i++) classify(game, i);
      return true;
    } catch { /* cache corrompido: ignora */ }
  }
  return false;
}

function saveCache(game, depth) {
  const data = JSON.stringify({
    p: game.positions.map(P => [P.eval, P.best || null, P.second || null, (P.pv || []).slice(0, 8).join(' ')]),
  });
  const key = gameKey(game) + ':' + depth;
  try { localStorage.setItem(key, data); }
  catch {
    // sem espaço: apaga metade das análises antigas e tenta de novo
    const keys = Object.keys(localStorage).filter(k => k.startsWith(CACHE_PREFIX));
    keys.slice(0, Math.ceil(keys.length / 2)).forEach(k => localStorage.removeItem(k));
    try { localStorage.setItem(key, data); } catch { /* desiste */ }
  }
}

/* ------------------------------------------------------------------ */
/* Analisar uma partida inteira                                        */
/* ------------------------------------------------------------------ */
// Retorna true se terminou, false se foi interrompida por outra análise.
export async function analyzeGame(game, depth, { token, onStep = () => {} } = {}) {
  const N = game.positions.length;
  if (loadCache(game, depth)) { onStep(N, N, true); return true; }

  const eng = getEngine();
  try { await eng.ready; }
  catch (e) { engine = null; throw e; }

  for (let i = 0; i < N; i++) {
    if (!jobs.alive(token)) return false;
    const P = game.positions[i];
    if (P.result) {
      P.eval = { result: P.result };
      P.best = null; P.second = null; P.pv = [];
    } else {
      const r = await eng.analyze(P.fen, depth);
      if (!jobs.alive(token)) return false;
      const l1 = r.lines[1], l2 = r.lines[2];
      P.eval = l1 ? toWhite(l1, P.stm) : { cp: 0 };
      P.second = l2 ? toWhite(l2, P.stm) : null;
      P.best = r.best && r.best !== '(none)' ? r.best : null;
      P.pv = l1 ? l1.pv : [];
    }
    if (i > 0) classify(game, i - 1);
    onStep(i + 1, N, false);
  }
  saveCache(game, depth);
  return true;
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
