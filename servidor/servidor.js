// Servidor do analisador: uma peça só no lugar de PHP + Agendador do Windows + service worker.
//   - serve a página com os cabeçalhos que liberam as threads do Stockfish no navegador;
//   - coleta partidas novas do Chess.com e põe na fila;
//   - analisa a fila com o Stockfish nativo (vários workers em paralelo);
//   - API com login por token: /api/auth/*, /api/partidas, /api/estatisticas, /api/estado, /api/contas,
//     /api/puzzles.
//
//   node servidor/servidor.js        (Node 22 ou mais novo)
//
// Se já houver um servidor na porta, este sai na hora: dá para agendar "a cada minuto"
// e ele funciona como "suba se não estiver rodando".

import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';

const [maior, menor] = process.versions.node.split('.').map(Number);
if (maior < 22 || (maior === 22 && menor < 5)) {
  console.error(`Precisa do Node 22.5 ou mais novo (este é o ${process.version}). Com o nvm: nvm use 22.14.0`);
  process.exit(1);
}

const { LEVELS } = await import('../core.js');
const { abrirBanco, recuperarFila, sincronizarContasDoConfig, estadoDaFila, apagarTokensVencidos } = await import('./db.js');
const { Analisadores, reclassificarAntigas } = await import('./analisador.js');
const { regerarSeMudou } = await import('./puzzles.js');
const { Coletor } = await import('./coletor.js');
const { criarRoteador } = await import('./http.js');
const { descobrirMotor } = await import('./motor.js');
const { importarJsonAntigo } = await import('./importar-json.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const LOG = path.join(DATA, 'servidor.log');

/* ------------------------------------------------------------------ */
/* Configuração                                                        */
/* ------------------------------------------------------------------ */
const PADRAO = { porta: 8765, contas: [], nivel: 'normal', diasParaTras: 7, analisadores: 2, threadsPorMotor: 1, hashMB: 64 };
function lerConfig() {
  for (const f of [path.join(ROOT, 'servidor', 'config.json'), path.join(ROOT, 'worker', 'config.json')]) {
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      return { ...PADRAO, ...c, contas: c.contas || c.usuarios || [] };
    } catch { /* tenta o próximo */ }
  }
  return PADRAO;
}
const cfg = lerConfig();
if (!LEVELS[cfg.nivel]) cfg.nivel = 'normal';

/* ------------------------------------------------------------------ */
/* Log                                                                 */
/* ------------------------------------------------------------------ */
fs.mkdirSync(DATA, { recursive: true });
function log(msg) {
  const line = `[${new Date().toLocaleString('pt-BR')}] ${msg}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG, line + '\n');
    if (fs.statSync(LOG).size > 1024 * 1024) {
      fs.writeFileSync(LOG, fs.readFileSync(LOG, 'utf8').split('\n').slice(-2000).join('\n'));
    }
  } catch { /* sem log em disco: segue */ }
}

/* ------------------------------------------------------------------ */
/* Sobe primeiro a porta: se já tem outro servidor, sai sem mexer em nada */
/* ------------------------------------------------------------------ */
let db, analisadores, coletor;
const motorInfo = descobrirMotor();
const inicio = Date.now();

const servidor = http.createServer((req, res) => {
  if (!db) { res.writeHead(503); return res.end('iniciando'); }
  return roteador(req, res);
});
let roteador;

servidor.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log(`Já tem um servidor na porta ${cfg.porta}. Saindo.`); process.exit(0); }
  log('Erro no servidor HTTP: ' + e.message);
  process.exit(1);
});

servidor.listen(cfg.porta, '127.0.0.1', () => {
  db = abrirBanco(path.join(DATA, 'xadrez.db'));
  const voltaram = recuperarFila(db);
  sincronizarContasDoConfig(db, cfg.contas);
  const limparTokens = () => apagarTokensVencidos(db, Math.floor(Date.now() / 1000));
  limparTokens();
  setInterval(limparTokens, 6 * 3600e3).unref();
  importarJsonAntigo(db, DATA, log);
  reclassificarAntigas(db, log);
  regerarSeMudou(db, log).catch(e => log('Puzzles: ' + e.message));   // sem travar a subida

  analisadores = new Analisadores(db, motorInfo, {
    quantidade: cfg.analisadores, threads: cfg.threadsPorMotor, hash: cfg.hashMB, log,
    aoTerminar: ({ job, game, segundos, worker }) => {
      const h = game.headers;
      log(`✓ ${h.White} vs ${h.Black} (${h.Result}) · ${game.moves.length} lances · ${segundos}s · worker ${worker}`);
    },
  });
  coletor = new Coletor(db, { nivel: cfg.nivel, diasParaTras: cfg.diasParaTras, log, aoEnfileirar: () => analisadores.avisar() });

  roteador = criarRoteador({
    db, raiz: ROOT, log,
    aoMudarContas: () => coletor.ciclo().catch(e => log('Coletor: ' + e.message)),
    estado: () => ({
      motor: motorInfo.nome, analisadores: cfg.analisadores, ocupados: analisadores.ocupados,
      fila: estadoDaFila(db), cachePosicoes: analisadores.cache.stats, chesscom: coletor.pedidos,
      contas: db.prepare('SELECT apelido, ultima_partida, proxima_consulta FROM contas WHERE ativa = 1').all(),
      noArDesde: new Date(inicio).toISOString(),
    }),
  });

  analisadores.iniciar();
  coletor.iniciar();
  const fila = estadoDaFila(db);
  log(`Servidor no ar: http://localhost:${cfg.porta} · ${motorInfo.nome} · ${cfg.analisadores} worker(s) · `
    + `fila: ${fila.pendente || 0} pendente(s)${voltaram ? ` (${voltaram} retomada(s))` : ''}`);
  if (/WASM/.test(motorInfo.nome)) log('Dica: rode "node servidor/baixar-stockfish.js" para usar o Stockfish nativo (bem mais rápido).');
});

/* ------------------------------------------------------------------ */
/* Desligar com calma: termina o lance atual e devolve a partida à fila */
/* ------------------------------------------------------------------ */
let desligando = false;
async function desligar(sinal) {
  if (desligando) return;
  desligando = true;
  log(`Desligando (${sinal})...`);
  servidor.close();
  coletor?.parar();
  await Promise.race([analisadores?.parar(), new Promise(r => setTimeout(r, 8000))]);
  try { db?.close(); } catch { /* já fechado */ }
  process.exit(0);
}
process.on('SIGINT', () => desligar('SIGINT'));
process.on('SIGTERM', () => desligar('SIGTERM'));
process.on('uncaughtException', e => log('Erro inesperado: ' + (e.stack || e)));
process.on('unhandledRejection', e => log('Erro inesperado: ' + (e && e.stack || e)));
