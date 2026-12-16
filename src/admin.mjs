import { BRANDS, CATEGORIES, INITIAL_PRODUCTS, formatBRL, normalizeProduct } from './core.mjs';
import { ADMIN_STORE_VISIT_KEY, ADMIN_LOGIN_INTENT_KEY } from './admin-navigation.mjs';
import { supabase, fetchProfile, fetchProducts, saveProduct as saveRemoteProduct, addStock, deleteProduct, fetchOrders, confirmRemoteOrder, cancelRemoteOrder, updateRemoteOrderOperationalStatus, replaceProducts } from './supabase-data.mjs';

const $ = (id) => document.getElementById(id);
const access = $('admin-access');
const accessMessage = $('admin-access-message');
const loginForm = $('admin-login-form');
const retryButton = $('admin-retry');
const dashboard = $('admin-dashboard');
const signoutButton = $('admin-signout');
const notice = $('admin-notice');
const productForm = $('product-form');
const productList = $('admin-product-list');
const orderList = $('admin-order-list');
const orderFilter = $('order-status-filter');
const adminTabs = [...document.querySelectorAll('[data-admin-tab]')];
const adminViews = [...document.querySelectorAll('[data-admin-view]')];
const storePixForm = $('store-pix-form');
const PIX_STORAGE_KEY = 'titaniumvonixx.pix.v1';
const operationalSteps = [['pendente', 'Pendente de separação'], ['separado', 'Separado'], ['enviado', 'Enviado'], ['concluido', 'Concluído']];
let products = [];
let orders = [];
let adminUser = null;
let productChannel = null;
let orderChannel = null;
let noticeTimer = null;

document.querySelectorAll('[data-admin-store-link]').forEach((link) => {
  link.addEventListener('click', () => {
    try {
      sessionStorage.setItem(ADMIN_STORE_VISIT_KEY, '1');
      sessionStorage.removeItem(ADMIN_LOGIN_INTENT_KEY);
    } catch { /* A navegação para a loja não deve ser bloqueada por restrições do navegador. */ }
  });
});

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function announce(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle('is-error', isError);
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 6500);
}
function setAccessMessage(message, isError = false) {
  accessMessage.textContent = message;
  accessMessage.classList.toggle('is-error', isError);
}
function showLogin(message = 'Entre com sua conta da loja. O painel será liberado somente após a validação do perfil administrativo.') {
  dashboard.hidden = true;
  access.hidden = false;
  loginForm.hidden = false;
  retryButton.hidden = true;
  signoutButton.hidden = true;
  setAccessMessage(message);
}
function showDenied() {
  dashboard.hidden = true;
  access.hidden = false;
  loginForm.hidden = true;
  retryButton.hidden = true;
  signoutButton.hidden = false;
  setAccessMessage('Esta conta não possui autorização administrativa no perfil da loja. Nenhuma função de administração foi carregada.', true);
}
function showValidationError(error) {
  dashboard.hidden = true;
  access.hidden = false;
  loginForm.hidden = true;
  retryButton.hidden = false;
  signoutButton.hidden = false;
  setAccessMessage(`Não foi possível validar o perfil no Supabase. O painel continua bloqueado. ${error?.message || 'Verifique a conexão e tente novamente.'}`, true);
}

