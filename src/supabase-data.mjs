const SUPABASE_URL = 'https://asvmgdcjhxhnbjixobtd.supabase.co';
// Chave publishable/anon: é pública por definição. Proteja dados e operações com RLS no SQL.
const SUPABASE_ANON_KEY = 'sb_publishable_4Ar_DijFDPezGO_pOBZglg_n6oT_m02';

if (!globalThis.supabase?.createClient) {
  throw new Error('A biblioteca Supabase não carregou. Verifique sua conexão e atualize a página.');
}

export const supabase = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export function productFromRow(row) {
  return {
    id: String(row.id),
    name: row.nome,
    brand: row.marca,
    category: row.categoria,
    price: Number(row.preco),
    description: row.descricao,
    image: row.imagem_url || '',
    stockQty: Number(row.stock_qty) || 0,
    inStock: Number(row.stock_qty) > 0,
    active: row.ativo !== false,
  };
}

export function productToRow(product) {
  return {
    id: String(product.id),
    nome: product.name,
    marca: product.brand,
    categoria: product.category,
    descricao: product.description,
    preco: Number(product.price),
    imagem_url: product.image || null,
    stock_qty: Number(product.stockQty),
    ativo: product.active !== false,
  };
}

export function profileFromRow(user, row = {}) {
  const metadata = user?.user_metadata || {};
  return {
    id: user.id,
    email: user.email || '',
    name: row.nome_completo || metadata.nome_completo || metadata.full_name || '',
    phone: row.whatsapp || metadata.whatsapp || '',
    defaultAddress: row.endereco_padrao || metadata.endereco_padrao || '',
    isAdmin: row.is_admin === true,
  };
}

export function orderFromRow(row) {
  const status = { pendente: 'Aguardando Pagamento', pago: 'Pago / Estoque Atualizado', cancelado: 'Cancelado' }[row.status] || row.status;
  const operationalStatusCode = row.status_operacional || 'pendente';
  const operationalStatus = { pendente: 'Pendente de separação', separado: 'Separado', enviado: 'Enviado', concluido: 'Concluído' }[operationalStatusCode] || 'Pendente de separação';
  return {
    id: row.id,
    createdAt: row.created_at,
    customerName: row.nome_cliente || 'Não informado',
    customerEmail: row.email_cliente || '',
    phone: row.whatsapp || '',
    channel: row.canal || 'WhatsApp',
    fulfillment: row.modalidade,
    address: row.endereco || '',
    notes: row.observacao || '',
    items: Array.isArray(row.itens) ? row.itens.map((item) => ({
      productId: String(item.product_id),
      productName: item.nome,
      unitPrice: Number(item.preco_unitario),
      quantity: Number(item.quantidade),
    })) : [],
    subtotal: Number(row.subtotal) || 0,
    distanceKm: row.distancia_km === null ? null : Number(row.distancia_km),
    shippingDescription: row.descricao_frete || '',
    total: Number(row.total) || 0,
    status,
    operationalStatusCode,
    operationalStatus,
  };
}

function throwIfError(result) {
  if (result.error) throw result.error;
  return result.data;
}

export async function fetchProducts() {
  const result = await supabase.from('produtos').select('*').order('nome', { ascending: true });
  return throwIfError(result).map(productFromRow);
}

export async function saveProduct(product) {
  const result = await supabase.from('produtos').upsert(productToRow(product), { onConflict: 'id' });
  throwIfError(result);
}

export async function addStock(productId, quantity) {
  const result = await supabase.rpc('add_product_stock', { p_product_id: String(productId), p_quantity: quantity });
  return throwIfError(result);
}

export async function deleteProduct(id) {
  const result = await supabase.from('produtos').delete().eq('id', String(id));
  throwIfError(result);
}

export async function replaceProducts(products) {
  const result = await supabase.rpc('replace_products', { p_products: products.map(productToRow) });
  throwIfError(result);
}

export async function fetchOrders() {
  const result = await supabase.from('pedidos').select('*').order('created_at', { ascending: false });
  return throwIfError(result).map(orderFromRow);
}

export async function fetchCustomerOrders(userId) {
  const result = await supabase.from('pedidos').select('*').eq('cliente_id', userId).order('created_at', { ascending: false });
  return throwIfError(result).map(orderFromRow);
}

export async function createRemoteOrder(order, channel, currentUser) {
  const result = await supabase.rpc('create_pending_order', {
    p_nome_cliente: order.customerName || currentUser?.name || 'Cliente WhatsApp',
    p_whatsapp: currentUser?.phone || '',
    p_canal: channel,
    p_modalidade: order.fulfillment,
    p_endereco: order.address || '',
    p_observacao: order.notes || '',
    p_distancia_km: order.fulfillment === 'pickup' ? null : order.shipping?.distanceKm,
    p_itens: order.items.map(({ product, quantity }) => ({ product_id: product.id, quantidade: quantity })),
  });
  return throwIfError(result);
}

export async function confirmRemoteOrder(id) {
  const result = await supabase.rpc('confirmar_pagamento_pedido', { p_pedido_id: id });
  throwIfError(result);
}

export async function cancelRemoteOrder(id) {
  const result = await supabase.rpc('cancelar_pedido', { p_pedido_id: id });
  throwIfError(result);
}

export async function updateRemoteOrderOperationalStatus(id, status) {
  const result = await supabase.rpc('atualizar_status_operacional_pedido', {
    p_pedido_id: id,
    p_status_operacional: status,
  });
  throwIfError(result);
}

export async function fetchProfile(user) {
  const result = await supabase.from('perfis_clientes').select('id,nome_completo,whatsapp,endereco_padrao,is_admin').eq('id', user.id).single();
  if (result.error && result.error.code !== 'PGRST116') throw result.error;
  return profileFromRow(user, result.data || {});
}

export async function saveProfile(profile) {
  const result = await supabase.from('perfis_clientes').update({
    nome_completo: profile.name,
    whatsapp: profile.phone,
    endereco_padrao: profile.defaultAddress,
    updated_at: new Date().toISOString(),
  }).eq('id', profile.id).select('id,nome_completo,whatsapp,endereco_padrao,is_admin').single();
  if (result.error) throw result.error;
  return profileFromRow({ id: profile.id, email: profile.email, user_metadata: {} }, result.data);
}
