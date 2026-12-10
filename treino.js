// Tela "Treino": puzzles feitos com os seus próprios erros, com revisão espaçada.
// O servidor escolhe o puzzle, confere a resposta e diz quando ele volta (caixas de Leitner).
import { auth, api, esc, badge, CATS, CC_TIME, fetchServerGame } from './core.js';
import { criarTabuleiro } from './tabuleiro.js';

const $ = s => document.querySelector(s);
const VERDE = '#7cc04a', VERMELHO = '#e0533f';
const COR = { w: 'brancas', b: 'pretas' };

let ctx = null, tab = null;
const T = { puzzle: null, resposta: null, enviando: false, iniciado: false, pedido: 0 };

export function initTreino(c) {
  ctx = c;
  tab = criarTabuleiro($('#trBoard'), { aoMover: responder });
  tab.posicao('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  $('#trPainel').addEventListener('click', e => {
    if (e.target.closest('[data-proximo]')) carregar();
    else if (e.target.closest('[data-ver]')) verNaPartida(e.target.closest('[data-ver]'));
    else if (e.target.closest('[data-entrar]')) $('#btnConta').click();
  });
  document.addEventListener('keydown', e => {
    if (!ativa() || !T.resposta || e.target.closest('textarea, select, input, dialog')) return;
    if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); carregar(); }
  });
  window.addEventListener('auth-mudou', () => {
    Object.assign(T, { puzzle: null, resposta: null, iniciado: false });
    atualizarContador();
    if (ativa()) showTreino();
  });
  window.addEventListener('contas-mudaram', () => {
    atualizarContador();
    if (ativa() && !T.puzzle) carregar();
  });
}

const ativa = () => $('#treinoView').classList.contains('active');

// Abriu a aba: continua o puzzle em andamento; se não tem nenhum, busca.
export function showTreino() {
  if (!T.iniciado || (!T.puzzle && !T.resposta)) { T.iniciado = true; carregar(); }
}

/* ------------------------------------------------------------------ */
/* Contador "N para hoje" no botão da aba                              */
/* ------------------------------------------------------------------ */
function contador(n) {
  const el = $('#treinoCount');
  el.textContent = n > 99 ? '99+' : String(n || 0);
  el.hidden = !n;
  el.title = n ? `${n} puzzle(s) para hoje` : '';
}

export async function atualizarContador() {
  if (!auth.token()) return contador(0);
  const r = await api('puzzles/resumo');
  if (r.ok) contador(r.dados.hoje);
}

