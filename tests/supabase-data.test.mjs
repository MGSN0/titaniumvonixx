import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.supabase = { createClient: () => ({}) };
const { productFromRow, productToRow, profileFromRow, orderFromRow } = await import('../src/supabase-data.mjs');

test('produto mapeia campos entre a interface e o schema remoto', () => {
  const product = { id: 'polish-1', name: 'Polidor', brand: 'Vonixx', category: 'Lavagem', price: 42.5, description: 'Acabamento', image: 'https://example.test/a.png', stockQty: 3, inStock: true, active: false };
  assert.deepEqual(productFromRow(productToRow(product)), product);
  assert.equal(productFromRow({ ...productToRow(product), stock_qty: 0 }).inStock, false);
  assert.equal(productFromRow({ id: 'legacy', stock_qty: 3 }).active, true);
});

test('perfil remoto não concede admin por metadata fornecida pelo cliente', () => {
  const profile = profileFromRow({ id: 'uuid-1', email: 'cliente@example.test', user_metadata: { nome_completo: 'Cliente', is_admin: true } }, { nome_completo: 'Cliente', is_admin: false });
  assert.equal(profile.id, 'uuid-1');
  assert.equal(profile.name, 'Cliente');
  assert.equal(profile.isAdmin, false);
});

test('somente is_admin === true no perfil Supabase concede autorização administrativa', () => {
  const user = { id: 'admin-1', email: 'admin@example.test' };
  assert.equal(profileFromRow(user, { is_admin: true }).isAdmin, true);
  for (const value of [false, 'true', 1, null, undefined]) {
    assert.equal(profileFromRow(user, { is_admin: value }).isAdmin, false);
  }
});

test('pedido converte status financeiro e status operacional separados', () => {
  const order = orderFromRow({ id: 'order-1', created_at: '2026-12-15T12:00:00Z', nome_cliente: 'Cliente', email_cliente: 'cliente@example.test', canal: 'Pix', modalidade: 'delivery', endereco: 'Rua A', observacao: 'Casa azul', itens: [{ product_id: 'p1', nome: 'Produto', preco_unitario: '10.00', quantidade: 2 }], subtotal: '20', distancia_km: 12, descricao_frete: '6.00', total: '26', status: 'pendente', status_operacional: 'enviado' });
  assert.equal(order.status, 'Aguardando Pagamento');
  assert.equal(order.operationalStatusCode, 'enviado');
  assert.equal(order.operationalStatus, 'Enviado');
  assert.equal(order.items[0].productId, 'p1');
  assert.equal(order.notes, 'Casa azul');
  assert.equal(order.total, 26);
  const legacyOrder = orderFromRow({ status: 'pago' });
  assert.equal(legacyOrder.operationalStatusCode, 'pendente');
});
