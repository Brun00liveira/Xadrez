// Tabuleiro clicável: mostra uma posição e deixa fazer um lance legal, com escolha de promoção.
// Clique na peça, depois na casa de destino (ou clique de novo na peça para desmarcar).
// Feito para os puzzles; a tarefa do tabuleiro interativo pode reaproveitar (e somar o arrastar).
//
//   const tab = criarTabuleiro(elemento, { aoMover: uci => ... });
//   tab.posicao(fen, { virado, ultimo: { from, to } });   tab.travar(false);
//   tab.jogar('e2e4');   tab.setas([{ from, to, cor }]);   tab.marcar({ e4: 'certo' });
import { Chess, pieceImg } from './core.js';

const COLUNAS = 'abcdefgh';
const PROMOCOES = ['q', 'r', 'b', 'n'];
const NOME_PROMO = { q: 'Dama', r: 'Torre', b: 'Bispo', n: 'Cavalo' };

export function criarTabuleiro(el, { aoMover = () => {} } = {}) {
  el.classList.add('board', 'clicavel');
  el.innerHTML = `<div class="squares"></div><div class="pieces"></div>
    <svg class="arrows" viewBox="0 0 8 8" aria-hidden="true"></svg><div class="promo" hidden></div>`;
  const casasEl = el.querySelector('.squares');
  const pecasEl = el.querySelector('.pieces');
  const setasEl = el.querySelector('.arrows');
  const promoEl = el.querySelector('.promo');

  const st = { chess: new Chess(), virado: false, sel: null, travado: true, ultimo: null, marcas: {}, setas: [] };

  const xy = sq => {
    const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
    return st.virado ? [7 - f, r] : [f, 7 - r];
  };
  const translate = sq => { const [x, y] = xy(sq); return `translate(${x * 100}%, ${y * 100}%)`; };
  const lancesDe = sq => st.chess.moves({ square: sq, verbose: true });

  function desenharCasas() {
    const alvos = new Map(st.sel ? lancesDe(st.sel).map(m => [m.to, !!m.captured]) : []);
    let html = '';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const f = st.virado ? 7 - c : c;
        const fileira = st.virado ? r + 1 : 8 - r;
        const sq = COLUNAS[f] + fileira;
        const cls = ['sq', (f + fileira) % 2 === 1 ? 'dark' : 'light'];
        if (st.ultimo && (sq === st.ultimo.from || sq === st.ultimo.to)) cls.push('ultimo');
        if (sq === st.sel) cls.push('sel');
        if (st.marcas[sq]) cls.push(st.marcas[sq]);
        let dentro = '';
        if (alvos.has(sq)) dentro += `<span class="${alvos.get(sq) ? 'alvo captura' : 'alvo'}"></span>`;
        if (c === 0) dentro += `<span class="coord rank">${fileira}</span>`;
        if (r === 7) dentro += `<span class="coord file">${COLUNAS[f]}</span>`;
        html += `<div class="${cls.join(' ')}" data-sq="${sq}">${dentro}</div>`;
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
        d.style.backgroundImage = `url(${pieceImg(p.color, p.type)})`;
        d.style.transform = translate(p.square);
        pecasEl.appendChild(d);
      }
    }
  }

  function desenharSetas() {
    setasEl.innerHTML = st.setas.map(s => `<path d="${caminhoSeta(s.from, s.to)}" fill="${s.cor}"/>`).join('');
  }

  function desenhar() { desenharCasas(); desenharPecas(); desenharSetas(); }

  function caminhoSeta(from, to) {
    const [fx, fy] = xy(from), [tx, ty] = xy(to);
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

  /* ---------------- clique para mover ---------------- */
  function clicar(sq) {
    if (st.travado) return;
    if (st.sel && st.sel !== sq) {
      const possiveis = lancesDe(st.sel).filter(m => m.to === sq);
      if (possiveis.length) {
        if (possiveis.some(m => m.promotion)) return escolherPromocao(st.sel, sq);
        return enviar(st.sel + sq);
      }
    }
    const p = st.chess.get(sq);
    st.sel = p && p.color === st.chess.turn() && sq !== st.sel ? sq : null;
    desenharCasas();
  }

  function enviar(uci) {
    st.sel = null;
    desenharCasas();
    aoMover(uci);
  }

  function escolherPromocao(from, to) {
    const cor = st.chess.turn();
    promoEl.innerHTML = `<div class="promo-caixa" role="dialog" aria-label="Promover o peão">
      <span>Promover para</span>
      <div>${PROMOCOES.map(t => `<button type="button" data-promo="${t}" title="${NOME_PROMO[t]}">
        <img src="${pieceImg(cor, t)}" alt="${NOME_PROMO[t]}"></button>`).join('')}</div>
      <button type="button" class="promo-cancelar" data-promo="">Cancelar</button></div>`;
    promoEl.hidden = false;
    promoEl.onclick = e => {
      const b = e.target.closest('[data-promo]');
      if (!b && e.target !== promoEl) return;
      promoEl.hidden = true;
      promoEl.innerHTML = '';
      if (b && b.dataset.promo) enviar(from + to + b.dataset.promo);
      else { st.sel = null; desenharCasas(); }
    };
    promoEl.querySelector('button').focus();
  }

  casasEl.addEventListener('click', e => {
    const d = e.target.closest('[data-sq]');
    if (d) clicar(d.dataset.sq);
  });

  /* ---------------- o que a tela usa ---------------- */
  return {
    posicao(fen, { virado = st.virado, ultimo = null } = {}) {
      st.chess = new Chess(fen);
      Object.assign(st, { virado, ultimo, sel: null, marcas: {}, setas: [] });
      promoEl.hidden = true;
      desenhar();
    },
    travar(sim) {
      st.travado = !!sim;
      el.classList.toggle('travado', st.travado);
      if (st.travado && st.sel) { st.sel = null; desenharCasas(); }
    },
    // Faz o lance no tabuleiro, com a peça deslizando até a casa.
    jogar(uci) {
      const from = uci.slice(0, 2), to = uci.slice(2, 4);
      let mv;
      try { mv = st.chess.move({ from, to, promotion: uci[4] }); } catch { return false; }
      st.ultimo = { from, to };
      st.sel = null;
      desenharCasas();
      const peca = pecasEl.querySelector(`.piece[data-sq="${from}"]`);
      pecasEl.querySelectorAll(`.piece[data-sq="${to}"]`).forEach(p => p.remove());
      if (peca) {
        peca.dataset.sq = to;
        peca.style.transform = translate(to);
        setTimeout(desenharPecas, 220);   // depois de deslizar: roque, en passant e promoção certos
      } else desenharPecas();
      return mv;
    },
    setas(lista) { st.setas = lista || []; desenharSetas(); },
    marcar(marcas) { st.marcas = marcas || {}; desenharCasas(); },
    get fen() { return st.chess.fen(); },
  };
}
