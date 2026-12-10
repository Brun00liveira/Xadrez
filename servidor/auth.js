// Autenticação: senha (scrypt), token de acesso e limite de tentativas.
// Só usa node:crypto (sem dependências externas).
//
// - Senha: scrypt com sal aleatório por usuário; comparação em tempo constante.
// - Token: 32 bytes aleatórios ("xa_" + base64url). O banco guarda só o SHA-256,
//   então um vazamento do banco não entrega tokens válidos.

import crypto from 'node:crypto';

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const TAM_HASH = 32;

export const TOKEN_DIAS = 30;
export const TOKEN_RE = /^xa_[A-Za-z0-9_-]{43}$/;
export const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,185}\.[a-z]{2,24}$/i;
export const SENHA_MIN = 8;
export const SENHA_MAX = 200;

const scrypt = (senha, sal, opts) => new Promise((resolve, reject) =>
  crypto.scrypt(senha, sal, TAM_HASH, opts, (err, chave) => (err ? reject(err) : resolve(chave))));

// Mesma senha digitada de jeitos diferentes (acentos compostos) vira a mesma sequência.
const normalizar = senha => String(senha).normalize('NFKC');

export async function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  const chave = await scrypt(normalizar(senha), sal, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, sal.toString('base64'), chave.toString('base64')].join('$');
}

export async function conferirSenha(senha, armazenado) {
  const partes = String(armazenado || '').split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, N, r, p, salB64, chaveB64] = partes;
  const esperado = Buffer.from(chaveB64, 'base64');
  if (esperado.length !== TAM_HASH) return false;
  const chave = await scrypt(normalizar(senha), Buffer.from(salB64, 'base64'),
    { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return crypto.timingSafeEqual(chave, esperado);
}

// Para e-mail que não existe: faz a mesma conta (tempo parecido) e sempre falha.
let hashFalso = null;
export async function conferirSenhaFalsa(senha) {
  hashFalso ??= await hashSenha(crypto.randomBytes(16).toString('hex'));
  await conferirSenha(senha, hashFalso);
  return false;
}

export function novoToken() {
  const token = 'xa_' + crypto.randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}
export const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

// Lê "Authorization: Bearer xa_..." e devolve o token só se o formato estiver certo.
export function tokenDoPedido(req) {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = h.match(/^Bearer (\S+)$/);
  return m && TOKEN_RE.test(m[1]) ? m[1] : null;
}

/* ------------------------------------------------------------------ */
/* Validação de entrada                                                */
/* ------------------------------------------------------------------ */
export function validarCadastro({ email, senha, nome }) {
  if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email.trim())) return 'E-mail inválido.';
  const s = validarSenha(senha);
  if (s) return s;
  if (nome != null && (typeof nome !== 'string' || nome.trim().length > 60)) return 'Nome muito longo (máximo 60 letras).';
  return null;
}

export function validarSenha(senha) {
  if (typeof senha !== 'string') return 'Senha inválida.';
  const n = [...normalizar(senha)].length;
  if (n < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if (n > SENHA_MAX) return `A senha pode ter no máximo ${SENHA_MAX} caracteres.`;
  return null;
}

export const normalizarEmail = email => String(email).trim().toLowerCase();

// Nome sem caracteres de controle e sem espaços repetidos.
export const limparNome = nome => (nome == null ? null
  : String(nome).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || null);

/* ------------------------------------------------------------------ */
/* Limite de tentativas (janela deslizante, em memória)                */
/* ------------------------------------------------------------------ */
export class Limitador {
  constructor({ max, janelaMs, agora = () => Date.now(), maxChaves = 50000 }) {
    Object.assign(this, { max, janelaMs, agora, maxChaves });
    this.mapa = new Map();
  }

  recentes(chave) {
    const limite = this.agora() - this.janelaMs;
    const lista = (this.mapa.get(chave) || []).filter(t => t > limite);
    if (lista.length) this.mapa.set(chave, lista); else this.mapa.delete(chave);
    return lista;
  }

  // Segundos até liberar (0 = liberado).
  bloqueado(chave) {
    const lista = this.recentes(chave);
    if (lista.length < this.max) return 0;
    return Math.max(1, Math.ceil((lista[lista.length - this.max] + this.janelaMs - this.agora()) / 1000));
  }

  registrar(chave) {
    const lista = this.recentes(chave);
    lista.push(this.agora());
    this.mapa.set(chave, lista);
    if (this.mapa.size > this.maxChaves) this.mapa.delete(this.mapa.keys().next().value);   // não cresce sem fim
  }

  limpar(chave) { this.mapa.delete(chave); }
}
