// Tabuleiro: mover peças (arrastar ou clicar origem + destino, com mouse ou toque), promoção e sons.
//
// Duas peças:
//   ligarMovimento(board, opcoes)  camada que se encaixa em qualquer tabuleiro que tenha .squares e
//                                  .pieces (a análise usa no tabuleiro dela; os puzzles, abaixo)
//   criarTabuleiro(el, opcoes)     tabuleiro completo e simples (casas, peças, setas), usado no Treino
// E as funções puras (sem DOM, testadas em tests/tabuleiro.test.js) e os sons (WebAudio, sem arquivos).
import { Chess, pieceImg, PIECE_NAME } from './core.js';

const COLUNAS = 'abcdefgh';
const PROMOCOES = ['q', 'r', 'b', 'n'];
const NOME_COR = { w: 'branco', b: 'preto' };
const LS = typeof localStorage !== 'undefined' ? localStorage : null;

/* ------------------------------------------------------------------ */
/* Funções puras                                                       */
/* ------------------------------------------------------------------ */
// Destinos legais de uma casa (as 4 promoções viram um destino só).
export function lancesDaCasa(fen, sq) {
  let lista;
  try { lista = new Chess(fen).moves({ square: sq, verbose: true }); } catch { return []; }
  const porDestino = new Map();
  for (const m of lista) {
    const d = porDestino.get(m.to) || { to: m.to, captura: false, promocao: false };
    if (m.captured) d.captura = true;
    if (m.promotion) d.promocao = true;
    porDestino.set(m.to, d);
  }
  return [...porDestino.values()];
}

export const precisaPromocao = (fen, from, to) => lancesDaCasa(fen, from).some(m => m.to === to && m.promocao);

// Casa debaixo de um ponto do tabuleiro (fx, fy de 0 a 1 a partir do canto de cima à esquerda).
export function casaDoPonto(fx, fy, virado) {
  if (!(fx >= 0 && fx < 1 && fy >= 0 && fy < 1)) return null;
  const x = Math.floor(fx * 8), y = Math.floor(fy * 8);
  const f = virado ? 7 - x : x, fileira = virado ? y + 1 : 8 - y;
  return COLUNAS[f] + fileira;
}

// Posição de uma casa na tela (coluna e linha de 0 a 7).
export function xyDaCasa(sq, virado) {
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  return virado ? [7 - f, r] : [f, 7 - r];
}

// Casa do rei que está em xeque na posição (o lado que joga), ou null.
export function casaEmXeque(fen) {
  let c;
  try { c = new Chess(fen); } catch { return null; }
  if (!c.inCheck()) return null;
  const vez = c.turn();
  for (const linha of c.board()) for (const p of linha) if (p && p.type === 'k' && p.color === vez) return p.square;
  return null;
}

// Que som tocar para um lance: { san, captured } do chess.js; fim = a partida acabou.
export function tipoDeSom(lance, fim = false) {
  if (!lance) return null;
  if (fim || lance.san.includes('#')) return 'fim';
  if (lance.san.includes('+')) return 'xeque';
  if (lance.captured) return 'captura';
  return 'lance';
}

