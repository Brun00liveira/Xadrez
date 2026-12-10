// HTTP: arquivos da página + API.
// Os cabeçalhos COOP/COEP deixam a página "cross-origin isolated", o que libera as várias threads
// do Stockfish no navegador (antes isso dependia de um service worker).

import fs from 'fs';
import path from 'path';
import {
  listarPartidas, buscarAnalise, estatisticas, garantirConta, contaPorApelido,
} from './db.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.png': 'image/png', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
// Nunca servir: banco e logs, código do servidor (tem config), testes, binário nativo, arquivos ocultos.
const BLOQUEADOS = ['data/', 'servidor/', 'worker/', 'tests/', 'node_modules/', 'engine/nativo/'];
const ISOLAMENTO = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};
const APELIDO = /^[a-z0-9_-]{2,30}$/i;

export function criarRoteador({ db, raiz, estado = () => ({}), aoMudarContas = () => {} }) {
  const raizAbs = path.resolve(raiz);

  function json(res, status, dados) {
    res.writeHead(status, { ...ISOLAMENTO, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(dados));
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
      const headers = { ...ISOLAMENTO, 'Content-Type': TIPOS[ext], 'Last-Modified': mod, 'Cache-Control': 'no-cache' };
      if (req.headers['if-modified-since'] === mod) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(abs).pipe(res);
    });
  }

  function lerCorpo(req) {
    return new Promise((resolve, reject) => {
      let s = '';
      req.on('data', c => { s += c; if (s.length > 10000) { reject(new Error('corpo grande demais')); req.destroy(); } });
      req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('JSON inválido')); } });
    });
  }

  async function api(req, res, partes, query) {
    const [recurso, id, acao] = partes;
    const m = req.method;

    // POST só com JSON e da própria página: outro site aberto no navegador não consegue disparar.
    if (m === 'POST') {
      const origem = req.headers.origin;
      if (!String(req.headers['content-type'] || '').startsWith('application/json')
          || (origem && origem !== `http://${req.headers.host}`)) {
        return json(res, 403, { erro: 'pedido recusado' });
      }
    }

    if (recurso === 'partidas' && m === 'GET' && !id) {
      const apelido = query.get('usuario');
      return json(res, 200, {
        partidas: listarPartidas(db, { apelido: apelido ? apelido.toLowerCase() : null, limite: +query.get('limite') || 500 }),
        atualizado: new Date().toISOString(),
      });
    }
    if (recurso === 'partidas' && m === 'GET' && id) {
      const a = buscarAnalise(db, id);
      return a ? json(res, 200, a) : json(res, 404, { erro: 'análise não encontrada' });
    }
    if (recurso === 'estatisticas' && m === 'GET' && id) {
      if (!APELIDO.test(id)) return json(res, 400, { erro: 'apelido inválido' });
      return json(res, 200, estatisticas(db, id));
    }
    if (recurso === 'estado' && m === 'GET') return json(res, 200, estado());

    if (recurso === 'contas' && m === 'POST' && !id) {
      const { apelido } = await lerCorpo(req);
      if (!APELIDO.test(apelido || '')) return json(res, 400, { erro: 'apelido inválido' });
      const conta = garantirConta(db, apelido);
      aoMudarContas();
      return json(res, 201, { apelido: conta.apelido });
    }
    if (recurso === 'contas' && m === 'POST' && id && acao === 'atualizar') {
      if (!APELIDO.test(id)) return json(res, 400, { erro: 'apelido inválido' });
      const conta = contaPorApelido(db, id);
      if (!conta) return json(res, 404, { erro: 'conta não acompanhada' });
      db.prepare('UPDATE contas SET proxima_consulta = 0 WHERE id = ?').run(conta.id);
      aoMudarContas();
      return json(res, 202, { ok: true });
    }
    return json(res, 404, { erro: 'rota não encontrada' });
  }

  return async function roteador(req, res) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { return json(res, 400, { erro: 'endereço inválido' }); }
    let rel;
    try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ''); }
    catch { return json(res, 400, { erro: 'endereço inválido' }); }
    if (rel.includes('\0') || rel.includes('\\')) return json(res, 400, { erro: 'endereço inválido' });

    try {
      if (rel.startsWith('api/')) return await api(req, res, rel.slice(4).split('/').filter(Boolean), url.searchParams);
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { erro: 'método não permitido' });
      return arquivo(req, res, rel);
    } catch (e) {
      if (!res.headersSent) json(res, 500, { erro: e.message });
    }
  };
}
