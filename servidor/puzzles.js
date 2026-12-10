// Puzzles feitos com os erros do próprio usuário + revisão espaçada (caixas de Leitner).
//
// Cada lance do usuário classificado como erro, capivarada ou chance perdida vira um exercício
// "ache o melhor lance" na posição de antes do lance, desde que a solução seja clara: a 1ª linha
// do motor tem que ser pelo menos SOLUCAO_CLARA pontos de % de vitória melhor que a 2ª
// (senão há duas respostas boas e o exercício frustra).
//
// Os puzzles são gerados a partir das avaliações salvas (analises.dados) e das classes da tabela
// lances; nada aqui roda o motor. Gancho: analisador.js (depois de salvarAnalise e da
// reclassificação), http.js (ao ligar/desligar uma conta) e servidor.js (regera tudo quando
// PUZZLES_VERSAO sobe).

import {
  Chess, parseGame, applyAnalysis, explainMove, winPct, pvToSan, fmtSan, playLine, balance,
} from '../core.js';
import { transacao } from './db.js';

// Suba este número quando mudar a regra de geração: o servidor regera os puzzles de todas as
// análises ao subir (o histórico de revisão dos puzzles que continuam valendo é mantido).
export const PUZZLES_VERSAO = 1;

export const CLASSES_PUZZLE = new Set(['erro', 'capivarada', 'perdida']);
export const SOLUCAO_CLARA = 10;      // pontos de % de vitória entre a 1ª e a 2ª linha
export const TOLERANCIA = 2;          // aceita outro lance que fique a até 2 pontos da melhor linha
export const INTERVALOS_DIAS = [1, 3, 7, 14, 30];   // caixa 1..5
export const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
export const TEMAS = { mate: 'Mate', material: 'Ganhar material', defesa: 'Defesa', posicional: 'Posicional' };

const agoraUnix = () => Math.floor(Date.now() / 1000);
// Ler o PGN custa ~15 ms por partida: nas passagens longas, devolve a vez ao servidor entre uma e outra.
const respirar = () => new Promise(r => setImmediate(r));
// % de vitória do lado que joga a posição
const deQuemJoga = (cor, ev) => (cor === 'w' ? winPct(ev) : 100 - winPct(ev));
const pvDe = linha => String((linha && linha[1]) || '').split(' ').filter(Boolean);

/* ------------------------------------------------------------------ */
/* Regras (funções puras)                                              */
/* ------------------------------------------------------------------ */
export function lanceLegal(fen, uci) {
  if (typeof uci !== 'string' || !UCI_RE.test(uci)) return false;
  try { return new Chess(fen).moves({ verbose: true }).some(m => m.from + m.to + (m.promotion || '') === uci); }
  catch { return false; }
}

// Que tipo de exercício é: dar mate, ganhar material, defender (o lance jogado perdia material)
// ou posicional (nenhum dos anteriores).
function temaDoPuzzle(game, dados, ply, cor, ev, pv) {
  if (ev && ev.mate != null && (ev.mate > 0) === (cor === 'w')) return 'mate';
  const evDepois = dados.p[ply + 1]?.[0];
  if (evDepois && evDepois.mate != null && (evDepois.mate > 0) !== (cor === 'w')) return 'defesa';   // o lance permitia mate
  const fen = game.positions[ply].fen;
  const fimMelhor = balance(playLine(fen, pv), cor);
  if (fimMelhor - balance(fen, cor) >= 2) return 'material';
  const depois = game.positions[ply + 1];
  const pvDepois = pvDe(dados.p[ply + 1]?.[2]?.[0]);
  if (depois && pvDepois.length) {
    const fimJogado = balance(playLine(depois.fen, pvDepois), cor);
    if (balance(fen, cor) - fimJogado >= 2 && fimMelhor - fimJogado >= 2) return 'defesa';
  }
  return 'posicional';
}

// Puzzles de uma partida para os lances de uma cor.
//   game: parseGame(pgn) · dados: analises.dados · lances: linhas da tabela lances (ply, cor, classe)
export function puzzlesDaPartida(game, dados, lances, cor) {
  const out = [];
  for (const l of lances) {
    if (l.cor !== cor || !CLASSES_PUZZLE.has(l.classe)) continue;
    const pos = dados.p[l.ply], P = game.positions[l.ply];
    if (!pos || !P || P.stm !== cor) continue;
    const [, best, linhas] = pos;
    if (!best || !Array.isArray(linhas) || linhas.length < 2) continue;
    const pv = pvDe(linhas[0]);
    if (pv[0] !== best) continue;   // a diferença entre as linhas tem que ser sobre a solução
    if (deQuemJoga(cor, linhas[0][0]) - deQuemJoga(cor, linhas[1][0]) < SOLUCAO_CLARA) continue;
    if (!lanceLegal(P.fen, best)) continue;
    out.push({
      ply: l.ply, fen: P.fen, solucao_uci: best, linha: pv.join(' '), classe: l.classe,
      tema: temaDoPuzzle(game, dados, l.ply, cor, linhas[0][0], pv),
    });
  }
  return out;
}

