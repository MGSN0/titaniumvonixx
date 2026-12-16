import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalt, firstName, hashPassword, normalizeEmail, verifyPassword } from '../src/accounts.mjs';

test('normaliza e-mail e extrai o primeiro nome', () => {
  assert.equal(normalizeEmail('  CLIENTE@Exemplo.COM  '), 'cliente@exemplo.com');
  assert.equal(firstName('  Marcelo Germano  '), 'Marcelo');
  assert.equal(firstName(''), '');
});

test('senha local é validada pelo hash PBKDF2 com salt, sem armazenar texto puro', async () => {
  const password = 'MinhaSenha123';
  const salt = createSalt();
  const passwordHash = await hashPassword(password, salt);
  const account = { passwordSalt: salt, passwordHash };
  assert.notEqual(passwordHash, password);
  assert.match(passwordHash, /^[\da-f]{64}$/);
  assert.equal(await verifyPassword(password, account), true);
  assert.equal(await verifyPassword('senha-errada', account), false);
  assert.equal(await verifyPassword(password, { passwordSalt: '', passwordHash: '' }), false);
});
