import {
  Chess, CATS, ORDER, pieceImg, badge, esc, fmtSan, parseGame, winPct, fmtEval, pvToSan,
  playerAccuracy, analyzeGame, jobs, ccFetch, ccArchivesUrl, ccSide, ccOutcome, CC_TIME, ENGINE, explainMove,
  loadServerIndex, fetchServerGame, auth, api, momentosChave, criarVariante, adicionarLance,
} from './core.js';
import { initStats, showStats, carregarEstatisticas } from './stats.js';
import { initConta } from './conta.js';
import { initTreino, showTreino, atualizarContador } from './treino.js';
import { som, tipoDeSom, ligarMovimento, casaEmXeque } from './tabuleiro.js';
import { initJogo, abrirJogo } from './jogo.js';

const $ = s => document.querySelector(s);

// momentos: momentosChave() da partida (calculado quando a análise termina)
// review: { idx } quando o modo "Revisar momentos-chave" está ligado
// var: variante sendo testada (criarVariante do core.js), ou null
const state = { game: null, cur: 0, flipped: false, pt: true, token: 0, analyzing: false, momentos: null, review: null, var: null };
const fmt = san => fmtSan(san, state.pt);

/* ------------------------------------------------------------------ */
/* Análise da partida aberta                                           */
/* ------------------------------------------------------------------ */
async function runAnalysis() {
  const game = state.game;
  if (!game) return;
  if (location.protocol === 'file:') {
    setStatus('O motor só funciona com a página aberta por um servidor.', 0, 'error');
    return;
  }
  const token = jobs.claim();
  state.token = token;
  state.analyzing = true;
  state.momentos = null;
  state.review = null;
  const level = $('#level').value;
  setStatus('Carregando o motor…', 0.02, 'busy');

  try {
    const ok = await analyzeGame(game, level, {
      token,
      onStep: (i, N, cached) => {
        if (!jobs.alive(token) || cached) return;
        setStatus(`Analisando… lance ${Math.ceil((i - 1) / 2) || 1} de ${Math.ceil((N - 1) / 2)}`, i / N, 'busy');
        render(false);
      },
    });
    if (!ok || !jobs.alive(token)) return;
    state.analyzing = false;
    setStatus('Análise concluída.', 1, 'done');
    render(false);
    if (state.var && state.var.esperando) avaliarVariante();
  } catch (e) {
    if (jobs.alive(token)) { state.analyzing = false; setStatus('Erro: ' + e.message, 0, 'error'); }
  }
}

function loadAndAnalyze(startPly = 0) {
  let game;
  try { game = parseGame($('#pgn').value); }
  catch (e) { setStatus(e.message, 0, 'error'); return; }
  stopPlay();
  state.game = game;
  state.momentos = null;
  state.review = null;
  state.var = null;
  state.cur = Math.min(startPly, game.moves.length);
  state.pt = game.mode === 'pt';
  $('#notation').value = state.pt ? 'pt' : 'en';
  buildMoves();
  buildSummary();
  render(true, false);
  runAnalysis();
}

// usado pelas estatísticas: abre uma partida já posicionada num lance
function openGame(pgn, ply, flipped) {
  showView('analise');
  $('#pgn').value = pgn;
  state.flipped = flipped;
  loadAndAnalyze(ply);
}

/* ------------------------------------------------------------------ */
/* Utilidades de desenho                                               */
/* ------------------------------------------------------------------ */
function setHTML(el, html) {
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
}

function setStatus(text, frac, kind) {
  $('#statusText').textContent = text;
  $('#progressFill').style.width = Math.round(frac * 100) + '%';
  const st = $('#status');
  st.classList.toggle('error', kind === 'error');
  st.classList.toggle('busy', kind === 'busy');
  topProgress(frac, kind);
}

export function topProgress(frac, kind) {
  const top = $('#topProgress');
  if (kind === 'busy') { top.classList.remove('done'); top.style.width = (frac * 100) + '%'; }
  else if (kind === 'done') { top.style.width = '100%'; top.classList.add('done'); }
  else top.classList.add('done');
}

function render(scroll = true, animate = true) {
  const g = state.game;
  if (g && !state.analyzing && !state.momentos && g.positions.every(p => p.eval)) state.momentos = momentosChave(g);
  renderReviewBar();
  renderVariante();
  const { g: gv, cur: cv } = vista();
  const fen = gv ? gv.positions[cv].fen : '';
  if (fen !== ui.fenMostrada) { ui.fenMostrada = fen; movimento.limpar(); }   // posição mudou: desmarca a peça
  renderBoard(animate);
  renderEval();
  renderPlayers();
  renderComment();
  renderLines();
  updateMoves(scroll);
  updateSummary();
  renderGraph();
}

/* ------------------------------------------------------------------ */
/* Tabuleiro animado                                                   */
/* ------------------------------------------------------------------ */
const ui = { pieces: [], squaresKey: '', badgeKey: '', arrowKey: '', varKey: '' };

function sqXY(sq) {
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  return state.flipped ? [7 - f, r] : [f, 7 - r];
}
const translate = sq => { const [x, y] = sqXY(sq); return `translate(${x * 100}%, ${y * 100}%)`; };
const dist = (a, b) => Math.hypot(a.charCodeAt(0) - b.charCodeAt(0), a[1] - b[1]);