// A resposta vale? A solução, ou outro lance das linhas salvas a até TOLERANCIA da melhor.
export function respostaCerta(cor, solucao, linhas, uci) {
  if (uci === solucao) return true;
  if (!Array.isArray(linhas) || !linhas.length) return false;
  const melhor = deQuemJoga(cor, linhas[0][0]);
  return linhas.some(l => pvDe(l)[0] === uci && deQuemJoga(cor, l[0]) >= melhor - TOLERANCIA);
}

// Leitner: acertou sobe uma caixa (até a 5); errou volta para a 1.
// A próxima revisão vale a partir da meia-noite (hora do servidor) do dia de destino.
export function agendar(caixaAtual, acertou, agora) {
  const caixa = acertou ? Math.min(5, caixaAtual + 1) : 1;
  const d = new Date(agora * 1000);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + INTERVALOS_DIAS[caixa - 1]);
  return { caixa, proxima_em: Math.floor(d.getTime() / 1000) };
}

/* ------------------------------------------------------------------ */
/* Gerar e manter em dia                                               */
/* ------------------------------------------------------------------ */
// Recalcula os puzzles de uma partida para todos os usuários que a jogaram: cria os novos,
// atualiza os que mudaram e apaga os que não valem mais (ou de quem não acompanha mais a conta).
// Retorna quantos puzzles novos entraram.
export function sincronizarPartida(db, partidaId, agora = agoraUnix()) {
  const p = db.prepare(`SELECT p.pgn, p.brancas, p.pretas, p.plataforma, a.dados
    FROM partidas p JOIN analises a ON a.partida_id = p.id WHERE p.id = ?`).get(partidaId);
  const cores = new Map();   // usuario_id -> Set de cores que ele jogou
  if (p) {
    const donos = db.prepare(`SELECT uc.usuario_id, c.apelido FROM usuario_contas uc JOIN contas c ON c.id = uc.conta_id
      WHERE c.plataforma = ? AND c.apelido IN (?, ?)`).all(p.plataforma, p.brancas ?? '', p.pretas ?? '');
    for (const d of donos) {
      const s = cores.get(d.usuario_id) || new Set();
      if (d.apelido === p.brancas) s.add('w');
      if (d.apelido === p.pretas) s.add('b');
      cores.set(d.usuario_id, s);
    }
  }

  const candidatos = { w: [], b: [] };
  if (cores.size) {
    const lances = db.prepare('SELECT ply, cor, classe FROM lances WHERE partida_id = ?').all(partidaId);
    const precisa = new Set([...cores.values()].flatMap(s => [...s]));
    // só lê o PGN se houver algum erro de quem joga (a maioria das checagens para aqui)
    if (lances.some(l => precisa.has(l.cor) && CLASSES_PUZZLE.has(l.classe))) {
      const dados = JSON.parse(p.dados);
      const game = parseGame(p.pgn);
      if (Array.isArray(dados?.p) && dados.p.length === game.positions.length) {
        for (const c of precisa) candidatos[c] = puzzlesDaPartida(game, dados, lances, c);
      }
    }
  }

  return transacao(db, () => {
    db.prepare(`DELETE FROM puzzles WHERE partida_id = ? AND usuario_id NOT IN (SELECT value FROM json_each(?))`)
      .run(partidaId, JSON.stringify([...cores.keys()]));
    const apagar = db.prepare(`DELETE FROM puzzles WHERE partida_id = ? AND usuario_id = ?
      AND ply NOT IN (SELECT value FROM json_each(?))`);
    const gravar = db.prepare(`INSERT INTO puzzles (usuario_id, partida_id, ply, fen, solucao_uci, linha, classe, tema, criado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (usuario_id, partida_id, ply) DO UPDATE SET fen = excluded.fen, solucao_uci = excluded.solucao_uci,
        linha = excluded.linha, classe = excluded.classe, tema = excluded.tema`);
    const idDe = db.prepare('SELECT id FROM puzzles WHERE usuario_id = ? AND partida_id = ? AND ply = ?');
    const revisao = db.prepare('INSERT OR IGNORE INTO revisoes (puzzle_id, usuario_id, caixa, proxima_em) VALUES (?, ?, 1, ?)');
    let novos = 0;
    for (const [uid, cs] of cores) {
      const lista = [...cs].flatMap(c => candidatos[c]);
      apagar.run(partidaId, uid, JSON.stringify(lista.map(x => x.ply)));
      for (const x of lista) {
        gravar.run(uid, partidaId, x.ply, x.fen, x.solucao_uci, x.linha, x.classe, x.tema, agora);
        // puzzle novo entra "vencido hoje"
        novos += revisao.run(idDe.get(uid, partidaId, x.ply).id, uid, agora).changes;
      }
    }
    return novos;
  });
}

