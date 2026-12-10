// Stockfish como processo filho, falando UCI por stdin/stdout.
// Usa o nativo (engine/nativo/, baixado por servidor/baixar-stockfish.js) e, se não existir,
// a versão WASM Lite rodando no próprio Node (mais lenta, mas funciona sem baixar nada).

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { createEngine } from '../core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NATIVO = path.join(ROOT, 'engine', 'nativo', process.platform === 'win32' ? 'stockfish.exe' : 'stockfish');
const WASM = path.join(ROOT, 'engine', 'stockfish-19-lite-single.js');

export function descobrirMotor() {
  if (fs.existsSync(NATIVO)) {
    let versao = 'Stockfish';
    try { versao = 'Stockfish ' + fs.readFileSync(path.join(path.dirname(NATIVO), 'versao.txt'), 'utf8').match(/sf_(\S+)/)[1]; }
    catch { /* sem versao.txt */ }
    return { nome: `${versao} (nativo)`, comando: NATIVO, args: [] };
  }
  return { nome: 'Stockfish 19 Lite (WASM)', comando: process.execPath, args: [WASM] };
}

function transporteFilho(comando, args) {
  const child = spawn(comando, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let onLine = () => {}, onError = () => {};
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  });
  child.stdin.on('error', () => { /* o motor fechou: o 'exit' avisa */ });
  child.on('error', e => onError(e));
  child.on('exit', code => onError(new Error('o motor fechou' + (code ? ' com código ' + code : ''))));
  return {
    post: cmd => { if (child.stdin.writable) child.stdin.write(cmd + '\n'); },
    onLine: cb => { onLine = cb; },
    onError: cb => { onError = cb; },
    close: () => {
      try { child.stdin.write('quit\n'); } catch { /* já fechou */ }
      setTimeout(() => child.kill(), 500).unref();
    },
    child,
  };
}

// Um motor pronto para analyzeGame({ engine }).
export function abrirMotor(info, { threads = 1, hash = 64 } = {}) {
  const t = transporteFilho(info.comando, info.args);
  const eng = createEngine(t, { threads, hash, lines: 3 });
  eng.fechar = () => t.close();
  eng.processo = t.child;
  return eng;
}
