// Conta do usuário: entrar, criar conta, contas do Chess.com acompanhadas, trocar senha, sair.
// Sem login a análise no navegador continua funcionando; a conta serve para as análises automáticas.
import { auth, api, esc } from './core.js';

const $ = s => document.querySelector(s);
let dialog, botao;
let aba = 'entrar';
let contas = [];
let principal = null;

export function initConta() {
  botao = $('#btnConta');
  dialog = $('#contaDialog');
  botao.addEventListener('click', abrir);
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });   // clique fora fecha
  window.addEventListener('auth-mudou', () => { atualizarBotao(); if (dialog.open) render(); });
  atualizarBotao();
  if (auth.token()) carregarEu();   // confere se o token ainda vale e atualiza o nome
}

function atualizarBotao() {
  const u = auth.token() ? auth.usuario() : null;
  botao.classList.toggle('logado', !!u);
  botao.innerHTML = u
    ? `<span class="conta-avatar">${esc(((u.nome || u.email || '').trim()[0] || '?').toUpperCase())}</span><span class="conta-nome">${esc(u.nome || u.email)}</span>`
    : 'Entrar';
  botao.title = u ? 'Minha conta' : 'Entrar ou criar conta';
}

async function carregarEu() {
  const r = await api('auth/eu');
  if (!r.ok) return false;
  contas = r.dados.contas;
  principal = r.dados.principal;
  auth.guardarUsuario(r.dados.usuario);
  auth.guardarPrincipal(principal);   // se mudou, a página recarrega lista e estatísticas
  atualizarBotao();
  return true;
}

async function abrir() {
  render();
  dialog.showModal();
  if (auth.token() && await carregarEu()) render();
}

function render() {
  dialog.innerHTML = auth.token() ? telaLogado() : telaEntrar();
  dialog.querySelector('[data-fechar]').addEventListener('click', () => dialog.close());
  if (auth.token()) ligarLogado(); else ligarEntrar();
}

const cabecalho = titulo => `<div class="conta-head"><h2>${titulo}</h2>
  <button class="conta-x" data-fechar aria-label="Fechar">×</button></div>`;

/* ------------------------------------------------------------------ */
/* Entrar / criar conta                                                */
/* ------------------------------------------------------------------ */
function telaEntrar() {
  const criar = aba === 'criar';
  return `${cabecalho(criar ? 'Criar conta' : 'Entrar')}
  <div class="conta-tabs">
    <button type="button" class="${criar ? '' : 'active'}" data-aba="entrar">Entrar</button>
    <button type="button" class="${criar ? 'active' : ''}" data-aba="criar">Criar conta</button>
  </div>
  <form class="conta-form" novalidate>
    ${criar ? `<label class="field">Nome <input name="nome" maxlength="60" autocomplete="name"></label>` : ''}
    <label class="field">E-mail <input name="email" type="email" maxlength="254" required autocomplete="email" autofocus></label>
    <label class="field">Senha <input name="senha" type="password" minlength="8" maxlength="200" required
      autocomplete="${criar ? 'new-password' : 'current-password'}"></label>
    ${criar ? '<p class="muted small">Pelo menos 8 caracteres.</p>' : ''}
    <p class="conta-erro" role="alert" hidden></p>
    <button class="btn primary" type="submit">${criar ? 'Criar conta' : 'Entrar'}</button>
  </form>
  <p class="muted small conta-nota">Sem conta você pode analisar partidas normalmente. A conta serve para o servidor
  analisar sozinho as suas partidas do Chess.com assim que elas terminam.</p>`;
}

function ligarEntrar() {
  dialog.querySelectorAll('[data-aba]').forEach(b => b.addEventListener('click', () => { aba = b.dataset.aba; render(); }));
  const form = dialog.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const dados = Object.fromEntries(new FormData(form));
    if (aba === 'criar' && (dados.senha || '').length < 8) return erro(form, 'A senha precisa ter pelo menos 8 caracteres.');
    await enviando(form, async () => {
      const r = await api(aba === 'criar' ? 'auth/cadastro' : 'auth/entrar', { json: dados });
      if (!r.ok) return erro(form, r.dados?.erro || 'Não deu certo. Tente de novo.');
      auth.salvar(r.dados.token, r.dados.usuario);
      await carregarEu();
      render();
    });
  });
}

