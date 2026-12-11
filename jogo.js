// Tela "Jogo": jogar contra o Stockfish a partir de qualquer posição da análise.
// O motor é outro (createPageEngine), então não interrompe a análise da partida nem as estatísticas.
// No fim, "Analisar esta partida" abre o jogo na análise (vira PGN).
import { Chess, createPageEngine, esc, fmtSan } from './core.js';
import { criarTabuleiro } from './tabuleiro.js';

/* ------------------------------------------------------------------ */
/* Funções puras (testadas em tests/jogo.test.js)                      */
/* ------------------------------------------------------------------ */
// Níveis: os fracos usam "Skill Level" (0 a 20) e pensam pouco; os outros limitam por Elo
// (o Stockfish aceita de 1320 a 3190).
export const NIVEIS_JOGO = [
  { id: 'iniciante', nome: 'Iniciante', skill: 0, ms: 100 },
  { id: 'facil', nome: 'Fácil', skill: 3, ms: 150 },
  { id: 'casual', nome: 'Casual', skill: 6, ms: 300 },
  { id: 'clube', nome: 'Clube', skill: 10, ms: 300 },
  { id: 'elo1500', nome: 'Elo 1500', elo: 1500, ms: 500 },
  { id: 'elo1800', nome: 'Elo 1800', elo: 1800, ms: 500 },
  { id: 'elo2100', nome: 'Elo 2100', elo: 2100, ms: 800 },
  { id: 'elo2500', nome: 'Elo 2500', elo: 2500, ms: 1000 },
  { id: 'maximo', nome: 'Máximo', ms: 1500 },
];
export const NIVEL_PADRAO = 'casual';

export function comandosDoNivel(id) {
  const nivel = NIVEIS_JOGO.find(n => n.id === id) || NIVEIS_JOGO.find(n => n.id === NIVEL_PADRAO);
  const cmds = nivel.elo
    ? ['setoption name Skill Level value 20', 'setoption name UCI_LimitStrength value true',
      `setoption name UCI_Elo value ${Math.max(1320, Math.min(3190, nivel.elo))}`]
    : ['setoption name UCI_LimitStrength value false', `setoption name Skill Level value ${nivel.skill ?? 20}`];
  return { nivel, cmds, go: `movetime ${nivel.ms}` };
}

// A partida acabou? { resultado: '1-0' | '0-1' | '1/2-1/2', motivo } ou null.
export function resultadoDoJogo(chess) {
  if (chess.isCheckmate()) return { resultado: chess.turn() === 'w' ? '0-1' : '1-0', motivo: 'Xeque-mate' };
  if (chess.isStalemate()) return { resultado: '1/2-1/2', motivo: 'Afogamento' };
  if (chess.isThreefoldRepetition()) return { resultado: '1/2-1/2', motivo: 'Repetição' };
  if (chess.isInsufficientMaterial()) return { resultado: '1/2-1/2', motivo: 'Material insuficiente' };
  if (chess.isDraw()) return { resultado: '1/2-1/2', motivo: 'Regra dos 50 lances' };
  return null;
}