function renderBoard(animate) {
  const { g: game, cur } = vista();
  const fen = game ? game.positions[cur].fen : new Chess().fen();
  const rv = momentoAtual();
  // revisão: a posição é a de ANTES do lance do momento; as casas marcadas são as desse lance
  const last = rv ? rv.m : game && cur > 0 ? game.moves[cur - 1] : null;

  const tint = last ? (last.cls ? CATS[last.cls].color : '#f2cf5b') : '';
  const xeque = casaEmXeque(fen);
  const sKey = `${state.flipped}|${last ? last.from + last.to : ''}|${tint}|${xeque}`;
  if (sKey !== ui.squaresKey) {
    ui.squaresKey = sKey;
    let html = '';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const f = state.flipped ? 7 - c : c;
        const rank = state.flipped ? r + 1 : 8 - r;
        const sq = 'abcdefgh'[f] + rank;
        const shade = (f + rank) % 2 === 1 ? 'dark' : 'light';
        let inner = sq === xeque ? '<div class="xeque"></div>' : '';
        if (last && (sq === last.from || sq === last.to)) inner += `<div class="tint" style="background:${tint}6b"></div>`;
        if (c === 0) inner += `<span class="coord rank">${rank}</span>`;
        if (r === 7) inner += `<span class="coord file">${'abcdefgh'[f]}</span>`;
        html += `<div class="sq ${shade}">${inner}</div>`;
      }
    }
    $('#squares').innerHTML = html;
  }

  syncPieces(fen, animate);

  const slot = $('#badgeSlot');
  const bKey = last && last.cls && !rv ? `${cur}|${last.cls}|${state.flipped}` : '';
  if (bKey !== ui.badgeKey) {
    ui.badgeKey = bKey;
    slot.innerHTML = bKey ? badge(last.cls) : '';
    if (bKey) slot.style.transform = translate(last.to);
  }

  // verde: o que devia ter sido jogado · vermelha: a resposta do adversário depois de um lance ruim
  // revisão: seta do lance jogado (na cor da classe) e a do melhor (verde)
  let best = null, threat = null, played = null;
  if (rv) {
    played = rv.m.from + rv.m.to;
    if (rv.P.best && rv.P.best !== rv.m.lan) best = rv.P.best;
  } else {
    const showArrow = last && last.cls && last.bestSan && !['melhor', 'otima', 'brilhante', 'forcado'].includes(last.cls);
    best = showArrow ? game.positions[cur - 1].best : null;
    const isBad = last && ['imprecisao', 'erro', 'perdida', 'capivarada'].includes(last.cls);
    const why = isBad ? explainMove(game, cur - 1, state.pt) : null;
    threat = why && why.threat && !game.positions[cur].result ? game.positions[cur].best : null;
  }
  const aKey = best || threat || played ? `${cur}|${best}|${threat}|${played}|${state.flipped}` : '';
  if (aKey !== ui.arrowKey) {
    ui.arrowKey = aKey;
    $('#arrows').innerHTML =
      (played ? `<path class="played" d="${arrowPath(played.slice(0, 2), played.slice(2, 4))}" fill="${CATS[rv.m.cls].color}"/>` : '')
      + (threat ? `<path class="threat" d="${arrowPath(threat.slice(0, 2), threat.slice(2, 4))}" fill="#e0533f"/>` : '')
      + (best ? `<path d="${arrowPath(best.slice(0, 2), best.slice(2, 4))}" fill="#7cc04a"/>` : '');
  }
}

function syncPieces(fen, animate) {
  const layer = $('#pieces');
  const target = [];
  new Chess(fen).board().forEach(row => row.forEach(p => p && target.push({ type: p.type, color: p.color, sq: p.square })));

  const old = ui.pieces.slice();
  const next = [];
  const missing = [];
  for (const t of target) {
    const i = old.findIndex(o => o.sq === t.sq && o.type === t.type && o.color === t.color);
    if (i >= 0) next.push(old.splice(i, 1)[0]);
    else missing.push(t);
  }
  for (const t of missing) {
    let bi = -1, bd = Infinity;
    old.forEach((o, i) => {
      if (o.type === t.type && o.color === t.color) { const d = dist(o.sq, t.sq); if (d < bd) { bd = d; bi = i; } }
    });
    let o;
    if (bi >= 0) { o = old.splice(bi, 1)[0]; o.sq = t.sq; }
    else {
      const el = document.createElement('div');
      el.className = 'piece' + (animate ? ' enter' : '');
      el.style.backgroundImage = `url(${pieceImg(t.color, t.type)})`;
      el.style.transform = translate(t.sq);
      layer.appendChild(el);
      o = { ...t, el };
    }
    next.push(o);
  }
  for (const o of old) {
    if (animate) { o.el.classList.add('leave'); setTimeout(() => o.el.remove(), 200); }
    else o.el.remove();
  }

  if (!animate) layer.classList.add('instant');
  for (const o of next) if (!o.el.classList.contains('arrastando')) o.el.style.transform = translate(o.sq);   // não puxa a peça que está sendo arrastada
  if (!animate) { void layer.offsetWidth; layer.classList.remove('instant'); }
  ui.pieces = next;
}

function arrowPath(from, to) {
  const [fx, fy] = sqXY(from), [tx, ty] = sqXY(to);
  const x1 = fx + 0.5, y1 = fy + 0.5, x2 = tx + 0.5, y2 = ty + 0.5;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len, px = -uy, py = ux;
  const sw = 0.085, hw = 0.25, hl = 0.42;
  const tipX = x2 - ux * 0.1, tipY = y2 - uy * 0.1;
  const bx = tipX - ux * hl, by = tipY - uy * hl;
  const sx = x1 + ux * 0.18, sy = y1 + uy * 0.18;
  const pts = [
    [sx + px * sw, sy + py * sw], [bx + px * sw, by + py * sw], [bx + px * hw, by + py * hw],
    [tipX, tipY],
    [bx - px * hw, by - py * hw], [bx - px * sw, by - py * sw], [sx - px * sw, sy - py * sw],
  ];
  return 'M' + pts.map(p => p.map(v => v.toFixed(3)).join(',')).join(' L') + ' Z';
}

/* ------------------------------------------------------------------ */
/* Avaliação, jogadores, comentário                                    */
/* ------------------------------------------------------------------ */
function renderEval() {
  const { g: game, cur } = vista();
  const ev = game ? game.positions[cur].eval : null;
  const w = winPct(ev);
  $('#evalWhite').style.height = w + '%';
  $('#evalText').textContent = ev ? fmtEval(ev).replace('+', '') : '';
  const bar = $('#evalBar');
  bar.classList.toggle('flipped', state.flipped);
  bar.classList.toggle('black-adv', w < 50);
}

const playerAcc = color => (state.game ? playerAccuracy(state.game, color) : null);

function playerName(color) {
  const h = state.game ? state.game.headers : {};
  return color === 'w' ? (h.White || 'Brancas') : (h.Black || 'Pretas');
}

function renderPlayers() {
  const h = state.game ? state.game.headers : {};
  const one = color => {
    const elo = color === 'w' ? h.WhiteElo : h.BlackElo;
    const acc = state.analyzing ? null : playerAcc(color);
    return `<span class="avatar"><img src="${pieceImg(color, 'k')}" alt=""></span><span>${esc(playerName(color))}</span>`
      + (elo && elo !== '?' ? `<span class="elo">${esc(elo)}</span>` : '')
      + (acc != null ? `<span class="acc">${acc.toFixed(1)}%</span>` : '');
  };
  setHTML($('#playerTop'), one(state.flipped ? 'w' : 'b'));
  setHTML($('#playerBottom'), one(state.flipped ? 'b' : 'w'));
}