/* ------------------------------------------------------------------ */
/* Logado                                                              */
/* ------------------------------------------------------------------ */
function telaLogado() {
  const u = auth.usuario() || {};
  const sugestao = (localStorage.getItem('ccUser') || '').toLowerCase();
  const lista = contas.length
    ? contas.map(a => `<li class="${a === principal ? 'principal' : ''}">
        ${a === principal
          ? '<span class="conta-estrela" title="Conta principal: a página abre com ela">★</span>'
          : `<button type="button" class="conta-estrela vazia" data-principal="${esc(a)}" title="Tornar principal">☆</button>`}
        <span class="conta-apelido">${esc(a)}</span>
        ${a === principal ? '<span class="conta-tag">Principal</span>' : ''}
        <button type="button" class="conta-rem" data-remover="${esc(a)}" title="Parar de acompanhar">Remover</button></li>`).join('')
    : '<li class="muted">Nenhuma conta ainda. Adicione o seu usuário do Chess.com abaixo.</li>';
  return `${cabecalho('Minha conta')}
  <div class="conta-quem"><b>${esc(u.nome || 'Sem nome')}</b><span class="muted">${esc(u.email || '')}</span></div>

  <div class="card-title">Contas do Chess.com</div>
  <ul class="conta-lista">${lista}</ul>
  <form class="conta-add" data-form="add" novalidate>
    <input name="apelido" maxlength="30" placeholder="usuário do Chess.com" autocomplete="off" spellcheck="false"
      value="${!contas.length && /^[a-z0-9_-]{2,30}$/.test(sugestao) ? esc(sugestao) : ''}">
    <button class="btn primary small-btn" type="submit">Acompanhar</button>
  </form>
  <p class="conta-erro" data-erro="add" role="alert" hidden></p>

  <details class="conta-senha">
    <summary>Trocar senha</summary>
    <form data-form="senha" novalidate>
      <label class="field">Senha atual <input name="senhaAtual" type="password" maxlength="200" autocomplete="current-password"></label>
      <label class="field">Nova senha <input name="novaSenha" type="password" minlength="8" maxlength="200" autocomplete="new-password"></label>
      <p class="conta-erro" role="alert" hidden></p>
      <button class="btn ghost small-btn" type="submit">Salvar nova senha</button>
    </form>
  </details>

  <div class="conta-acoes">
    <button type="button" class="btn ghost small-btn" data-sair>Sair</button>
    <button type="button" class="btn ghost small-btn" data-sair-todos title="Encerra a sessão em todos os navegadores">Sair de todos os aparelhos</button>
  </div>`;
}

function ligarLogado() {
  const add = dialog.querySelector('[data-form="add"]');
  add.addEventListener('submit', async e => {
    e.preventDefault();
    const apelido = add.apelido.value.trim().toLowerCase();
    const alvo = dialog.querySelector('[data-erro="add"]');
    if (!/^[a-z0-9_-]{2,30}$/.test(apelido)) return mostrarErro(alvo, 'Usuário inválido: só letras, números, _ e -.');
    await enviando(add, async () => {
      const r = await api('contas', { json: { apelido } });
      if (!r.ok) return mostrarErro(alvo, r.dados?.erro || 'Não deu certo.');
      await carregarEu();
      render();
      window.dispatchEvent(new CustomEvent('contas-mudaram'));
    });
  });

  dialog.querySelectorAll('[data-principal]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await api(`contas/${encodeURIComponent(b.dataset.principal)}/principal`, { method: 'POST' });
    if (!r.ok) { b.disabled = false; return mostrarErro(dialog.querySelector('[data-erro="add"]'), r.dados?.erro || 'Não deu certo.'); }
    await carregarEu();
    render();
  }));

  dialog.querySelectorAll('[data-remover]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm(`Parar de acompanhar ${b.dataset.remover}?`)) return;
    b.disabled = true;
    const r = await api('contas/' + encodeURIComponent(b.dataset.remover), { method: 'DELETE' });
    if (!r.ok) { b.disabled = false; return mostrarErro(dialog.querySelector('[data-erro="add"]'), r.dados?.erro || 'Não deu certo.'); }
    await carregarEu();
    render();
    window.dispatchEvent(new CustomEvent('contas-mudaram'));
  }));

  const senha = dialog.querySelector('[data-form="senha"]');
  senha.addEventListener('submit', async e => {
    e.preventDefault();
    const dados = Object.fromEntries(new FormData(senha));
    if ((dados.novaSenha || '').length < 8) return erro(senha, 'A nova senha precisa ter pelo menos 8 caracteres.');
    await enviando(senha, async () => {
      const r = await api('auth/senha', { json: dados });
      if (!r.ok) return erro(senha, r.dados?.erro || 'Não deu certo.');
      senha.reset();
      const p = senha.querySelector('.conta-erro');
      p.hidden = false; p.classList.add('ok'); p.textContent = 'Senha trocada. Os outros aparelhos foram desconectados.';
    });
  });

  dialog.querySelector('[data-sair]').addEventListener('click', () => sair('auth/sair'));
  dialog.querySelector('[data-sair-todos]').addEventListener('click', () => {
    if (confirm('Sair da conta em todos os navegadores e aparelhos?')) sair('auth/sair-de-todos');
  });
}

async function sair(rota) {
  await api(rota, { method: 'POST' });   // mesmo se falhar, apaga o token daqui
  auth.limpar();
  contas = [];
  principal = null;
  aba = 'entrar';
  render();
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
function erro(form, msg) { mostrarErro(form.querySelector('.conta-erro'), msg); }
function mostrarErro(p, msg) {
  p.classList.remove('ok');
  p.textContent = msg;   // textContent: a mensagem nunca vira HTML
  p.hidden = false;
}

async function enviando(form, fn) {
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try { await fn(); } finally { if (btn.isConnected) btn.disabled = false; }
}
