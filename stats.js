// Tela "Minhas estatísticas": analisa várias partidas do Chess.com e mostra onde você mais erra.
import {
  CATS, ORDER, BAD, PIECE_NAME, pieceImg, badge, esc, fmtSan, parseGame, analyzeGame, jobs,
  playerAccuracy, ccFetch, ccArchivesUrl, ccSide, ccOutcome, CC_TIME, CC_END,
} from './core.js';

const $ = s => document.querySelector(s);
const STATS_LEVEL = 'lote';             // rápido o bastante para dezenas de partidas
const MIN_N = 20;                       // lances mínimos para uma barra/insight valer

const S = { user: '', tc: 'all', items: [], token: 0, running: false, paused: false, animate: false, rating: [] };
let ctx = null;

const PHASE = { abertura: 'Abertura', meio: 'Meio-jogo', final: 'Final' };
const PHASE_IN = { abertura: 'na abertura', meio: 'no meio-jogo', final: 'no final' };
const CLOCK = { gt50: 'Mais da metade', '25_50': 'De 25% a 50%', '10_25': 'De 10% a 25%', lt10: 'Menos de 10%' };
const SIT = { ganhando: 'Ganhando', equilibrado: 'Equilibrado', perdendo: 'Perdendo' };
const PIECE_ART = { p: 'o peão', n: 'o cavalo', b: 'o bispo', r: 'a torre', q: 'a dama', k: 'o rei' };
const BAR_COLOR = '#e5822a';

const f1 = v => v.toFixed(1).replace('.', ',');
const pct = v => Math.round(v) + '%';

/* ------------------------------------------------------------------ */
/* Início                                                              */
/* ------------------------------------------------------------------ */
export function initStats(c) {
  ctx = c;
  $('#stForm').onsubmit = e => { e.preventDefault(); generate(); };
  $('#stBody').addEventListener('click', e => {
    const b = e.target.closest('[data-open]');
    if (!b) return;
    const [k, ply] = b.dataset.open.split(':').map(Number);
    const it = S.items[k];
    ctx.openGame(it.g.pgn, ply, it.side === 'b');
  });
  $('#stBody').addEventListener('mousemove', ratingHover);
  $('#stBody').addEventListener('mouseleave', () => document.querySelectorAll('.rchart').forEach(el => el.classList.remove('hover')), true);
  setupTooltip();
  renderEmpty();
}

export function showStats() {
  if (S.pendente) { const u = S.pendente; S.pendente = null; carregarEstatisticas(u); return; }
  if (!$('#stUser').value) $('#stUser').value = localStorage.getItem('ccUser') || '';
  if (S.paused) { const t = jobs.claim(); S.token = t; engineLoop(t); }
}

// Conta principal: já deixa as estatísticas prontas. agora=false (há uma análise rodando na outra
// tela): só guarda e gera quando a pessoa abrir "Minhas estatísticas", para não interromper a análise.
export function carregarEstatisticas(user, { agora = true } = {}) {
  if (!user) return;
  $('#stUser').value = user;
  if (S.user === user && (S.running || S.items.length)) {   // já é dessa conta
    if (S.paused && agora) { const t = jobs.claim(); S.token = t; engineLoop(t); }
    return;
  }
  if (!agora) { S.pendente = user; return; }
  S.pendente = null;
  generate();
}

function status(text, frac, kind) {
  $('#stStatusText').textContent = text;
  $('#stProgress').style.width = Math.round(frac * 100) + '%';
  const st = $('#stStatus');
  st.classList.toggle('busy', kind === 'busy');
  st.classList.toggle('error', kind === 'error');
  ctx.topProgress(frac, kind);
}
function progress(frac) {
  $('#stProgress').style.width = Math.round(frac * 100) + '%';
  ctx.topProgress(frac, 'busy');
}