/* ------------------------------------------------------------------ */
/* Sons (WebAudio): gerados na hora, sem arquivos                      */
/* ------------------------------------------------------------------ */
let audioCtx = null;
function audio() {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

// Uma vibração que começa forte e some rápido (com o tom caindo um pouco, como madeira).
function parcial(ac, destino, t, freq, dur, amp, queda) {
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * queda, t + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(amp, t + 0.0015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(destino);
  o.start(t); o.stop(t + dur + 0.02);
}

// O estalo do contato: um pingo de ruído só com os agudos.
function estalo(ac, destino, t, dur, amp) {
  const n = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filtro = ac.createBiquadFilter();
  filtro.type = 'highpass'; filtro.frequency.value = 2200;
  const g = ac.createGain();
  g.gain.value = amp;
  src.connect(filtro).connect(g).connect(destino);
  src.start(t);
}

// Peça de madeira batendo no tabuleiro: baque grave do tabuleiro + "toc" da peça + estalo do contato.
// grave < 1 deixa mais encorpado (captura); cada batida varia um pouco, para não soar robótica.
function batida(ac, t, vol = 1, grave = 1) {
  const v = grave * (0.95 + Math.random() * 0.1);
  const saida = ac.createGain();
  saida.gain.value = 0.42 * vol;   // as partes somadas ficam abaixo de 1: não estoura
  const abafa = ac.createBiquadFilter();
  abafa.type = 'lowpass'; abafa.frequency.value = 5000;
  saida.connect(abafa).connect(ac.destination);
  parcial(ac, saida, t, 165 * v, 0.11, 0.9, 0.6);     // o tabuleiro
  parcial(ac, saida, t, 780 * v, 0.05, 0.55, 0.96);   // a peça (dois modos que não são harmônicos,
  parcial(ac, saida, t, 1870 * v, 0.028, 0.3, 0.97);  //  é o que faz soar madeira e não sino)
  estalo(ac, saida, t, 0.006, 0.5);
}

function tom(ac, t, freq, dur, vol) {
  const o = ac.createOscillator();
  o.type = 'triangle'; o.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur + 0.02);
}

const SONS = {
  lance: (ac, t) => batida(ac, t),
  // captura: a peça que sai bate na outra e a que chega bate firme no tabuleiro
  captura: (ac, t) => { batida(ac, t, 0.5, 1.25); batida(ac, t + 0.055, 1, 0.85); },
  xeque: (ac, t) => { batida(ac, t, 1.1); tom(ac, t + 0.04, 880, 0.22, 0.09); },
  fim: (ac, t) => { batida(ac, t); [523.25, 659.25, 783.99].forEach((f, i) => tom(ac, t + 0.1 + i * 0.12, f, 0.4, 0.1)); },
};

export const som = {
  ligado: () => !LS || LS.getItem('xaSom') !== '0',
  alternar() {
    const novo = !som.ligado();
    if (LS) LS.setItem('xaSom', novo ? '1' : '0');
    return novo;
  },
  tocar(tipo) {
    if (!tipo || !SONS[tipo] || !som.ligado()) return;
    try { const ac = audio(); if (ac) SONS[tipo](ac, ac.currentTime + 0.005); } catch { /* sem som: segue */ }
  },
};

/* ------------------------------------------------------------------ */
/* Camada de movimento: arrastar e clicar, em qualquer tabuleiro        */
/* ------------------------------------------------------------------ */
// opcoes:
//   fen()        posição atual        virado()   tabuleiro girado?
//   ativo()      pode mexer agora?    aoMover(uci)  lance escolhido (o chamador decide o que fazer)
//   pecaEl(sq)   elemento da peça na casa (para arrastar; sem ele, só clique)
//   ladoErrado(sq)  tocou numa peça de quem não tem a vez; true = o chamador mudou a posição
//                   (a análise volta um lance, para testar outro lance no lugar do que foi jogado)
export function ligarMovimento(board, {
  fen, virado = () => false, ativo = () => true, aoMover, pecaEl = () => null, ladoErrado = () => false,
}) {
  const marcas = document.createElement('div');
  marcas.className = 'mov-marcas';
  const toque = document.createElement('div');
  toque.className = 'mov-toque';
  const promo = document.createElement('div');
  promo.className = 'promo';
  promo.hidden = true;
  board.querySelector('.squares').after(marcas);   // marcas ficam embaixo das peças
  board.append(toque, promo);                      // a camada de toque fica por cima de tudo
  board.classList.add('movel');

  let sel = null, alvos = [], arr = null;
  const pos = sq => { const [x, y] = xyDaCasa(sq, virado()); return `translate(${x * 100}%, ${y * 100}%)`; };

  function desenhar() {
    marcas.innerHTML = sel
      ? `<div class="mov-sel" style="transform:${pos(sel)}"></div>`
        + alvos.map(a => `<div class="mov-alvo${a.captura ? ' captura' : ''}" style="transform:${pos(a.to)}"></div>`).join('')
      : '';
  }
  function selecionar(sq) {
    sel = sq;
    alvos = sq ? lancesDaCasa(fen(), sq) : [];
    desenhar();
  }
  function casa(e) {
    const r = board.getBoundingClientRect();
    return casaDoPonto((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, virado());
  }
  function pecaEm(sq) { try { return new Chess(fen()).get(sq); } catch { return null; } }

  // põe a peça na casa sem animar (ao soltar o arraste, ela já está lá)
  function colocar(el, sq) {
    el.style.transition = 'none';
    el.style.transform = pos(sq);
    void el.offsetWidth;
    el.style.transition = '';
  }

  function concluir(from, to, el) {
    if (precisaPromocao(fen(), from, to)) return escolherPromocao(from, to, el);
    if (el) colocar(el, to);
    selecionar(null);
    aoMover(from + to);
  }

  function escolherPromocao(from, to, el) {
    if (el) colocar(el, to);
    const cor = fen().split(' ')[1];
    promo.innerHTML = `<div class="promo-caixa" role="dialog" aria-label="Promover o peão">
      <span>Promover para</span>
      <div>${PROMOCOES.map(t => `<button type="button" data-promo="${t}" title="${PIECE_NAME[t]}">
        <img src="${pieceImg(cor, t)}" alt="${PIECE_NAME[t]}"></button>`).join('')}</div>
      <button type="button" class="promo-cancelar" data-promo="">Cancelar</button></div>`;
    promo.hidden = false;
    promo.onclick = e => {
      const b = e.target.closest('[data-promo]');
      if (!b && e.target !== promo) return;
      promo.hidden = true;
      promo.innerHTML = '';
      selecionar(null);
      if (b && b.dataset.promo) aoMover(from + to + b.dataset.promo);
      else if (el) el.style.transform = pos(from);   // desistiu: a peça volta
    };
    promo.querySelector('button').focus();
  }

  function moverPeca(e) {
    const r = board.getBoundingClientRect(), lado = r.width / 8;
    // o aumento vai DEPOIS do translate: com a propriedade CSS `scale`, o navegador aumentava também
    // o deslocamento, e a peça fugia do dedo/mouse quanto mais longe do canto do tabuleiro
    arr.el.style.transform = `translate(${e.clientX - r.left - lado / 2}px, ${e.clientY - r.top - lado / 2}px) scale(1.12)`;
  }

  toque.addEventListener('pointerdown', e => {
    if (!ativo() || !promo.hidden || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const sq = casa(e);
    if (!sq) return;
    e.preventDefault();
    if (sel && sq !== sel && alvos.some(a => a.to === sq)) return concluir(sel, sq, null);   // clique no destino
    let p = pecaEm(sq);
    if (p && p.color !== fen().split(' ')[1] && ladoErrado(sq)) p = pecaEm(sq);   // a posição mudou
    if (!p || p.color !== fen().split(' ')[1]) return selecionar(null);
    const jaSel = sel === sq;
    selecionar(sq);
    arr = { from: sq, el: pecaEl(sq), x0: e.clientX, y0: e.clientY, movendo: false, jaSel, id: e.pointerId };
    toque.setPointerCapture(e.pointerId);
  });

  toque.addEventListener('pointermove', e => {
    if (!arr || e.pointerId !== arr.id || !arr.el) return;
    if (!arr.movendo) {
      if (Math.hypot(e.clientX - arr.x0, e.clientY - arr.y0) < 5) return;
      arr.movendo = true;
      arr.el.classList.add('arrastando');
    }
    moverPeca(e);
  });

  toque.addEventListener('pointerup', e => {
    if (!arr || e.pointerId !== arr.id) return;
    const a = arr;
    arr = null;
    if (!a.movendo) { if (a.jaSel) selecionar(null); return; }   // clicou de novo na peça: desmarca
    a.el.classList.remove('arrastando');
    const sq = casa(e);
    if (sq && sq !== a.from && alvos.some(x => x.to === sq)) concluir(a.from, sq, a.el);
    else a.el.style.transform = pos(a.from);   // lance ilegal ou fora do tabuleiro: volta
  });

  toque.addEventListener('pointercancel', () => {
    if (arr && arr.el) { arr.el.classList.remove('arrastando'); arr.el.style.transform = pos(arr.from); }
    arr = null;
  });

  return {
    limpar() {
      if (arr && arr.el) arr.el.classList.remove('arrastando');
      arr = null;
      promo.hidden = true;
      selecionar(null);
    },
    redesenhar: desenhar,   // depois de virar o tabuleiro
  };
}

/* ------------------------------------------------------------------ */
/* Tabuleiro completo e simples (Treino)                               */
/* ------------------------------------------------------------------ */
//   const tab = criarTabuleiro(elemento, { aoMover: uci => ... });
//   tab.posicao(fen, { virado, ultimo: { from, to } });   tab.travar(false);
//   tab.jogar('e2e4');   tab.setas([{ from, to, cor }]);   tab.marcar({ e4: 'certo' });
export function criarTabuleiro(el, { aoMover = () => {} } = {}) {
  el.classList.add('board');
  el.innerHTML = `<div class="squares"></div><div class="pieces"></div>
    <svg class="arrows" viewBox="0 0 8 8" aria-hidden="true"></svg>`;
  const casasEl = el.querySelector('.squares');
  const pecasEl = el.querySelector('.pieces');
  const setasEl = el.querySelector('.arrows');

  const st = { chess: new Chess(), virado: false, travado: true, ultimo: null, marcas: {}, setas: [] };
  const mov = ligarMovimento(el, {
    fen: () => st.chess.fen(), virado: () => st.virado, ativo: () => !st.travado, aoMover,
    pecaEl: sq => pecasEl.querySelector(`.piece[data-sq="${sq}"]`),
  });

  const translate = sq => { const [x, y] = xyDaCasa(sq, st.virado); return `translate(${x * 100}%, ${y * 100}%)`; };

  function desenharCasas() {
    const xeque = casaEmXeque(st.chess.fen());
    let html = '';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const f = st.virado ? 7 - c : c;
        const fileira = st.virado ? r + 1 : 8 - r;
        const sq = COLUNAS[f] + fileira;
        const cls = ['sq', (f + fileira) % 2 === 1 ? 'dark' : 'light'];
        if (st.ultimo && (sq === st.ultimo.from || sq === st.ultimo.to)) cls.push('ultimo');
        if (st.marcas[sq]) cls.push(st.marcas[sq]);
        if (sq === xeque) cls.push('xeque');
        const p = st.chess.get(sq);
        const rotulo = (p ? `${sq}: ${PIECE_NAME[p.type].toLowerCase()} ${NOME_COR[p.color]}` : sq) + (sq === xeque ? ', em xeque' : '');
        let dentro = '';
        if (c === 0) dentro += `<span class="coord rank">${fileira}</span>`;
        if (r === 7) dentro += `<span class="coord file">${COLUNAS[f]}</span>`;
        html += `<div class="${cls.join(' ')}" aria-label="${rotulo}">${dentro}</div>`;
      }
    }
    casasEl.innerHTML = html;
  }

  function desenharPecas() {
    pecasEl.innerHTML = '';
    for (const linha of st.chess.board()) {
      for (const p of linha) {
        if (!p) continue;
        const d = document.createElement('div');
        d.className = 'piece';
        d.dataset.sq = p.square;
        d.setAttribute('role', 'img');
        d.setAttribute('aria-label', `${PIECE_NAME[p.type]} ${NOME_COR[p.color]} em ${p.square}`);
        d.style.backgroundImage = `url(${pieceImg(p.color, p.type)})`;
        d.style.transform = translate(p.square);
        pecasEl.appendChild(d);
      }
    }
  }

  function caminhoSeta(from, to) {
    const [fx, fy] = xyDaCasa(from, st.virado), [tx, ty] = xyDaCasa(to, st.virado);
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
  function desenharSetas() {
    setasEl.innerHTML = st.setas.map(s => `<path d="${caminhoSeta(s.from, s.to)}" fill="${s.cor}"/>`).join('');
  }

  return {
    posicao(fen, { virado = st.virado, ultimo = null } = {}) {
      st.chess = new Chess(fen);
      Object.assign(st, { virado, ultimo, marcas: {}, setas: [] });
      mov.limpar();
      desenharCasas(); desenharPecas(); desenharSetas();
    },
    travar(sim) {
      st.travado = !!sim;
      el.classList.toggle('travado', st.travado);
      if (st.travado) mov.limpar();
    },
    // Faz o lance no tabuleiro (a peça desliza até a casa) e toca o som.
    jogar(uci) {
      const from = uci.slice(0, 2), to = uci.slice(2, 4);
      let mv;
      try { mv = st.chess.move({ from, to, promotion: uci[4] }); } catch { return false; }
      st.ultimo = { from, to };
      mov.limpar();
      desenharCasas();
      const peca = pecasEl.querySelector(`.piece[data-sq="${from}"]`);
      pecasEl.querySelectorAll(`.piece[data-sq="${to}"]`).forEach(p => p.remove());
      if (peca) {
        peca.dataset.sq = to;
        peca.style.transform = translate(to);
        setTimeout(desenharPecas, 220);   // depois de deslizar: roque, en passant e promoção certos
      } else desenharPecas();
      som.tocar(tipoDeSom(mv, st.chess.isGameOver()));
      return mv;
    },
    setas(lista) { st.setas = lista || []; desenharSetas(); },
    marcar(marcas) { st.marcas = marcas || {}; desenharCasas(); },
    get fen() { return st.chess.fen(); },
  };
}
