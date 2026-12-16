import { calculateDistanceFreight } from './delivery.mjs';

export const BRANDS = ['Vonixx', 'Vintex', 'Razux', 'Zacs'];
export const CATEGORIES = ['Lavagem', 'Ceras e Proteção', 'Limpeza Interna', 'Pneus e Plásticos'];
export const FILTERS = [
  { label: 'Todos', value: 'all' },
  ...BRANDS.map((brand) => ({ label: brand, value: brand })),
  ...CATEGORIES.map((category) => ({ label: category, value: category })),
];

export function placeholderFor(name = 'Produto') {
  return `https://placehold.co/600x600/0284c7/ffffff?text=${encodeURIComponent(name)}`;
}

export const INITIAL_PRODUCTS = [
  { id: 'v-floc-vonixx-500ml', name: 'V-Floc Vonixx 500ml', brand: 'Vonixx', category: 'Lavagem', price: 34.90, description: 'Lava-autos super concentrado de pH neutro com alto poder de lubrificação e brilho.', inStock: true, stockQty: 10 },
  { id: 'blend-ceramic-carnauba-500ml', name: 'Blend Ceramic & Carnauba Spray Wax 500ml', brand: 'Vonixx', category: 'Ceras e Proteção', price: 59.90, description: 'Cera híbrida de SiO2 e carnaúba tipo 1 que promove hidrorrepelência e brilho quente.', inStock: true, stockQty: 10 },
  { id: 'sintra-fast-500ml', name: 'Sintra Fast 500ml', brand: 'Vonixx', category: 'Limpeza Interna', price: 29.90, description: 'Limpador bactericida flotador universal de pH balanceado para painéis, bancos e carpetes.', inStock: true, stockQty: 10 },
  { id: 'delet-limpador-pneus-borrachas-500ml', name: 'Delet Limpador de Pneus e Borrachas 500ml', brand: 'Vintex', category: 'Pneus e Plásticos', price: 39.90, description: 'Limpador de alta performance desenvolvido para remoção de sujeira severa em pneus e borrachas.', inStock: true, stockQty: 10 },
  { id: 'makker-restaurador-plasticos-500ml', name: 'Makker Restaurador de Plásticos 500ml', brand: 'Razux', category: 'Pneus e Plásticos', price: 44.90, description: 'Renovador e condicionador de plásticos externos que devolve o aspecto original sem engordurar.', inStock: true, stockQty: 10 },
  { id: 'higicouro-limpador-couro-500ml', name: 'Higicouro Limpador de Couro 500ml', brand: 'Zacs', category: 'Limpeza Interna', price: 36.90, description: 'Limpador de couro desenvolvido para remover impurezas e renovar sem ressecar o material.', inStock: true, stockQty: 10 },
].map((product) => ({ ...product, image: placeholderFor(product.name) }));

export function formatBRL(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
}

export async function sha256Hex(value) {
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto API indisponível.');
  const bytes = new TextEncoder().encode(String(value));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function filterCatalog(products, filter = 'all', query = '') {
  const needle = String(query).trim().toLocaleLowerCase('pt-BR');
  return products.filter((product) => {
    const matchesFilter = filter === 'all' || product.brand === filter || product.category === filter;
    const haystack = `${product.name} ${product.brand} ${product.category} ${product.description}`.toLocaleLowerCase('pt-BR');
    return matchesFilter && (!needle || haystack.includes(needle));
  });
}

export function normalizeProduct(input, index = 0) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Cada produto precisa ser um objeto.');
  const name = String(input.name ?? '').trim().slice(0, 100);
  const brand = String(input.brand ?? 'Vonixx').trim();
  const category = String(input.category ?? 'Lavagem').trim();
  const price = Number(input.price);
  const description = String(input.description ?? '').trim().slice(0, 240);
  if (!name) throw new TypeError('Produto sem nome.');
  if (!BRANDS.includes(brand)) throw new TypeError(`Marca inválida no produto “${name}”.`);
  if (!CATEGORIES.includes(category)) throw new TypeError(`Categoria inválida no produto “${name}”.`);
  if (!Number.isFinite(price) || price <= 0) throw new TypeError(`Preço inválido no produto “${name}”.`);
  if (!description) throw new TypeError(`Produto “${name}” sem descrição.`);
  const rawImage = String(input.image ?? '').trim();
  let image = placeholderFor(name);
  if (rawImage) {
    try {
      const parsed = new URL(rawImage);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') image = parsed.href;
    } catch { /* URL vazia ou inválida usa o placeholder automático. */ }
  }
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `produto-${index + 1}`;
  const id = String(input.id ?? '').trim().slice(0, 120) || `${slug}-${index + 1}`;
  const rawStockQty = input.stockQty === undefined || input.stockQty === null ? 10 : Number(input.stockQty);
  if (!Number.isSafeInteger(rawStockQty) || rawStockQty < 0) throw new TypeError(`Quantidade em estoque inválida no produto “${name}”.`);
  const inStock = rawStockQty > 0;
  return { id, name, brand, category, price: Math.round(price * 100) / 100, description, image, inStock, stockQty: rawStockQty };
}