// Monta o jogo a partir do começo da partida + os lances até a posição escolhida
// (assim a repetição de posições conta desde o início). null se algum lance não valer.
export function montarJogo(inicioFen, lances = []) {
  let c;
  try { c = inicioFen ? new Chess(inicioFen) : new Chess(); } catch { return null; }
  for (const uci of lances) {
    try { c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
  }
  return c;
}

export function pgnDoJogo(chess, { cor, nivelNome, resultado = '*', data = new Date() }) {
  const c = new Chess();
  c.loadPgn(chess.pgn());   // cópia: não mexe nos cabeçalhos do jogo em andamento
  const stockfish = `Stockfish (${nivelNome})`;
  c.setHeader('Event', 'Treino contra o Stockfish');
  c.setHeader('Date', `${data.getFullYear()}.${String(data.getMonth() + 1).padStart(2, '0')}.${String(data.getDate()).padStart(2, '0')}`);
  c.setHeader('White', cor === 'w' ? 'Você' : stockfish);
  c.setHeader('Black', cor === 'b' ? 'Você' : stockfish);
  c.setHeader('Result', resultado);
  return c.pgn().replace(/\*\s*$/, resultado);
}

/* ------------------------------------------------------------------ */
/* Tela                                                                */
/* ------------------------------------------------------------------ */
const $ = s => document.querySelector(s);
const COR = { w: 'brancas', b: 'pretas' };
const LS_NIVEL = 'xaNivelJogo';

let ctx = null, tab = null, motor = null;
// origem: { inicioFen, lances } de onde o jogo começou · inicio: quantos lances já havia
const J = { chess: null, cor: 'w', nivel: NIVEL_PADRAO, origem: null, inicio: 0, id: 0, pensando: false, fim: null, erro: null };

export function initJogo(c) {
  ctx = c;
  tab = criarTabuleiro($('#jgBoard'), { aoMover: lanceDoUsuario });
  tab.posicao(new Chess().fen());
  $('#jgPainel').addEventListener('click', e => {
    const b = e.target.closest('[data-acao]');
    if (!b) return;
    ({ voltar: voltarLance, desistir, analisar, denovo: () => comecar(J.origem, J.cor, J.nivel), sair })[b.dataset.acao]?.();
  });
}

// "Jogar daqui": escolher a cor e o nível.
export function abrirJogo(origem) {
  const chess = montarJogo(origem.inicioFen, origem.lances);
  if (!chess) return;
  const dlg = $('#jogarDialog');
  const vez = chess.turn();
  let nivelSalvo = NIVEL_PADRAO;
  try { nivelSalvo = localStorage.getItem(LS_NIVEL) || NIVEL_PADRAO; } catch { /* sem localStorage */ }
  const lance = chess.history().length ? `depois do lance ${Math.ceil(chess.history().length / 2)}` : 'do início';
  dlg.innerHTML = `<div class="conta-head"><h2>Jogar contra o Stockfish</h2>
      <button class="conta-x" data-fechar aria-label="Fechar">×</button></div>
    <p class="muted small">A partir desta posição (${lance}). É a vez das ${COR[vez]}.</p>
    <form class="conta-form jg-form" method="dialog">
      <div class="field">Você joga de
        <div class="jg-cores">
          <label><input type="radio" name="cor" value="w" ${vez === 'w' ? 'checked' : ''}><span>Brancas</span></label>
          <label><input type="radio" name="cor" value="b" ${vez === 'b' ? 'checked' : ''}><span>Pretas</span></label>
        </div>
      </div>
      <label class="field">Nível do Stockfish
        <select name="nivel">${NIVEIS_JOGO.map(n => `<option value="${n.id}" ${n.id === nivelSalvo ? 'selected' : ''}>${n.nome}</option>`).join('')}</select>
      </label>
      <button class="btn primary" type="submit">Começar</button>
    </form>`;
  dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
  dlg.onclick = e => { if (e.target === dlg) dlg.close(); };
  dlg.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const nivel = String(f.get('nivel'));
    try { localStorage.setItem(LS_NIVEL, nivel); } catch { /* sem localStorage */ }
    dlg.close();
    comecar(origem, f.get('cor') === 'b' ? 'b' : 'w', nivel);
  };
  dlg.showModal();
}

async function comecar(origem, cor, nivel) {
  J.id++;
  if (motor && J.pensando) motor.stop();
  Object.assign(J, { chess: montarJogo(origem.inicioFen, origem.lances), cor, nivel, origem, pensando: false, fim: null, erro: null });
  J.inicio = J.chess.history().length;
  $('#navJogo').hidden = false;
  ctx.showView('jogo');
  tab.posicao(J.chess.fen(), { virado: cor === 'b', ultimo: ultimoLance() });
  render();
  try {
    await prepararMotor(nivel);
  } catch (e) {
    J.erro = 'Não consegui carregar o motor: ' + (e && e.message || e);
    return render();
  }
  if (J.chess.turn() !== J.cor) vezDoMotor();
}

async function prepararMotor(nivel) {
  if (location.protocol === 'file:') throw new Error('abra a página pelo servidor');
  if (!motor) motor = createPageEngine({ threads: 1, hash: 16, lines: 1 });
  await motor.ready;
  for (const c of comandosDoNivel(nivel).cmds) motor.send(c);
  motor.send('ucinewgame');
  motor.send('isready');
  await motor.waitFor(l => l.startsWith('readyok'));
}

function ultimoLance() {
  const u = J.chess.history({ verbose: true }).at(-1);
  return u ? { from: u.from, to: u.to } : null;
}

function lanceDoUsuario(uci) {
  if (!J.chess || J.fim || J.pensando || J.erro || J.chess.turn() !== J.cor) return;
  try { J.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); }
  catch { return tab.posicao(J.chess.fen(), { virado: J.cor === 'b', ultimo: ultimoLance() }); }
  tab.jogar(uci);
  if (!verificarFim()) vezDoMotor();
  render();
}

async function vezDoMotor() {
  const id = J.id;
  J.pensando = true;
  render();
  const t0 = Date.now();
  let r;
  try { r = await motor.analyze(J.chess.fen(), comandosDoNivel(J.nivel).go); }
  catch (e) {
    if (id === J.id) { J.pensando = false; J.erro = 'O motor parou: ' + (e && e.message || e); render(); }
    return;
  }
  const falta = 450 - (Date.now() - t0);   // nos níveis rápidos, uma pausa para o lance não ser instantâneo
  if (falta > 0) await new Promise(res => setTimeout(res, falta));
  if (id !== J.id) return;                 // voltou lance, desistiu ou saiu enquanto ele pensava
  J.pensando = false;
  const uci = r && r.best && r.best !== '(none)' ? r.best : null;
  if (uci) {
    try {
      J.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      tab.jogar(uci);
    } catch { J.erro = 'O motor mandou um lance inválido.'; }
  }
  verificarFim();
  render();
}