// Conta ligada ou desligada: refaz as partidas dela (as analisadas e as que já tinham puzzle).
export async function sincronizarConta(db, usuarioId, apelido, agora = agoraUnix()) {
  const ids = db.prepare(`SELECT p.id FROM partidas p JOIN analises a ON a.partida_id = p.id
      WHERE p.brancas = ? OR p.pretas = ?
    UNION SELECT pz.partida_id FROM puzzles pz WHERE pz.usuario_id = ?`)
    .all(apelido, apelido, usuarioId).map(r => r.id);
  let novos = 0;
  for (const id of ids) { novos += sincronizarPartida(db, id, agora); await respirar(); }
  return novos;
}

// Na subida do servidor: se a regra mudou (ou nunca rodou), regera os puzzles de todas as análises.
export async function regerarSeMudou(db, log = () => {}, agora = agoraUnix()) {
  const atual = +(db.prepare("SELECT valor FROM meta WHERE chave = 'puzzles_versao'").get()?.valor || 0);
  if (atual >= PUZZLES_VERSAO) return 0;
  const ids = db.prepare('SELECT partida_id FROM analises').all().map(r => r.partida_id);
  let novos = 0;
  for (const id of ids) {
    try { novos += sincronizarPartida(db, id, agora); }
    catch (e) { log(`Puzzles: não consegui gerar os da partida ${id}: ${e.message}`); }
    await respirar();
  }
  db.prepare("INSERT OR REPLACE INTO meta (chave, valor) VALUES ('puzzles_versao', ?)").run(String(PUZZLES_VERSAO));
  log(`Puzzles v${PUZZLES_VERSAO}: ${ids.length} análise(s) conferida(s), ${novos} puzzle(s) novo(s).`);
  return novos;
}

/* ------------------------------------------------------------------ */
/* Treino (usado pela API)                                             */
/* ------------------------------------------------------------------ */
const nomeNoPgn = (pgn, tag, reserva) => (pgn.match(new RegExp(`\\[${tag} "([^"]*)"\\]`)) || [])[1] || reserva;

export const puzzlesParaHoje = (db, usuarioId, agora = agoraUnix()) =>
  db.prepare('SELECT count(*) n FROM revisoes WHERE usuario_id = ? AND proxima_em <= ?').get(usuarioId, agora).n;

// Próximo puzzle vencido, SEM a solução. Revisões primeiro; depois os novos, das partidas mais recentes.
export function proximoPuzzle(db, usuarioId, agora = agoraUnix()) {
  const r = db.prepare(`SELECT pz.id, pz.fen, pz.ply, pz.classe, r.caixa, p.pgn, p.fim, p.ritmo
    FROM revisoes r JOIN puzzles pz ON pz.id = r.puzzle_id JOIN partidas p ON p.id = pz.partida_id
    WHERE r.usuario_id = ? AND r.proxima_em <= ?
    ORDER BY (r.ultima_em IS NULL), CASE WHEN r.ultima_em IS NULL THEN -coalesce(p.fim, 0) ELSE r.proxima_em END, pz.ply
    LIMIT 1`).get(usuarioId, agora);
  if (!r) return null;
  const cor = r.fen.split(' ')[1];
  let ultimo = null;
  try {
    const m = parseGame(r.pgn).moves[r.ply - 1];
    if (m) ultimo = { from: m.from, to: m.to, san: fmtSan(m.san, true) };
  } catch { /* sem o último lance, o puzzle continua valendo */ }
  return {
    id: r.id, fen: r.fen, cor, lance: +r.fen.split(' ')[5], classe: r.classe, caixa: r.caixa, ultimo,
    adversario: cor === 'w' ? nomeNoPgn(r.pgn, 'Black', '') : nomeNoPgn(r.pgn, 'White', ''),
    fim: r.fim, ritmo: r.ritmo,
  };
}

export class ErroDePuzzle extends Error {}