function initializeSelects() {
  $('product-brand').innerHTML = BRANDS.map((brand) => `<option value="${escapeHtml(brand)}">${escapeHtml(brand)}</option>`).join('');
  $('product-category').innerHTML = CATEGORIES.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
}
function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Data indisponível' : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function statusClass(status) {
  if (status === 'Pago / Estoque Atualizado') return 'is-paid';
  if (status === 'Cancelado') return 'is-cancelled';
  return '';
}
function updateStats() {
  $('stat-products').textContent = String(products.length);
  $('stat-out-of-stock').textContent = String(products.filter((product) => Number(product.stockQty) <= 0).length);
  $('stat-pending-orders').textContent = String(orders.filter((order) => order.status === 'Aguardando Pagamento').length);
  $('stat-processing-orders').textContent = String(orders.filter((order) => order.status === 'Pago / Estoque Atualizado' && order.operationalStatusCode !== 'concluido').length);
}
function renderProducts() {
  if (!products.length) {
    productList.innerHTML = '<p class="admin-empty">Nenhum produto cadastrado.</p>';
    updateStats();
    return;
  }
  productList.innerHTML = products.map((product) => {
    const quantity = Number(product.stockQty) || 0;
    const stocked = product.inStock === true && quantity > 0;
    const active = product.active !== false;
    const stockText = stocked ? `Estoque: ${quantity} un.` : `Esgotado (${quantity} un.)`;
    return `<article class="admin-product-row">
      <img src="${escapeHtml(product.image)}" alt="" loading="lazy">
      <div class="admin-product-meta"><strong title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</strong><small>${escapeHtml(product.brand)} · ${formatBRL(product.price)}</small><span class="admin-stock-badge ${stocked ? '' : 'is-empty'}">${stockText}</span><span class="admin-catalog-badge ${active ? '' : 'is-hidden'}">${active ? 'Ativo no catálogo' : 'Oculto no catálogo'}</span></div>
      <div class="admin-row-actions"><button type="button" data-product-action="edit" data-product-id="${escapeHtml(product.id)}">Editar</button><button type="button" data-product-action="toggle-active" data-product-id="${escapeHtml(product.id)}">${active ? 'Desativar' : 'Ativar'}</button><button type="button" data-product-action="delete" data-product-id="${escapeHtml(product.id)}">Excluir</button></div>
    </article>`;
  }).join('');
  updateStats();
}
function renderOrders() {
  const selectedStatus = orderFilter.value;
  const filtered = orders.filter((order) => {
    if (selectedStatus === 'todos') return true;
    if (selectedStatus.startsWith('operacional:')) return order.status === 'Pago / Estoque Atualizado' && order.operationalStatusCode === selectedStatus.slice('operacional:'.length);
    return order.status === selectedStatus;
  });
  if (!filtered.length) {
    orderList.innerHTML = `<p class="admin-empty">${orders.length ? 'Nenhum pedido com este status.' : 'Nenhum pedido recebido.'}</p>`;
    updateStats();
    return;
  }
  orderList.innerHTML = filtered.map((order) => {
    const method = order.fulfillment === 'pickup' ? 'Retirada na Loja' : 'Entrega';
    const items = order.items.map((item) => `<li>${Number(item.quantity)} × ${escapeHtml(item.productName)} — ${formatBRL(Number(item.unitPrice) * Number(item.quantity))}</li>`).join('');
    const customerDetail = [order.phone, order.customerEmail].filter(Boolean).map(escapeHtml).join(' · ');
    const fulfillmentDetail = order.fulfillment === 'pickup' ? 'Av. Bernardo Manuel 10371 loja B' : order.address || 'Endereço não informado';
    const actions = order.status === 'Aguardando Pagamento'
      ? `<div class="admin-order-actions"><button class="admin-button admin-button-primary" type="button" data-order-action="confirm" data-order-id="${escapeHtml(order.id)}">Confirmar pagamento</button><button class="admin-button admin-button-muted" type="button" data-order-action="cancel" data-order-id="${escapeHtml(order.id)}">Cancelar pedido</button></div>`
      : '';
    const workflowControl = order.status === 'Pago / Estoque Atualizado'
      ? `<div class="admin-order-workflow"><label>Etapa operacional<select data-order-workflow-select>${operationalSteps.map(([value, label]) => `<option value="${value}" ${order.operationalStatusCode === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label><button class="admin-button admin-button-primary" type="button" data-order-action="workflow" data-order-id="${escapeHtml(order.id)}">Atualizar etapa</button></div>`
      : '';
    return `<article class="admin-order-card">
      <div class="admin-order-card-head"><div><span class="admin-order-date">${formatDate(order.createdAt)}</span><div><span class="admin-order-status ${statusClass(order.status)}">${escapeHtml(order.status)}</span>${order.status === 'Pago / Estoque Atualizado' ? `<span class="admin-order-status is-progress">${escapeHtml(order.operationalStatus)}</span>` : ''}</div></div><strong>${formatBRL(order.total)}</strong></div>
      <div class="admin-order-meta"><span><strong>Cliente:</strong> ${escapeHtml(order.customerName)}</span><span><strong>Recebimento:</strong> ${method}</span><span><strong>Canal:</strong> ${escapeHtml(order.channel)}</span></div>
      ${customerDetail ? `<p class="admin-order-meta"><span>${customerDetail}</span></p>` : ''}
      <p class="admin-order-meta"><span><strong>${method === 'Entrega' ? 'Endereço:' : 'Loja:'}</strong> ${escapeHtml(fulfillmentDetail)}</span></p>
      ${order.notes ? `<p class="admin-order-meta"><span><strong>Observação:</strong> ${escapeHtml(order.notes)}</span></p>` : ''}
      <ul class="admin-order-items">${items || '<li>Itens indisponíveis</li>'}</ul>
      <p class="admin-order-meta"><span><strong>Subtotal:</strong> ${formatBRL(order.subtotal)}</span><span><strong>Frete:</strong> ${escapeHtml(order.shippingDescription || '—')}</span><span><strong>Total:</strong> ${formatBRL(order.total)}</span></p>
      ${actions}${workflowControl}
    </article>`;
  }).join('');
  updateStats();
}
function renderAll() {
  renderProducts();
  renderOrders();
  updateStats();
}
function activateAdminTab(name, moveFocus = false) {
  adminTabs.forEach((tab) => {
    const active = tab.dataset.adminTab === name;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && moveFocus) tab.focus();
  });
  adminViews.forEach((view) => { view.hidden = view.dataset.adminView !== name; });
}
function loadStorePixSettings() {
  try {
    const config = JSON.parse(localStorage.getItem(PIX_STORAGE_KEY) || '{}');
    $('store-pix-key').value = config.key || '';
    $('store-pix-name').value = config.name || '';
    $('store-pix-city').value = config.city || '';
  } catch {
    $('store-pix-key').value = '';
    $('store-pix-name').value = '';
    $('store-pix-city').value = '';
  }
}
async function loadAdminData() {
  const [nextProducts, nextOrders] = await Promise.all([fetchProducts(), fetchOrders()]);
  products = nextProducts;
  orders = nextOrders;
  renderAll();
}
function subscribeToChanges() {
  productChannel?.unsubscribe();
  orderChannel?.unsubscribe();
  productChannel = supabase.channel('titanium-admin-products').on('postgres_changes', { event: '*', schema: 'public', table: 'produtos' }, async () => {
    try { products = await fetchProducts(); renderProducts(); }
    catch (error) { announce(error.message || 'Falha ao sincronizar produtos.', true); }
  }).subscribe();
  orderChannel = supabase.channel('titanium-admin-orders').on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, async () => {
    try { orders = await fetchOrders(); renderOrders(); }
    catch (error) { announce(error.message || 'Falha ao sincronizar pedidos.', true); }
  }).subscribe();
}
async function authorizeAdmin(user) {
  dashboard.hidden = true;
  access.hidden = false;
  loginForm.hidden = true;
  retryButton.hidden = true;
  signoutButton.hidden = true;
  setAccessMessage('Validando o perfil administrativo no Supabase…');
  try {
    const profile = await fetchProfile(user);
    if (profile?.isAdmin !== true) {
      adminUser = null;
      showDenied();
      return false;
    }
    adminUser = profile;
    await loadAdminData();
    access.hidden = true;
    dashboard.hidden = false;
    signoutButton.hidden = false;
    subscribeToChanges();
    return true;
  } catch (error) {
    adminUser = null;
    showValidationError(error);
    return false;
  }
}
function resetProductForm() {
  productForm.reset();
  $('edit-product-id').value = '';
  $('product-stock-qty').value = '10';
  $('product-active').checked = true;
  $('product-form-heading').textContent = 'Cadastrar produto';
  $('save-product').textContent = 'Salvar produto';
  $('stock-entry-wrap').hidden = true;
  $('stock-entry-qty').value = '1';
  $('cancel-edit').hidden = true;
  updateStockState();
}
function updateStockState() {
  const quantity = Number($('product-stock-qty').value);
  const available = Number.isSafeInteger(quantity) && quantity > 0;
  const state = $('product-stock-state');
  state.textContent = available ? 'Em estoque' : 'Esgotado';
  state.classList.toggle('is-empty', !available);
}
function editProduct(id) {
  const product = products.find((item) => item.id === id);
  if (!product) return;
  $('edit-product-id').value = product.id;
  $('product-name').value = product.name;
  $('product-brand').value = product.brand;
  $('product-category').value = product.category;
  $('product-price').value = Number(product.price).toFixed(2);
  $('product-description').value = product.description;
  $('product-image').value = product.image || '';
  $('product-stock-qty').value = String(product.stockQty);
  $('product-active').checked = product.active !== false;
  $('stock-entry-wrap').hidden = false;
  $('product-form-heading').textContent = 'Editar produto';
  $('save-product').textContent = 'Salvar alterações';
  $('cancel-edit').hidden = false;
  updateStockState();
  $('product-name').focus();
}
function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `produto-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

productForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const existingId = $('edit-product-id').value;
  const product = normalizeProduct({
    id: existingId || makeId(),
    name: $('product-name').value,
    brand: $('product-brand').value,
    category: $('product-category').value,
    price: $('product-price').value,
    description: $('product-description').value,
    image: $('product-image').value,
    stockQty: $('product-stock-qty').value,
    active: $('product-active').checked,
  }, products.length);
  const saveButton = $('save-product');
  saveButton.disabled = true;
  try {
    await saveRemoteProduct(product);
    products = await fetchProducts();
    resetProductForm();
    renderProducts();
    announce(existingId ? 'Produto atualizado no catálogo remoto.' : 'Produto cadastrado no catálogo remoto.');
  } catch (error) {
    announce(error.message || 'Não foi possível salvar o produto.', true);
  } finally { saveButton.disabled = false; }
});

$('product-stock-qty').addEventListener('input', updateStockState);
$('cancel-edit').addEventListener('click', resetProductForm);
$('new-product').addEventListener('click', () => { resetProductForm(); $('product-name').focus(); document.getElementById('admin-products').scrollIntoView({ behavior: 'smooth' }); });
$('add-stock').addEventListener('click', async () => {
  const id = $('edit-product-id').value;
  const addition = Number($('stock-entry-qty').value);
  if (!id) { announce('Abra um produto cadastrado para somar estoque.', true); return; }
  if (!Number.isSafeInteger(addition) || addition < 1) { announce('Informe uma quantidade inteira maior que zero.', true); return; }
  const button = $('add-stock');
  button.disabled = true;
  try {
    const quantity = await addStock(id, addition);
    products = await fetchProducts();
    const updated = products.find((product) => product.id === id);
    if (updated) $('product-stock-qty').value = String(updated.stockQty ?? quantity);
    $('stock-entry-qty').value = '1';
    updateStockState();
    renderProducts();
    announce(`Estoque atualizado: ${quantity} unidade(s).`);
  } catch (error) { announce(error.message || 'Falha ao registrar a entrada de estoque.', true); }
  finally { button.disabled = false; }
});
productList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-product-action]');
  if (!button) return;
  const { productAction: action, productId: id } = button.dataset;
  if (action === 'edit') { editProduct(id); return; }
  const product = products.find((item) => item.id === id);
  if (action === 'toggle-active') {
    if (!product) return;
    button.disabled = true;
    try {
      await saveRemoteProduct({ ...product, active: product.active === false });
      products = await fetchProducts();
      if ($('edit-product-id').value === id) $('product-active').checked = products.find((item) => item.id === id)?.active !== false;
      renderProducts();
      announce(product.active === false ? 'Produto ativado no catálogo.' : 'Produto ocultado do catálogo.');
    } catch (error) { announce(error.message || 'Não foi possível alterar a exibição do produto.', true); }
    finally { button.disabled = false; }
    return;
  }
  if (!product || !window.confirm(`Excluir “${product.name}” do catálogo?`)) return;
  button.disabled = true;
  try {
    await deleteProduct(id);
    products = await fetchProducts();
    if ($('edit-product-id').value === id) resetProductForm();
    renderProducts();
    announce('Produto removido do catálogo.');
  } catch (error) { announce(error.message || 'Não foi possível excluir o produto.', true); }
  finally { button.disabled = false; }
});

