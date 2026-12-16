import { BRANDS, CATEGORIES, FILTERS, INITIAL_PRODUCTS, buildOrderMessage, buildPixPayload, calculateShipping, calculateTotal, deductOrderStock, filterCatalog, formatBRL, getMapsUrl, getFreightSummary, isProductAvailable, normalizeProduct, placeholderFor, sha256Hex } from './core.mjs';
import { getFastestDrivingRoute } from './maps.mjs';
import { firstName, normalizeEmail } from './accounts.mjs';
import { ADMIN_STORE_VISIT_KEY, ADMIN_LOGIN_INTENT_KEY, shouldRedirectAdminAfterAuth } from './admin-navigation.mjs';
import { supabase, fetchProducts, saveProduct as saveRemoteProduct, addStock as addRemoteStock, deleteProduct as deleteRemoteProduct, replaceProducts, fetchOrders, fetchCustomerOrders, createRemoteOrder, confirmRemoteOrder, cancelRemoteOrder, fetchProfile, saveProfile } from './supabase-data.mjs';

// Para trocar a senha, gere o SHA-256 da nova senha e substitua este valor hexadecimal.
// A verificação e o hash ficam no navegador; isso não é autenticação segura de produção.
const ADMIN_PASSWORD_HASH = '7627f8c3a50039904c24f88721d15e7f256d0217b72b47c188156f3775229116';
const CART_KEY = 'titaniumvonixx.cart.v1';
const PIX_KEY = 'titaniumvonixx.pix.v1';
const RECEIPT_KEY = 'titaniumvonixx.receipt.v1';
const WHATSAPP = 'https://wa.me/5585997820540';
const mapsRuntime = globalThis.TITANIUM_MAPS_CONFIG || {};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const readValue = (element, fallback = '') => typeof element?.value === 'string' ? element.value : fallback;
const writeValue = (element, value) => { if (element && 'value' in element) element.value = value; };

function readStorage(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}
function writeStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { toast('Não foi possível salvar. Verifique o armazenamento do navegador.', 'error'); }
}
function cloneInitial() { return INITIAL_PRODUCTS.map((product) => ({ ...product })); }
let products = cloneInitial();
let cart = readStorage(CART_KEY, {});
if (!cart || typeof cart !== 'object' || Array.isArray(cart)) cart = {};
cart = Object.fromEntries(Object.entries(cart).filter(([id, quantity]) => products.some((product) => product.id === id) && Number.isInteger(Number(quantity)) && Number(quantity) > 0).map(([id, quantity]) => [id, Number(quantity)]));
let pixConfig = readStorage(PIX_KEY, { key: '', name: '', city: '' });
if (!pixConfig || typeof pixConfig !== 'object') pixConfig = { key: '', name: '', city: '' };
let pendingOrders = [];
let receipt = readStorage(RECEIPT_KEY, { fulfillment: 'delivery', address: '', notes: '', location: null, distanceKm: '' });
if (!receipt || typeof receipt !== 'object') receipt = { fulfillment: 'delivery', address: '', notes: '', location: null, distanceKm: '' };
if (!['delivery', 'pickup'].includes(receipt.fulfillment)) receipt.fulfillment = 'delivery';
const cachedRouteKm = Number(receipt.distanceKm);
if (receipt.routeAddress !== receipt.address || receipt.distanceKm === '' || !Number.isSafeInteger(cachedRouteKm) || cachedRouteKm < 0) {
  receipt.distanceKm = '';
  receipt.routeAddress = '';
} else receipt.distanceKm = cachedRouteKm;
let currentUser = null;
let gpsLocation = receipt.location && Number.isFinite(Number(receipt.location.latitude)) && Number.isFinite(Number(receipt.location.longitude))
  ? { latitude: Number(receipt.location.latitude), longitude: Number(receipt.location.longitude) }
  : null;
let activeFilter = 'all';
let searchTerm = '';
let isAdmin = false;
let remoteReady = false;
let pendingOrder = null;
let pixPayload = '';
let toastTimer = null;
let routeTimer = null;
let routeRequestId = 0;
let isRoutePending = false;
let isCalculatingRoute = false;
let adminNavigationStarted = false;

function readSessionFlag(key) {
  try { return sessionStorage.getItem(key) === '1'; } catch { return false; }
}
function writeSessionFlag(key, value) {
  try {
    if (value) sessionStorage.setItem(key, '1');
    else sessionStorage.removeItem(key);
  } catch { /* A navegação continua disponível se o navegador bloquear sessionStorage. */ }
}
function beginExplicitLogin() {
  writeSessionFlag(ADMIN_STORE_VISIT_KEY, false);
  writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, true);
}
function consumeAdminLoginIntent() {
  const requested = readSessionFlag(ADMIN_LOGIN_INTENT_KEY);
  writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
  return shouldRedirectAdminAfterAuth({ isAdmin: currentUser?.isAdmin, loginIntent: requested, visitingStore: readSessionFlag(ADMIN_STORE_VISIT_KEY) });
}
function redirectAdminDashboard() {
  if (adminNavigationStarted || /\/admin\.html\/?$/.test(window.location.pathname)) return;
  writeSessionFlag(ADMIN_STORE_VISIT_KEY, false);
  writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
  adminNavigationStarted = true;
  window.location.replace(new URL('./admin.html', window.location.href).href);
}

const productGrid = $('#product-grid');
const filterList = $('#filter-list');
const emptyProducts = $('#empty-products');
const cartBackdrop = $('#cart-backdrop');
const adminBackdrop = $('#admin-backdrop');
const checkoutBackdrop = $('#checkout-backdrop');
const accountBackdrop = $('#account-backdrop');
const accountMenu = $('#account-menu');
const cartItemsNode = $('#cart-items');
const fulfillmentTabs = $$('.fulfillment-tab');
const deliveryAddress = $('#delivery-address');
const orderNotes = $('#order-notes');
const routeStatus = $('#route-status');
const checkoutForm = $('#checkout-form');
const pixPanel = $('#pix-panel');
const cardPanel = $('#card-panel');
const checkoutSuccess = $('#checkout-success');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
function escapeAttribute(value) { return escapeHtml(value); }
function toast(message, type = 'success') {
  const region = $('#toast-region');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  region.append(node);
  window.setTimeout(() => node.remove(), 3100);
}
function persistCart() { writeStorage(CART_KEY, cart); }
function persistReceipt() {
  const address = readValue(deliveryAddress, receipt.address).trim();
  const hasMatchingRoute = receipt.routeAddress === address && receipt.distanceKm !== ''
    && Number.isSafeInteger(Number(receipt.distanceKm)) && Number(receipt.distanceKm) >= 0;
  receipt = {
    fulfillment: receipt.fulfillment,
    address,
    notes: readValue(orderNotes, receipt.notes).trim(),
    location: gpsLocation,
    distanceKm: hasMatchingRoute ? Number(receipt.distanceKm) : '',
    routeAddress: hasMatchingRoute ? address : '',
  };
  writeStorage(RECEIPT_KEY, receipt);
  updateWhatsAppLink();
}
function currentItems() {
  return Object.entries(cart).map(([id, quantity]) => ({ product: products.find((product) => product.id === id), quantity }))
    .filter((item) => item.product && item.quantity > 0);
}
function currentShipping() {
  return calculateShipping({ fulfillment: receipt.fulfillment, distanceKm: receipt.distanceKm });
}
function updateBodyLock() {
  document.body.classList.toggle('modal-open', !cartBackdrop.hidden || !adminBackdrop.hidden || !checkoutBackdrop.hidden || !accountBackdrop.hidden);
}
function showOverlay(overlay) {
  overlay.hidden = false;
  updateBodyLock();
  const focusable = $('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]', overlay);
  window.setTimeout(() => focusable?.focus(), 20);
}
function hideOverlay(overlay) {
  overlay.hidden = true;
  updateBodyLock();
}
function openCart() {
  renderCart();
  showOverlay(cartBackdrop);
  const address = readValue(deliveryAddress, receipt.address).trim();
  if (receipt.fulfillment === 'delivery' && address && receipt.routeAddress !== address) scheduleRouteCalculation({ immediate: true });
}