/* ------------------------------------------------------------------ */
/* Carregar o próximo puzzle                                           */
/* ------------------------------------------------------------------ */
async function carregar() {
  const pedido = ++T.pedido;
  Object.assign(T, { puzzle: null, resposta: null });
  tab.travar(true);
  if (!auth.token()) return semLogin();
  painel('<div class="lines-empty">Buscando o próximo puzzle…</div>');
  const [r, resumo] = await Promise.all([api('puzzles/proximo'), api('puzzles/resumo')]);
  if (pedido !== T.pedido) return;   // outro pedido começou depois deste
  if (!r.ok) {
    if (!auth.token()) return semLogin();
    return painel(`<p class="tr-erro">${esc(r.dados?.erro || 'Não consegui buscar o puzzle.')}</p>
      <button class="btn ghost" data-proximo>Tentar de novo</button>`);
  }
  contador(r.dados.hoje);
  mostrarResumo(resumo.ok ? resumo.dados : null);
  const p = r.dados.puzzle;
  if (!p) return semPuzzles(resumo.ok ? resumo.dados : null);

  T.puzzle = p;
  tab.posicao(p.fen, { virado: p.cor === 'b', ultimo: p.ultimo });
  tab.travar(false);
  const classe = CATS[p.classe] ? p.classe : null;
  const data = p.fim ? new Date(p.fim * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : '';
  const contexto = [p.adversario ? `contra <b>${esc(p.adversario)}</b>` : '', esc(CC_TIME[p.ritmo] || p.ritmo || ''), esc(data)]
    .filter(Boolean).join(' · ');
  enunciado('#3a4048', `<div class="head">Ache o melhor lance</div>
    <div class="text">Você joga de <b>${COR[p.cor]}</b> (lance ${p.lance}).
      ${p.ultimo ? `O adversário acabou de jogar <b>${esc(p.ultimo.san)}</b>.` : ''}</div>
    ${contexto ? `<div class="bestline tr-contexto">Da sua partida ${contexto}</div>` : ''}`);
  painel(`<div class="card-title">Sua vez</div>
    <p class="tr-dica">Clique na peça e depois na casa de destino.</p>
    <p class="muted small">Nessa posição, na partida, você cometeu
      ${classe ? `${badge(classe)} <b>${CATS[classe].label.toLowerCase()}</b>` : 'um erro'}.
      Caixa ${p.caixa} de 5.</p>`);
}

/* ------------------------------------------------------------------ */
/* Responder                                                           */
/* ------------------------------------------------------------------ */
async function responder(uci) {
  const p = T.puzzle;
  if (!p || T.enviando || T.resposta) return;
  T.enviando = true;
  tab.travar(true);
  tab.jogar(uci);
  const r = await api(`puzzles/${p.id}/resposta`, { json: { uci } });
  T.enviando = false;
  if (T.puzzle !== p) return;   // trocou de puzzle enquanto esperava
  if (!r.ok) {
    tab.posicao(p.fen, { virado: p.cor === 'b', ultimo: p.ultimo });
    if (r.status === 404 || r.status === 401) return carregar();
    tab.travar(false);
    return aviso(r.dados?.erro || 'Não deu certo. Tente de novo.');
  }

  const d = r.dados;
  T.resposta = d;
  contador(d.hoje);
  const sol = d.solucao.uci;
  const seta = (u, cor) => ({ from: u.slice(0, 2), to: u.slice(2, 4), cor });
  if (d.certo) {
    tab.marcar({ [uci.slice(2, 4)]: 'certo' });
    if (uci !== sol) tab.setas([seta(sol, VERDE)]);   // valeu, mas mostra também a do motor
  } else {
    tab.marcar({ [uci.slice(2, 4)]: 'errado' });
    // depois de ver o seu lance, volta a posição e mostra o seu (vermelho) e a solução (verde)
    setTimeout(() => {
      if (T.resposta !== d) return;
      tab.posicao(p.fen, { virado: p.cor === 'b', ultimo: p.ultimo });
      tab.setas([seta(uci, VERMELHO), seta(sol, VERDE)]);
    }, 650);
  }
  mostrarResposta(uci, d);
  const resumo = await api('puzzles/resumo');
  if (resumo.ok) mostrarResumo(resumo.dados);
}

// A explicação vem do servidor (explainMove, montada só com lances do jogo). Mesmo assim, só
// deixa passar <b> e <span class="pv">: o resto vira texto.
function htmlDaExplicacao(s) {
  return esc(String(s || ''))
    .replace(/&lt;(\/?)b&gt;/g, '<$1b>')
    .replace(/&lt;span class=&quot;pv&quot;&gt;/g, '<span class="pv">')
    .replace(/&lt;\/span&gt;/g, '</span>');
}

function quandoVolta(unix) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dias = Math.round((unix * 1000 - hoje.getTime()) / 86400e3);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'amanhã';
  return `em ${dias} dias (${new Date(unix * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })})`;
}

function mostrarResposta(uci, d) {
  const exato = uci === d.solucao.uci;
  const classe = CATS[d.classe] ? d.classe : null;
  enunciado(d.certo ? VERDE : VERMELHO, d.certo
    ? `<div class="head">✓ Certo!</div><div class="text">${exato
      ? `<b>${esc(d.solucao.san)}</b> é o melhor lance.`
      : `Seu lance é tão bom quanto <b>${esc(d.solucao.san)}</b>, a escolha do motor.`}</div>`
    : `<div class="head">✗ Não era esse</div><div class="text">O melhor era <b>${esc(d.solucao.san)}</b>
      (seta verde). O seu lance está em vermelho.</div>`);

  const revisao = d.contou
    ? `${d.certo ? 'Subiu para a' : 'Voltou para a'} caixa ${d.caixa} de 5. Volta ${quandoVolta(d.proximaEm)}.`
    : 'Este puzzle não estava para hoje, então não mudou a revisão.';
  painel(`<div class="card-title">Solução</div>
    <div class="tr-linha"><span class="muted">Linha do motor</span><span class="pv">${esc(d.linha)}</span></div>
    ${d.jogado ? `<p>Na partida você jogou <b>${esc(d.jogado.san)}</b>${classe
      ? ` ${badge(classe)} <span style="color:${CATS[classe].color}">${CATS[classe].label.toLowerCase()}</span>` : ''}.</p>` : ''}
    ${d.explicacao ? `<p class="tr-explica">${htmlDaExplicacao(d.explicacao)}</p>` : ''}
    <p class="muted small">Tema: ${esc(d.temaNome || '–')} · ${revisao}</p>
    <div class="row tr-botoes">
      <button class="btn ghost" data-ver>Ver na partida</button>
      <button class="btn primary grow" data-proximo>Próximo</button>
    </div>
    <p class="tr-erro" hidden></p>`);
  $('#trPainel [data-proximo]').focus({ preventScroll: true });
}