/* ------------------------------------------------------------------ */
/* Buscar partidas e analisar                                          */
/* ------------------------------------------------------------------ */
async function generate() {
  const user = $('#stUser').value.trim().toLowerCase();
  if (!user) { $('#stUser').focus(); return; }
  if (location.protocol === 'file:') { status('O motor só funciona com a página aberta por um servidor.', 0, 'error'); return; }
  localStorage.setItem('ccUser', user);
  const tc = $('#stTime').value;
  const count = +$('#stCount').value;
  const token = jobs.claim();
  S.token = token; S.running = true; S.paused = false;
  status('Buscando partidas no Chess.com…', 0.02, 'busy');

  try {
    const arch = (await ccFetch(ccArchivesUrl(user))).archives || [];
    const raw = [];
    for (let i = arch.length - 1; i >= 0 && raw.length < count && arch.length - i <= 24; i--) {
      if (!jobs.alive(token)) { S.running = false; return; }
      const d = await ccFetch(arch[i]);
      raw.push(...(d.games || [])
        .filter(g => g.rules === 'chess' && g.pgn && (tc === 'all' || g.time_class === tc))
        .sort((a, b) => b.end_time - a.end_time));
    }
    S.user = user; S.tc = tc;
    S.items = raw.slice(0, count).map(g => {
      let game = null;
      try { game = parseGame(g.pgn); } catch { /* partida ilegível: ignora */ }
      return { g, game, side: ccSide(g, user), out: ccOutcome(g, user), analyzed: false };
    }).filter(it => it.game && it.game.moves.length >= 4);

    if (!S.items.length) {
      S.running = false;
      status(tc === 'all' ? 'Esse usuário não tem partidas.' : 'Nenhuma partida nesse ritmo.', 0, 'error');
      renderEmpty();
      return;
    }
    S.animate = true;
    renderStats();
    await engineLoop(token);
  } catch (e) {
    S.running = false;
    status(e.message, 0, 'error');
  }
}

async function engineLoop(token) {
  S.running = true; S.paused = false;
  const n = S.items.length;
  for (let k = 0; k < n; k++) {
    const it = S.items[k];
    if (it.analyzed) continue;
    status(`Analisando suas partidas com o motor… ${k + 1} de ${n}`, k / n, 'busy');
    let ok;
    try {
      ok = await analyzeGame(it.game, STATS_LEVEL, { token, onStep: (i, N) => { if (jobs.alive(token)) progress((k + i / N) / n); } });
    } catch (e) {
      S.running = false;
      status('Erro no motor: ' + e.message, 0, 'error');
      return;
    }
    if (!ok || !jobs.alive(token)) {
      S.running = false; S.paused = true;
      const done = S.items.filter(x => x.analyzed).length;
      status(`Pausado em ${done} de ${n} partidas. Continua sozinho quando você voltar para esta tela.`, done / n);
      return;
    }
    it.analyzed = true;
    renderStats();
  }
  S.running = false;
  status(`Pronto: ${n} partidas analisadas. As análises ficam salvas neste navegador.`, 1, 'done');
}

/* ------------------------------------------------------------------ */
/* Números                                                             */
/* ------------------------------------------------------------------ */
const KEY_WORDS = new Set(['Defense', 'Opening', 'Game', 'Gambit', 'System', 'Attack']);
function openingName(it) {
  const url = it.game.headers.ECOUrl || it.g.eco || '';
  const slug = url.split('/openings/')[1];
  if (!slug) return 'Desconhecida';
  const words = [];
  const parts = decodeURIComponent(slug).replace(/\.\.\..*$/, '').split('-');
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (/^\d/.test(w)) break;
    words.push(w);
    if (KEY_WORDS.has(w)) {
      if (['Accepted', 'Declined'].includes(parts[i + 1])) words.push(parts[i + 1]);
      break;
    }
  }
  return words.slice(0, 5).join(' ') || 'Desconhecida';
}

function baseTime(tc) {
  if (!tc || tc.includes('/')) return null;   // partidas diárias não têm relógio útil
  const m = tc.match(/^(\d+)/);
  return m ? +m[1] : null;
}