orderFilter.addEventListener('change', renderOrders);
orderList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-order-action]');
  if (!button) return;
  const { orderAction: action, orderId: id } = button.dataset;
  const order = orders.find((item) => String(item.id) === String(id));
  if (action === 'workflow') {
    if (!order || order.status !== 'Pago / Estoque Atualizado') return;
    const nextStatus = button.closest('.admin-order-card')?.querySelector('[data-order-workflow-select]')?.value;
    if (!operationalSteps.some(([value]) => value === nextStatus)) { announce('Selecione uma etapa válida.', true); return; }
    if (nextStatus === order.operationalStatusCode) { announce('O pedido já está nessa etapa.'); return; }
    button.disabled = true;
    try {
      await updateRemoteOrderOperationalStatus(id, nextStatus);
      await loadAdminData();
      announce('Etapa do pedido atualizada.');
    } catch (error) { announce(error.message || 'Não foi possível atualizar a etapa do pedido.', true); }
    finally { button.disabled = false; }
    return;
  }
  if (!order || order.status !== 'Aguardando Pagamento') return;
  const isConfirm = action === 'confirm';
  const message = isConfirm
    ? `Confirmar o pagamento do pedido de ${order.customerName}? O estoque dos itens será baixado agora.`
    : `Cancelar o pedido de ${order.customerName}? Nenhuma quantidade será retirada do estoque.`;
  if (!window.confirm(message)) return;
  button.disabled = true;
  try {
    if (isConfirm) await confirmRemoteOrder(id);
    else await cancelRemoteOrder(id);
    await loadAdminData();
    announce(isConfirm ? 'Pagamento confirmado e estoque atualizado.' : 'Pedido cancelado sem alteração no estoque.');
  } catch (error) { announce(error.message || 'Não foi possível atualizar o pedido.', true); }
  finally { button.disabled = false; }
});

