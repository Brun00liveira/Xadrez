// HTTP: arquivos da página + API.
// Os cabeçalhos COOP/COEP deixam a página "cross-origin isolated", o que libera as várias threads
// do Stockfish no navegador. A CSP é a principal defesa contra XSS (o token fica no localStorage).
//
// Toda rota de dados exige "Authorization: Bearer <token>" e só mostra as contas do usuário.

import fs from 'fs';
import path from 'path';
import {
  listarPartidas, buscarAnalise, estatisticas, contaPorApelido, estadoDaFila,
  criarUsuario, usuarioPorEmail, usuarioPorId, trocarSenhaHash, salvarToken, usuarioDoToken,
  apagarToken, apagarTokensDoUsuario, contasDoUsuario, usuarioAcompanha, ligarConta, desligarConta,
  partidaDoUsuario, principalDoUsuario, definirPrincipal, ErroDeDados,
} from './db.js';
import {
  hashSenha, conferirSenha, conferirSenhaFalsa, novoToken, hashToken, tokenDoPedido, validarCadastro,
  validarSenha, normalizarEmail, limparNome, Limitador, TOKEN_DIAS,
} from './auth.js';
import {
  proximoPuzzle, responderPuzzle, resumoPuzzles, puzzlesParaHoje, sincronizarConta, ErroDePuzzle,
} from './puzzles.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.png': 'image/png', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
// Nunca servir: banco e logs, código do servidor (tem config), testes, binário nativo, arquivos ocultos.
const BLOQUEADOS = ['data/', 'servidor/', 'worker/', 'tests/', 'docs/', 'node_modules/', 'engine/nativo/'];

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",          // wasm: o Stockfish é WebAssembly
  "worker-src 'self' blob:",                       // blob: as threads do Stockfish são criadas assim
  "style-src 'self' 'unsafe-inline'",              // atributos style="" (cores das categorias, barras)
  "img-src 'self' data:",
  "connect-src 'self' https://api.chess.com",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

const SEGURANCA = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const APELIDO = /^[a-z0-9_-]{2,30}$/i;
const MAX_CORPO = 10 * 1024;