const bucket = keys => Object.fromEntries(keys.map(k => [k, { n: 0, bad: 0 }]));
const add = (b, bad) => { b.n++; b.bad += bad; };
const rate = b => (b.n ? b.bad / b.n * 100 : 0);
const score = o => (o.n ? (o.V + o.E / 2) / o.n * 100 : 0);

function compute() {
  const r = {
    n: S.items.length, V: 0, E: 0, D: 0,
    color: { w: { n: 0, V: 0, E: 0, D: 0 }, b: { n: 0, V: 0, E: 0, D: 0 } },
    endsWin: {}, endsLoss: {}, openings: new Map(),
    phase: bucket(Object.keys(PHASE)), piece: bucket(['p', 'n', 'b', 'r', 'q', 'k']),
    clock: bucket(Object.keys(CLOCK)), sit: bucket(Object.keys(SIT)),
    cats: Object.fromEntries(ORDER.map(c => [c, 0])), moves: 0, accs: [], worst: [], analyzed: 0,
  };

  S.items.forEach((it, k) => {
    r[it.out]++;
    const c = r.color[it.side]; c.n++; c[it.out]++;
    const mine = it.side === 'w' ? it.g.white : it.g.black;
    const opp = it.side === 'w' ? it.g.black : it.g.white;
    if (it.out === 'V') r.endsWin[opp.result] = (r.endsWin[opp.result] || 0) + 1;
    if (it.out === 'D') r.endsLoss[mine.result] = (r.endsLoss[mine.result] || 0) + 1;

    const name = openingName(it);
    const o = r.openings.get(name) || { name, n: 0, V: 0, E: 0, D: 0, accs: [] };
    o.n++; o[it.out]++;
    r.openings.set(name, o);

    if (!it.analyzed) return;
    r.analyzed++;
    const acc = playerAccuracy(it.game, it.side);
    if (acc != null) { r.accs.push(acc); o.accs.push(acc); }
    const base = baseTime(it.game.headers.TimeControl);

    it.game.moves.forEach((m, i) => {
      if (m.color !== it.side || !m.cls) return;
      const bad = BAD.has(m.cls) ? 1 : 0;
      r.moves++;
      r.cats[m.cls]++;
      add(r.phase[m.phase], bad);
      add(r.piece[m.piece], bad);
      add(r.sit[m.wBefore >= 70 ? 'ganhando' : m.wBefore <= 30 ? 'perdendo' : 'equilibrado'], bad);
      if (base && m.clock != null) {
        const f = m.clock / base;
        add(r.clock[f > 0.5 ? 'gt50' : f > 0.25 ? '25_50' : f > 0.1 ? '10_25' : 'lt10'], bad);
      }
      if (m.loss >= 10) r.worst.push({ k, ply: i + 1, m, it });
    });
  });

  r.worst.sort((a, b) => b.m.loss - a.m.loss);
  r.worst = r.worst.slice(0, 8);
  r.bad = r.cats.erro + r.cats.capivarada + r.cats.perdida;
  return r;
}