async function verNaPartida(botao) {
  const d = T.resposta;
  if (!d) return;
  botao.disabled = true;
  try {
    const partida = await fetchServerGame(d.partida.hash);
    ctx.openGame(partida.pgn, d.partida.ply + 1, d.partida.cor === 'b');   // abre no lance errado
  } catch (e) { aviso(e.message); }
  finally { botao.disabled = false; }
}

/* ------------------------------------------------------------------ */
/* Estados sem puzzle                                                  */
/* ------------------------------------------------------------------ */
function semLogin() {
  contador(0);
  enunciado('#3a4048', `<div class="head">Treino com os seus erros</div>
    <div class="text">Cada erro grave das suas partidas vira um exercício: ache o melhor lance.
    O que você errar volta nos dias seguintes, até fixar.</div>`);
  painel(`<p>Entre na sua conta para treinar. Os puzzles saem das partidas que o servidor analisa
    automaticamente.</p><button class="btn primary" data-entrar>Entrar</button>`);
  mostrarResumo(null);
}

function semPuzzles(resumo) {
  const total = resumo?.total || 0;
  enunciado(VERDE, total
    ? `<div class="head">Tudo em dia!</div><div class="text">Nenhum puzzle para hoje.${resumo.proximaEm
      ? ` O próximo volta ${quandoVolta(resumo.proximaEm)}.` : ''}</div>`
    : `<div class="head">Ainda não há puzzles</div><div class="text">Eles saem dos seus erros graves (erro,
      capivarada e chance perdida) nas partidas que o servidor já analisou, quando a melhor resposta é clara.</div>`);
  painel(`<p class="muted">${total ? 'Volte amanhã para revisar.' : 'Confira em "Minha conta" se a sua conta do Chess.com está ligada.'}</p>
    <button class="btn ghost" data-proximo>Conferir de novo</button>`);
}

/* ------------------------------------------------------------------ */
/* Pedaços da tela                                                     */
/* ------------------------------------------------------------------ */
function enunciado(cor, html) {
  const box = $('#trEnunciado');
  box.style.setProperty('--cat', cor);
  box.innerHTML = `<div class="inner anim">${html}</div>`;
}

function painel(html) { $('#trPainel').innerHTML = html; }

function aviso(msg) {
  let p = $('#trPainel .tr-erro');
  if (!p) { p = document.createElement('p'); p.className = 'tr-erro'; $('#trPainel').appendChild(p); }
  p.textContent = msg;
  p.hidden = false;
}

function mostrarResumo(r) {
  const box = $('#trResumo');
  if (!r || !r.total) { box.hidden = true; return; }
  box.hidden = false;
  const temas = r.porTema.map(t => `<tr><td>${esc(t.nome)}</td><td>${t.puzzles}</td>
    <td>${t.taxa == null ? '<span class="muted">–</span>' : `<b>${t.taxa}%</b>`}</td></tr>`).join('');
  const caixas = [1, 2, 3, 4, 5].map(c => `<div class="tr-caixa" title="Caixa ${c}: ${r.porCaixa[c]} puzzle(s)">
    <b>${r.porCaixa[c]}</b><span>${c}</span></div>`).join('');
  box.innerHTML = `<div class="card-title">Seu treino</div>
    <div class="tr-kpis">
      <div><b>${r.hoje}</b><span>para hoje</span></div>
      <div><b>${r.sequencia}</b><span>acertos seguidos</span></div>
      <div><b>${r.total}</b><span>puzzles</span></div>
    </div>
    <div class="card-title">Caixas <span class="muted small">(1 = revisa todo dia · 5 = a cada 30 dias)</span></div>
    <div class="tr-caixas">${caixas}</div>
    <div class="card-title">Acertos por tema</div>
    <table class="tr-temas"><thead><tr><th>Tema</th><th>Puzzles</th><th>Acertos</th></tr></thead><tbody>${temas}</tbody></table>`;
}