function verificarFim() {
  const r = resultadoDoJogo(J.chess);
  if (r) J.fim = r;
  return !!r;
}

function pararMotor() {
  J.id++;
  if (J.pensando && motor) motor.stop();
  J.pensando = false;
}

// Volta o seu último lance (e a resposta do motor). Também desfaz o fim de jogo.
function voltarLance() {
  if (!J.chess || J.chess.history().length <= J.inicio) return;
  pararMotor();
  J.fim = null;
  do { J.chess.undo(); } while (J.chess.history().length > J.inicio && J.chess.turn() !== J.cor);
  tab.posicao(J.chess.fen(), { virado: J.cor === 'b', ultimo: ultimoLance() });
  if (J.chess.turn() !== J.cor) vezDoMotor();
  render();
}

function desistir() {
  if (!J.chess || J.fim) return;
  pararMotor();
  J.fim = { resultado: J.cor === 'w' ? '0-1' : '1-0', motivo: 'Você desistiu' };
  render();
}

function analisar() {
  if (!J.chess) return;
  const nivelNome = comandosDoNivel(J.nivel).nivel.nome;
  const pgn = pgnDoJogo(J.chess, { cor: J.cor, nivelNome, resultado: J.fim ? J.fim.resultado : '*' });
  ctx.openGame(pgn, J.inicio, J.cor === 'b');
}

function sair() {
  pararMotor();
  J.chess = null;
  $('#navJogo').hidden = true;
  if (motor) { try { motor.t.close(); } catch { /* já fechado */ } motor = null; }   // libera a memória do motor
  ctx.showView('analise');
}

/* ------------------------------------------------------------------ */
/* Desenho                                                             */
/* ------------------------------------------------------------------ */
function render() {
  if (!J.chess) return;
  const suaVez = J.chess.turn() === J.cor;
  tab.travar(!!J.fim || J.pensando || !!J.erro || !suaVez);
  const nivelNome = comandosDoNivel(J.nivel).nivel.nome;

  let cor = '#3a4048', head, texto;
  if (J.erro) { cor = '#cf3636'; head = 'Algo deu errado'; texto = esc(J.erro); }
  else if (J.fim) {
    const ganhou = (J.fim.resultado === '1-0' && J.cor === 'w') || (J.fim.resultado === '0-1' && J.cor === 'b');
    const empate = J.fim.resultado === '1/2-1/2';
    cor = empate ? '#8b9b7d' : ganhou ? '#7cc04a' : '#cf3636';
    head = empate ? 'Empate' : ganhou ? 'Você venceu!' : 'Você perdeu';
    texto = `${esc(J.fim.motivo)} · ${J.fim.resultado.replace('1/2', '½')}. Abra na análise para ver onde o jogo virou.`;
  } else if (J.pensando) { head = 'Stockfish está pensando…'; texto = `Nível ${esc(nivelNome)}.`; }
  else {
    cor = '#4f8fe0';
    head = J.chess.inCheck() ? 'Sua vez: você está em xeque!' : 'Sua vez';
    texto = `Você joga de <b>${COR[J.cor]}</b> contra o Stockfish (${esc(nivelNome)}). Arraste ou clique para mover.`;
  }
  const box = $('#jgStatus');
  box.style.setProperty('--cat', cor);
  const html = `<div class="inner"><div class="head">${head}</div><div class="text">${texto}</div></div>`;
  if (box._html !== html) { box.innerHTML = html; box._html = html; }

  const pt = ctx.notacaoPt ? ctx.notacaoPt() : true;
  const h = J.chess.history({ verbose: true }).slice(J.inicio);
  let lances = '';
  h.forEach((m, i) => {
    const num = +m.before.split(' ')[5];
    if (m.color === 'w') lances += `<span class="jg-num">${num}.</span>`;
    else if (i === 0) lances += `<span class="jg-num">${num}...</span>`;
    lances += `<span class="jg-lance${i === h.length - 1 ? ' ultimo' : ''}">${esc(fmtSan(m.san, pt))}</span>`;
  });
  const podeVoltar = J.chess.history().length > J.inicio;
  $('#jgPainel').innerHTML = `<div class="card-title">Contra o Stockfish · ${esc(nivelNome)}</div>
    <div class="jg-lances">${lances || '<span class="muted small">Os lances deste jogo aparecem aqui.</span>'}</div>
    <div class="row">
      ${J.fim
        ? `<button class="btn primary grow" data-acao="analisar">Analisar esta partida</button>
           <button class="btn ghost" data-acao="denovo">Jogar de novo</button>`
        : `<button class="btn ghost grow" data-acao="voltar" ${podeVoltar ? '' : 'disabled'}>Voltar lance</button>
           <button class="btn ghost" data-acao="desistir" ${J.erro ? 'disabled' : ''}>Desistir</button>`}
    </div>
    ${J.fim && podeVoltar ? '<button class="btn ghost jg-sec" data-acao="voltar">Voltar lance e continuar</button>' : ''}
    <button class="btn ghost jg-sec" data-acao="sair">Sair do jogo</button>`;
}