function insights(r) {
  const out = [];
  const ranked = (obj, minN) => Object.entries(obj)
    .filter(([, b]) => b.n >= minN)
    .map(([k, b]) => ({ k, rate: rate(b), n: b.n }))
    .sort((a, b) => b.rate - a.rate);

  if (r.analyzed) {
    const ph = ranked(r.phase, MIN_N);
    if (ph.length >= 2 && ph[0].rate > 0) {
      const lo = ph[ph.length - 1];
      out.push(`Você erra mais <b>${PHASE_IN[ph[0].k]}</b>: ${f1(ph[0].rate)} erros graves a cada 100 lances, contra ${f1(lo.rate)} ${PHASE_IN[lo.k]}.`);
    }

    const pc = ranked(r.piece, MIN_N);
    if (pc.length >= 2 && pc[0].rate > 0) {
      out.push(`A peça com que você mais erra é <b>${PIECE_ART[pc[0].k]}</b>: ${f1(pc[0].rate)} erros graves a cada 100 lances com ela.`);
    }

    const lt = r.clock.lt10, gt = r.clock.gt50;
    if (lt.n >= 15 && gt.n >= MIN_N) {
      const ratio = rate(lt) / Math.max(rate(gt), 0.5);
      if (ratio >= 1.5) out.push(`Com <b>pouco tempo no relógio</b> (menos de 10%) você comete ${f1(ratio)}x mais erros graves. Gastar menos tempo na abertura ajuda.`);
      else if (rate(lt) <= rate(gt)) out.push('Com pouco tempo no relógio você joga tão bem quanto com tempo de sobra: o relógio não é o seu problema.');
    }

    const g = r.sit.ganhando, e = r.sit.equilibrado, p = r.sit.perdendo;
    if (g.n >= MIN_N && e.n >= MIN_N && rate(g) > rate(e) * 1.3 && rate(g) > 0) {
      out.push(`Você erra mais quando está <b>ganhando</b> (${f1(rate(g))} a cada 100 lances). Cuidado para não relaxar antes de fechar a partida.`);
    } else if (p.n >= MIN_N && e.n >= MIN_N && rate(p) > rate(e) * 1.5) {
      out.push(`Quando está <b>perdendo</b>, os erros sobem para ${f1(rate(p))} a cada 100 lances. Tente complicar com calma em vez de arriscar tudo.`);
    }

    if (r.cats.perdida >= 2) {
      out.push(`Em <b>${r.cats.perdida} lances</b> você não aproveitou um erro do adversário. Depois que ele errar, procure xeques, capturas e ameaças.`);
    }
    const capPer = r.cats.capivarada / r.analyzed;
    if (capPer >= 0.8) {
      out.push(`Média de <b>${f1(capPer)} capivaradas por partida</b>. Antes de soltar a peça, confira se alguma das suas fica sem defesa.`);
    }
  }

  const losses = r.D;
  if (losses >= 3 && (r.endsLoss.timeout || 0) / losses >= 0.3) {
    out.push(`<b>${pct((r.endsLoss.timeout || 0) / losses * 100)} das suas derrotas foram por tempo.</b>`);
  }

  const w = r.color.w, b = r.color.b;
  if (w.n >= 4 && b.n >= 4 && Math.abs(score(w) - score(b)) >= 15) {
    const [best, worst, bn, wn] = score(w) > score(b) ? [w, b, 'brancas', 'pretas'] : [b, w, 'pretas', 'brancas'];
    out.push(`Você pontua bem mais de <b>${bn}</b>: ${pct(score(best))} dos pontos, contra ${pct(score(worst))} de ${wn}.`);
  }

  const ops = [...r.openings.values()].filter(o => o.n >= 3 && o.name !== 'Desconhecida').sort((a, b) => score(a) - score(b));
  if (ops.length && score(ops[0]) <= 40) out.push(`Abertura mais difícil para você: <b>${esc(ops[0].name)}</b>, com ${pct(score(ops[0]))} dos pontos em ${ops[0].n} partidas.`);
  const top = ops[ops.length - 1];
  if (top && top !== ops[0] && score(top) >= 60) out.push(`Sua melhor abertura: <b>${esc(top.name)}</b>, com ${pct(score(top))} dos pontos em ${top.n} partidas.`);

  return out;
}

/* ------------------------------------------------------------------ */
/* Desenho                                                             */
/* ------------------------------------------------------------------ */
function renderEmpty() {
  $('#stBody').innerHTML = `<div class="card st-empty">
    <img src="pieces/bN.svg" alt="">
    <div>
      <h2>Descubra onde você mais erra</h2>
      <p>Digite seu usuário do Chess.com e clique em <b>Gerar estatísticas</b>. O motor analisa suas últimas partidas
      e mostra em que fase do jogo, com qual peça, com quanto tempo no relógio e em que situação você mais erra.</p>
      <p class="muted">Cada partida leva alguns segundos. As análises ficam salvas neste navegador, então da próxima vez é instantâneo.</p>
    </div>
  </div>`;
}