export class ErroHttp extends Error {
  constructor(status, msg, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}

export function criarRoteador({
  db, raiz, estado = () => ({}), aoMudarContas = () => {}, log = () => {},
  agora = () => Math.floor(Date.now() / 1000),
  limites = {},
}) {
  const raizAbs = path.resolve(raiz);
  const lim = {
    loginEmail: new Limitador({ max: 5, janelaMs: 15 * 60e3, ...limites.loginEmail }),
    loginIp: new Limitador({ max: 20, janelaMs: 15 * 60e3, ...limites.loginIp }),
    cadastroIp: new Limitador({ max: 5, janelaMs: 60 * 60e3, ...limites.cadastroIp }),
    senhaUsuario: new Limitador({ max: 5, janelaMs: 15 * 60e3, ...limites.senhaUsuario }),
    // respostas de puzzle: ninguém descobre as soluções no chute
    puzzleResposta: new Limitador({ max: 20, janelaMs: 60e3, ...limites.puzzleResposta }),
  };

  function json(res, status, dados, extra = {}) {
    res.writeHead(status, { ...SEGURANCA, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(status === 204 ? undefined : JSON.stringify(dados));
  }

  function arquivo(req, res, rel) {
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const abs = path.resolve(raizAbs, rel);
    const norm = path.relative(raizAbs, abs).split(path.sep).join('/');   // já sem "..": é isto que vale
    const ext = path.extname(norm).toLowerCase();
    const bloqueado = !abs.startsWith(raizAbs + path.sep)
      || BLOQUEADOS.some(p => (norm + '/').toLowerCase().startsWith(p))
      || norm.split('/').some(s => s.startsWith('.'));
    if (bloqueado || !TIPOS[ext]) return json(res, 404, { erro: 'não encontrado' });
    fs.stat(abs, (err, st) => {
      if (err || !st.isFile()) return json(res, 404, { erro: 'não encontrado' });
      const mod = st.mtime.toUTCString();
      const headers = { ...SEGURANCA, 'Content-Type': TIPOS[ext], 'Last-Modified': mod, 'Cache-Control': 'no-cache' };
      if (req.headers['if-modified-since'] === mod) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(abs).pipe(res);
    });
  }

  function lerCorpo(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0, grande = false;
      req.on('data', c => {
        if (grande) return;   // descarta o resto (sem cortar a conexão antes de responder)
        total += c.length;
        if (total > MAX_CORPO) {
          grande = true;
          chunks.length = 0;
          reject(new ErroHttp(413, 'Pedido grande demais.', { Connection: 'close' }));
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (grande) return;
        const s = Buffer.concat(chunks).toString('utf8');
        if (!s) return resolve({});
        try {
          const v = JSON.parse(s);
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
          resolve(v);
        } catch { reject(new ErroHttp(400, 'JSON inválido.')); }
      });
      req.on('error', reject);
    });
  }

  const ipDe = req => req.socket.remoteAddress || '?';

  function usuarioDoPedido(req) {
    const token = tokenDoPedido(req);
    if (!token) return null;
    const hash = hashToken(token);
    const u = usuarioDoToken(db, hash, agora());
    return u ? { ...u, tokenHash: hash } : null;
  }

  function exigirUsuario(req) {
    const u = usuarioDoPedido(req);
    if (!u) throw new ErroHttp(401, 'Entre na sua conta para continuar.', { 'WWW-Authenticate': 'Bearer' });
    return u;
  }

  function exigirApelido(apelido) {
    if (!APELIDO.test(apelido || '')) throw new ErroHttp(400, 'Apelido inválido.');
    return apelido.toLowerCase();
  }

  function checarLimite(limitador, chave) {
    const espera = limitador.bloqueado(chave);
    if (espera) {
      throw new ErroHttp(429, `Muitas tentativas. Tente de novo em ${Math.ceil(espera / 60)} min.`, { 'Retry-After': String(espera) });
    }
  }

  function emitirToken(req, usuario) {
    const { token, hash } = novoToken();
    const t = agora();
    const expiraEm = t + TOKEN_DIAS * 86400;
    salvarToken(db, usuario.id, hash, { agora: t, expiraEm, aparelho: req.headers['user-agent'] });
    return { token, expiraEm, usuario: { id: usuario.id, email: usuario.email, nome: usuario.nome } };
  }

  /* ---------------------------------------------------------------- */
  /* Rotas                                                             */
  /* ---------------------------------------------------------------- */
  async function api(req, res, partes, query) {
    const [recurso, id, acao, ...resto] = partes;
    const m = req.method;
    if (resto.length) throw new ErroHttp(404, 'Rota não encontrada.');

    // Escrita só com JSON e da própria página.
    if (m !== 'GET' && m !== 'HEAD') {
      const origem = req.headers.origin;
      const tipo = String(req.headers['content-type'] || '');
      if (!tipo.startsWith('application/json') || (origem && origem !== `http://${req.headers.host}`)) {
        throw new ErroHttp(403, 'Pedido recusado.');
      }
    }

    // ---------- Autenticação ----------
    if (recurso === 'auth') {
      if (m === 'POST' && id === 'cadastro' && !acao) {
        const ip = ipDe(req);
        checarLimite(lim.cadastroIp, ip);
        lim.cadastroIp.registrar(ip);
        const corpo = await lerCorpo(req);
        const problema = validarCadastro(corpo);
        if (problema) throw new ErroHttp(400, problema);
        const email = normalizarEmail(corpo.email);
        const senhaHash = await hashSenha(corpo.senha);
        let usuarioId;
        try { usuarioId = criarUsuario(db, { email, nome: limparNome(corpo.nome), senhaHash }); }
        catch (e) {
          if (e instanceof ErroDeDados && e.codigo === 'email_em_uso') throw new ErroHttp(409, e.message);
          throw e;
        }
        log(`Cadastro: usuário ${usuarioId}.`);
        return json(res, 201, emitirToken(req, usuarioPorId(db, usuarioId)));
      }

      if (m === 'POST' && id === 'entrar' && !acao) {
        const ip = ipDe(req);
        const corpo = await lerCorpo(req);
        const email = typeof corpo.email === 'string' ? normalizarEmail(corpo.email).slice(0, 254) : '';
        const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
        checarLimite(lim.loginIp, ip);
        if (email) checarLimite(lim.loginEmail, email);
        const errado = new ErroHttp(401, 'E-mail ou senha incorretos.');
        if (!email || !senha || validarSenha(senha)?.includes('máximo')) {
          lim.loginIp.registrar(ip);
          throw errado;
        }
        const u = usuarioPorEmail(db, email);
        const ok = u ? await conferirSenha(senha, u.senha_hash) : await conferirSenhaFalsa(senha);
        if (!ok) {
          lim.loginIp.registrar(ip);
          lim.loginEmail.registrar(email);
          throw errado;
        }
        lim.loginEmail.limpar(email);
        return json(res, 200, emitirToken(req, u));
      }

      if (m === 'POST' && id === 'sair' && !acao) {
        const u = exigirUsuario(req);
        apagarToken(db, u.tokenHash);
        return json(res, 204);
      }

      if (m === 'POST' && id === 'sair-de-todos' && !acao) {
        const u = exigirUsuario(req);
        apagarTokensDoUsuario(db, u.id);
        return json(res, 204);
      }

      if (m === 'POST' && id === 'senha' && !acao) {
        const u = exigirUsuario(req);
        checarLimite(lim.senhaUsuario, u.id);
        const { senhaAtual, novaSenha } = await lerCorpo(req);
        const problema = validarSenha(novaSenha);
        if (problema) throw new ErroHttp(400, problema);
        const atual = usuarioPorId(db, u.id);
        if (typeof senhaAtual !== 'string' || !(await conferirSenha(senhaAtual, atual.senha_hash))) {
          lim.senhaUsuario.registrar(u.id);
          throw new ErroHttp(403, 'Senha atual incorreta.');
        }
        trocarSenhaHash(db, u.id, await hashSenha(novaSenha));
        apagarTokensDoUsuario(db, u.id, u.tokenHash);   // derruba os outros aparelhos
        return json(res, 200, { ok: true });
      }

      if (m === 'GET' && id === 'eu' && !acao) {
        const u = exigirUsuario(req);
        return json(res, 200, {
          usuario: { id: u.id, email: u.email, nome: u.nome },
          contas: contasDoUsuario(db, u.id), principal: principalDoUsuario(db, u.id),
        });
      }
      throw new ErroHttp(404, 'Rota não encontrada.');
    }

    // ---------- Dados (tudo exige login) ----------
    const u = exigirUsuario(req);

    if (recurso === 'partidas' && m === 'GET' && !acao) {
      if (!id) {
        const pedido = query.get('usuario');
        const apelido = pedido ? exigirApelido(pedido) : null;
        if (apelido && !usuarioAcompanha(db, u.id, apelido)) throw new ErroHttp(403, 'Você não acompanha esta conta.');
        return json(res, 200, {
          partidas: listarPartidas(db, { apelido, usuarioId: u.id, limite: query.get('limite') }),
          atualizado: new Date().toISOString(),
        });
      }
      if (id.length > 64 || !partidaDoUsuario(db, u.id, id)) throw new ErroHttp(404, 'Análise não encontrada.');
      const a = buscarAnalise(db, id);
      if (!a) throw new ErroHttp(404, 'Análise não encontrada.');
      return json(res, 200, a);
    }

    if (recurso === 'estatisticas' && m === 'GET' && id && !acao) {
      const apelido = exigirApelido(id);
      if (!usuarioAcompanha(db, u.id, apelido)) throw new ErroHttp(403, 'Você não acompanha esta conta.');
      return json(res, 200, estatisticas(db, apelido));
    }

    if (recurso === 'estado' && m === 'GET' && !id) {
      const meu = contasDoUsuario(db, u.id);
      const geral = estado();
      return json(res, 200, {
        motor: geral.motor, analisadores: geral.analisadores, ocupados: geral.ocupados, fila: estadoDaFila(db),
        contas: (geral.contas || []).filter(c => meu.includes(c.apelido)),
      });
    }

    if (recurso === 'contas' && m === 'POST' && !id) {
      const { apelido } = await lerCorpo(req);
      if (typeof apelido !== 'string') throw new ErroHttp(400, 'Apelido inválido.');
      let r;
      try { r = ligarConta(db, u.id, exigirApelido(apelido.trim())); }
      catch (e) {
        if (e instanceof ErroDeDados && e.codigo === 'limite_contas') throw new ErroHttp(409, e.message);
        throw e;
      }
      if (r.nova) await sincronizarConta(db, u.id, r.apelido);   // partidas já analisadas viram puzzles
      aoMudarContas();
      return json(res, r.nova ? 201 : 200, { apelido: r.apelido });
    }

    if (recurso === 'contas' && m === 'DELETE' && id && !acao) {
      const apelido = exigirApelido(id);
      if (!desligarConta(db, u.id, apelido)) throw new ErroHttp(404, 'Você não acompanha esta conta.');
      await sincronizarConta(db, u.id, apelido);   // os puzzles das partidas dessa conta saem
      return json(res, 204);
    }

    if (recurso === 'contas' && m === 'POST' && id && acao === 'atualizar') {
      const apelido = exigirApelido(id);
      if (!usuarioAcompanha(db, u.id, apelido)) throw new ErroHttp(404, 'Você não acompanha esta conta.');
      db.prepare('UPDATE contas SET proxima_consulta = 0 WHERE id = ?').run(contaPorApelido(db, apelido).id);
      aoMudarContas();
      return json(res, 202, { ok: true });
    }

    if (recurso === 'contas' && m === 'POST' && id && acao === 'principal') {
      const apelido = exigirApelido(id);
      if (!definirPrincipal(db, u.id, apelido)) throw new ErroHttp(404, 'Você não acompanha esta conta.');
      return json(res, 200, { principal: apelido });
    }

    // ---------- Puzzles (treino com os próprios erros) ----------
    if (recurso === 'puzzles') {
      if (m === 'GET' && id === 'proximo' && !acao) {
        return json(res, 200, { puzzle: proximoPuzzle(db, u.id, agora()), hoje: puzzlesParaHoje(db, u.id, agora()) });
      }
      if (m === 'GET' && id === 'resumo' && !acao) return json(res, 200, resumoPuzzles(db, u.id, agora()));
      if (m === 'POST' && id && acao === 'resposta') {
        if (!/^\d{1,12}$/.test(id)) throw new ErroHttp(404, 'Puzzle não encontrado.');
        checarLimite(lim.puzzleResposta, u.id);
        lim.puzzleResposta.registrar(u.id);
        const { uci } = await lerCorpo(req);
        let r;
        try { r = responderPuzzle(db, u.id, Number(id), uci, agora()); }
        catch (e) {
          if (e instanceof ErroDePuzzle) throw new ErroHttp(400, e.message);
          throw e;
        }
        if (!r) throw new ErroHttp(404, 'Puzzle não encontrado.');
        return json(res, 200, { ...r, hoje: puzzlesParaHoje(db, u.id, agora()) });
      }
      throw new ErroHttp(404, 'Rota não encontrada.');
    }

    // Página aberta: consulta agora todas as contas do usuário.
    if (recurso === 'minhas-contas' && m === 'POST' && id === 'atualizar' && !acao) {
      const n = db.prepare(`UPDATE contas SET proxima_consulta = 0 WHERE ativa = 1
        AND id IN (SELECT conta_id FROM usuario_contas WHERE usuario_id = ?)`).run(u.id).changes;
      if (n) aoMudarContas();
      return json(res, 202, { ok: true });
    }

    throw new ErroHttp(404, 'Rota não encontrada.');
  }

  return async function roteador(req, res) {
    try {
      let url, rel;
      try {
        url = new URL(req.url, 'http://localhost');
        rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      } catch { throw new ErroHttp(400, 'Endereço inválido.'); }
      if (rel.includes('\0') || rel.includes('\\')) throw new ErroHttp(400, 'Endereço inválido.');

      if (rel === 'api' || rel.startsWith('api/')) {
        return await api(req, res, rel.slice(4).split('/').filter(Boolean), url.searchParams);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new ErroHttp(405, 'Método não permitido.');
      return arquivo(req, res, rel);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof ErroHttp) return json(res, e.status, { erro: e.message }, e.extra);
      log(`Erro em ${req.method} ${String(req.url).slice(0, 200)}: ${e && e.stack || e}`);
      return json(res, 500, { erro: 'Erro interno. Tente de novo.' });
    }
  };
}