$('refresh-admin-data').addEventListener('click', async () => {
  const button = $('refresh-admin-data');
  button.disabled = true;
  try { await loadAdminData(); announce('Produtos e pedidos atualizados.'); }
  catch (error) { announce(error.message || 'Falha ao atualizar os dados.', true); }
  finally { button.disabled = false; }
});
adminTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateAdminTab(tab.dataset.adminTab));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? adminTabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + adminTabs.length) % adminTabs.length;
    activateAdminTab(adminTabs[nextIndex].dataset.adminTab, true);
  });
});
storePixForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const config = { key: $('store-pix-key').value.trim(), name: $('store-pix-name').value.trim(), city: $('store-pix-city').value.trim() };
  try {
    localStorage.setItem(PIX_STORAGE_KEY, JSON.stringify(config));
    announce('Dados Pix salvos neste navegador. Confira os dados no aplicativo do banco antes de receber pagamentos.');
  } catch { announce('Não foi possível salvar os dados Pix neste navegador.', true); }
});
loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  setAccessMessage('Autenticando e validando o perfil administrativo…');
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email: $('admin-email').value.trim(), password: $('admin-password').value });
    if (error) throw error;
    if (!data.user) throw new Error('O Supabase não retornou um usuário autenticado.');
    await authorizeAdmin(data.user);
  } catch (error) {
    showLogin(error.message || 'Não foi possível entrar. Confira e-mail e senha.');
  } finally { button.disabled = false; }
});
retryButton.addEventListener('click', async () => {
  retryButton.disabled = true;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session?.user) { showLogin(); return; }
    await authorizeAdmin(data.session.user);
  } catch (error) { showValidationError(error); }
  finally { retryButton.disabled = false; }
});
signoutButton.addEventListener('click', async () => {
  signoutButton.disabled = true;
  const { error } = await supabase.auth.signOut();
  signoutButton.disabled = false;
  if (error) { announce(error.message || 'Não foi possível encerrar a sessão.', true); return; }
  adminUser = null;
  showLogin('Sessão encerrada. Entre novamente com uma conta da loja.');
});
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') {
    adminUser = null;
    dashboard.hidden = true;
    showLogin('Sessão encerrada. Entre novamente com uma conta da loja.');
  }
});

initializeSelects();
loadStorePixSettings();
activateAdminTab('orders');
try {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session?.user) await authorizeAdmin(data.session.user);
  else showLogin();
} catch (error) {
  showLogin(`Não foi possível verificar a sessão. ${error.message || 'Tente novamente.'}`);
}