function showAccountFeedback(id, message, isError = false) {
  const feedback = $(`#${id}`);
  feedback.textContent = message;
  feedback.classList.toggle('is-error', isError);
  feedback.hidden = false;
}
function clearAccountFeedback() {
  ['login-feedback', 'register-feedback'].forEach((id) => {
    const feedback = $(`#${id}`);
    feedback.textContent = '';
    feedback.hidden = true;
    feedback.classList.remove('is-error');
  });
}
function updateAccountHeader() {
  const label = $('#account-label');
  const trigger = $('#account-trigger');
  const adminLink = $('#admin-dashboard-link');
  const compact = window.matchMedia('(max-width: 640px)').matches;
  label.textContent = currentUser ? `Olá, ${firstName(currentUser.name) || 'Cliente'}` : compact ? 'Entrar' : 'Entrar / Cadastrar';
  trigger.setAttribute('aria-label', currentUser ? `Olá, ${firstName(currentUser.name) || 'Cliente'}. Abrir opções da conta` : 'Entrar / Cadastrar');
  if (adminLink) adminLink.hidden = currentUser?.isAdmin !== true;
  $('#account-menu-email').textContent = currentUser?.email || '';
  trigger.setAttribute('aria-expanded', String(!accountMenu.hidden));
}
function switchAccountTab(tabName) {
  $$('.account-tab').forEach((tab) => {
    const active = tab.dataset.authTab === tabName;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  $('#auth-login-panel').hidden = tabName !== 'login';
  $('#auth-register-panel').hidden = tabName !== 'register';
}
function openAccountModal() {
  accountMenu.hidden = true;
  $('#auth-view').hidden = false;
  $('#profile-view').hidden = true;
  $('#login-form').reset();
  $('#register-form').reset();
  clearAccountFeedback();
  switchAccountTab('login');
  showOverlay(accountBackdrop);
}
function openProfileModal() {
  if (!currentUser) return;
  accountMenu.hidden = true;
  $('#auth-view').hidden = true;
  $('#profile-view').hidden = false;
  $('#profile-name').value = currentUser.name || '';
  $('#profile-phone').value = currentUser.phone || '';
  $('#profile-email').value = currentUser.email || '';
  void loadCustomerOrders();
  $('#profile-address').value = currentUser.defaultAddress || '';
  $('#profile-feedback').hidden = true;
  showOverlay(accountBackdrop);
}
function applyAccountDefaults(forceAddress = false) {
  if (!currentUser) return;
  const customerName = $('#customer-name');
  if (customerName && (forceAddress || !readValue(customerName).trim())) writeValue(customerName, currentUser.name || '');
  const currentAddress = readValue(deliveryAddress, receipt.address).trim();
  if (forceAddress || !currentAddress) {
    if (deliveryAddress) writeValue(deliveryAddress, currentUser.defaultAddress || '');
    if (forceAddress) gpsLocation = null;
    receipt.address = deliveryAddress ? readValue(deliveryAddress).trim() : (currentUser.defaultAddress || receipt.address || '').trim();
    receipt.location = gpsLocation;
    persistReceipt();
  }
}
async function finishCustomerLogin(account) {
  currentUser = account;
  writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
  if (account?.isAdmin === true) { redirectAdminDashboard(); return; }
  applyAccountDefaults(true);
  updateAccountHeader();
  renderCart();
  hideOverlay(accountBackdrop);
  accountMenu.hidden = true;
  updateAccountHeader();
  await loadCustomerOrders();
  toast(`Olá, ${firstName(account.name) || 'cliente'}! Você entrou na sua conta.`);
}


async function logoutCustomer() {
  const { error } = await supabase.auth.signOut();
  if (error) { toast(error.message || 'Não foi possível encerrar a sessão.', 'error'); return; }
  currentUser = null;
  writeSessionFlag(ADMIN_STORE_VISIT_KEY, false);
  writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
  pendingOrders = [];
  accountMenu.hidden = true;
  updateAccountHeader();
  renderCart();
  toast('Você saiu da sua conta.');
}
async function loadCustomerOrders() {
  if (!currentUser) return;
  try {
    const orders = await fetchCustomerOrders(currentUser.id);
    $('#customer-orders').innerHTML = orders.length ? orders.map(renderCustomerOrder).join('') : '<p class="form-note">Você ainda não tem pedidos.</p>';
  } catch (error) {
    $('#customer-orders').innerHTML = `<p class="form-note is-error">Não foi possível carregar seus pedidos: ${escapeHtml(error.message)}</p>`;
  }
}
function renderCustomerOrder(order) {
  const date = new Date(order.createdAt);
  const dateLabel = Number.isNaN(date.getTime()) ? 'Data indisponível' : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  const lines = order.items.map((item) => `<li>${Number(item.quantity)} × ${escapeHtml(item.productName)} — ${formatBRL(Number(item.unitPrice) * Number(item.quantity))}</li>`).join('');
  return `<article class="pending-order"><div class="pending-order-heading"><strong>${dateLabel}</strong><span class="pending-order-status">${escapeHtml(order.status)}</span></div><ul>${lines}</ul><p><strong>Total: ${formatBRL(order.total)}</strong> · ${escapeHtml(order.shippingDescription)}</p></article>`;
}

function renderFilters() {
  filterList.innerHTML = FILTERS.map(({ label, value }) => `<button class="filter-chip ${activeFilter === value ? 'active' : ''}" type="button" data-filter="${escapeAttribute(value)}" aria-pressed="${activeFilter === value}">${escapeHtml(label)}</button>`).join('');
}
function productImageUrl(product) {
  const value = String(product.image ?? '').trim();
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch { /* Placeholder seguro abaixo. */ }
  return placeholderFor(product.name);
}
function renderProducts() {
  const visible = filterCatalog(products.filter((product) => product.active !== false), activeFilter, searchTerm);
  $('#product-count').textContent = String(visible.length).padStart(2, '0');
  emptyProducts.hidden = visible.length !== 0;
  productGrid.hidden = visible.length === 0;
  productGrid.innerHTML = visible.map((product) => {
    const image = escapeAttribute(productImageUrl(product));
    const name = escapeHtml(product.name);
    const waText = encodeURIComponent(`Olá! Tenho interesse no produto ${product.name} por ${formatBRL(product.price)}. Ainda está disponível?`);
    const inStock = isProductAvailable(product);
    const stockLabel = inStock ? 'Em estoque' : 'Esgotado';
    const actions = !remoteReady
      ? '<button class="add-button sold-out-button" type="button" disabled>Catálogo indisponível</button>'
      : inStock
      ? `<button class="add-button" data-add-to-cart="${escapeAttribute(product.id)}" type="button"><span>＋</span> Adicionar</button><a class="buy-button" data-buy-whatsapp="${escapeAttribute(product.id)}" href="${WHATSAPP}?text=${waText}" target="_blank" rel="noopener noreferrer">Comprar no WhatsApp <span>↗</span></a>`
      : '<button class="add-button sold-out-button" type="button" disabled>Indisponível no momento</button><button class="buy-button sold-out-button" type="button" disabled>Indisponível no momento</button>';
    return `<article class="product-card ${inStock ? '' : 'is-sold-out'}">
      <div class="product-image-wrap"><img class="product-image" src="${image}" alt="${name}" loading="lazy"><span class="product-tag">${escapeHtml(product.brand)}</span><span class="stock-badge ${inStock ? 'in-stock' : 'out-of-stock'}">${stockLabel}</span></div>
      <div class="product-body"><div class="product-category">${escapeHtml(product.category)}</div><h3 class="product-title">${name}</h3><p class="product-desc">${escapeHtml(product.description)}</p>
        <div class="product-bottom"><div class="product-price"><small>Preço</small>${formatBRL(product.price)}</div><div class="product-actions">${actions}</div></div>
      </div></article>`;
  }).join('');
  $$('.product-image', productGrid).forEach((image) => image.addEventListener('error', () => {
    image.src = placeholderFor(image.alt || 'Produto');
    image.onerror = null;
  }));
}
function setSearch(value) {
  searchTerm = value;
  ['#search-input', '#search-input-mobile', '#search-input-catalog'].forEach((selector) => {
    const input = $(selector);
    if (input && input.value !== value) input.value = value;
  });
  renderProducts();
}
function addToCart(id, quantity = 1) {
  const product = products.find((item) => item.id === id);
  if (!product) return;
  if (!remoteReady) { toast('O catálogo remoto está indisponível no momento.', 'error'); return; }
  if (!isProductAvailable(product)) { toast('Indisponível no momento.', 'error'); renderProducts(); return; }
  cart[id] = (cart[id] || 0) + quantity;
  persistCart();
  renderCart();
  toast(`${product.name} adicionado ao carrinho.`);
}
function renderCart() {
  const items = currentItems();
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  $('#cart-count').textContent = String(itemCount);
  $('#cart-title-count').textContent = `(${itemCount})`;
  const freight = currentShipping();
  $('#cart-total').textContent = formatBRL(calculateTotal(items) + freight.amount);
  $('#cart-shipping-summary').textContent = `Frete: ${freight.description}`;
  const hasUnavailableItems = items.some(({ product }) => !isProductAvailable(product));
  $('#cart-stock-warning').hidden = !hasUnavailableItems;
  $('#checkout-open').disabled = !remoteReady || items.length === 0 || hasUnavailableItems;
  if (!items.length) {
    cartItemsNode.innerHTML = '<div class="cart-empty"><div class="empty-icon">✦</div><strong>Seu carrinho está vazio</strong><p>Explore a vitrine e escolha seus produtos.</p><button class="text-button" type="button" data-close="cart">Ver catálogo</button></div>';
  } else {
    cartItemsNode.innerHTML = items.map(({ product, quantity }) => `<article class="cart-line" data-cart-row="${escapeAttribute(product.id)}"><img src="${escapeAttribute(productImageUrl(product))}" alt="" loading="lazy"><div><div class="cart-line-title">${escapeHtml(product.name)}</div><div class="cart-line-brand">${escapeHtml(product.brand)} · ${formatBRL(product.price)} cada</div><div class="qty-controls"><button type="button" data-qty="-1" data-id="${escapeAttribute(product.id)}" aria-label="Diminuir quantidade">−</button><span>${quantity}</span><button type="button" data-qty="1" data-id="${escapeAttribute(product.id)}" aria-label="Aumentar quantidade">+</button></div></div><div><button class="remove-line" type="button" data-remove="${escapeAttribute(product.id)}" aria-label="Remover ${escapeAttribute(product.name)}">×</button><div class="cart-line-price">${formatBRL(product.price * quantity)}</div></div></article>`).join('');
  }
  if (deliveryAddress) {
    writeValue(deliveryAddress, receipt.address || currentUser?.defaultAddress || '');
    if (!receipt.address && currentUser?.defaultAddress) {
      receipt.address = currentUser.defaultAddress;
      writeStorage(RECEIPT_KEY, receipt);
    }
  }
  writeValue(orderNotes, receipt.notes || '');
  updateFulfillmentUI();
  updateWhatsAppLink();
}
function setRouteStatus(message, state = '') {
  if (!routeStatus) return;
  routeStatus.textContent = message;
  routeStatus.hidden = !message || receipt.fulfillment !== 'delivery';
  routeStatus.classList.toggle('is-loading', state === 'loading');
  routeStatus.classList.toggle('is-error', state === 'error');
  routeStatus.classList.toggle('is-success', state === 'success');
}
function updateFulfillmentUI() {
  const mode = receipt.fulfillment;
  const isDelivery = mode === 'delivery';
  fulfillmentTabs.forEach((tab) => {
    const active = tab.dataset.fulfillment === mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  const deliveryContent = $('#delivery-content');
  const pickupContent = $('#pickup-content');
  if (deliveryContent) deliveryContent.hidden = !isDelivery;
  if (pickupContent) pickupContent.hidden = isDelivery;
  if (deliveryAddress) { deliveryAddress.required = isDelivery; deliveryAddress.disabled = !isDelivery; }
  if (orderNotes) orderNotes.disabled = !isDelivery;
  if (routeStatus) routeStatus.hidden = !isDelivery || !routeStatus.textContent;
  const locationStatus = $('#location-status');
  if (locationStatus && !isDelivery) locationStatus.hidden = true;
  else if (locationStatus && gpsLocation) {
    locationStatus.hidden = false;
    locationStatus.textContent = 'Sua localização será usada para calcular a rota e o frete.';
  }
  if (!isDelivery) deliveryAddress?.setCustomValidity('');
  const freight = currentShipping();
  const addressProvided = Boolean(readValue(deliveryAddress, receipt.address).trim());
  const items = currentItems();
  const hasUnavailableItems = items.some(({ product }) => !isProductAvailable(product));
  $('#cart-total').textContent = formatBRL(calculateTotal(items) + freight.amount);
  $('#cart-shipping-summary').textContent = freight.pending
    ? (addressProvided ? 'Frete sendo calculado pelo endereço.' : 'Informe o endereço para calcular o frete.')
    : receipt.fulfillment === 'pickup' ? 'Frete grátis (R$ 0,00).' : `Frete: ${formatBRL(freight.amount)}`;
  $('#checkout-open').disabled = !remoteReady || !items.length || hasUnavailableItems || (isDelivery && (isRoutePending || freight.pending));
  updateWhatsAppLink();
}
function orderSnapshot(customerName = '', items = currentItems()) {
  const shipping = currentShipping();
  const subtotal = calculateTotal(items);
  return {
    items,
    fulfillment: receipt.fulfillment,
    address: readValue(deliveryAddress, receipt.address).trim(),
    notes: receipt.fulfillment === 'delivery' ? readValue(orderNotes, receipt.notes).trim() : '',
    location: gpsLocation,
    customerName: customerName.trim(),
    shipping,
    subtotal,
    total: Math.round((subtotal + shipping.amount) * 100) / 100,
  };
}
function renderAdminOrders() {
  const list = $('#pending-orders-list');
  if (!list) return;
  const selectedStatus = $('#pending-orders-status-filter')?.value || 'all';
  const visibleOrders = selectedStatus === 'all' ? pendingOrders : pendingOrders.filter((order) => order.status === selectedStatus);
  if (!visibleOrders.length) {
    list.innerHTML = `<p class="form-note">${pendingOrders.length ? 'Nenhum pedido encontrado com este status.' : 'Nenhum pedido no Supabase.'}</p>`;
    return;
  }
  list.innerHTML = visibleOrders.map((order) => {
    const date = new Date(order.createdAt);
    const dateLabel = Number.isNaN(date.getTime()) ? 'Data não informada' : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
    const itemLines = order.items.map((item) => `<li>${Number(item.quantity) || 0} × ${escapeHtml(item.productName || 'Produto')} — ${formatBRL((Number(item.unitPrice) || 0) * (Number(item.quantity) || 0))}</li>`).join('');
    const awaiting = order.status === 'Aguardando Pagamento';
    return `<article class="pending-order"><div class="pending-order-heading"><div><strong>Pedido ${escapeHtml(String(order.id || '').slice(-8))}</strong><small>${dateLabel} · ${escapeHtml(order.channel || 'WhatsApp')}</small></div><span class="pending-order-status ${awaiting ? 'is-awaiting' : ''}">${escapeHtml(order.status || 'Aguardando Pagamento')}</span></div><p class="pending-order-customer"><strong>Cliente:</strong> ${escapeHtml(order.customerName || 'Não informado')}${order.customerEmail ? ` · ${escapeHtml(order.customerEmail)}` : ''}</p><ul>${itemLines}</ul><p class="pending-order-total"><strong>Total:</strong> ${formatBRL(Number(order.total) || 0)}${order.shippingDescription ? ` · ${escapeHtml(order.shippingDescription)}` : ''}</p>${awaiting ? `<div class="pending-order-actions"><button class="button-quiet" type="button" data-cancel-order="${escapeAttribute(order.id)}">Cancelar Pedido</button><button class="button-primary" type="button" data-confirm-order="${escapeAttribute(order.id)}">Confirmar Pagamento</button></div>` : ''}</article>`;
  }).join('');
}
async function refreshAdminOrders() {
  pendingOrders = await fetchOrders();
  renderAdminOrders();
}
async function createPendingOrder(order, channel) {
  if (!order?.items?.length) return null;
  try {
    const saved = await createRemoteOrder(order, channel, currentUser);
    if (saved?.items && Array.isArray(saved.items)) {
      const authoritativeItems = new Map(saved.items.map((item) => [String(item.product_id), item]));
      order.items = order.items.map(({ product, quantity }) => {
        const row = authoritativeItems.get(String(product.id));
        return { product: row ? { ...product, name: row.nome, price: Number(row.preco_unitario) } : product, quantity };
      });
      order.subtotal = Number(saved.subtotal);
      order.total = Number(saved.total);
      order.shipping = { ...(order.shipping || {}), amount: Number(saved.frete), distanceKm: saved.distancia_km === null ? null : Number(saved.distancia_km), description: saved.descricao_frete || order.shipping?.description || '', pending: false };
    }
    if (isAdmin) await refreshAdminOrders();
    if (currentUser) await loadCustomerOrders();
    return saved?.id || saved;
  } catch (error) {
    toast(error.message || 'Não foi possível registrar o pedido no Supabase.', 'error');
    throw error;
  }
}
async function settlePendingOrder(id, paid) {
  const button = $(`[data-${paid ? 'confirm' : 'cancel'}-order="${CSS.escape(id)}"]`);
  if (button) button.disabled = true;
  try {
    if (paid) await confirmRemoteOrder(id);
    else await cancelRemoteOrder(id);
    products = await fetchProducts();
    await refreshAdminOrders();
    renderAll();
    renderAdminProducts();
    toast(paid ? 'Pagamento confirmado e estoque atualizado no Supabase.' : 'Pedido cancelado sem alterar o estoque.');
  } catch (error) {
    toast(error.message || 'Não foi possível atualizar o pedido.', 'error');
    if (button) button.disabled = false;
  }
}

function updateWhatsAppLink() {
  const items = currentItems();
  const shipping = currentShipping();
  const subtotal = calculateTotal(items);
  const text = buildOrderMessage({
    items,
    fulfillment: receipt.fulfillment,
    address: readValue(deliveryAddress, receipt.address),
    notes: receipt.fulfillment === 'delivery' ? readValue(orderNotes, receipt.notes) : '',
    location: gpsLocation,
    shipping,
    total: subtotal + shipping.amount,
  });
  const whatsappLink = $('#cart-whatsapp');
  if (!whatsappLink) return;
  whatsappLink.href = `${WHATSAPP}?text=${encodeURIComponent(text)}`;
  whatsappLink.setAttribute('aria-disabled', String(items.length === 0));
}
function validateReceipt() {
  if (!currentItems().length) { toast('Adicione um produto antes de finalizar.', 'error'); return false; }
  if (currentItems().some(({ product }) => !isProductAvailable(product))) { toast('Remova do carrinho os produtos esgotados antes de finalizar.', 'error'); return false; }
  const address = readValue(deliveryAddress, receipt.address).trim();
  if (receipt.fulfillment === 'delivery' && !address) {
    deliveryAddress?.setCustomValidity('Informe rua, número, bairro e cidade.');
    deliveryAddress?.reportValidity();
    deliveryAddress?.focus();
    if (!deliveryAddress) toast('Informe o endereço de entrega para continuar.', 'error');
    return false;
  }
  const shipping = currentShipping();
  if (receipt.fulfillment === 'delivery' && (shipping.pending || receipt.routeAddress !== address)) {
    deliveryAddress?.setCustomValidity('Aguarde o cálculo do frete para este endereço.');
    deliveryAddress?.reportValidity();
    deliveryAddress?.focus();
    if (!isRoutePending) scheduleRouteCalculation({ immediate: true });
    toast('Calculando o frete pelo endereço. Tente novamente em instantes.', 'error');
    return false;
  }
  deliveryAddress?.setCustomValidity('');
  persistReceipt();
  return true;
}
function scheduleRouteCalculation({ immediate = false, origin = '' } = {}) {
  const address = readValue(deliveryAddress, receipt.address).trim();
  const requestId = ++routeRequestId;
  if (routeTimer) window.clearTimeout(routeTimer);
  routeTimer = null;
  isCalculatingRoute = false;

  if (!origin && address && receipt.routeAddress === address && receipt.distanceKm !== ''
    && Number.isSafeInteger(Number(receipt.distanceKm)) && Number(receipt.distanceKm) >= 0) {
    isRoutePending = false;
    setRouteStatus('Frete calculado e incluído no total.', 'success');
    updateFulfillmentUI();
    return;
  }

  receipt.distanceKm = '';
  receipt.routeAddress = '';
  isRoutePending = Boolean(address) && receipt.fulfillment === 'delivery';
  if (!address) {
    setRouteStatus('', '');
    persistReceipt();
    updateFulfillmentUI();
    return;
  }
  persistReceipt();
  if (!origin && !gpsLocation && address.length < 8) {
    isRoutePending = false;
    setRouteStatus('Informe rua, número, bairro e cidade para calcular o frete.', 'error');
    updateFulfillmentUI();
    return;
  }

  const routeOrigin = origin || (gpsLocation ? `${gpsLocation.latitude},${gpsLocation.longitude}` : address);
  setRouteStatus('Calculando o frete pela rota mais rápida…', 'loading');
  updateFulfillmentUI();
  routeTimer = window.setTimeout(async () => {
    if (requestId !== routeRequestId) return;
    isCalculatingRoute = true;
    updateFulfillmentUI();
    try {
      const route = await getFastestDrivingRoute(routeOrigin, {
        apiUrl: mapsRuntime.apiUrl,
        browserKey: mapsRuntime.browserKey,
      });
      if (requestId !== routeRequestId) return;
      receipt.distanceKm = route.distanceKm;
      receipt.routeAddress = address;
      deliveryAddress.setCustomValidity('');
      setRouteStatus('Frete calculado e incluído no total.', 'success');
      persistReceipt();
    } catch (error) {
      if (requestId !== routeRequestId) return;
      receipt.distanceKm = '';
      receipt.routeAddress = '';
      setRouteStatus(error.message || 'Não foi possível calcular o frete. Confira o endereço ou use sua localização.', 'error');
      persistReceipt();
    } finally {
      if (requestId === routeRequestId) {
        routeTimer = null;
        isCalculatingRoute = false;
        isRoutePending = false;
        updateFulfillmentUI();
      }
    }
  }, immediate ? 0 : 650);
}
function useCurrentLocation() {
  const status = $('#location-status');
  const showLocationError = (message) => {
    status.hidden = false;
    status.textContent = message;
    toast(message, 'error');
  };
  if (!navigator.geolocation) {
    showLocationError('GPS indisponível neste navegador. Você pode digitar o endereço manualmente.');
    return;
  }
  status.hidden = false;
  status.textContent = 'Obtendo sua localização…';
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    const latitude = Number(coords.latitude);
    const longitude = Number(coords.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      showLocationError('Não foi possível obter as coordenadas. Digite o endereço manualmente.');
      return;
    }
    gpsLocation = { latitude, longitude };
    receipt.fulfillment = 'delivery';
    const coordinateText = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
    const coordinateAddress = `Localização GPS: ${coordinateText}`;
    if (deliveryAddress) deliveryAddress.value = coordinateAddress;
    else receipt.address = coordinateAddress;
    receipt.distanceKm = '';
    receipt.routeAddress = '';
    updateFulfillmentUI();
    status.hidden = false;
    status.textContent = 'Localização adicionada. Calculando o frete pela rota mais rápida…';
    scheduleRouteCalculation({ immediate: true, origin: `${latitude},${longitude}` });
    toast('Localização adicionada ao pedido.');
  }, (error) => {
    if (error.code === 1) showLocationError('Permissão de localização negada. Digite o endereço manualmente ou permita o acesso ao GPS.');
    else if (error.code === 3) showLocationError('A localização demorou para responder. Tente novamente ou digite o endereço.');
    else showLocationError('Não foi possível obter sua localização. Digite o endereço manualmente.');
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
}

function openAdmin() {
  $('#admin-login-view').hidden = isAdmin;
  $('#admin-panel-view').hidden = !isAdmin;
  if (isAdmin) renderAdminProducts();
  showOverlay(adminBackdrop);
  if (!isAdmin) $('#admin-password').focus();
}
function renderAdminProducts() {
  $('#admin-product-list').innerHTML = products.length ? products.map((product) => {
    const available = isProductAvailable(product);
    const stockText = available ? `Estoque: ${product.stockQty} un.` : `Esgotado (${product.stockQty} un.)`;
    return `<div class="admin-product-row"><img src="${escapeAttribute(productImageUrl(product))}" alt=""><div><strong title="${escapeAttribute(product.name)}">${escapeHtml(product.name)}</strong><small>${escapeHtml(product.brand)} · ${formatBRL(product.price)}</small><span class="stock-qty-badge ${available ? 'in-stock' : 'out-of-stock'}">${stockText}</span></div><div class="row-actions"><button type="button" data-edit="${escapeAttribute(product.id)}">Editar</button><button type="button" data-delete="${escapeAttribute(product.id)}" aria-label="Excluir ${escapeAttribute(product.name)}">Excluir</button></div></div>`;
  }).join('') : '<p class="form-note">Nenhum produto cadastrado.</p>';
  renderAdminOrders();
}
function resetProductForm() {
  $('#product-form').reset();
  $('#edit-product-id').value = '';
  $('#product-form-heading').textContent = 'Novo produto';
  $('#save-product').textContent = 'Salvar produto';
  $('#cancel-edit').hidden = true;
  $('#stock-entry-wrap').hidden = true;
  $('#stock-entry-qty').value = '1';
}
function editProduct(id) {
  const product = products.find((item) => item.id === id);
  if (!product) return;
  $('#edit-product-id').value = product.id;
  $('#product-name').value = product.name;
  $('#product-brand').value = product.brand;
  $('#product-category').value = product.category;
  $('#product-price').value = product.price.toFixed(2);
  $('#product-description').value = product.description;
  $('#product-image').value = product.image && !product.image.includes('placehold.co') ? product.image : '';
  $('#product-in-stock').checked = product.inStock !== false;
  $('#product-stock-qty').value = String(product.stockQty);
  $('#stock-entry-wrap').hidden = false;
  $('#product-form-heading').textContent = 'Editar produto';
  $('#save-product').textContent = 'Salvar alterações';
  $('#cancel-edit').hidden = false;
  $('#product-name').focus();
}
function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `produto-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
async function saveProduct(event) {
  event.preventDefault();
  const existingId = $('#edit-product-id').value;
  const raw = {
    id: existingId || makeId(),
    name: $('#product-name').value,
    brand: $('#product-brand').value,
    category: $('#product-category').value,
    price: $('#product-price').value,
    description: $('#product-description').value,
    image: $('#product-image').value,
    inStock: $('#product-in-stock').checked,
    stockQty: $('#product-stock-qty').value,
  };
  try {
    const product = normalizeProduct(raw, products.length);
    if (existingId) products = products.map((item) => item.id === existingId ? product : item);
    else products = [product, ...products];
    await saveRemoteProduct(product);
    products = await fetchProducts();
    resetProductForm();
    renderAll();
    renderAdminProducts();
    toast(existingId ? 'Produto atualizado no catálogo remoto.' : 'Produto cadastrado no catálogo remoto.');
  } catch (error) { if (existingId) products = await fetchProducts().catch(() => products); else products = products.filter((item) => item.id !== raw.id); toast(error.message || 'Confira os dados do produto.', 'error'); }
}
async function addStockEntry() {
  const id = $('#edit-product-id').value;
  const addition = Number($('#stock-entry-qty').value);
  const product = products.find((item) => item.id === id);
  if (!product) { toast('Abra um produto cadastrado para somar estoque.', 'error'); return; }
  if (!Number.isSafeInteger(addition) || addition <= 0) { toast('Informe uma quantidade inteira maior que zero.', 'error'); return; }
  if (!Number.isSafeInteger(product.stockQty + addition)) { toast('A quantidade informada é muito alta.', 'error'); return; }
  let stockQty;
  try { stockQty = await addRemoteStock(id, addition); products = await fetchProducts(); } catch (error) { toast(error.message || 'Falha ao salvar estoque.', 'error'); return; }
  $('#product-stock-qty').value = String(stockQty);
  $('#product-in-stock').checked = true;
  $('#stock-entry-qty').value = '1';
  renderAll();
  renderAdminProducts();
  toast(`Estoque atualizado: ${stockQty} unidade(s).`);
}
function exportProducts() {
  const data = JSON.stringify(products, null, 2);
  const file = new Blob([data], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'produtos-titaniumvonixx.json';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return data;
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed'; field.style.opacity = '0';
    document.body.append(field); field.select();
    const copied = document.execCommand('copy'); field.remove();
    return copied;
  }
}
async function applyImportedProducts() {
  try {
    const parsed = JSON.parse($('#import-json').value);
    if (!Array.isArray(parsed)) throw new TypeError('O JSON precisa ser uma lista (array) de produtos.');
    const next = parsed.map((product, index) => normalizeProduct(product, index));
    if (new Set(next.map((product) => product.id)).size !== next.length) throw new TypeError('Há IDs repetidos no arquivo JSON.');
    products = next;
    cart = Object.fromEntries(Object.entries(cart).filter(([id]) => products.some((product) => product.id === id)));
    await replaceProducts(products);
    products = await fetchProducts(); persistCart();
    renderAll(); renderAdminProducts();
    toast(`Importação remota concluída: ${products.length} produto(s).`);
  } catch (error) { toast(error.message || 'JSON inválido.', 'error'); }
}
function loadPixFields() {
  $('#pix-key').value = pixConfig.key || '';
  $('#pix-name').value = pixConfig.name || '';
  $('#pix-city').value = pixConfig.city || '';
}
function renderCheckoutSummary(order) {
  const method = order.fulfillment === 'pickup' ? 'Retirada na Loja' : 'Entrega';
  const lines = order.items.map(({ product, quantity }) => `<div class="summary-line"><span>${quantity} × ${escapeHtml(product.name)}</span><strong>${formatBRL(product.price * quantity)}</strong></div>`).join('');
  const freight = order.shipping || calculateShipping({ fulfillment: order.fulfillment, distanceKm: receipt.distanceKm });
  const freightDisplay = getFreightSummary({ fulfillment: order.fulfillment, shipping: freight, distanceKm: order.distanceKm ?? receipt.distanceKm });
  const mapsUrl = getMapsUrl(order);
  const mapLink = `<a href="${escapeAttribute(mapsUrl)}" target="_blank" rel="noopener noreferrer">${order.fulfillment === 'pickup' ? 'Ver loja no Google Maps' : 'Ver localização no Google Maps'} ↗</a>`;
  const receiving = order.fulfillment === 'delivery'
    ? `<div class="summary-line"><span>Endereço de entrega</span><strong>${escapeHtml(order.address)}</strong></div><div class="summary-line"><span>Mapa</span><strong>${mapLink}</strong></div>`
    : `<div class="summary-line"><span>Endereço da loja</span><strong>Av. Bernardo Manuel 10371 loja B</strong></div><div class="summary-line"><span>Horário</span><strong>Seg à sexta: 8h às 18h | Sábado: 8h às 15h</strong></div><div class="summary-line"><span>Mapa</span><strong>${mapLink}</strong></div>`;
  const notes = order.fulfillment === 'delivery' && order.notes ? `<div class="summary-line"><span>Observação para a entrega</span><strong>${escapeHtml(order.notes)}</strong></div>` : '';
  $('#checkout-order-summary').innerHTML = `<div class="summary-lines">${lines}<div class="summary-line"><span>Subtotal dos produtos</span><strong>${formatBRL(order.subtotal ?? calculateTotal(order.items))}</strong></div><div class="summary-line"><span>${escapeHtml(freightDisplay.label)}</span><strong>${formatBRL(freightDisplay.amount)}</strong></div><div class="summary-line"><span>Recebimento</span><strong>${method}</strong></div>${receiving}${notes}<div class="summary-line summary-total"><span>Total a pagar (Produtos + Frete)</span><strong>${formatBRL(order.total)}</strong></div></div>`;
}
function renderPaymentFinancialSummary(order) {
  const freight = order.shipping || calculateShipping({ fulfillment: order.fulfillment, distanceKm: order.distanceKm ?? receipt.distanceKm });
  const freightDisplay = getFreightSummary({ fulfillment: order.fulfillment, shipping: freight, distanceKm: order.distanceKm ?? receipt.distanceKm });
  const subtotal = Number(order.subtotal ?? calculateTotal(order.items));
  const total = Number(order.total ?? subtotal + freightDisplay.amount);
  return `<section class="payment-breakdown" aria-label="Resumo financeiro do pedido"><h3>Resumo financeiro</h3><div class="summary-line"><span>Subtotal dos produtos</span><strong>${formatBRL(subtotal)}</strong></div><div class="summary-line"><span>${escapeHtml(freightDisplay.label)}</span><strong>${formatBRL(freightDisplay.amount)}</strong></div><div class="summary-line summary-total"><span>Total a pagar (Produtos + Frete)</span><strong>${formatBRL(total)}</strong></div></section>`;
}
function startCheckout() {
  if (!validateReceipt()) return;
  pendingOrder = orderSnapshot();
  checkoutForm.reset();
  checkoutForm.hidden = false;
  pixPanel.hidden = true;
  cardPanel.hidden = true;
  checkoutSuccess.hidden = true;
  $('#customer-name').value = currentUser?.name || '';
  renderCheckoutSummary(pendingOrder);
  showOverlay(checkoutBackdrop);
}
async function showPixPanel() {
  const name = $('#customer-name').value.trim();
  pendingOrder = { ...pendingOrder, customerName: name };
  if (!pendingOrder.pendingOrderId) pendingOrder.pendingOrderId = await createPendingOrder(pendingOrder, 'Pix');
  renderCheckoutSummary(pendingOrder);
  checkoutForm.hidden = true;
  pixPanel.hidden = false;
  const cleanName = String(pixConfig.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().slice(0, 25);
  const cleanCity = String(pixConfig.city || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().slice(0, 15);
  if (!pixConfig.key || !cleanName.trim() || !cleanCity.trim()) {
    pixPanel.innerHTML = `${renderPaymentFinancialSummary(pendingOrder)}<div class="demo-alert"><strong>Pix ainda não configurado.</strong> A loja precisa salvar a chave aleatória, o nome do recebedor e a cidade no painel Admin. Não gere nem pague um código até confirmar esses dados com a loja.</div><a class="button-whatsapp full-button" href="${WHATSAPP}?text=${encodeURIComponent('Olá! Gostaria de confirmar os dados para pagamento via Pix na TitaniumVonixx.')}" target="_blank" rel="noopener noreferrer">Consultar a loja no WhatsApp ↗</a><button class="button-quiet full-button" type="button" data-back-payment>Voltar às opções</button>`;
    return;
  }
  try {
    pixPayload = buildPixPayload({ key: pixConfig.key, receiverName: pixConfig.name, city: pixConfig.city, amount: pendingOrder.total });
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(pixPayload)}`;
    const freightDisplay = getFreightSummary({ fulfillment: pendingOrder.fulfillment, shipping: pendingOrder.shipping, distanceKm: pendingOrder.distanceKm ?? receipt.distanceKm });
    const proofText = `Olá! Segue o comprovante do pedido na TitaniumVonixx.\nSubtotal dos produtos: ${formatBRL(pendingOrder.subtotal)}\n${freightDisplay.text}\nTotal a pagar (Produtos + Frete): ${formatBRL(pendingOrder.total)}\nNome: ${pendingOrder.customerName}.`;
    pixPanel.innerHTML = `<div class="pix-result">${renderPaymentFinancialSummary(pendingOrder)}<span class="modal-kicker">PIX COPIA E COLA</span><img src="${qrUrl}" alt="QR Code Pix de ${formatBRL(pendingOrder.total)}" width="220" height="220"><h3>${formatBRL(pendingOrder.total)}</h3><p>Recebedor: <strong>${escapeHtml(pixConfig.name)}</strong><br>Confira nome e valor no aplicativo do seu banco antes de pagar.</p><label class="field-label w-full text-left" for="pix-code-field">Código Pix</label><textarea class="form-control pix-code" id="pix-code-field" readonly rows="4">${escapeHtml(pixPayload)}</textarea><button class="button-primary full-button" id="copy-pix-code" type="button">Copiar Código Pix</button><a class="button-whatsapp full-button" href="${WHATSAPP}?text=${encodeURIComponent(proofText)}" target="_blank" rel="noopener noreferrer">Enviar Comprovante no WhatsApp ↗</a><button class="button-quiet full-button" type="button" data-back-payment>Voltar às opções</button></div>`;
    const qrImage = $('img', pixPanel);
    qrImage.addEventListener('error', () => { qrImage.alt = 'QR Code indisponível no momento. Use o código Pix Copia e Cola abaixo.'; qrImage.style.display = 'none'; });
  } catch (error) {
    pixPanel.innerHTML = `${renderPaymentFinancialSummary(pendingOrder)}<div class="demo-alert"><strong>Não foi possível montar o código Pix.</strong> ${escapeHtml(error.message)}</div><button class="button-quiet full-button" type="button" data-back-payment>Voltar às opções</button>`;
  }
}
async function showCardPanel() {
  pendingOrder = { ...pendingOrder, customerName: $('#customer-name').value.trim() };
  if (!pendingOrder.pendingOrderId) pendingOrder.pendingOrderId = await createPendingOrder(pendingOrder, 'Cartão demonstrativo');
  renderCheckoutSummary(pendingOrder);
  checkoutForm.hidden = true;
  cardPanel.reset();
  $('#card-order-breakdown').innerHTML = renderPaymentFinancialSummary(pendingOrder);
  cardPanel.hidden = false;
}
function completeCardDemo() {
  // Não envia nem persiste os campos do cartão; a confirmação é deliberadamente apenas visual.
  cardPanel.reset();
  cardPanel.hidden = true;
  checkoutForm.hidden = true;
  pixPanel.hidden = true;
  showOrderSuccess(pendingOrder);
}
function showOrderSuccess(order) {
  const text = `${buildOrderMessage(order)}\n\nPedido demonstrativo: nenhum pagamento foi processado. Vou confirmar os próximos passos pelo WhatsApp.`;
  renderCheckoutSummary(order);
  $('#success-summary').innerHTML = $('#checkout-order-summary').innerHTML;
  $('#success-whatsapp').href = `${WHATSAPP}?text=${encodeURIComponent(text)}`;
  checkoutSuccess.hidden = false;
  cart = {};
  persistCart();
  renderCart();
}
function renderAll() {
  renderFilters();
  renderProducts();
  renderCart();
}

// Busca sincronizada entre cabeçalho desktop, busca móvel e catálogo.
['#search-input', '#search-input-mobile', '#search-input-catalog'].forEach((selector) => {
  $(selector)?.addEventListener('input', (event) => setSearch(event.target.value));
});
$('#cart-open').addEventListener('click', openCart);
$('#account-trigger').addEventListener('click', () => {
  if (!currentUser) { openAccountModal(); return; }
  accountMenu.hidden = !accountMenu.hidden;
  updateAccountHeader();
});
$('#admin-dashboard-link')?.addEventListener('click', () => {
  writeSessionFlag(ADMIN_STORE_VISIT_KEY, false);
  writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
});
accountMenu.addEventListener('click', (event) => {
  const action = event.target.closest('[data-account-action]')?.dataset.accountAction;
  if (action === 'profile') openProfileModal();
  if (action === 'logout') logoutCustomer();
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.account-wrap') && !accountMenu.hidden) {
    accountMenu.hidden = true;
    updateAccountHeader();
  }
});
window.addEventListener('resize', updateAccountHeader);
$('#auth-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-auth-tab]');
  if (tab) switchAccountTab(tab.dataset.authTab);
});
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); clearAccountFeedback();
  beginExplicitLogin();
  const { data, error } = await supabase.auth.signInWithPassword({ email: normalizeEmail($('#login-email').value), password: $('#login-password').value });
  if (error) { writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false); showAccountFeedback('login-feedback', 'E-mail ou senha não conferem. Confira seus dados e tente novamente.', true); return; }
  try { await finishCustomerLogin(await fetchProfile(data.user)); }
  catch (profileError) { showAccountFeedback('login-feedback', profileError.message || 'Não foi possível carregar seu perfil.', true); }
});
$('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault(); clearAccountFeedback();
  beginExplicitLogin();
  const name = $('#register-name').value.trim();
  const phone = $('#register-phone').value.trim();
  const address = $('#register-address').value.trim();
  const { data, error } = await supabase.auth.signUp({
    email: normalizeEmail($('#register-email').value),
    password: $('#register-password').value,
    options: { data: { nome_completo: name, whatsapp: phone, endereco_padrao: address } },
  });
  if (error) { writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false); showAccountFeedback('register-feedback', error.message || 'Não foi possível criar sua conta.', true); return; }
  if (!data.session) { writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false); showAccountFeedback('register-feedback', 'Cadastro iniciado. Confirme seu e-mail e depois entre na conta.', false); return; }
  try { await finishCustomerLogin(await fetchProfile(data.user)); }
  catch (profileError) { showAccountFeedback('register-feedback', profileError.message || 'Conta criada, mas não foi possível ler seu perfil.', true); }
});
$('#social-buttons').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-social-provider]');
  if (!button) return;
  const provider = { microsoft: 'azure', google: 'google', apple: 'apple' }[button.dataset.socialProvider];
  beginExplicitLogin();
  const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.href } });
  if (error) { writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false); toast(`Não foi possível iniciar o acesso social. Habilite o provedor ${provider} no Supabase Auth.`, 'error'); }
});
$('#profile-form').addEventListener('submit', async (event) => {
  event.preventDefault(); if (!currentUser) return;
  const updated = { ...currentUser, name: $('#profile-name').value.trim(), phone: $('#profile-phone').value.trim(), defaultAddress: $('#profile-address').value.trim() };
  try {
    currentUser = await saveProfile(updated);
    applyAccountDefaults(true); updateAccountHeader(); renderCart();
    await loadCustomerOrders(); hideOverlay(accountBackdrop); toast('Seus dados foram atualizados no Supabase.');
  } catch (error) { showAccountFeedback('profile-feedback', error.message || 'Não foi possível atualizar o perfil.', true); }
});
$('#product-grid').addEventListener('click', (event) => {
  const whatsappLink = event.target.closest('[data-buy-whatsapp]');
  if (whatsappLink) {
    event.preventDefault();
    const product = products.find((item) => item.id === whatsappLink.dataset.buyWhatsapp);
    if (!remoteReady) { toast('O catálogo remoto está indisponível no momento.', 'error'); return; }
    if (!product || !isProductAvailable(product)) { toast('Indisponível no momento.', 'error'); renderProducts(); return; }
    cart[product.id] = Math.max(1, cart[product.id] || 0); persistCart(); openCart();
    toast('Informe o recebimento e finalize pelo WhatsApp para registrar o pedido.');
    return;
  }
  const button = event.target.closest('[data-add-to-cart]');
  if (button) addToCart(button.dataset.addToCart);
});
filterList.addEventListener('click', (event) => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  activeFilter = button.dataset.filter;
  renderFilters(); renderProducts();
});
$('#clear-filters').addEventListener('click', () => { activeFilter = 'all'; setSearch(''); renderFilters(); });
productGrid.addEventListener('error', (event) => {
  if (event.target.matches('.product-image') && !event.target.dataset.fallback) {
    event.target.dataset.fallback = '1';
    event.target.src = placeholderFor(event.target.alt || 'Produto');
  }
}, true);
cartItemsNode.addEventListener('click', (event) => {
  const closeButton = event.target.closest('[data-close="cart"]');
  const quantityButton = event.target.closest('[data-qty]');
  const removeButton = event.target.closest('[data-remove]');
  if (closeButton) { hideOverlay(cartBackdrop); return; }
  if (quantityButton) {
    const id = quantityButton.dataset.id;
    cart[id] = (cart[id] || 0) + Number(quantityButton.dataset.qty);
    if (cart[id] <= 0) delete cart[id];
    persistCart(); renderCart();
  }
  if (removeButton) { delete cart[removeButton.dataset.remove]; persistCart(); renderCart(); toast('Produto removido do carrinho.'); }
});
fulfillmentTabs.forEach((tab) => tab.addEventListener('click', () => {
  receipt.fulfillment = tab.dataset.fulfillment;
  if (receipt.fulfillment === 'pickup') {
    routeRequestId += 1;
    if (routeTimer) window.clearTimeout(routeTimer);
    routeTimer = null;
    isRoutePending = false;
    isCalculatingRoute = false;
    setRouteStatus('', '');
  }
  updateFulfillmentUI();
  persistReceipt();
  const address = readValue(deliveryAddress, receipt.address).trim();
  if (receipt.fulfillment === 'delivery' && address && receipt.routeAddress !== address) {
    scheduleRouteCalculation({ immediate: true });
  }
}));
$('#use-location').addEventListener('click', useCurrentLocation);
deliveryAddress?.addEventListener('input', () => {
  deliveryAddress.setCustomValidity('');
  if (gpsLocation) {
    const coordinates = `${gpsLocation.latitude.toFixed(6)}, ${gpsLocation.longitude.toFixed(6)}`;
    if (!readValue(deliveryAddress).includes(coordinates)) gpsLocation = null;
  }
  scheduleRouteCalculation();
});
orderNotes?.addEventListener('input', persistReceipt);
$('#cart-whatsapp').addEventListener('click', async (event) => {
  event.preventDefault();
  if (!validateReceipt()) return;
  const popup = window.open('about:blank', '_blank');
  const order = orderSnapshot(currentUser?.name || '');
  try {
    await createPendingOrder(order, 'WhatsApp');
    const href = `${WHATSAPP}?text=${encodeURIComponent(buildOrderMessage(order))}`;
    if (popup) popup.location.href = href; else window.location.href = href;
  }
  catch { popup?.close(); }
});
$('#checkout-open').addEventListener('click', startCheckout);
$('#admin-login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('#admin-password');
  try {
    const submittedHash = await sha256Hex(password.value);
    if (submittedHash !== ADMIN_PASSWORD_HASH) { toast('Senha incorreta.', 'error'); password.select(); return; }
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) { toast('Entre primeiro com a conta de administrador cadastrada no Supabase.', 'error'); openAccountModal(); return; }
    currentUser = await fetchProfile(user);
    if (!currentUser?.isAdmin) { toast('Esta conta não tem perfil de administrador no Supabase.', 'error'); return; }
    isAdmin = true;
    password.value = '';
    $('#admin-login-view').hidden = true;
    $('#admin-panel-view').hidden = false;
    loadPixFields(); renderAdminProducts(); await refreshAdminOrders();
  } catch {
    toast('Não foi possível verificar a senha neste navegador. Use um navegador atualizado em uma conexão segura.', 'error');
  }
});
$('#admin-logout').addEventListener('click', () => { isAdmin = false; $('#admin-login-view').hidden = false; $('#admin-panel-view').hidden = true; $('#admin-password').value = ''; toast('Você saiu do painel.'); });
$('#product-form').addEventListener('submit', saveProduct);
$('#cancel-edit').addEventListener('click', resetProductForm);
$('#product-stock-qty').addEventListener('input', () => {
  const quantity = Number($('#product-stock-qty').value);
  if (Number.isSafeInteger(quantity) && quantity >= 0) $('#product-in-stock').checked = quantity > 0;
});
$('#product-in-stock').addEventListener('change', () => {
  const quantity = Number($('#product-stock-qty').value);
  if (!$('#product-in-stock').checked) $('#product-stock-qty').value = '0';
  else if (!(Number.isSafeInteger(quantity) && quantity > 0)) $('#product-stock-qty').value = '1';
});
$('#add-stock-entry').addEventListener('click', addStockEntry);
$('#admin-product-list').addEventListener('click', async (event) => {
  const edit = event.target.closest('[data-edit]');
  const remove = event.target.closest('[data-delete]');
  if (edit) editProduct(edit.dataset.edit);
  if (remove) {
    const product = products.find((item) => item.id === remove.dataset.delete);
    if (!product || !window.confirm(`Excluir “${product.name}”?`)) return;
    try { await deleteRemoteProduct(product.id); products = await fetchProducts(); delete cart[product.id]; persistCart(); renderAll(); renderAdminProducts(); resetProductForm(); toast('Produto excluído do catálogo remoto.'); } catch (error) { toast(error.message || 'Falha ao excluir o produto.', 'error'); }
  }
});
$('#pending-orders-list').addEventListener('click', (event) => {
  const confirmButton = event.target.closest('[data-confirm-order]');
  const cancelButton = event.target.closest('[data-cancel-order]');
  if (confirmButton) void settlePendingOrder(confirmButton.dataset.confirmOrder, true);
  if (cancelButton) void settlePendingOrder(cancelButton.dataset.cancelOrder, false);
});
$('#pending-orders-status-filter').addEventListener('change', renderAdminOrders);
$('#restore-products').addEventListener('click', async () => {
  if (!window.confirm('Restaurar os seis produtos padrão? Isso substituirá o catálogo atual.')) return;
  try { await replaceProducts(cloneInitial()); products = await fetchProducts(); cart = {}; persistCart(); renderAll(); renderAdminProducts(); resetProductForm(); toast('Catálogo padrão restaurado remotamente.'); } catch (error) { toast(error.message || 'Falha ao restaurar o catálogo.', 'error'); }
});
$('#export-json').addEventListener('click', () => { exportProducts(); toast('Arquivo produtos-titaniumvonixx.json exportado.'); });
$('#copy-json').addEventListener('click', async () => { toast(await copyText(JSON.stringify(products, null, 2)) ? 'JSON copiado.' : 'Não foi possível copiar o JSON.', 'success'); });
$('#import-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try { $('#import-json').value = await file.text(); toast('Arquivo carregado. Confira o JSON e clique em Validar e importar.'); }
  catch { toast('Não foi possível ler o arquivo.', 'error'); }
});
$('#import-json-button').addEventListener('click', () => void applyImportedProducts());
$('#pix-form').addEventListener('submit', (event) => {
  event.preventDefault();
  pixConfig = { key: $('#pix-key').value.trim(), name: $('#pix-name').value.trim(), city: $('#pix-city').value.trim() };
  writeStorage(PIX_KEY, pixConfig);
  toast('Dados Pix salvos neste navegador. Confira no seu banco antes de receber pagamentos.');
});
checkoutForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  pendingOrder = { ...pendingOrder, customerName: $('#customer-name').value.trim() };
  const method = $('input[name="payment-method"]:checked')?.value;
  try { if (method === 'card') await showCardPanel(); else await showPixPanel(); } catch { /* Erro já comunicado pelo registro remoto. */ }
});
cardPanel.addEventListener('submit', (event) => { event.preventDefault(); completeCardDemo(); });
cardPanel.addEventListener('input', (event) => {
  if (event.target.id === 'card-number') event.target.value = event.target.value.replace(/\D/g, '').slice(0, 19).replace(/(.{4})/g, '$1 ').trim();
  if (event.target.id === 'card-expiry') {
    const digits = event.target.value.replace(/\D/g, '').slice(0, 4);
    event.target.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
  }
  if (event.target.id === 'card-cvv') event.target.value = event.target.value.replace(/\D/g, '').slice(0, 4);
});
$('#checkout-backdrop').addEventListener('click', async (event) => {
  if (event.target.closest('[data-back-payment]')) {
    pixPanel.hidden = true; cardPanel.hidden = true; checkoutForm.hidden = false; $('#customer-name').value = pendingOrder?.customerName || '';
  }
  if (event.target.closest('#copy-pix-code')) toast(await copyText(pixPayload) ? 'Código Pix copiado.' : 'Não foi possível copiar o código Pix.', 'success');
  if (event.target.closest('#continue-shopping')) { hideOverlay(checkoutBackdrop); if (!cartBackdrop.hidden) hideOverlay(cartBackdrop); document.querySelector('#catalogo').scrollIntoView({ behavior: 'smooth' }); }
});
$('#success-whatsapp').addEventListener('click', () => {
  if (pendingOrder && !pendingOrder.pendingOrderId) void createPendingOrder(pendingOrder, 'WhatsApp').catch(() => {});
});
$$('[data-close]').forEach((button) => button.addEventListener('click', () => {
  const targets = { cart: cartBackdrop, admin: adminBackdrop, checkout: checkoutBackdrop, account: accountBackdrop };
  const target = targets[button.dataset.close];
  if (target) hideOverlay(target);
}));
[cartBackdrop, adminBackdrop, checkoutBackdrop, accountBackdrop].forEach((overlay) => overlay.addEventListener('click', (event) => {
  if (event.target === overlay) hideOverlay(overlay);
}));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!accountBackdrop.hidden) hideOverlay(accountBackdrop);
    else if (!checkoutBackdrop.hidden) hideOverlay(checkoutBackdrop);
    else if (!adminBackdrop.hidden) hideOverlay(adminBackdrop);
    else if (!cartBackdrop.hidden) hideOverlay(cartBackdrop);
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    const input = window.matchMedia('(min-width: 768px)').matches ? $('#search-input') : $('#search-input-mobile');
    input?.focus();
  }
});
supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') { currentUser = null; pendingOrders = []; isAdmin = false; writeSessionFlag(ADMIN_STORE_VISIT_KEY, false); writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false); $('#admin-login-view').hidden = false; $('#admin-panel-view').hidden = true; updateAccountHeader(); renderCart(); }
  else if (session?.user && ['SIGNED_IN','INITIAL_SESSION','TOKEN_REFRESHED','USER_UPDATED'].includes(event)) {
    queueMicrotask(async () => {
      try {
        currentUser = await fetchProfile(session.user);
        if (currentUser?.isAdmin === true && consumeAdminLoginIntent()) { redirectAdminDashboard(); return; }
        if (currentUser?.isAdmin !== true) writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
        updateAccountHeader(); applyAccountDefaults(); renderCart(); await loadCustomerOrders();
      }
      catch (error) { console.error('Falha ao carregar perfil:', error); }
    });
  }
});
async function initializeRemoteData() {
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) throw error;
    products = await fetchProducts();
    remoteReady = true;
    renderAll();
    if (session?.user) {
      currentUser = await fetchProfile(session.user); updateAccountHeader(); applyAccountDefaults();
      if (currentUser?.isAdmin === true && consumeAdminLoginIntent()) { redirectAdminDashboard(); return; }
      if (currentUser?.isAdmin !== true) writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
      await loadCustomerOrders();
    } else writeSessionFlag(ADMIN_LOGIN_INTENT_KEY, false);
    if (isAdmin) await refreshAdminOrders();
    supabase.channel('titanium-products').on('postgres_changes', { event: '*', schema: 'public', table: 'produtos' }, async () => {
      try { products = await fetchProducts(); renderAll(); if (isAdmin) renderAdminProducts(); }
      catch (error) { toast(error.message || 'Falha ao sincronizar o catálogo.', 'error'); }
    }).subscribe();
    supabase.channel('titanium-orders').on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, async () => {
      if (isAdmin) await refreshAdminOrders().catch((error) => toast(error.message || 'Falha ao atualizar pedidos.', 'error'));
      if (currentUser) await loadCustomerOrders();
    }).subscribe();
  } catch (error) {
    remoteReady = false;
    renderAll();
    console.error('Supabase não disponível:', error);
    toast(`Supabase não configurado ou indisponível: ${error.message || 'verifique setup.sql'}`, 'error');
  }
}
$('#current-year').textContent = String(new Date().getFullYear());
writeValue(deliveryAddress, receipt.address || '');
writeValue(orderNotes, receipt.notes || '');
// Distância de rota é mantida apenas no estado interno; não há controle visível no checkout.
updateAccountHeader();
renderAll();
if (new URLSearchParams(window.location.search).get('tvx_painel') === '8526') openAdmin();
void initializeRemoteData();