export function isProductAvailable(product) {
  return product?.inStock === true && Number.isSafeInteger(Number(product.stockQty)) && Number(product.stockQty) > 0;
}

export function deductOrderStock(products, orderItems = []) {
  const deductions = new Map();
  for (const item of orderItems) {
    const id = String(item.productId ?? item.product?.id ?? '');
    const quantity = Number(item.quantity);
    if (id && Number.isSafeInteger(quantity) && quantity > 0) deductions.set(id, (deductions.get(id) || 0) + quantity);
  }
  return products.map((product) => {
    const deduction = deductions.get(product.id) || 0;
    if (!deduction) return product;
    const stockQty = Math.max(0, Number(product.stockQty ?? 10) - deduction);
    return { ...product, stockQty, inStock: stockQty > 0 };
  });
}

export function calculateTotal(items) {
  return Math.round(items.reduce((sum, item) => sum + Number(item.product.price) * Number(item.quantity), 0) * 100) / 100;
}

export function calculateShipping({ fulfillment = 'delivery', distanceKm = '' } = {}) {
  if (fulfillment === 'pickup') return { amount: 0, description: 'Grátis (R$ 0,00)', pending: false };
  if (distanceKm === '' || distanceKm === null || distanceKm === undefined) {
    return { amount: 0, description: 'Informe a distância rodoviária em km para calcular o frete.', pending: true };
  }
  const distance = Number(distanceKm);
  if (!Number.isFinite(distance) || distance < 0) {
    return { amount: 0, description: 'Informe uma distância válida em quilômetros.', pending: false, invalidDistance: true };
  }
  return { ...calculateDistanceFreight(distance), pending: false };
}

export function getFreightSummary({ fulfillment = 'delivery', shipping = null, distanceKm = '' } = {}) {
  const freight = shipping || calculateShipping({ fulfillment, distanceKm });
  if (fulfillment === 'pickup') return { label: 'Frete (Retirada grátis)', amount: Number(freight.amount) || 0, text: `Frete (Retirada grátis): ${formatBRL(Number(freight.amount) || 0)}` };
  if (freight.pending || freight.invalidDistance) return { label: 'Frete', amount: Number(freight.amount) || 0, text: `Frete: ${freight.description}` };
  const rawKm = Number(freight.distanceKm ?? distanceKm);
  if (!Number.isFinite(rawKm)) return { label: 'Frete', amount: Number(freight.amount) || 0, text: `Frete: ${freight.description}` };
  const km = Math.floor(rawKm);
  const rateValue = Number(freight.rate);
  const rate = Number.isFinite(rateValue) ? rateValue : km <= 20 ? 0.5 : 1;
  const amount = Number(freight.amount) || 0;
  const label = `Frete (${km} km — ${formatBRL(rate)}/km)`;
  return { label, amount, text: `${label}: ${formatBRL(amount)}` };
}

