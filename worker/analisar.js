// Worker do "cron": busca partidas novas no Chess.com, analisa com o Stockfish e salva em JSON.
// Rode a cada minuto (worker/agendar.cmd). Se uma execução ainda estiver rodando, a próxima sai na hora.
//
//   node worker/analisar.js                 usa worker/config.json
//   node worker/analisar.js --max 1         analisa no máximo 1 partida nesta execução
//   node worker/analisar.js --dias 30       olha partidas dos últimos 30 dias
//
// Saída:
//   data/index.json            lista das partidas analisadas (a página lê este arquivo)
//   data/partidas/<hash>.json  análise completa de cada partida (mesmo formato do cache da página)
//   data/worker.log            o que cada execução fez

import fs from 'fs';
import path from 'path';
import https from 'https';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import {
  parseGame, analyzeGame, useEngineTransport, closeEngine, jobs, gameHash, serializeAnalysis,
  playerAccuracy, ccSide, ccOutcome, LEVELS, ORDER,
} from '../core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const GAMES = path.join(DATA, 'partidas');
const INDEX = path.join(DATA, 'index.json');
const LOCK = path.join(DATA, '.lock');
const LOG = path.join(DATA, 'worker.log');
const CONFIG = path.join(ROOT, 'worker', 'config.json');
const ENGINE_FILE = path.join(ROOT, 'engine', 'stockfish-19-lite-single.js');
const LOCK_STALE_MS = 15 * 60 * 1000;   // trava esquecida (processo morreu) depois de 15 min sem sinal

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}

function log(msg) {
  const line = `[${new Date().toLocaleString('pt-BR')}] ${msg}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG, line + '\n');
    const st = fs.statSync(LOG);
    if (st.size > 1024 * 1024) {   // mantém o log pequeno
      const tail = fs.readFileSync(LOG, 'utf8').split('\n').slice(-2000).join('\n');
      fs.writeFileSync(LOG, tail);
    }
  } catch { /* sem log em disco: segue */ }
}

function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return def; }
}

// Grava de forma atômica: a página nunca lê um JSON pela metade.
function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'xadrez-analisador/1.0', Accept: 'application/json' } }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(res.statusCode === 404 ? `não encontrado: ${url}` : `HTTP ${res.statusCode} em ${url}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject).setTimeout(20000, function () { this.destroy(new Error('tempo esgotado: ' + url)); });
  });
}