function renderStats() {
  const r = compute();
  const body = $('#stBody');
  body.classList.toggle('animate', S.animate);
  S.animate = false;
  const waiting = `<div class="st-wait">Aguardando a análise do motor…</div>`;
  const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
  const scr = score(r);

  const kpis = `<div class="kpis">
    ${kpi('Partidas', r.n, `${r.analyzed} analisadas pelo motor`)}
    ${kpi('Pontuação', pct(scr), `${r.V} vitórias · ${r.E} empates · ${r.D} derrotas`)}
    ${kpi('Sua precisão média', r.accs.length ? f1(avg(r.accs)) + '%' : '–', 'nas partidas analisadas', r.accs.length ? ctx.accColor(avg(r.accs)) : null)}
    ${kpi('Erros graves por partida', r.analyzed ? f1(r.bad / r.analyzed) : '–', 'erros, capivaradas e chances perdidas')}
    ${kpi('Capivaradas por partida', r.analyzed ? f1(r.cats.capivarada / r.analyzed) : '–', 'lances que mudam o rumo do jogo')}
  </div>`;

  const ins = insights(r);
  const insHtml = `<div class="card insights">
    <div class="card-title">O que os números dizem</div>
    ${ins.length ? `<ul>${ins.map(t => `<li>${t}</li>`).join('')}</ul>`
      : `<p class="muted">${r.analyzed ? 'Ainda há poucos dados para apontar padrões. Analise mais partidas.' : 'Os padrões aparecem conforme o motor analisa as partidas.'}</p>`}
  </div>`;

  const rateRows = (obj, labels, icon) => Object.entries(obj).map(([k, b]) => ({
    label: (icon ? icon(k) : '') + `<span>${labels[k]}</span>`,
    value: rate(b), text: b.n ? f1(rate(b)) : '–', low: b.n < MIN_N,
    tip: b.n ? `${labels[k]}: ${b.bad} erros graves em ${b.n} lances${b.n < MIN_N ? ' (poucos dados)' : ''}` : `${labels[k]}: nenhum lance`,
  }));

  const note = '<div class="chart-note">Erros graves a cada 100 lances seus. Barras apagadas têm poucos lances.</div>';
  const hasClock = Object.values(r.clock).some(b => b.n);
  const charts = `<div class="st-grid">
    ${chartCard('Erros graves por fase da partida', r.analyzed ? bars(rateRows(r.phase, PHASE)) + note : waiting)}
    ${chartCard('Erros graves por peça movida', r.analyzed ? bars(rateRows(r.piece, PIECE_NAME, k => `<img class="bar-icon" src="${pieceImg('w', k)}" alt="">`)) + note : waiting)}
    ${chartCard('Erros graves por tempo restante no relógio', r.analyzed ? (hasClock ? bars(rateRows(r.clock, CLOCK)) + note : '<div class="st-wait">Partidas diárias não têm relógio para comparar.</div>') : waiting)}
    ${chartCard('Erros graves por situação na partida', r.analyzed ? bars(rateRows(r.sit, SIT)) + `<div class="chart-note">Ganhando = mais de 70% de chance de vitória antes do lance; perdendo = menos de 30%.</div>` : waiting)}
    ${chartCard('Como seus lances se distribuem', r.analyzed ? catBars(r) : waiting)}
    ${chartCard('Como suas partidas terminam', endsHtml(r))}
  </div>`;

  body.innerHTML = kpis + insHtml + charts + ratingCard() + openingsCard(r) + worstCard(r);
}

function kpi(label, value, sub, color) {
  return `<div class="kpi">
    <div class="kpi-label">${label}</div>
    <div class="kpi-value">${color ? `<span class="kpi-dot" style="background:${color}"></span>` : ''}${value}</div>
    <div class="kpi-sub">${sub}</div>
  </div>`;
}

function chartCard(title, inner) {
  return `<div class="card chart-card"><div class="card-title">${title}</div>${inner}</div>`;
}

