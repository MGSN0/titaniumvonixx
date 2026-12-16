const PBKDF2_ITERATIONS = 120_000;
const HASH_BITS = 256;

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function firstName(value) {
  return String(value ?? '').trim().split(/\s+/)[0] ?? '';
}

function toHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value) {
  if (typeof value !== 'string' || !/^(?:[\da-f]{2})+$/i.test(value)) {
    throw new TypeError('Salt de senha inválido.');
  }
  return Uint8Array.from(value.match(/.{2}/g), (byte) => Number.parseInt(byte, 16));
}

function requireCrypto(cryptoApi) {
  if (!cryptoApi?.subtle || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('Este navegador não oferece criptografia segura para contas locais.');
  }
  return cryptoApi;
}

export function createSalt(cryptoApi = globalThis.crypto) {
  const api = requireCrypto(cryptoApi);
  return toHex(api.getRandomValues(new Uint8Array(16)));
}

export async function hashPassword(password, salt, cryptoApi = globalThis.crypto) {
  const api = requireCrypto(cryptoApi);
  const saltBytes = fromHex(salt);
  const key = await api.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await api.subtle.deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, key, HASH_BITS);
  return toHex(new Uint8Array(bits));
}

export async function verifyPassword(password, account, cryptoApi = globalThis.crypto) {
  if (!account?.passwordSalt || !account?.passwordHash) return false;
  const expected = String(account.passwordHash).toLowerCase();
  const actual = await hashPassword(password, account.passwordSalt, cryptoApi);
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
}
