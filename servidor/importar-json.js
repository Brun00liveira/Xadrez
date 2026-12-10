// Traz para o banco as análises do worker antigo (data/index.json + data/partidas/*.json).
// Roda sozinho quando o servidor sobe; partidas que já estão no banco são puladas.

import fs from 'fs';
import path from 'path';
import { parseGame, applyAnalysis, gameSummary, REGRAS_VERSAO } from '../core.js';
import { salvarPartida, salvarAnalise, garantirConta } from './db.js';
import { lancesDaPartida } from './analisador.js';

const OPOSTO = { V: ['win', 'lose'], D: ['lose', 'win'], E: ['agreed', 'agreed'] };

export function importarJsonAntigo(db, pastaData, log = () => {}) {
  const pasta = path.join(pastaData, 'partidas');
  if (!fs.existsSync(pasta)) return 0;
  let indice = [];
  try { indice = JSON.parse(fs.readFileSync(path.join(pastaData, 'index.json'), 'utf8')).partidas || []; }
  catch { /* sem índice: usa só o PGN */ }
  const porHash = new Map(indice.map(e => [e.hash, e]));
  const jaTem = new Set(db.prepare('SELECT hash FROM partidas p JOIN analises a ON a.partida_id = p.id').all().map(r => r.hash));

  let n = 0;
  for (const f of fs.readdirSync(pasta).filter(f => f.endsWith('.json'))) {
    const hash = f.slice(0, -5);
    if (jaTem.has(hash)) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(pasta, f), 'utf8'));
      const game = parseGame(d.pgn);
      if (!applyAnalysis(game, d)) continue;
      const e = porHash.get(hash) || {};
      const h = game.headers;
      const brancas = (h.White || '').toLowerCase(), pretas = (h.Black || '').toLowerCase();
      const [rMeu, rAdv] = OPOSTO[e.resultado] || [null, null];
      const euBrancas = e.cor ? e.cor === 'w' : brancas === d.usuario;
      if (d.usuario) garantirConta(db, d.usuario);
      const id = salvarPartida(db, {
        hash, url: d.url, pgn: d.pgn, ritmo: e.ritmo ?? null, fim: e.fim ?? null, brancas, pretas,
        rating_brancas: +h.WhiteElo || null, rating_pretas: +h.BlackElo || null,
        resultado_brancas: euBrancas ? rMeu : rAdv, resultado_pretas: euBrancas ? rAdv : rMeu,
      });
      salvarAnalise(db, id, {
        motor: 'Stockfish 19 Lite (WASM)', nivel: d.nivel || 'normal', rank: d.rank ?? 2, regras: REGRAS_VERSAO,
        dados: { p: d.p }, resumo: gameSummary(game), lances: lancesDaPartida(game),
      });
      n++;
    } catch (err) { log(`Importação: ignorando ${f}: ${err.message}`); }
  }
  if (n) log(`${n} análise(s) antiga(s) importada(s) de data/partidas/.`);
  return n;
}