function bars(rows, color = BAR_COLOR) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return `<div class="bars">${rows.map(r => `
    <div class="bar-row${r.low ? ' low' : ''}" data-tip="${esc(r.tip)}">
      <span class="bar-label">${r.label}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.value / max * 100).toFixed(1)}%;background:${r.color || color}"></span></span>
      <span class="bar-val">${r.text}</span>
    </div>`).join('')}</div>`;
}

function catBars(r) {
  const rows = ORDER.map(c => ({
    label: `${badge(c)}<span>${CATS[c].label}</span>`,
    value: r.moves ? r.cats[c] / r.moves * 100 : 0,
    text: r.moves ? pct(r.cats[c] / r.moves * 100) : '–',
    color: CATS[c].color,
    tip: `${CATS[c].label}: ${r.cats[c]} de ${r.moves} lances`,
  }));
  return bars(rows) + '<div class="chart-note">Porcentagem dos seus lances em cada classificação.</div>';
}

function endsHtml(r) {
  const list = (obj, color, empty) => {
    const entries = Object.entries(obj).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return `<div class="st-wait small">${empty}</div>`;
    const total = entries.reduce((s, [, v]) => s + v, 0);
    return bars(entries.map(([k, v]) => ({
      label: `<span>${CC_END[k] || k}</span>`, value: v, text: String(v), color,
      tip: `${CC_END[k] || k}: ${v} de ${total} (${pct(v / total * 100)})`,
    })));
  };
  return `<div class="ends">
    <div><div class="ends-title"><span class="cc-res V">V</span> Suas vitórias</div>${list(r.endsWin, '#5fa037', 'Nenhuma vitória ainda.')}</div>
    <div><div class="ends-title"><span class="cc-res D">D</span> Suas derrotas</div>${list(r.endsLoss, '#c4473b', 'Nenhuma derrota. Boa!')}</div>
  </div>`;
}

