import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_PRODUCTS, buildOrderMessage, buildPixPayload, calculateShipping, calculateTotal, crc16CCITT, deductOrderStock, filterCatalog, formatBRL, getMapsUrl, getFreightSummary, isProductAvailable, normalizeProduct, placeholderFor, sha256Hex } from '../src/core.mjs';

test('helper SHA-256 respeita o vetor público de referência para abc', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('o catálogo inicial possui exatamente os seis produtos definidos', () => {
  assert.equal(INITIAL_PRODUCTS.length, 6);
  assert.deepEqual(INITIAL_PRODUCTS.map((product) => product.name), [
    'V-Floc Vonixx 500ml',
    'Blend Ceramic & Carnauba Spray Wax 500ml',
    'Sintra Fast 500ml',
    'Delet Limpador de Pneus e Borrachas 500ml',
    'Makker Restaurador de Plásticos 500ml',
    'Higicouro Limpador de Couro 500ml',
  ]);
});

test('filtro busca nomes e marcas sem diferenciar maiúsculas/minúsculas', () => {
  assert.equal(filterCatalog(INITIAL_PRODUCTS, 'all', 'vOnIxX').length, 3);
  assert.equal(filterCatalog(INITIAL_PRODUCTS, 'Limpeza Interna').length, 2);
  assert.equal(filterCatalog(INITIAL_PRODUCTS, 'Pneus e Plásticos', 'makker')[0].brand, 'Razux');
});

test('normalizador preserva valores válidos e rejeita marca ou preço inválido', () => {
  const normalized = normalizeProduct({ ...INITIAL_PRODUCTS[0], image: '' });
  assert.equal(normalized.name, INITIAL_PRODUCTS[0].name);
  assert.match(normalized.image, /^https:\/\/placehold\.co/);
  assert.throws(() => normalizeProduct({ ...INITIAL_PRODUCTS[0], brand: 'Outra' }), /Marca inválida/);
  assert.throws(() => normalizeProduct({ ...INITIAL_PRODUCTS[0], price: -1 }), /Preço inválido/);
  assert.match(placeholderFor('V-Floc Vonixx 500ml'), /V-Floc%20Vonixx/);
});

test('total e valor formatado usam centavos com precisão', () => {
  const items = [{ product: INITIAL_PRODUCTS[0], quantity: 2 }, { product: INITIAL_PRODUCTS[2], quantity: 1 }];
  assert.equal(calculateTotal(items), 99.7);
  assert.equal(formatBRL(99.7), 'R$ 99,70');
});

test('CRC16 CCITT-FALSE segue o vetor de referência e Pix inclui valor e recebedor', () => {
  assert.equal(crc16CCITT('123456789'), '29B1');
  const payload = buildPixPayload({ key: '123e4567-e89b-12d3-a456-426614174000', receiverName: 'João da Silva', city: 'Fortaleza', amount: 34.9 });
  assert.match(payload, /540534\.90/);
  assert.match(payload, /5913JOAO DA SILVA/);
  assert.match(payload, /6009FORTALEZA/);
  assert.match(payload, /6304[0-9A-F]{4}$/);
  assert.equal(payload.slice(-4), crc16CCITT(payload.slice(0, -4)));
});

test('mensagem de pedido inclui itens, recebimento, endereço e observação', () => {
  const message = buildOrderMessage({ items: [{ product: INITIAL_PRODUCTS[0], quantity: 2 }], fulfillment: 'delivery', address: 'Rua A, 10, Centro', notes: 'Tocar campainha' });
  assert.ok(message.includes(`2 × ${formatBRL(34.9)}`));
  assert.match(message, /Recebimento: Entrega/);
  assert.match(message, /Rua A, 10, Centro/);
  assert.match(message, /Tocar campainha/);
  assert.match(message, /Frete: aguardando cálculo pelo endereço\./);
  assert.ok(message.includes(`Total a pagar (Produtos + Frete): ${formatBRL(69.8)}`));
  assert.match(message, /https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Rua%20A%2C%2010%2C%20Centro/);
});

test('WhatsApp destaca subtotal, somente o valor do frete e total a pagar', () => {
  const items = [{ product: INITIAL_PRODUCTS[0], quantity: 2 }];
  const shipping = calculateShipping({ fulfillment: 'delivery', distanceKm: 13 });
  const message = buildOrderMessage({ items, fulfillment: 'delivery', shipping, total: 76.3 });
  assert.ok(message.includes(`Subtotal dos produtos: ${formatBRL(69.8)}`));
  assert.ok(message.includes(`Frete: ${formatBRL(6.5)}`));
  assert.doesNotMatch(message, /\b13 km\b|\/km/);
  assert.ok(message.includes(`Total a pagar (Produtos + Frete): ${formatBRL(76.3)}`));
});

test('links de Maps usam coordenadas GPS quando existem e busca da loja na retirada', () => {
  assert.equal(getMapsUrl({ fulfillment: 'delivery', address: 'Rua A', location: { latitude: -3.812345, longitude: -38.512345 } }), 'https://www.google.com/maps?q=-3.812345,-38.512345');
  assert.equal(getMapsUrl({ fulfillment: 'pickup' }), 'https://www.google.com/maps/search/?api=1&query=Av.+Bernardo+Manuel+10371+loja+B');
  const message = buildOrderMessage({ items: [{ product: INITIAL_PRODUCTS[0], quantity: 1 }], fulfillment: 'pickup' });
  assert.match(message, /Recebimento: Retirada na Loja/);
  assert.match(message, /Frete grátis: R\$ 0,00/);
  assert.match(message, /Horário: Seg à sexta: 8h às 18h \| Sábado: 8h às 15h/);
  assert.match(message, /https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Av\.\+Bernardo\+Manuel\+10371\+loja\+B/);
});


test('quantidade padrão e normalização preservam JSON legado e sinalizam saldo zero', () => {
  assert.ok(INITIAL_PRODUCTS.every((product) => product.inStock === true && product.stockQty === 10));
  const legacy = normalizeProduct({ name: 'Produto legado', brand: 'Vonixx', category: 'Lavagem', price: 10, description: 'Descrição' });
  assert.equal(legacy.inStock, true);
  assert.equal(legacy.stockQty, 10);
  assert.equal(legacy.active, true);
  assert.equal(normalizeProduct({ ...legacy, active: false }).active, false);
  assert.equal(normalizeProduct({ ...legacy, inStock: false }).inStock, true);
  assert.equal(normalizeProduct({ ...legacy, stockQty: 0 }).inStock, false);
  assert.throws(() => normalizeProduct({ ...legacy, stockQty: -1 }), /Quantidade em estoque inválida/);
  assert.throws(() => normalizeProduct({ ...legacy, stockQty: 1.5 }), /Quantidade em estoque inválida/);
});


test('normalização deriva disponibilidade diretamente do saldo numérico', () => {
  const legacy = normalizeProduct({ id: 'stock-sync', name: 'Produto', brand: 'Vonixx', category: 'Lavagem', price: 10, description: 'Teste', inStock: false, stockQty: 4 });
  const empty = normalizeProduct({ id: 'stock-empty', name: 'Produto', brand: 'Vonixx', category: 'Lavagem', price: 10, description: 'Teste', inStock: true, stockQty: 0 });
  assert.equal(legacy.inStock, true);
  assert.equal(empty.inStock, false);
});
test('disponibilidade depende do sinalizador e de saldo positivo', () => {
  assert.equal(isProductAvailable(INITIAL_PRODUCTS[0]), true);
  assert.equal(isProductAvailable({ ...INITIAL_PRODUCTS[0], active: false }), false);
  assert.equal(isProductAvailable({ ...INITIAL_PRODUCTS[0], stockQty: 0 }), false);
  assert.equal(isProductAvailable({ ...INITIAL_PRODUCTS[0], inStock: false }), false);
});

test('baixa de pedido atualiza sinalizador e nunca deixa estoque negativo', () => {
  const products = [
    { ...INITIAL_PRODUCTS[0], stockQty: 2, inStock: true },
    { ...INITIAL_PRODUCTS[1], stockQty: 5, inStock: false },
  ];
  const updated = deductOrderStock(products, [
    { productId: products[0].id, quantity: 3 },
    { productId: products[1].id, quantity: 2 },
    { productId: 'nao-existe', quantity: 100 },
  ]);
  assert.equal(updated[0].stockQty, 0);
  assert.equal(updated[0].inStock, false);
  assert.equal(updated[1].stockQty, 3);
  assert.equal(updated[1].inStock, true);
  assert.equal(products[0].stockQty, 2);
});

test('frete usa km inteiros por piso, tarifa por faixa e retirada grátis', () => {
  assert.deepEqual(calculateShipping({ fulfillment: 'delivery' }), {
    amount: 0, description: 'Informe a distância rodoviária em km para calcular o frete.', pending: true,
  });
  const nearby = calculateShipping({ fulfillment: 'delivery', distanceKm: '14.9' });
  assert.equal(nearby.distanceKm, 14);
  assert.equal(nearby.amount, 7);
  assert.match(nearby.description, /14 km inteiros/);
  assert.match(nearby.description, /R\$ 0,50\/km/);
  const threshold = calculateShipping({ fulfillment: 'delivery', distanceKm: '20.9' });
  assert.equal(threshold.distanceKm, 20);
  assert.equal(threshold.amount, 10);
  const far = calculateShipping({ fulfillment: 'delivery', distanceKm: '22.7' });
  assert.equal(far.distanceKm, 22);
  assert.equal(far.amount, 22);
  assert.match(far.description, /somente ida/);
  assert.deepEqual(getFreightSummary({ fulfillment: 'delivery', shipping: nearby }), { label: 'Frete', amount: 7, text: 'Frete: R$ 7,00' });
  assert.equal(getFreightSummary({ fulfillment: 'delivery', shipping: far }).text, 'Frete: R$ 22,00');
  assert.equal(getFreightSummary({ fulfillment: 'pickup', shipping: calculateShipping({ fulfillment: 'pickup' }) }).text, 'Frete grátis: R$ 0,00');
  assert.equal(calculateShipping({ fulfillment: 'delivery', distanceKm: '-1' }).invalidDistance, true);
  assert.equal(calculateShipping({ fulfillment: 'pickup', distanceKm: '25' }).amount, 0);
});


test('total do Pix inclui a taxa de entrega selecionada', () => {
  const items = [{ product: INITIAL_PRODUCTS[0], quantity: 1 }];
  const shipping = calculateShipping({ fulfillment: 'delivery', distanceKm: '1.9' });
  const payload = buildPixPayload({ key: '123e4567-e89b-12d3-a456-426614174000', receiverName: 'TITANIUM VONIXX', city: 'FORTALEZA', amount: calculateTotal(items) + shipping.amount });
  assert.match(payload, /540535\.40/);
});