/* ------------------------------------------------------------------ */
/* Trava: só uma execução por vez                                      */
/* ------------------------------------------------------------------ */
function takeLock() {
  try {
    const st = fs.statSync(LOCK);
    if (Date.now() - st.mtimeMs < LOCK_STALE_MS) return false;
    log('Trava antiga encontrada (execução anterior morreu?). Assumindo.');
  } catch { /* sem trava */ }
  fs.writeFileSync(LOCK, String(process.pid));
  return true;
}
const touchLock = () => { try { const t = new Date(); fs.utimesSync(LOCK, t, t); } catch { /* ignora */ } };
const releaseLock = () => { try { if (fs.readFileSync(LOCK, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK); } catch { /* ignora */ } };

/* ------------------------------------------------------------------ */
/* Motor como processo filho (fala UCI por stdin/stdout)               */
/* ------------------------------------------------------------------ */
function childTransport() {
  const child = spawn(process.execPath, [ENGINE_FILE], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let onLine = () => {}, onError = () => {};
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  });
  child.on('error', e => onError(e));
  child.on('exit', code => { if (code) onError(new Error('o motor fechou com código ' + code)); });
  return {
    post: cmd => child.stdin.write(cmd + '\n'),
    onLine: cb => { onLine = cb; },
    onError: cb => { onError = cb; },
    close: () => {
      try { child.stdin.write('quit\n'); } catch { /* já fechou */ }
      setTimeout(() => child.kill(), 500).unref();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Principal                                                           */
/* ------------------------------------------------------------------ */
async function main() {
  fs.mkdirSync(GAMES, { recursive: true });
  if (!takeLock()) { console.log('Outra execução ainda está analisando. Saindo.'); return; }
  process.on('exit', releaseLock);

  const cfg = readJson(CONFIG, null);
  if (!cfg || !cfg.usuarios || !cfg.usuarios.length) {
    log('Configure worker/config.json (veja worker/config.exemplo.json).');
    return;
  }
  const users = (arg('usuario') ? [arg('usuario')] : cfg.usuarios).map(u => u.trim().toLowerCase());
  const levelKey = LEVELS[cfg.nivel] ? cfg.nivel : 'normal';
  const days = +arg('dias', cfg.diasParaTras || 7);
  const max = +arg('max', Infinity);
  const since = Date.now() / 1000 - days * 86400;

  const index = readJson(INDEX, { partidas: [] });
  const known = new Set(index.partidas.map(e => e.url));

  // 1) Partidas novas de cada usuário (meses atual e anterior)
  const queue = [];
  for (const user of users) {
    let archives;
    try { archives = (await getJson(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`)).archives || []; }
    catch (e) { log(`Erro ao buscar arquivos de ${user}: ${e.message}`); continue; }
    for (const url of archives.slice(-2)) {
      let month;
      try { month = await getJson(url); } catch (e) { log(`Erro ao buscar ${url}: ${e.message}`); continue; }
      for (const g of month.games || []) {
        if (g.rules !== 'chess' || !g.pgn || g.end_time < since || known.has(g.url)) continue;
        queue.push({ user, g });
        known.add(g.url);
      }
    }
  }
  queue.sort((a, b) => b.g.end_time - a.g.end_time);   // a mais recente primeiro
  if (!queue.length) return;
  log(`${queue.length} partida(s) nova(s) para analisar (nível ${levelKey}).`);

  // 2) Analisa uma por uma
  useEngineTransport(childTransport);
  const token = jobs.claim();
  let done = 0;
  for (const { user, g } of queue.slice(0, max)) {
    let game;
    try { game = parseGame(g.pgn); } catch (e) { log(`Ignorando ${g.url}: ${e.message}`); continue; }
    const t0 = Date.now();
    await analyzeGame(game, levelKey, { token, useSaved: false, onStep: () => touchLock() });

    const hash = gameHash(game);
    const side = ccSide(g, user);
    const opp = side === 'w' ? g.black : g.white;
    const mine = side === 'w' ? g.white : g.black;
    const counts = Object.fromEntries(ORDER.map(c => [c, 0]));
    game.moves.forEach(m => { if (m.color === side && m.cls) counts[m.cls]++; });
    const acc = playerAccuracy(game, side);
    const accOpp = playerAccuracy(game, side === 'w' ? 'b' : 'w');

    writeJson(path.join(GAMES, hash + '.json'), {
      url: g.url, hash, usuario: user, pgn: g.pgn, nivel: levelKey, rank: LEVELS[levelKey].rank,
      analisadoEm: new Date().toISOString(), ...serializeAnalysis(game),
    });

    const entry = {
      url: g.url, hash, usuario: user, fim: g.end_time, ritmo: g.time_class, cor: side,
      resultado: ccOutcome(g, user), rating: mine.rating, adversario: opp.username, ratingAdv: opp.rating,
      precisao: acc == null ? null : +acc.toFixed(1), precisaoAdv: accOpp == null ? null : +accOpp.toFixed(1),
      contagem: counts, nivel: levelKey, rank: LEVELS[levelKey].rank, analisadoEm: new Date().toISOString(),
    };
    const fresh = readJson(INDEX, { partidas: [] });   // relê: o arquivo pode ter mudado
    fresh.partidas = fresh.partidas.filter(e => e.url !== g.url);
    fresh.partidas.push(entry);
    fresh.partidas.sort((a, b) => b.fim - a.fim);
    fresh.atualizado = new Date().toISOString();
    writeJson(INDEX, fresh);

    done++;
    const secs = Math.round((Date.now() - t0) / 1000);
    log(`✓ ${user} vs ${opp.username} (${g.time_class}, ${entry.resultado}) · precisão ${entry.precisao ?? '–'} · `
      + `${counts.capivarada} capivarada(s), ${counts.erro} erro(s) · ${secs}s`);
  }
  if (queue.length > done) log(`${queue.length - done} partida(s) ficam para a próxima execução.`);
}

main()
  .catch(e => log('Erro: ' + (e && e.stack || e)))
  .finally(() => { closeEngine(); releaseLock(); });