function ratingCard() {
  const counts = {};
  S.items.forEach(it => { counts[it.g.time_class] = (counts[it.g.time_class] || 0) + 1; });
  const tc = S.tc !== 'all' ? S.tc : Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const pts = S.items.filter(it => it.g.time_class === tc).map(it => {
    const mine = it.side === 'w' ? it.g.white : it.g.black;
    const opp = it.side === 'w' ? it.g.black : it.g.white;
    return { t: it.g.end_time, r: mine.rating, out: it.out, opp: opp.username, oppR: opp.rating };
  }).sort((a, b) => a.t - b.t);
  S.rating = pts;
  if (pts.length < 3) return '';

  const min = Math.min(...pts.map(p => p.r)), max = Math.max(...pts.map(p => p.r));
  const pad = Math.max(15, (max - min) * 0.15);
  const lo = Math.floor((min - pad) / 10) * 10, hi = Math.ceil((max + pad) / 10) * 10;
  S.ratingRange = [lo, hi];
  const W = 1000, H = 220;
  const x = i => i / (pts.length - 1) * W;
  const y = v => H - (v - lo) / (hi - lo) * H;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.r).toFixed(1)}`).join(' ');
  const ticks = [lo, Math.round((lo + hi) / 2 / 10) * 10, hi];
  const delta = pts[pts.length - 1].r - pts[0].r;

  return `<div class="card">
    <div class="card-title">Seu rating no ${CC_TIME[tc] || tc} nessas partidas
      <span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${delta}</span></div>
    <div class="rchart">
      ${ticks.map(t => `<div class="rgrid" style="top:${(y(t) / H * 100).toFixed(1)}%"><span>${t}</span></div>`).join('')}
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <path d="${d}" fill="none" stroke="#4a8de0" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
      </svg>
      <div class="rcross"></div><div class="rdot"></div><div class="rtip"></div>
    </div>
  </div>`;
}

function ratingHover(e) {
  const chart = e.target.closest('.rchart');
  document.querySelectorAll('.rchart.hover').forEach(el => { if (el !== chart) el.classList.remove('hover'); });
  if (!chart || S.rating.length < 2) return;
  const rect = chart.getBoundingClientRect();
  const i = Math.max(0, Math.min(S.rating.length - 1, Math.round((e.clientX - rect.left) / rect.width * (S.rating.length - 1))));
  const p = S.rating[i];
  const [lo, hi] = S.ratingRange;
  const left = i / (S.rating.length - 1) * 100;
  const top = (1 - (p.r - lo) / (hi - lo)) * 100;
  chart.classList.add('hover');
  chart.querySelector('.rcross').style.left = left + '%';
  const dot = chart.querySelector('.rdot');
  dot.style.left = left + '%'; dot.style.top = top + '%';
  const tip = chart.querySelector('.rtip');
  const date = new Date(p.t * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  const res = { V: 'Vitória', E: 'Empate', D: 'Derrota' }[p.out];
  tip.innerHTML = `<b>${p.r}</b> · ${date}<br><span>${res} contra ${esc(p.opp)} (${p.oppR})</span>`;
  tip.style.left = left + '%';
  tip.classList.toggle('right', left > 70);
}

function openingsCard(r) {
  const ops = [...r.openings.values()].sort((a, b) => b.n - a.n || score(b) - score(a)).slice(0, 10);
  if (!ops.length) return '';
  const avg = arr => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const rows = ops.map(o => {
    const seg = (k, cls) => (o[k] ? `<span class="seg ${cls}" style="flex:${o[k]}" data-tip="${{ V: 'Vitórias', E: 'Empates', D: 'Derrotas' }[k]}: ${o[k]}"></span>` : '');
    const a = avg(o.accs);
    return `<tr>
      <td class="op-name">${esc(o.name)}</td>
      <td class="num">${o.n}</td>
      <td><div class="vedbar">${seg('V', 'V')}${seg('E', 'E')}${seg('D', 'D')}</div>
        <div class="vedtxt">${o.V}V · ${o.E}E · ${o.D}D</div></td>
      <td class="num">${pct(score(o))}</td>
      <td class="num">${a == null ? '–' : f1(a) + '%'}</td>
    </tr>`;
  }).join('');
  return `<div class="card">
    <div class="card-title">Suas aberturas</div>
    <div class="table-wrap"><table class="op-table">
      <thead><tr><th>Abertura</th><th class="num">Partidas</th><th>Resultado</th><th class="num">Pontos</th><th class="num">Precisão</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>`;
}

function worstCard(r) {
  if (!r.analyzed) return '';
  const pt = ctx.notationPt();
  const rows = r.worst.map(w => {
    const opp = w.it.side === 'w' ? w.it.g.black : w.it.g.white;
    const date = new Date(w.it.g.end_time * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    const label = `${w.m.num}${w.m.color === 'w' ? '.' : '...'} ${fmtSan(w.m.san, pt)}`;
    const best = w.m.bestSan ? `Melhor era <b>${fmtSan(w.m.bestSan, pt)}</b>` : '';
    return `<div class="worst-row">
      ${badge(w.m.cls)}
      <div class="worst-main">
        <div><b>${label}</b> <span class="muted">contra ${esc(opp.username)} · ${date} · ${PHASE[w.m.phase]}</span></div>
        <div class="muted small">${best}</div>
      </div>
      <span class="worst-loss" data-tip="Quanto da sua chance de vitória esse lance jogou fora">−${Math.round(w.m.loss)}%</span>
      <button class="btn ghost small-btn" data-open="${w.k}:${w.ply}">Ver lance</button>
    </div>`;
  }).join('');
  return `<div class="card">
    <div class="card-title">Seus piores lances</div>
    ${rows || '<p class="muted">Nenhum lance que perdeu muito. Muito bem!</p>'}
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Dica ao passar o mouse                                              */
/* ------------------------------------------------------------------ */
function setupTooltip() {
  const tip = document.createElement('div');
  tip.id = 'tip';
  document.body.appendChild(tip);
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.classList.remove('show'); return; }
    tip.textContent = el.dataset.tip;
    tip.classList.add('show');
  });
  document.addEventListener('mousemove', e => {
    if (!tip.classList.contains('show')) return;
    const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
    tip.style.transform = `translate(${x}px, ${e.clientY + 16}px)`;
  });
}