// Confere a resposta. null = o puzzle não existe ou não é do usuário (a API responde 404).
// Lance mal escrito ou ilegal: ErroDePuzzle (400). Só conta para a revisão se estava vencido.
export function responderPuzzle(db, usuarioId, puzzleId, uci, agora = agoraUnix()) {
  const pz = db.prepare(`SELECT pz.id, pz.ply, pz.fen, pz.solucao_uci, pz.linha, pz.classe, pz.tema,
      p.pgn, p.hash, a.dados, r.caixa, r.proxima_em
    FROM puzzles pz JOIN partidas p ON p.id = pz.partida_id JOIN analises a ON a.partida_id = p.id
    JOIN revisoes r ON r.puzzle_id = pz.id
    WHERE pz.id = ? AND pz.usuario_id = ?`).get(puzzleId, usuarioId);
  if (!pz) return null;
  if (typeof uci !== 'string' || !UCI_RE.test(uci)) throw new ErroDePuzzle('Lance inválido.');
  if (!lanceLegal(pz.fen, uci)) throw new ErroDePuzzle('Esse lance não é possível nessa posição.');

  const cor = pz.fen.split(' ')[1];
  const dados = JSON.parse(pz.dados);
  const certo = respostaCerta(cor, pz.solucao_uci, dados.p?.[pz.ply]?.[2], uci);
  const contou = pz.proxima_em <= agora;
  let { caixa, proxima_em } = pz;
  if (contou) {
    ({ caixa, proxima_em } = agendar(pz.caixa, certo, agora));
    transacao(db, () => {
      db.prepare(`UPDATE revisoes SET caixa = ?, proxima_em = ?, ultima_em = ?,
        acertos = acertos + ?, erros = erros + ? WHERE puzzle_id = ?`)
        .run(caixa, proxima_em, agora, certo ? 1 : 0, certo ? 0 : 1, pz.id);
      db.prepare('INSERT INTO puzzle_respostas (usuario_id, puzzle_id, uci, certo, em) VALUES (?, ?, ?, ?, ?)')
        .run(usuarioId, pz.id, uci, certo ? 1 : 0, agora);
    });
  }

  // explicação do erro da partida, com as regras atuais
  const game = parseGame(pz.pgn);
  let explicacao = null, jogado = null;
  if (applyAnalysis(game, dados)) explicacao = explainMove(game, pz.ply, true)?.text ?? null;
  const m = game.moves[pz.ply];
  if (m) jogado = { uci: m.lan, san: fmtSan(m.san, true) };
  const sol = new Chess(pz.fen).move({ from: pz.solucao_uci.slice(0, 2), to: pz.solucao_uci.slice(2, 4), promotion: pz.solucao_uci[4] });

  return {
    certo, contou, caixa, proximaEm: proxima_em,
    solucao: { uci: pz.solucao_uci, san: fmtSan(sol.san, true) },
    linha: pvToSan(pz.fen, (pz.linha || pz.solucao_uci).split(' '), true, 8),
    jogado, explicacao, classe: pz.classe, tema: pz.tema, temaNome: TEMAS[pz.tema] || pz.tema,
    partida: { hash: pz.hash, ply: pz.ply, cor },
  };
}

export function resumoPuzzles(db, usuarioId, agora = agoraUnix()) {
  const total = db.prepare('SELECT count(*) n FROM revisoes WHERE usuario_id = ?').get(usuarioId).n;
  const sequencia = db.prepare(`SELECT count(*) n FROM puzzle_respostas WHERE usuario_id = ?
    AND id > coalesce((SELECT max(id) FROM puzzle_respostas WHERE usuario_id = ? AND certo = 0), 0)`)
    .get(usuarioId, usuarioId).n;
  const porTema = db.prepare(`SELECT pz.tema, count(*) puzzles, sum(r.acertos) acertos, sum(r.erros) erros
    FROM revisoes r JOIN puzzles pz ON pz.id = r.puzzle_id WHERE r.usuario_id = ? GROUP BY pz.tema ORDER BY puzzles DESC`)
    .all(usuarioId).map(t => ({
      tema: t.tema, nome: TEMAS[t.tema] || t.tema, puzzles: t.puzzles, acertos: t.acertos, erros: t.erros,
      taxa: t.acertos + t.erros ? Math.round(100 * t.acertos / (t.acertos + t.erros)) : null,
    }));
  const porCaixa = Object.fromEntries([1, 2, 3, 4, 5].map(c => [c, 0]));
  for (const r of db.prepare('SELECT caixa, count(*) n FROM revisoes WHERE usuario_id = ? GROUP BY caixa').all(usuarioId)) {
    porCaixa[r.caixa] = r.n;
  }
  const proxima = db.prepare('SELECT min(proxima_em) t FROM revisoes WHERE usuario_id = ? AND proxima_em > ?').get(usuarioId, agora).t;
  return { hoje: puzzlesParaHoje(db, usuarioId, agora), total, sequencia, porTema, porCaixa, proximaEm: proxima ?? null };
}