export function getMapsUrl({ fulfillment, address = '', location = null }) {
  if (fulfillment === 'pickup') {
    const query = new URLSearchParams({ query: 'Av. Bernardo Manuel 10371 loja B' });
    return `https://www.google.com/maps/search/?api=1&${query.toString()}`;
  }
  if (location && Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude))) {
    return `https://www.google.com/maps?q=${Number(location.latitude)},${Number(location.longitude)}`;
  }
  const query = String(address ?? '').trim();
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '';
}

export function buildOrderMessage({ items, fulfillment, address = '', notes = '', customerName = '', location = null, shipping = null, total = null }) {
  const lines = items.map(({ product, quantity }) => `• ${product.name} — ${quantity} × ${formatBRL(product.price)} = ${formatBRL(product.price * quantity)}`);
  const method = fulfillment === 'pickup' ? 'Retirada na Loja' : 'Entrega';
  const freight = shipping || calculateShipping({ fulfillment, option: fulfillment === 'pickup' ? '' : 'over20' });
  const productsTotal = calculateTotal(items);
  const orderTotal = total !== null && total !== undefined && Number.isFinite(Number(total)) ? Number(total) : Math.round((productsTotal + freight.amount) * 100) / 100;
  const parts = [
    'Olá! Gostaria de fazer este pedido na TitaniumVonixx:',
    ...lines,
    `Subtotal dos produtos: ${formatBRL(productsTotal)}`,
    getFreightSummary({ fulfillment, shipping: freight, distanceKm: freight.distanceKm }).text,
    `Total a pagar (Produtos + Frete): ${formatBRL(orderTotal)}`,
    `Recebimento: ${method}`,
  ];
  if (fulfillment === 'pickup') {
    parts.push('Endereço da loja: Av. Bernardo Manuel 10371 loja B');
    parts.push('Horário: Seg à sexta: 8h às 18h | Sábado: 8h às 15h');
    parts.push(`Ver loja no Google Maps: ${getMapsUrl({ fulfillment })}`);
  }
  if (fulfillment === 'delivery' && address.trim()) {
    parts.push(`Endereço de entrega: ${address.trim()}`);
    const mapsUrl = getMapsUrl({ fulfillment, address, location });
    if (mapsUrl) parts.push(`Google Maps: ${mapsUrl}`);
  }
  if (fulfillment === 'delivery' && notes.trim()) parts.push(`Observação para a entrega: ${notes.trim()}`);
  if (customerName.trim()) parts.push(`Nome: ${customerName.trim()}`);
  return parts.join('\n');
}

export function cleanPixText(value, maxLength) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 /-]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export function emvField(id, value) {
  const text = String(value);
  const length = new TextEncoder().encode(text).length;
  if (length > 99) throw new RangeError(`Campo EMV ${id} excede 99 bytes.`);
  return `${String(id).padStart(2, '0')}${String(length).padStart(2, '0')}${text}`;
}

export function crc16CCITT(text) {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildPixPayload({ key, receiverName, city, amount }) {
  const pixKey = String(key ?? '').trim();
  const name = cleanPixText(receiverName, 25);
  const receiverCity = cleanPixText(city, 15);
  const total = Number(amount);
  if (!pixKey) throw new TypeError('Configure a chave Pix aleatória no painel Admin.');
  if (!name) throw new TypeError('Configure o nome do recebedor no painel Admin.');
  if (!receiverCity) throw new TypeError('Configure a cidade do recebedor no painel Admin.');
  if (!Number.isFinite(total) || total <= 0) throw new TypeError('O valor do pedido precisa ser maior que zero.');
  const amountString = (Math.round(total * 100) / 100).toFixed(2);
  const merchantAccount = emvField('00', 'BR.GOV.BCB.PIX') + emvField('01', pixKey);
  const additionalData = emvField('05', '***');
  const payloadWithoutCrc = [
    emvField('00', '01'),
    emvField('01', '11'),
    emvField('26', merchantAccount),
    emvField('52', '0000'),
    emvField('53', '986'),
    emvField('54', amountString),
    emvField('58', 'BR'),
    emvField('59', name),
    emvField('60', receiverCity),
    emvField('62', additionalData),
    '6304',
  ].join('');
  return `${payloadWithoutCrc}${crc16CCITT(payloadWithoutCrc)}`;
}
