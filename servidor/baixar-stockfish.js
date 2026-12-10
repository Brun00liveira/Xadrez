// Baixa o Stockfish nativo (oficial, GitHub) para engine/nativo/.
// O nativo é várias vezes mais rápido que a versão WASM e usa a rede neural completa.
//
//   node servidor/baixar-stockfish.js            última versão
//   node servidor/baixar-stockfish.js sf_19      versão específica
//
// O binário não vai para o git (é grande e tem licença GPL própria): cada máquina baixa o seu.

import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEST = path.join(ROOT, 'engine', 'nativo');
const UA = { 'User-Agent': 'xadrez-analisador/1.0' };

const OS = { win32: 'windows', linux: 'ubuntu', darwin: 'macos' }[process.platform];
const ARCH = { x64: 'x86-64', arm64: 'arm64' }[process.arch];
if (!OS || !ARCH) throw new Error(`Sistema não suportado: ${process.platform}/${process.arch}`);

const tag = process.argv[2];
const api = `https://api.github.com/repos/official-stockfish/Stockfish/releases/${tag ? 'tags/' + tag : 'latest'}`;
const rel = await (await fetch(api, { headers: UA })).json();
if (!rel.assets) throw new Error('Não encontrei a versão: ' + (rel.message || api));

const mine = rel.assets.filter(a => a.name.includes(OS) && a.name.includes(ARCH));
const pick = ['universal', 'avx2', ''].map(k => mine.find(a => a.name.includes(k))).find(Boolean);
if (!pick) throw new Error(`Nenhum arquivo para ${OS}/${ARCH} em ${rel.tag_name}.`);

console.log(`Baixando ${pick.name} (${(pick.size / 1e6).toFixed(0)} MB) de ${rel.name}...`);
const res = await fetch(pick.browser_download_url, { headers: UA });
if (!res.ok) throw new Error(`HTTP ${res.status} ao baixar ${pick.name}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stockfish-'));
const archive = path.join(tmp, pick.name);
fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()));

// .zip no Windows (o tar.exe do próprio Windows abre zip; o do Git Bash não), .tar no Linux/macOS
if (process.platform === 'win32') {
  execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', tmp]);
} else if (pick.name.endsWith('.zip')) execFileSync('unzip', ['-q', archive, '-d', tmp]);
else execFileSync('tar', ['-xf', archive, '-C', tmp]);

const exeName = process.platform === 'win32' ? 'stockfish.exe' : 'stockfish';
const found = (function find(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) { const r = find(full); if (r) return r; }
    else if (/^stockfish/i.test(f.name) && (process.platform === 'win32' ? f.name.endsWith('.exe') : !path.extname(f.name))) return full;
  }
  return null;
})(tmp);
if (!found) throw new Error('Não achei o executável dentro de ' + pick.name);

fs.mkdirSync(DEST, { recursive: true });
fs.copyFileSync(found, path.join(DEST, exeName));
if (process.platform !== 'win32') fs.chmodSync(path.join(DEST, exeName), 0o755);
const license = (function find(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) { const r = find(full); if (r) return r; }
    else if (/^(copying|license)/i.test(f.name)) return full;
  }
  return null;
})(tmp);
if (license) fs.copyFileSync(license, path.join(DEST, 'LICENSE.txt'));
fs.writeFileSync(path.join(DEST, 'versao.txt'), `${rel.tag_name} ${pick.name}\n`);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Pronto: engine/nativo/${exeName} (${rel.tag_name}).`);
