import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldRedirectAdminAfterAuth } from '../src/admin-navigation.mjs';

test('perfil admin redireciona após login explícito', () => {
  assert.equal(shouldRedirectAdminAfterAuth({ isAdmin: true, loginIntent: true, visitingStore: false }), true);
});

test('restauração de sessão não redireciona automaticamente', () => {
  assert.equal(shouldRedirectAdminAfterAuth({ isAdmin: true, loginIntent: false, visitingStore: false }), false);
});

test('preferência de visitar a loja impede o redirecionamento', () => {
  assert.equal(shouldRedirectAdminAfterAuth({ isAdmin: true, loginIntent: true, visitingStore: true }), false);
});

test('usuário sem isAdmin verdadeiro nunca recebe redirecionamento administrativo', () => {
  assert.equal(shouldRedirectAdminAfterAuth({ isAdmin: false, loginIntent: true, visitingStore: false }), false);
  assert.equal(shouldRedirectAdminAfterAuth({ isAdmin: undefined, loginIntent: true, visitingStore: false }), false);
});