const TEXT = {
  brilhante:  'Entrega material e mesmo assim é o caminho certo!',
  otima:      'O único lance que segura a posição.',
  melhor:     'Exatamente o lance que o motor escolheria.',
  excelente:  'Praticamente tão bom quanto o melhor lance.',
  boa:        'Lance razoável, mas havia algo melhor.',
  forcado:    'Era o único lance possível.',
  imprecisao: 'Deixa escapar um pouco da posição.',
  erro:       'Piora bastante a posição.',
  perdida:    'O adversário tinha acabado de errar e a chance passou.',
  capivarada: 'Lance muito ruim, muda o rumo da partida.',
};

let commentKey = '';
function renderComment() {
  const { g: game, cur } = vista();
  const box = $('#comment');
  const key = game ? `${state.token}|${cur}|${game.moves[cur - 1]?.cls || ''}|${state.review ? state.review.idx : ''}|${state.var ? 'v' + state.var.base : ''}` : 'none';
  const anim = key !== commentKey;
  commentKey = key;
  const wrap = body => `<div class="inner${anim ? ' anim' : ''}">${body}</div>`;

  if (!game) {
    box.style.setProperty('--cat', '#3a4048');
    setHTML(box, wrap(`<div class="head">Pronto para analisar</div>
      <div class="text">Busque sua partida no Chess.com ou cole um PGN. Cada lance recebe uma classificação, de brilhante a capivarada.</div>`));
    return;
  }
  const rv = momentoAtual();
  if (rv) {
    const m = rv.m;
    box.style.setProperty('--cat', CATS[m.cls].color);
    const why = explainMove(game, rv.ply, state.pt);
    const melhor = m.bestSan
      ? `<div class="bestline">Melhor era <b>${fmt(m.bestSan)}</b>`
        + (rv.P.pv && rv.P.pv.length > 1 ? `<span class="pv">${pvToSan(rv.P.fen, rv.P.pv, state.pt)}</span>` : '') + `</div>`
      : '';
    setHTML(box, wrap(`<div class="head">${badge(m.cls)} ${m.num}${m.color === 'w' ? '.' : '...'} ${fmt(m.san)}
        <span class="cat-name">${CATS[m.cls].label}</span>${tagQuem(m.color)}</div>
      <div class="text">${esc(playerName(m.color))} joga <b>${fmt(m.san)}</b> e a avaliação vai de
        <b>${evTxt(rv.P.eval)}</b> para <b>${evTxt(rv.Q.eval)}</b>. ${why ? why.text : TEXT[m.cls]}</div>${melhor}`));
    return;
  }

  const P = game.positions[cur];
  const evHtml = P.eval ? `<span class="eval${winPct(P.eval) < 50 ? ' neg' : ''}">${fmtEval(P.eval)}</span>` : '';

  if (cur === 0) {
    box.style.setProperty('--cat', '#3a4048');
    const line = P.pv && P.pv.length ? `<div class="bestline">Linha do motor<span class="pv">${pvToSan(P.fen, P.pv, state.pt)}</span></div>` : '';
    setHTML(box, wrap(state.var
      ? `<div class="head">Início da variante ${evHtml}</div>
        <div class="text">Posição da partida antes do lance ${game.positions[0].fen.split(' ')[5]}. Mova uma peça para testar outro caminho.</div>${line}`
      : `<div class="head">Posição inicial ${evHtml}</div>
      <div class="text">Use ← → ou ▶ para percorrer a partida.</div>${line}`));
    return;
  }

  const m = game.moves[cur - 1];
  const label = `${m.num}${m.color === 'w' ? '.' : '...'} ${fmt(m.san)}`;
  if (!m.cls) {
    box.style.setProperty('--cat', '#3a4048');
    setHTML(box, wrap(`<div class="head">${label} ${evHtml}</div><div class="text">Analisando este lance…</div>`));
    return;
  }
  box.style.setProperty('--cat', CATS[m.cls].color);
  const prevP = game.positions[cur - 1];
  // explicação do lance (material, tática, mate); sem ela, usa o texto genérico
  const why = explainMove(game, cur - 1, state.pt);
  const extra = P.eval && P.eval.result && P.eval.result !== 'draw' ? ' Xeque-mate!' : '';

  let best = '';
  if (m.bestSan) {
    best = `<div class="bestline">Melhor era <b>${fmt(m.bestSan)}</b>`
      + (prevP.eval ? ` (${fmtEval(prevP.eval)})` : '')
      + (prevP.pv && prevP.pv.length > 1 ? `<span class="pv">${pvToSan(prevP.fen, prevP.pv, state.pt)}</span>` : '')
      + `</div>`;
  }
  setHTML(box, wrap(`<div class="head">${badge(m.cls)} ${label} <span class="cat-name">${CATS[m.cls].label}</span> ${evHtml}</div>
    <div class="text">${why ? why.text : TEXT[m.cls] + extra}</div>${best}`));
}

/* ------------------------------------------------------------------ */
/* Linhas do motor (as 3 melhores continuações da posição atual)       */
/* ------------------------------------------------------------------ */
function renderLines() {
  const box = $('#lines');
  const { g: game, cur } = vista();
  const P = game ? game.positions[cur] : null;
  if (!P) { setHTML(box, '<div class="lines-empty">As melhores continuações aparecem aqui.</div>'); return; }
  if (P.result) {
    setHTML(box, `<div class="lines-empty">${P.result === 'draw' ? 'Empate: não há lances a analisar.' : 'Xeque-mate.'}</div>`);
    return;
  }
  if (!P.lines || !P.lines.length) {
    const esperando = state.var && state.var.esperando;
    setHTML(box, `<div class="lines-empty">${P.eval ? 'Sem linhas salvas para esta posição.'
      : esperando ? 'O motor avalia a variante assim que a análise da partida terminar.' : 'Analisando esta posição…'}</div>`);
    return;
  }
  const depth = P.lines[0].depth;
  setHTML(box, P.lines.map(l => `<div class="line">
      <span class="eval${winPct(l.ev) < 50 ? ' neg' : ''}">${fmtEval(l.ev)}</span>
      <span class="pv">${pvToSan(P.fen, l.pv, state.pt, 8)}</span>
    </div>`).join('') + (depth ? `<div class="lines-depth">profundidade ${depth}</div>` : ''));
}

