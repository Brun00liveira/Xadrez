// Workers de análise: cada um tem o seu Stockfish e consome a fila do banco.
// Vários workers = várias partidas ao mesmo tempo (um núcleo cada).

import {
  parseGame, analyzeGame, applyAnalysis, serializeAnalysis, gameSummary, LEVELS, REGRAS_VERSAO,
} from '../core.js';
import {
  pegarDaFila, falhaNaFila, devolverAFila, salvarAnalise, atualizarResumo, analisesComRegrasAntigas, cacheDePosicoes,
} from './db.js';
import { abrirMotor } from './motor.js';
import { sincronizarPartida } from './puzzles.js';

const TEMPO_MAX_PARTIDA_MS = 20 * 60 * 1000;

// Lances no formato da tabela "lances" (depois de classificados).
export function lancesDaPartida(game) {
  return game.moves.map((m, ply) => ({
    ply, cor: m.color, san: m.san, peca: m.piece, fase: m.phase, classe: m.cls ?? null,
    perda: m.loss == null ? null : +m.loss.toFixed(2), precisao: m.acc == null ? null : +m.acc.toFixed(1),
    relogio: m.clock,
  }));
}

// Recalcula resumo e lances de análises feitas com regras antigas (rápido: não usa o motor).
export function reclassificarAntigas(db, log = () => {}) {
  const antigas = analisesComRegrasAntigas(db, REGRAS_VERSAO);
  for (const a of antigas) {
    try {
      const game = parseGame(a.pgn);
      if (!applyAnalysis(game, JSON.parse(a.dados))) continue;
      atualizarResumo(db, a.partida_id, REGRAS_VERSAO, gameSummary(game), lancesDaPartida(game));
      sincronizarPartida(db, a.partida_id);   // as classes podem ter mudado
    } catch (e) { log(`Não consegui reclassificar a partida ${a.partida_id}: ${e.message}`); }
  }
  if (antigas.length) log(`${antigas.length} análise(s) reclassificada(s) com as regras v${REGRAS_VERSAO}.`);
  return antigas.length;
}

export class Analisadores {
  constructor(db, motorInfo, { quantidade = 1, threads = 1, hash = 64, log = () => {}, aoTerminar = () => {} } = {}) {
    Object.assign(this, { db, motorInfo, quantidade, threads, hash, log, aoTerminar });
    this.cache = cacheDePosicoes(db, motorInfo.nome);
    this.parando = false;
    this.ocupados = 0;
    this.esperando = new Set();
    this.loops = [];
  }

  iniciar() {
    for (let i = 0; i < this.quantidade; i++) this.loops.push(this.loop(i + 1));
  }

  // Chamado quando entra algo novo na fila (não precisa esperar o próximo ciclo).
  avisar() { for (const acordar of [...this.esperando]) acordar(); }

  async parar() {
    this.parando = true;
    this.avisar();
    await Promise.allSettled(this.loops);
  }

  esperarTrabalho(ms) {
    return new Promise(res => {
      const acordar = () => { clearTimeout(t); this.esperando.delete(acordar); res(); };
      const t = setTimeout(acordar, ms);
      this.esperando.add(acordar);
    });
  }

  async loop(n) {
    let eng = null;
    while (!this.parando) {
      const job = pegarDaFila(this.db);
      if (!job) { await this.esperarTrabalho(5000); continue; }
      this.ocupados++;
      const t0 = Date.now();
      try {
        if (!eng) eng = abrirMotor(this.motorInfo, { threads: this.threads, hash: this.hash });
        const game = parseGame(job.pgn);
        const level = LEVELS[job.nivel] || LEVELS.normal;
        await this.analisarComSeguranca(eng, game, job.nivel);
        if (this.parando) { devolverAFila(this.db, job.partida_id); break; }
        salvarAnalise(this.db, job.partida_id, {
          motor: this.motorInfo.nome, nivel: job.nivel, rank: level.rank, regras: REGRAS_VERSAO,
          dados: serializeAnalysis(game), resumo: gameSummary(game), duracaoMs: Date.now() - t0,
          lances: lancesDaPartida(game),
        });
        try { sincronizarPartida(this.db, job.partida_id); }
        catch (e) { this.log(`Worker ${n}: puzzles de ${job.url || job.hash}: ${e.message}`); }
        this.aoTerminar({ job, game, segundos: Math.round((Date.now() - t0) / 1000), worker: n });
      } catch (e) {
        this.log(`Worker ${n}: falhou em ${job.url || job.hash}: ${e.message}`);
        falhaNaFila(this.db, job.partida_id, e.message);
        if (eng) { eng.fechar(); eng = null; }   // motor pode ter morrido: abre outro na próxima
      } finally {
        this.ocupados--;
      }
    }
    if (eng) eng.fechar();
  }

  // analyzeGame não sabe se o processo do motor morreu; aqui corremos contra isso e contra o relógio.
  analisarComSeguranca(eng, game, nivel) {
    let timer, onExit;
    const falha = new Promise((_, rej) => {
      onExit = () => rej(new Error('o motor fechou no meio da análise'));
      eng.processo.once('exit', onExit);
      timer = setTimeout(() => rej(new Error('tempo máximo da partida esgotado')), TEMPO_MAX_PARTIDA_MS);
    });
    const trabalho = analyzeGame(game, nivel, {
      engine: eng, useSaved: false, isAlive: () => !this.parando, positionCache: this.cache,
    });
    return Promise.race([trabalho, falha]).finally(() => {
      clearTimeout(timer);
      eng.processo.off('exit', onExit);
    });
  }
}
