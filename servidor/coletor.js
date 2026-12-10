// Coletor do Chess.com: descobre partidas novas das contas acompanhadas e põe na fila.
//
// Para aguentar muitas contas sem ser bloqueado pela API:
//  - pedidos um por vez (a API do Chess.com tolera pedidos em série, não em paralelo);
//  - ETag / If-Modified-Since: se o mês não mudou, a resposta é um "304" sem corpo;
//  - frequência adaptativa: quem jogou há pouco é consultado a cada minuto, quem sumiu, bem menos.

import { parseGame, gameHash, LEVELS } from '../core.js';
import { salvarPartida, enfileirar, contasParaConsultar } from './db.js';

const UA = 'xadrez-analisador/1.0';
const API = 'https://api.chess.com/pub/player';

export const INTERVALOS_PADRAO = [
  // [jogou nos últimos N segundos, consultar a cada N segundos]
  [3 * 3600, 60],
  [2 * 86400, 5 * 60],
  [Infinity, 20 * 60],
];

export function proximoIntervalo(ultimaPartida, agora, intervalos = INTERVALOS_PADRAO) {
  const desde = ultimaPartida ? agora - ultimaPartida : Infinity;
  return (intervalos.find(([limite]) => desde < limite) || intervalos.at(-1))[1];
}

export class Coletor {
  constructor(db, { nivel = 'normal', diasParaTras = 7, intervalos = INTERVALOS_PADRAO, log = () => {},
    aoEnfileirar = () => {}, fetchFn = globalThis.fetch, agora = () => Math.floor(Date.now() / 1000) } = {}) {
    Object.assign(this, { db, nivel, diasParaTras, intervalos, log, aoEnfileirar, fetchFn, agora });
    this.pausaAte = 0;
    this.rodando = false;
    this.pedidos = { total: 0, naoMudou: 0 };
  }

  iniciar(cadaMs = 10000) {
    const tick = async () => {
      if (this.parado) return;
      await this.ciclo().catch(e => this.log('Coletor: ' + e.message));
      this.timer = setTimeout(tick, cadaMs);
    };
    tick();
  }

  parar() { this.parado = true; clearTimeout(this.timer); }

  // Consulta as contas que estão na hora. Retorna quantas partidas novas entraram na fila.
  async ciclo() {
    if (this.rodando || this.agora() < this.pausaAte) return 0;
    this.rodando = true;
    let novas = 0;
    try {
      for (const conta of contasParaConsultar(this.db, this.agora())) {
        if (this.agora() < this.pausaAte) break;
        try { novas += await this.coletarConta(conta); }
        catch (e) {
          this.log(`Coletor: ${conta.apelido}: ${e.message}`);
          this.db.prepare('UPDATE contas SET proxima_consulta = ? WHERE id = ?').run(this.agora() + 300, conta.id);
        }
      }
    } finally { this.rodando = false; }
    return novas;
  }

  async coletarConta(conta) {
    const agora = this.agora();
    const desde = agora - this.diasParaTras * 86400;
    let meses;
    if (!conta.importada) {
      const r = await this.pedir(`${API}/${encodeURIComponent(conta.apelido)}/games/archives`, { semCache: true });
      if (!r.json) throw new Error('usuário não encontrado no Chess.com');
      const limite = mesUrl(conta.apelido, desde).slice(-7);   // "AAAA/MM"
      meses = (r.json.archives || []).filter(u => u.slice(-7) >= limite);
    } else {
      meses = [mesUrl(conta.apelido, agora)];
      const ontem = agora - 2 * 86400;   // virada do mês: a partida pode ter caído no mês anterior
      if (mesUrl(conta.apelido, ontem) !== meses[0]) meses.unshift(mesUrl(conta.apelido, ontem));
    }

    const rank = (LEVELS[this.nivel] || LEVELS.normal).rank;
    let novas = 0, ultima = conta.ultima_partida || 0;
    for (const url of meses) {
      const r = await this.pedir(url);
      if (!r.json) continue;   // 304: nada mudou nesse mês
      const conhecidas = new Set(this.db.prepare(
        'SELECT url FROM partidas WHERE (brancas = ? OR pretas = ?) AND fim >= ?').all(conta.apelido, conta.apelido, desde)
        .map(x => x.url));
      for (const g of r.json.games || []) {
        if (g.end_time > ultima) ultima = g.end_time;
        if (g.rules !== 'chess' || !g.pgn || g.end_time < desde || conhecidas.has(g.url)) continue;
        let game;
        try { game = parseGame(g.pgn); } catch (e) { this.log(`Ignorando ${g.url}: ${e.message}`); continue; }
        const id = salvarPartida(this.db, {
          hash: gameHash(game), url: g.url, pgn: g.pgn, ritmo: g.time_class, fim: g.end_time,
          brancas: g.white.username.toLowerCase(), pretas: g.black.username.toLowerCase(),
          rating_brancas: g.white.rating, rating_pretas: g.black.rating,
          resultado_brancas: g.white.result, resultado_pretas: g.black.result,
        });
        const recente = agora - g.end_time < 3600;
        if (enfileirar(this.db, id, this.nivel, rank, recente ? 1 : 0)) novas++;
      }
      r.confirmar();   // só guarda o ETag depois de gravar as partidas
    }

    this.db.prepare('UPDATE contas SET importada = 1, ultima_partida = ?, proxima_consulta = ? WHERE id = ?')
      .run(ultima || null, agora + proximoIntervalo(ultima, agora, this.intervalos), conta.id);
    if (novas) {
      this.log(`${conta.apelido}: ${novas} partida(s) nova(s) na fila.`);
      this.aoEnfileirar(novas);
    }
    return novas;
  }

  // GET com cache HTTP. Retorna { json, confirmar }; json = null quando o servidor disse "não mudou".
  async pedir(url, { semCache = false } = {}) {
    const salvo = semCache ? null : this.db.prepare('SELECT etag, last_modified FROM http_cache WHERE url = ?').get(url);
    const headers = { 'User-Agent': UA, Accept: 'application/json' };
    if (salvo?.etag) headers['If-None-Match'] = salvo.etag;
    if (salvo?.last_modified) headers['If-Modified-Since'] = salvo.last_modified;

    this.pedidos.total++;
    let res;
    try { res = await this.fetchFn(url, { headers, signal: AbortSignal.timeout(20000) }); }
    catch (e) { throw new Error(`sem resposta de ${url} (${e.message})`); }

    const nada = { json: null, confirmar: () => {} };
    if (res.status === 304) { this.pedidos.naoMudou++; return nada; }
    if (res.status === 404) return nada;   // usuário sem partidas naquele mês
    if (res.status === 429) {
      this.pausaAte = this.agora() + 60;
      throw new Error('o Chess.com pediu para esperar (429); pausando 1 min');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
    const json = await res.json();
    const etag = res.headers.get('etag') ?? null, lastModified = res.headers.get('last-modified') ?? null;
    return {
      json,
      confirmar: () => {
        if (semCache || (!etag && !lastModified)) return;
        this.db.prepare(`INSERT OR REPLACE INTO http_cache (url, etag, last_modified, consultado_em)
          VALUES (?, ?, ?, datetime('now'))`).run(url, etag, lastModified);
      },
    };
  }
}

// URL do arquivo mensal (UTC, como o Chess.com organiza).
export function mesUrl(apelido, unix) {
  const d = new Date(unix * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${API}/${encodeURIComponent(apelido)}/games/${d.getUTCFullYear()}/${mm}`;
}