/* ------------------------------------------------------------------ */
/* Lista de lances (montada uma vez, atualizada no lugar)              */
/* ------------------------------------------------------------------ */
let moveCells = [];

function buildMoves() {
  const game = state.game;
  const box = $('#moves');
  if (!game) { box.innerHTML = `<div class="hint">Os lances aparecem aqui.</div>`; moveCells = []; return; }
  const rows = [];
  game.moves.forEach((m, i) => {
    if (m.color === 'w' || !rows.length) rows.push({ num: m.num, w: null, b: null });
    rows[rows.length - 1][m.color] = i;
  });
  const cell = i => i == null
    ? `<div class="mv empty">…</div>`
    : `<div class="mv" data-i="${i + 1}"><span class="slot"><span class="dot-pending"></span></span><span>${fmt(game.moves[i].san)}</span></div>`;
  box.innerHTML = rows.map(r => `<div class="mrow"><div class="mnum">${r.num}.</div>${cell(r.w)}${cell(r.b)}</div>`).join('');
  moveCells = [...box.querySelectorAll('.mv[data-i]')];
  ui.varKey = '';   // a lista foi remontada: a variante precisa voltar para ela
  moveCells.forEach(c => (c._cls = null));
}

function updateMoves(scroll) {
  const game = state.game;
  if (!game) return;
  const alvo = state.review ? state.cur + 1 : state.cur;
  moveCells.forEach((el, i) => {
    const m = game.moves[i];
    if (m.cls && el._cls !== m.cls) {
      el._cls = m.cls;
      el.firstChild.innerHTML = badge(m.cls);
    }
    el.classList.toggle('cur', alvo === i + 1);
  });
  if (scroll) {
    const box = $('#moves');
    const el = moveCells[alvo - 1];
    if (!el) { if (alvo === 0) box.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const top = el.offsetTop, bottom = top + el.offsetHeight;
    if (top < box.scrollTop + 8) box.scrollTo({ top: top - 40, behavior: 'smooth' });
    else if (bottom > box.scrollTop + box.clientHeight - 8) box.scrollTo({ top: bottom - box.clientHeight + 40, behavior: 'smooth' });
  }
}

/* ------------------------------------------------------------------ */
/* Resumo com anéis de precisão                                        */
/* ------------------------------------------------------------------ */
const RING_C = 2 * Math.PI * 32;

function buildSummary() {
  $('#summaryCard').hidden = true;
  if (!state.game) return;
  const ring = color => `<div class="ring-box">
      <div class="ring"><svg viewBox="0 0 76 76">
        <circle class="track" cx="38" cy="38" r="32"/>
        <circle class="val" id="ring-${color}" cx="38" cy="38" r="32" stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C}"/>
      </svg><span class="num" id="ringNum-${color}">–</span></div>
      <span class="ring-name"><img src="${pieceImg(color, 'k')}" alt="">${esc(playerName(color))}</span>
      <span class="ring-label">Precisão</span>
    </div>`;
  let rows = '';
  for (const cls of ORDER) {
    rows += `<tr><td id="cnt-w-${cls}" class="zero">0</td>
      <td><span class="cat">${badge(cls)} ${CATS[cls].label}</span></td>
      <td id="cnt-b-${cls}" class="zero">0</td></tr>`;
  }
  $('#summary').innerHTML = `<div class="review-cta" id="reviewCta" hidden></div><div class="rings">${ring('w')}${ring('b')}</div><table class="sum-table">${rows}</table>`;
}

export function accColor(a) {
  return a >= 90 ? '#7cc04a' : a >= 80 ? '#a6c544' : a >= 65 ? '#e8b53f' : a >= 50 ? '#e5822a' : '#cf3636';
}

function updateSummary() {
  const game = state.game;
  if (!game || !game.moves.some(m => m.cls)) return;
  $('#summaryCard').hidden = false;
  const n = state.momentos ? state.momentos.length : 0;
  const cta = $('#reviewCta');
  cta.hidden = !n;
  setHTML(cta, n ? `<button class="btn primary review-btn" type="button" data-review>
    Revisar momentos-chave (${n})</button>
    <span class="muted small">Só os lances que decidiram a partida, com a explicação de cada um.</span>` : '');
  for (const color of ['w', 'b']) {
    const a = playerAcc(color);
    const ring = $(`#ring-${color}`);
    if (a != null) {
      ring.style.strokeDashoffset = RING_C * (1 - a / 100);
      ring.style.stroke = accColor(a);
      $(`#ringNum-${color}`).textContent = a.toFixed(1);
    }
    for (const cls of ORDER) {
      const n = game.moves.filter(m => m.color === color && m.cls === cls).length;
      const td = $(`#cnt-${color}-${cls}`);
      if (td.textContent !== String(n)) { td.textContent = n; td.classList.toggle('zero', !n); }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Gráfico da partida                                                  */
/* ------------------------------------------------------------------ */
function renderGraph() {
  const svg = $('#graph');
  const game = state.game;
  const cursor = $('#graphCursor');
  if (!game) { svg.innerHTML = ''; setHTML($('#graphDots'), ''); cursor.style.display = 'none'; return; }
  const N = game.positions.length;
  const W = Math.max(N - 1, 1);
  svg.setAttribute('viewBox', `0 0 ${W} 100`);

  const pts = [];
  game.positions.forEach((p, i) => { if (p.eval) pts.push([i, 100 - winPct(p.eval)]); });
  let html = `<defs><linearGradient id="gw" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f6f4ee"/><stop offset="1" stop-color="#d9d4c8"/></linearGradient></defs>`;
  if (pts.length > 1) {
    const d = `M0,100 ` + pts.map(([x, y]) => `L${x},${y.toFixed(2)}`).join(' ') + ` L${pts[pts.length - 1][0]},100 Z`;
    html += `<path class="area" d="${d}" fill="url(#gw)"/>`;
  }
  html += `<line x1="0" y1="50" x2="${W}" y2="50" stroke="#8a857b" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="4 4" opacity=".6"/>`;
  game.moves.forEach((m, i) => {
    if (['erro', 'capivarada', 'perdida', 'brilhante', 'otima'].includes(m.cls)) {
      html += `<line x1="${i + 1}" y1="0" x2="${i + 1}" y2="100" stroke="${CATS[m.cls].color}" stroke-width="2" vector-effect="non-scaling-stroke" opacity=".85"/>`;
    }
  });
  setHTML(svg, html);
  const eu = ladoDoUsuario();
  setHTML($('#graphDots'), (state.momentos || []).map((x, k) => {
    const m = game.moves[x.ply];
    const y = Math.min(93, Math.max(7, 100 - winPct(game.positions[x.ply + 1].eval)));
    const titulo = `${CATS[x.tipo].label}: ${m.num}${m.color === 'w' ? '.' : '...'} ${fmt(m.san)}`;
    return `<button type="button" class="graph-dot ${x.cor === eu ? 'eu' : 'adv'}${state.review && state.review.idx === k ? ' ativo' : ''}"
      data-momento="${k}" style="left:${(x.ply + 1) / W * 100}%;top:${y.toFixed(1)}%" title="${esc(titulo)}"></button>`;
  }).join(''));
  cursor.style.display = '';
  cursor.style.left = (state.cur / W * 100) + '%';
}

/* ------------------------------------------------------------------ */
/* Navegação e reprodução                                              */
/* ------------------------------------------------------------------ */
let playTimer = null;

function go(i) {
  if (!state.game) return;
  if (state.var) {   // dentro da variante, as setas andam por ela
    const v = state.var;
    const n = Math.max(0, Math.min(v.moves.length, i));
    if (n === v.cur) return;
    if (n === v.cur + 1) som.tocar(tipoDeSom(v.moves[n - 1], !!v.positions[n].result));
    v.cur = n;
    render(true);
    return;
  }
  const n = Math.max(0, Math.min(state.game.moves.length, i));
  const revisando = !!state.review;
  state.review = null;   // qualquer navegação comum sai da revisão
  if (n === state.cur && !revisando) return;
  // som só ao avançar um lance (como numa partida de verdade)
  if (n === state.cur + 1 && !revisando) som.tocar(tipoDeSom(state.game.moves[n - 1], !!state.game.positions[n].result));
  state.cur = n;
  render(true);
}

/* ------------------------------------------------------------------ */
/* Variantes: mover uma peça fora da partida                           */
/* ------------------------------------------------------------------ */
// O que o tabuleiro mostra: a partida, ou a variante quando há uma.
const vista = () => (state.var ? { g: state.var, cur: state.var.cur } : { g: state.game, cur: state.cur });
const atual = () => (state.var ? state.var.cur : state.cur);

// Lance feito no tabuleiro (arrastando ou clicando).
function aoMoverNoTabuleiro(uci) {
  const game = state.game;
  if (!game || state.review) return;
  stopPlay();
  const v = state.var;
  if (!v) {
    const prox = game.moves[state.cur];
    if (prox && prox.lan === uci) return go(state.cur + 1);   // é o lance da partida: só avança
    const nova = criarVariante(game, state.cur, uci);
    if (!nova) return render(false);
    state.var = nova;
  } else {
    const prox = v.moves[v.cur];
    if (prox && prox.lan === uci) return go(v.cur + 1);
    // no início da variante, jogou o lance da própria partida: volta para ela
    if (v.cur === 0 && game.moves[v.base]?.lan === uci) { sairVariante(false); return go(v.base + 1); }
    if (!adicionarLance(v, v.cur, uci)) return render(false);
  }
  const { g, cur } = vista();
  som.tocar(tipoDeSom(g.moves[cur - 1], !!g.positions[cur].result));
  render(true);
  avaliarVariante();
}

// O motor avalia as posições novas da variante (nível rápido). Nunca interrompe a análise da
// partida: se ela estiver rodando, espera. As estatísticas em segundo plano pausam e retomam
// quando você volta para aquela tela.
async function avaliarVariante() {
  const v = state.var;
  if (!v || location.protocol === 'file:') return;
  if (state.analyzing && jobs.alive(state.token)) { v.esperando = true; render(false); return; }
  v.esperando = false;
  const token = jobs.claim();
  v.token = token;
  v.avaliando = true;
  render(false);
  try {
    await analyzeGame(v, 'rapida', {
      token, useSaved: false, skipEvaluated: true,
      onStep: () => { if (state.var === v && jobs.alive(token)) render(false); },
    });
  } catch (e) {
    if (jobs.alive(token)) setStatus('Erro no motor: ' + e.message, 0, 'error');
  }
  if (v.token === token) v.avaliando = false;
  if (state.var === v) render(false);
  // a análise da partida tinha sido interrompida por outra tela? retoma
  if (jobs.alive(token) && state.analyzing && !jobs.alive(state.token)) runAnalysis();
}

function sairVariante(desenhar = true) {
  const v = state.var;
  if (!v) return;
  state.var = null;
  if (v.avaliando && jobs.alive(v.token)) {
    jobs.claim();   // para o motor
    if (state.analyzing) runAnalysis();
  }
  movimento.limpar();
  if (desenhar) render(true);
}

// Lista de lances: a variante aparece recuada, entre parênteses, logo depois do lance que ela troca.
function renderVariante() {
  const v = state.var;
  const key = v ? `${v.base}|${v.cur}|${v.esperando}|${v.avaliando}|${state.pt}|${v.moves.map(m => m.lan + (m.cls || '')).join(',')}` : '';
  if (key === ui.varKey) return;
  ui.varKey = key;
  $('#mvar')?.remove();
  $('#varBar').hidden = !v;
  if (!v) return;
  const n = v.positions[0].fen.split(' ')[5], cor = v.positions[0].stm === 'w' ? 'brancas' : 'pretas';
  const situacao = v.esperando ? ' · o motor entra quando a análise da partida terminar'
    : v.avaliando ? ' · avaliando…' : '';
  setHTML($('#varPos'), `<span class="rv-quem var">Variante</span> a partir do lance ${n} das ${cor}${situacao}`);
  const lances = v.moves.map((m, i) => {
    const num = m.color === 'w' ? `${m.num}. ` : i === 0 ? `${m.num}... ` : '';
    return `<span class="vmv${v.cur === i + 1 ? ' cur' : ''}" data-v="${i + 1}">${num}${m.cls ? badge(m.cls) : ''}${fmt(m.san)}</span>`;
  }).join(' ');
  const html = `<div class="mvar" id="mvar"><span class="mvar-par">(</span>${lances}<span class="mvar-par">)</span>
    <button type="button" class="mvar-sair" data-sair-variante title="Voltar à partida (Esc)">voltar à partida</button></div>`;
  const linha = moveCells[v.base]?.closest('.mrow');
  if (linha) linha.insertAdjacentHTML('afterend', html);
  else $('#moves').insertAdjacentHTML('beforeend', html);
}

// Arrastar e clicar no tabuleiro da análise (camada de tabuleiro.js).
const movimento = ligarMovimento($('#board'), {
  fen: () => { const { g, cur } = vista(); return g ? g.positions[cur].fen : new Chess().fen(); },
  virado: () => state.flipped,
  ativo: () => !!state.game && !state.review,
  aoMover: aoMoverNoTabuleiro,
  pecaEl: sq => ui.pieces.find(o => o.sq === sq)?.el || null,
  // tocou numa peça de quem acabou de jogar: volta um lance, para jogar outro no lugar
  ladoErrado: () => {
    const { g, cur } = vista();
    if (!g || cur === 0) return false;
    stopPlay();
    go(atual() - 1);
    return true;
  },
});

/* ------------------------------------------------------------------ */
/* Revisão por momentos-chave                                          */
/* ------------------------------------------------------------------ */
function momentoAtual() {
  if (!state.review || !state.game || !state.momentos) return null;
  const x = state.momentos[state.review.idx];
  if (!x) return null;
  const g = state.game;
  return { ...x, k: state.review.idx, n: state.momentos.length, m: g.moves[x.ply], P: g.positions[x.ply], Q: g.positions[x.ply + 1] };
}

// Qual lado é "você": a conta do Chess.com nos nomes do PGN; senão, quem está embaixo no tabuleiro.
function ladoDoUsuario() {
  const h = state.game ? state.game.headers : {};
  const eu = (localStorage.getItem('ccUser') || '').toLowerCase();
  if (eu && (h.White || '').toLowerCase() === eu) return 'w';
  if (eu && (h.Black || '').toLowerCase() === eu) return 'b';
  return state.flipped ? 'b' : 'w';
}

const tagQuem = cor => (cor === ladoDoUsuario()
  ? '<span class="rv-quem eu">Seu lance</span>' : '<span class="rv-quem adv">Adversário</span>');
const evTxt = ev => fmtEval(ev).replace('.', ',');

function irMomento(k) {
  const lista = state.momentos;
  if (!state.game || !lista || !lista.length) return;
  stopPlay();
  sairVariante(false);
  const idx = Math.max(0, Math.min(lista.length - 1, k));
  state.review = { idx };
  state.cur = lista[idx].ply;   // posição de antes do lance
  render(true);
  if (window.innerWidth < 980) $('#reviewBar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function sairRevisao() {
  const rv = momentoAtual();
  state.review = null;
  if (rv) state.cur = rv.ply + 1;   // fica no lance, já jogado, com o comentário normal
  render(true);
}

function renderReviewBar() {
  const rv = momentoAtual();
  $('#reviewBar').hidden = !rv;
  if (!rv) return;
  setHTML($('#rvPos'), `Momento <b>${rv.k + 1}</b> de ${rv.n}${tagQuem(rv.cor)}`);
  $('#rvPrev').disabled = rv.k === 0;
  $('#rvNext').textContent = rv.k === rv.n - 1 ? 'Concluir' : 'Próximo';
}

function stopPlay() {
  clearInterval(playTimer); playTimer = null;
  $('#btnPlay').classList.remove('playing');
}

function togglePlay() {
  if (!state.game) return;
  sairVariante(false);
  if (playTimer) { stopPlay(); return; }
  if (state.cur >= state.game.moves.length) go(0);
  $('#btnPlay').classList.add('playing');
  playTimer = setInterval(() => {
    if (state.cur >= state.game.moves.length) stopPlay();
    else go(state.cur + 1);
  }, 950);
}

const nav = fn => () => { stopPlay(); fn(); };
$('#btnFirst').onclick = nav(() => go(0));
$('#btnPrev').onclick = nav(() => go(atual() - 1));
$('#btnNext').onclick = nav(() => go(atual() + 1));
$('#btnLast').onclick = nav(() => go(Infinity));
$('#btnPlay').onclick = togglePlay;
$('#btnFlip').onclick = () => { state.flipped = !state.flipped; render(false); movimento.redesenhar(); };
function mostrarSom() {
  const ligado = som.ligado();
  const b = $('#btnSom');
  b.classList.toggle('mudo', !ligado);
  b.setAttribute('aria-pressed', String(ligado));
  b.title = `Som dos lances: ${ligado ? 'ligado' : 'desligado'}`;
}
$('#btnSom').onclick = () => { if (som.alternar()) som.tocar('lance'); mostrarSom(); };
mostrarSom();
$('#rvPrev').onclick = () => irMomento(state.review ? state.review.idx - 1 : 0);
$('#rvNext').onclick = () => {
  const rv = momentoAtual();
  if (rv && rv.k === rv.n - 1) sairRevisao(); else irMomento(state.review ? state.review.idx + 1 : 0);
};
$('#rvExit').onclick = sairRevisao;
$('#varSair').onclick = () => sairVariante();
// Jogar contra o Stockfish a partir da posição mostrada (da partida ou da variante).
$('#btnJogar').onclick = () => {
  stopPlay();
  const g = state.game;
  const origem = { inicioFen: g ? g.startFen || null : null, lances: [] };
  if (g) {
    origem.lances = g.moves.slice(0, state.var ? state.var.base : state.cur).map(m => m.lan);
    if (state.var) origem.lances.push(...state.var.moves.slice(0, state.var.cur).map(m => m.lan));
  }
  abrirJogo(origem);
};
$('#summary').addEventListener('click', e => { if (e.target.closest('[data-review]')) irMomento(0); });
$('#btnAnalyze').onclick = () => loadAndAnalyze();
$('#moves').onclick = e => {
  const v = e.target.closest('.vmv[data-v]');
  if (v && state.var) { stopPlay(); state.var.cur = +v.dataset.v; render(true); return; }
  if (e.target.closest('[data-sair-variante]')) { sairVariante(); return; }
  const el = e.target.closest('.mv[data-i]');
  if (el) { stopPlay(); sairVariante(false); go(+el.dataset.i); }
};
$('#notation').onchange = e => { state.pt = e.target.value === 'pt'; buildMoves(); commentKey = ''; render(false); };
$('#level').onchange = () => { localStorage.setItem('level', $('#level').value); if (state.game) runAnalysis(); };
$('#graphWrap').onclick = e => {
  if (!state.game) return;
  const dot = e.target.closest('[data-momento]');
  if (dot) { irMomento(+dot.dataset.momento); return; }
  sairVariante(false);
  const rect = e.currentTarget.getBoundingClientRect();
  stopPlay();
  go(Math.round((e.clientX - rect.left) / rect.width * (state.game.positions.length - 1)));
};

document.addEventListener('keydown', e => {
  if (e.target.closest('textarea, select, input, dialog')) return;
  if (!$('#analysisView').classList.contains('active')) return;
  const k = e.key;
  if (state.review && ['ArrowLeft', 'ArrowRight', 'Escape'].includes(k)) {
    e.preventDefault();
    if (k === 'Escape') sairRevisao();
    else irMomento(state.review.idx + (k === 'ArrowRight' ? 1 : -1));
    return;
  }
  if (state.var && k === 'Escape') { e.preventDefault(); sairVariante(); return; }
  if (k === 'ArrowLeft') { stopPlay(); go(atual() - 1); }
  else if (k === 'ArrowRight') { stopPlay(); go(atual() + 1); }
  else if (k === 'Home') { stopPlay(); go(0); }
  else if (k === 'End') { stopPlay(); go(Infinity); }
  else if (k === ' ') togglePlay();
  else if (k === 'f' || k === 'F') { state.flipped = !state.flipped; render(false); movimento.redesenhar(); }
  else return;
  e.preventDefault();
});

/* ------------------------------------------------------------------ */
/* Abas e telas                                                        */
/* ------------------------------------------------------------------ */
function selectTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === name));
  moveInk();
}
function moveInk() {
  const t = document.querySelector('.tab.active');
  if (!t || !t.offsetWidth) return;
  const ink = $('#tabInk');
  ink.style.width = t.offsetWidth + 'px';
  ink.style.transform = `translateX(${t.offsetLeft - 4}px)`;
}
document.querySelectorAll('.tab').forEach(t => (t.onclick = () => selectTab(t.dataset.tab)));
window.addEventListener('resize', moveInk);

function showView(name) {
  document.querySelectorAll('.view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  $('#analysisView').classList.toggle('active', name === 'analise');
  $('#statsView').classList.toggle('active', name === 'stats');
  $('#treinoView').classList.toggle('active', name === 'treino');
  $('#jogoView').classList.toggle('active', name === 'jogo');
  if (name === 'stats') { stopPlay(); showStats(); }
  else if (name === 'treino') { stopPlay(); showTreino(); }
  else if (name === 'jogo') stopPlay();
  else {
    requestAnimationFrame(moveInk);
    // se as estatísticas tomaram o motor no meio da análise, retoma
    if (state.analyzing && !jobs.alive(state.token)) runAnalysis();
  }
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('.view-btn').forEach(b => (b.onclick = () => showView(b.dataset.view)));

/* ------------------------------------------------------------------ */
/* Importar do Chess.com                                               */
/* ------------------------------------------------------------------ */
const cc = { user: '', archives: [], next: -1, games: [], shown: 0 };
const LINK_ICON = '<svg viewBox="0 0 24 24"><path d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14zM5 5h6v2H7v10h10v-4h2v6H5z"/></svg>';

function ccStatus(text, error = false) {
  $('#ccStatus').textContent = text;
  $('#ccStatus').classList.toggle('error', error);
}

async function ccLoadMonth() {
  const d = await ccFetch(cc.archives[cc.next--]);
  const games = (d.games || [])
    .filter(g => g.rules === 'chess' && g.pgn)
    .sort((a, b) => b.end_time - a.end_time);
  cc.games.push(...games);
}

function ccDone() {
  ccAppend();
  $('#ccMore').hidden = cc.next < 0;
  ccStatus(cc.games.length
    ? `${cc.games.length} partidas. Clique em uma para analisar.`
    : 'Nenhuma partida encontrada nesse período.');
}

async function ccSearch(e) {
  e.preventDefault();
  const user = $('#ccUser').value.trim().toLowerCase();
  if (!user) { $('#ccUser').focus(); return; }
  localStorage.setItem('ccUser', user);
  Object.assign(cc, { user, archives: [], next: -1, games: [], shown: 0 });
  $('#ccList').innerHTML = '';
  $('#ccMore').hidden = true;
  ccStatus('Buscando partidas…');
  try {
    const d = await ccFetch(ccArchivesUrl(user));
    cc.archives = d.archives || [];
    cc.next = cc.archives.length - 1;
    if (cc.next < 0) { ccStatus('Esse usuário ainda não tem partidas.'); return; }
    await ccLoadMonth();
    if (cc.games.length < 10 && cc.next >= 0) await ccLoadMonth();
    ccDone();
  } catch (err) { ccStatus(err.message, true); }
}

function ccAppend() {
  const html = cc.games.slice(cc.shown).map((g, k) => {
    const i = cc.shown + k;
    const me = ccSide(g, cc.user);
    const opp = me === 'w' ? g.black : g.white;
    const res = ccOutcome(g, cc.user);
    const resTitle = { V: 'Vitória', D: 'Derrota', E: 'Empate' }[res];
    const date = new Date(g.end_time * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    return `<div class="cc-game" data-i="${i}" data-url="${esc(g.url)}" style="--i:${Math.min(k, 20)}">
      <span class="cc-res ${res}" title="${resTitle}">${res}</span>
      <div style="min-width:0">
        <div class="cc-opp"><img src="${pieceImg(me, 'k')}" alt="" title="Você jogou de ${me === 'w' ? 'brancas' : 'pretas'}">
          <span class="name">${esc(opp.username)}</span><span class="rating">${opp.rating}</span></div>
        <div class="cc-sub">${CC_TIME[g.time_class] || g.time_class} · ${date}${g.rated ? '' : ' · casual'}<span class="cc-auto-slot"></span></div>
      </div>
      <a class="cc-link" href="${esc(g.url)}" target="_blank" rel="noopener" title="Abrir no Chess.com">${LINK_ICON}</a>
    </div>`;
  }).join('');
  $('#ccList').insertAdjacentHTML('beforeend', html);
  cc.shown = cc.games.length;
  markCcList();
}

/* ------------------------------------------------------------------ */
/* Análises automáticas (servidor): marca na lista e avisa as novas */
/* ------------------------------------------------------------------ */
let serverByUrl = new Map();
let seenHashes = null;
const pageOpenedAt = Date.now() / 1000;

function markCcList() {
  document.querySelectorAll('.cc-game[data-url]').forEach(el => {
    const e = serverByUrl.get(el.dataset.url);
    const slot = el.querySelector('.cc-auto-slot');
    const html = e ? ` · <span class="cc-auto" title="Já analisada automaticamente">✓ ${e.precisao ?? ''}${e.precisao != null ? '%' : 'pronta'}</span>` : '';
    if (slot && slot.innerHTML !== html) slot.innerHTML = html;
  });
}

async function refreshServer() {
  // Página aberta = você provavelmente está jogando: pede ao servidor para olhar o Chess.com agora.
  if (auth.token() && document.visibilityState === 'visible') api('minhas-contas/atualizar', { method: 'POST' });
  const me = (localStorage.getItem('ccUser') || '').toLowerCase();
  const list = await loadServerIndex();
  serverByUrl = new Map(list.map(e => [e.url, e]));
  markCcList();
  if (seenHashes) {
    // só avisa de partidas que terminaram há pouco (não da fila antiga que o servidor está pondo em dia)
    const fresh = list.filter(e => !seenHashes.has(e.hash) && (!me || e.usuario === me) && e.fim > pageOpenedAt - 3600);
    if (fresh.length) showToast(fresh[0], fresh.length);
  }
  seenHashes = new Set(list.map(e => e.hash));
  atualizarContador();   // partida nova analisada pode ter virado puzzle
}

function showToast(e, count) {
  let t = $('#toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  const res = { V: 'Vitória', E: 'Empate', D: 'Derrota' }[e.resultado] || '';
  const bad = (e.contagem?.capivarada || 0) + (e.contagem?.erro || 0);
  t.innerHTML = `<div class="toast-head"><span class="cc-res ${e.resultado}">${e.resultado}</span>
      <div><b>Partida analisada</b><div class="muted small">${res} contra ${esc(e.adversario)} · ${esc(CC_TIME[e.ritmo] || e.ritmo || '')}</div></div>
      <button class="toast-x" title="Fechar">×</button></div>
    <div class="toast-body">Precisão <b>${e.precisao ?? '–'}%</b> · ${bad} erro(s) grave(s)${count > 1 ? ` · +${count - 1} outra(s)` : ''}</div>
    <button class="btn primary toast-open">Ver análise</button>`;
  t.classList.add('show');
  t.querySelector('.toast-x').onclick = () => t.classList.remove('show');
  t.querySelector('.toast-open').onclick = async () => {
    t.classList.remove('show');
    try {
      const data = await fetchServerGame(e.hash);
      openGame(data.pgn, 0, e.cor === 'b');
    } catch (err) { setStatus(err.message, 0, 'error'); }
  };
}

$('#ccForm').onsubmit = ccSearch;

$('#ccMore').onclick = async () => {
  if (cc.next < 0) return;
  ccStatus('Buscando mês anterior…');
  try { await ccLoadMonth(); ccDone(); }
  catch (err) { ccStatus(err.message, true); }
};

$('#ccList').onclick = e => {
  if (e.target.closest('.cc-link')) return;
  const el = e.target.closest('.cc-game');
  if (!el) return;
  const g = cc.games[+el.dataset.i];
  document.querySelectorAll('.cc-game.sel').forEach(x => x.classList.remove('sel'));
  el.classList.add('sel');
  $('#pgn').value = g.pgn;
  state.flipped = ccSide(g, cc.user) === 'b';   // você fica embaixo
  loadAndAnalyze();
  if (window.innerWidth < 980) $('#board').scrollIntoView({ behavior: 'smooth', block: 'center' });
};

/* ------------------------------------------------------------------ */
/* Exemplo e início                                                    */
/* ------------------------------------------------------------------ */
const EXEMPLO = `[Event "Paris"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duque de Brunswick e Conde Isouard"]
[Result "1-0"]

1. e4 e5 2. Cf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Dxf3 dxe5 6. Bc4 Cf6 7. Db3 De7
8. Cc3 c6 9. Bg5 b5 10. Cxb5 cxb5 11. Bxb5+ Cbd7 12. O-O-O Td8 13. Txd7 Txd7
14. Td1 De6 15. Bxd7+ Cxd7 16. Db8+ Cxb8 17. Td8# 1-0`;

$('#btnExample').onclick = () => { $('#pgn').value = EXEMPLO; state.flipped = false; loadAndAnalyze(); };

$('#engineTag').textContent = `${ENGINE.name} · ${ENGINE.threads} ${ENGINE.threads > 1 ? 'threads' : 'thread'}`;
$('#engineTag').title = ENGINE.threads > 1
  ? 'Usando vários núcleos do processador'
  : 'Usando 1 núcleo (o navegador não liberou várias threads)';
const savedLevel = localStorage.getItem('level');
if (savedLevel && $(`#level option[value="${savedLevel}"]`)) $('#level').value = savedLevel;

const savedUser = localStorage.getItem('ccUser');
if (savedUser) $('#ccUser').value = savedUser;
if (location.protocol === 'file:') $('#fileWarn').hidden = false;

initStats({ openGame, topProgress, accColor, notationPt: () => state.pt });
initConta();
initTreino({ openGame });
initJogo({ openGame, showView, notacaoPt: () => state.pt });
// Entrou, saiu ou mudou as contas: recarrega as análises do servidor (sem avisar das antigas).
const recarregarServidor = () => { seenHashes = null; refreshServer(); };
window.addEventListener('auth-mudou', () => { if (!auth.token()) principalCarregada = null; recarregarServidor(); });
window.addEventListener('contas-mudaram', recarregarServidor);

// Conta principal: a página já abre com as partidas e as estatísticas dela.
let principalCarregada = null;
async function carregarPrincipal() {
  const p = auth.token() ? auth.principal() : null;
  if (!p || p === principalCarregada) return;
  principalCarregada = p;
  await refreshServer();   // antes, para as estatísticas aproveitarem as análises do servidor
  $('#ccUser').value = p;
  localStorage.setItem('ccUser', p);
  $('#ccForm').requestSubmit();
  carregarEstatisticas(p, { agora: !state.analyzing });
}
window.addEventListener('principal-mudou', carregarPrincipal);
if (auth.token() && auth.principal()) carregarPrincipal(); else refreshServer();
setInterval(refreshServer, 60000);
buildMoves();
render(false, false);
requestAnimationFrame(moveInk);
