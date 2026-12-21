// CakeCart storefront — vanilla ES module, no build step.

const CART_KEY = 'cakecart:cart:v1';

const state = {
  config: null,
  products: [],
  cart: readCart(),
  category: 'all',
  query: '',
  view: null,
  detailId: null,
  order: null,
  paymentNotice: null,
  checkoutDraft: { name: '', phone: '', address: '', instructions: '', method: null },
  fieldErrors: {},
  busy: false,
  formError: '',
  pollTimer: null,
};

// ---------- helpers ----------

const $ = (id) => document.getElementById(id);

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function money(value) {
  const n = Number(value) || 0;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function discountPct(price, mrp) {
  if (!mrp || mrp <= price) return 0;
  return Math.round((1 - price / mrp) * 100);
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

let toastTimer = null;
function toast(message, type = '') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast ${type}`.trim();
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

// ---------- cart persistence ----------

function readCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((l) => l && typeof l.productId === 'string' && Number.isInteger(l.qty) && l.qty > 0)
      .map((l) => ({ productId: l.productId, qty: Math.min(l.qty, 20) }));
  } catch {
    return [];
  }
}

function writeCart() {
  try { localStorage.setItem(CART_KEY, JSON.stringify(state.cart)); } catch { /* storage unavailable */ }
}

const productById = (id) => state.products.find((p) => p.id === id) || null;
const cartQty = (id) => state.cart.find((l) => l.productId === id)?.qty || 0;

function setCartQty(id, qty) {
  const product = productById(id);
  if (!product) return;
  const max = Math.min(20, product.stock);
  const next = Math.max(0, Math.min(qty, max));
  const existing = state.cart.find((l) => l.productId === id);
  if (next === 0) {
    state.cart = state.cart.filter((l) => l.productId !== id);
  } else if (existing) {
    existing.qty = next;
  } else {
    state.cart.push({ productId: id, qty: next });
  }
  writeCart();
  renderCartBar();
  if (state.view) renderSheet();
}

function cartSummary() {
  const lines = [];
  for (const line of state.cart) {
    const product = productById(line.productId);
    if (!product || !product.available) continue;
    const qty = Math.min(line.qty, product.stock);
    if (qty < 1) continue;
    lines.push({ product, qty, lineTotal: Math.round(product.price * qty * 100) / 100 });
  }
  const subtotal = Math.round(lines.reduce((s, l) => s + l.lineTotal, 0) * 100) / 100;
  const mrpTotal = Math.round(lines.reduce((s, l) => s + (l.product.mrp || l.product.price) * l.qty, 0) * 100) / 100;
  const store = state.config?.store || { deliveryFee: 29, freeDeliveryAbove: 499 };
  const deliveryFee = lines.length === 0 || subtotal >= store.freeDeliveryAbove ? 0 : store.deliveryFee;
  const total = Math.round((subtotal + deliveryFee) * 100) / 100;
  const count = lines.reduce((s, l) => s + l.qty, 0);
  return { lines, subtotal, mrpTotal, savings: Math.round((mrpTotal - subtotal) * 100) / 100, deliveryFee, total, count };
}

// ---------- catalog ----------

function visibleProducts() {
  const q = state.query.trim().toLowerCase();
  return state.products.filter((p) => {
    if (state.category !== 'all' && p.category !== state.category) return false;
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || p.category.includes(q);
  });
}

function renderChips() {
  const cats = [{ id: 'all', label: 'All', emoji: '✨' }, ...(state.config?.store?.categories || [])];
  $('categoryChips').innerHTML = cats.map((c) => `
    <button class="chip" type="button" data-category="${esc(c.id)}" aria-pressed="${state.category === c.id}">
      <span aria-hidden="true">${esc(c.emoji)}</span>${esc(c.label)}
    </button>`).join('');
}

function mediaHtml(product, alt = true) {
  if (product.imageUrl) return `<img src="${esc(product.imageUrl)}" alt="${alt ? esc(product.name) : ''}" loading="lazy" />`;
  return `<span aria-hidden="true">${esc(product.emoji || '🍰')}</span>`;
}

function stepperHtml(id, qty, small = false) {
  return `<div class="stepper${small ? ' small' : ''}">
    <button type="button" data-action="dec" data-id="${esc(id)}" aria-label="Decrease quantity">−</button>
    <span class="qty" aria-label="Quantity">${qty}</span>
    <button type="button" data-action="inc" data-id="${esc(id)}" aria-label="Increase quantity">+</button>
  </div>`;
}

function cardHtml(p) {
  const qty = cartQty(p.id);
  const out = p.stock <= 0;
  const off = discountPct(p.price, p.mrp);
  const lowStock = !out && p.stock <= 5;
  return `
  <article class="card" data-id="${esc(p.id)}">
    <button class="card-media" type="button" data-action="detail" data-id="${esc(p.id)}" aria-label="View ${esc(p.name)}">
      ${mediaHtml(p)}
      ${p.featured ? '<span class="badge best">Bestseller</span>' : ''}
      ${off > 0 ? `<span class="badge" style="left:auto;right:8px">${off}% off</span>` : ''}
    </button>
    <div class="card-body">
      <h3 class="card-name" data-action="detail" data-id="${esc(p.id)}">${esc(p.name)}</h3>
      <span class="card-unit">${esc(p.unit || '')}</span>
      <p class="card-desc">${esc(p.description)}</p>
      <div class="price-row">
        <span class="price">${money(p.price)}</span>
        ${off > 0 ? `<span class="mrp">${money(p.mrp)}</span><span class="off">${off}% off</span>` : ''}
      </div>
      <div class="card-foot">
        ${out
    ? '<span class="stock-note">Out of stock</span>'
    : (lowStock ? `<span class="stock-note">Only ${p.stock} left</span>` : '<span></span>')}
        ${out
    ? '<button class="add-btn" type="button" disabled>ADD</button>'
    : (qty > 0
      ? stepperHtml(p.id, qty)
      : `<button class="add-btn" type="button" data-action="add" data-id="${esc(p.id)}">ADD</button>`)}
      </div>
    </div>
  </article>`;
}

function renderCatalog() {
  const items = visibleProducts();
  $('productGrid').innerHTML = items.map(cardHtml).join('');
  const catLabel = state.config?.store?.categories?.find((c) => c.id === state.category)?.label;
  $('catalogTitle').textContent = state.query
    ? `Results for “${state.query.trim()}”`
    : (state.category === 'all' ? 'All bakes' : (catLabel || 'Bakes'));
  $('productCount').textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
  $('emptyState').hidden = items.length > 0;
}

function renderCartBar() {
  const summary = cartSummary();
  const bar = $('cartBar');
  bar.hidden = summary.count === 0;
  $('cartBarCount').textContent = `${summary.count} item${summary.count === 1 ? '' : 's'}`;
  $('cartBarTotal').textContent = money(summary.total);
}

// ---------- sheet views ----------

function openSheet(view, { title } = {}) {
  state.view = view;
  $('overlay').hidden = false;
  document.body.style.overflow = 'hidden';
  $('sheetTitle').textContent = title || sheetTitleFor(view);
  renderSheet();
}

function closeSheet() {
  state.view = null;
  $('overlay').hidden = true;
  document.body.style.overflow = '';
  stopPolling();
  $('sheetBody').innerHTML = '';
}

function sheetTitleFor(view) {
  switch (view) {
    case 'cart': return 'Your cart';
    case 'checkout': return 'Checkout';
    case 'track': return 'Order status';
    case 'product': return 'Product details';
    default: return '';
  }
}

function renderSheet() {
  const body = $('sheetBody');
  $('sheetTitle').textContent = sheetTitleFor(state.view);
  $('sheetBack').hidden = !(state.view === 'checkout');
  if (state.view === 'cart') body.innerHTML = cartViewHtml();
  else if (state.view === 'checkout') body.innerHTML = checkoutViewHtml();
  else if (state.view === 'track') body.innerHTML = trackViewHtml();
  else if (state.view === 'product') body.innerHTML = productViewHtml();
  else body.innerHTML = '';
  body.scrollTop = 0;
  bindSheet();
}

function bindSheet() {
  const body = $('sheetBody');
  if (state.view === 'checkout') {
    const form = body.querySelector('#checkoutForm');
    if (form) form.addEventListener('submit', handlePlaceOrder);
    body.querySelectorAll('input[name="method"]').forEach((input) => {
      input.addEventListener('change', () => {
        state.checkoutDraft.method = input.value;
        renderSheet();
      });
    });
    ['name', 'phone', 'address', 'instructions'].forEach((field) => {
      const input = body.querySelector(`#c_${field}`);
      if (input) input.addEventListener('input', () => { state.checkoutDraft[field] = input.value; });
    });
  }
}

function cartViewHtml() {
  const summary = cartSummary();
  if (summary.lines.length === 0) {
    return `<div class="empty">
      <p class="empty-emoji" aria-hidden="true">🛒</p>
      <h3>Your cart is empty</h3>
      <p class="muted">Add a cake or a box of cookies to get started.</p>
    </div>`;
  }
  const store = state.config?.store || {};
  const linesHtml = summary.lines.map(({ product, qty, lineTotal }) => `
    <div class="cart-item">
      <div class="cart-thumb">${mediaHtml(product, false)}</div>
      <div class="cart-meta">
        <h4>${esc(product.name)}</h4>
        <span class="unit">${esc(product.unit || '')} · ${money(product.price)}</span>
        <div class="cart-line-price">${money(lineTotal)}</div>
      </div>
      <div class="cart-controls">
        ${stepperHtml(product.id, qty, true)}
        <button type="button" class="link-btn" data-action="remove" data-id="${esc(product.id)}">Remove</button>
      </div>
    </div>`).join('');

  const freeGap = Math.max(0, (store.freeDeliveryAbove || 499) - summary.subtotal);
  return `
    ${linesHtml}
    ${freeGap > 0
    ? `<div class="notice info">Add ${money(freeGap)} more to get free delivery.</div>`
    : '<div class="notice ok">🎉 You have unlocked free delivery.</div>'}
    <div class="bill">
      <div class="bill-row"><span>Item total</span><span>${money(summary.mrpTotal)}</span></div>
      ${summary.savings > 0 ? `<div class="bill-row saving"><span>Discount on MRP</span><span>− ${money(summary.savings)}</span></div>` : ''}
      <div class="bill-row"><span>Delivery fee</span><span>${summary.deliveryFee === 0 ? 'FREE' : money(summary.deliveryFee)}</span></div>
      <div class="bill-row total"><span>To pay</span><span>${money(summary.total)}</span></div>
    </div>
    <div class="sheet-actions">
      <button class="btn btn-green btn-block" type="button" id="proceedBtn">Proceed to checkout</button>
    </div>`;
}

function paymentOptions() {
  const meta = [
    { id: 'google_pay', icon: '🟢', label: 'Google Pay', desc: 'Instant UPI / saved cards through Google Pay (powered by Stripe)' },
    { id: 'card', icon: '💳', label: 'Credit / Debit Card', desc: 'Visa, Mastercard, RuPay & Amex (powered by Stripe)' },
    { id: 'paytm', icon: '📱', label: 'Paytm', desc: 'Paytm Wallet, UPI & netbanking (Paytm Payment Gateway)' },
  ];
  const methods = state.config?.payments?.methods || {};
  const demoMode = Boolean(state.config?.payments?.demoMode);
  const selected = state.checkoutDraft.method
    || (demoMode ? 'demo' : (Object.keys(methods).find((m) => m !== 'demo' && methods[m]?.enabled)));
  state.checkoutDraft.method = selected;

  const optionHtml = (id, icon, label, desc, enabled, note) => `
    <label class="pay-option${selected === id ? ' selected' : ''}${enabled ? '' : ' disabled'}">
      <input type="radio" name="method" value="${id}" ${selected === id ? 'checked' : ''} ${enabled ? '' : 'disabled'} />
      <span class="pay-icon" aria-hidden="true">${icon}</span>
      <span class="pay-text">
        <b>${label}</b>
        <small>${enabled ? desc : (note || 'Not configured yet')}</small>
      </span>
    </label>`;

  const options = meta.map((m) => optionHtml(
    m.id, m.icon, m.label, m.desc,
    Boolean(methods[m.id]?.enabled),
    m.id === 'paytm'
      ? 'Not configured — add PAYTM_MID, PAYTM_MERCHANT_KEY & PAYTM_WEBSITE to enable'
      : 'Not configured — add STRIPE_SECRET_KEY & STRIPE_PUBLISHABLE_KEY to enable',
  )).join('');

  const demoOption = demoMode
    ? optionHtml('demo', '🧪', 'Demo payment (test mode)', 'No gateway keys configured — the order is marked paid without any real charge', true)
    : '';

  const demoNotice = demoMode
    ? `<div class="notice">🧪 <b>Test mode:</b> no payment gateway keys are configured, so no real money is charged. Add your Stripe and Paytm keys in Settings → Environment variables to take live payments.</div>`
    : '';

  return `${demoNotice}<h3 class="pay-title">Choose payment method</h3>${options}${demoOption}`;
}

function checkoutViewHtml() {
  const draft = state.checkoutDraft;
  const errors = state.fieldErrors;
  const summary = cartSummary();
  const field = (name, label, opts = {}) => {
    const attrs = `id="c_${name}" name="${name}" value="${esc(draft[name] || '')}" ${opts.required ? 'required' : ''} ${opts.type ? `type="${opts.type}"` : ''} ${opts.inputmode ? `inputmode="${opts.inputmode}"` : ''} ${opts.maxlength ? `maxlength="${opts.maxlength}"` : ''} placeholder="${esc(opts.placeholder || '')}" ${opts.auto ? `autocomplete="${opts.auto}"` : ''}`;
    const control = opts.textarea
      ? `<textarea ${attrs}>${esc(draft[name] || '')}</textarea>`
      : `<input ${attrs} />`;
    return `<label class="field${errors[name] ? ' has-error' : ''}">
      <span>${label}</span>
      ${control}
      ${errors[name] ? `<div class="field-error">${esc(errors[name])}</div>` : ''}
    </label>`;
  };

  if (summary.lines.length === 0) {
    return `<div class="empty"><p class="empty-emoji">🛒</p><h3>Your cart is empty</h3></div>`;
  }

  return `
    <form id="checkoutForm" novalidate>
      <div class="notice info">Delivering in <b>${state.config?.store?.etaMinutes || 18} minutes</b> · ${summary.count} item${summary.count === 1 ? '' : 's'} · <b>${money(summary.total)}</b></div>
      ${field('name', 'Full name', { required: true, auto: 'name', placeholder: 'e.g. Ananya Sharma' })}
      ${field('phone', 'Phone number', { required: true, type: 'tel', inputmode: 'numeric', auto: 'tel', placeholder: '10 digit mobile number', maxlength: 14 })}
      ${field('address', 'Delivery address', { required: true, textarea: true, auto: 'street-address', placeholder: 'Flat / house no, building, street, area, city, pincode' })}
      ${field('instructions', 'Delivery instructions (optional)', { textarea: true, placeholder: 'e.g. Ring the bell, leave at the gate' })}
      ${paymentOptions()}
      ${state.formError ? `<div class="notice bad">${esc(state.formError)}</div>` : ''}
      <div class="sheet-actions">
        <button class="btn btn-green btn-block" type="submit" id="placeOrderBtn" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? 'Processing…' : `Pay ${money(summary.total)} & place order`}
        </button>
        <button class="btn btn-ghost btn-block" type="button" id="backToCartBtn">Back to cart</button>
      </div>
    </form>`;
}

function productViewHtml() {
  const product = productById(state.detailId);
  if (!product) return '<div class="empty"><h3>Product unavailable</h3></div>';
  const qty = cartQty(product.id);
  const off = discountPct(product.price, product.mrp);
  const out = product.stock <= 0;
  return `
    <div class="cart-thumb" style="width:100%;height:170px;font-size:74px;border-radius:16px">${mediaHtml(product)}</div>
    <h3 style="margin:14px 0 4px;font-size:19px">${esc(product.name)}</h3>
    <span class="muted" style="font-size:13px">${esc(product.unit || '')}</span>
    <div class="price-row" style="margin-top:8px">
      <span class="price" style="font-size:20px">${money(product.price)}</span>
      ${off > 0 ? `<span class="mrp">${money(product.mrp)}</span><span class="off">${off}% off</span>` : ''}
    </div>
    <p class="product-detail-desc">${esc(product.description)}</p>
    ${out
    ? '<div class="notice bad">Out of stock right now. Check back soon!</div>'
    : (product.stock <= 5 ? `<div class="notice">Only ${product.stock} left in stock</div>` : '')}
    <div class="sheet-actions">
      ${out
    ? '<button class="btn btn-green btn-block" type="button" disabled>Out of stock</button>'
    : (qty > 0
      ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
             <span class="muted" style="font-size:13px">In your cart</span>
             ${stepperHtml(product.id, qty)}
           </div>
           <button class="btn btn-green btn-block" type="button" id="goToCartBtn">Go to cart</button>`
      : `<button class="btn btn-green btn-block" type="button" id="detailAddBtn">Add to cart · ${money(product.price)}</button>`)}
    </div>`;
}

const STATUS_STEPS = [
  { id: 'placed', label: 'Order placed', desc: 'We have received your order' },
  { id: 'confirmed', label: 'Confirmed', desc: 'Bakery accepted your order' },
  { id: 'packing', label: 'Packing', desc: 'Your bakes are being boxed' },
  { id: 'out_for_delivery', label: 'Out for delivery', desc: 'Rider is on the way' },
  { id: 'delivered', label: 'Delivered', desc: 'Enjoy your treats!' },
];

function payMethodLabel(method) {
  return { google_pay: 'Google Pay', card: 'Credit / Debit Card', paytm: 'Paytm', demo: 'Demo payment' }[method] || method;
}

function trackViewHtml() {
  const order = state.order;
  if (!order) return '<div class="empty"><h3>Order not found</h3></div>';
  const cancelled = order.status === 'cancelled';
  const currentIndex = STATUS_STEPS.findIndex((s) => s.id === order.status);
  const paid = order.payment.status === 'paid';

  const timeline = cancelled
    ? '<div class="notice bad">This order was cancelled.</div>'
    : `<ol class="timeline">
        ${STATUS_STEPS.map((step, i) => {
    const done = i <= currentIndex;
    return `<li class="${done ? 'done' : ''}${i === currentIndex ? ' current' : ''}">
              <span class="dot"></span>
              <span><b>${step.label}</b><br /><span style="font-weight:400;color:var(--muted)">${step.desc}</span></span>
            </li>`;
  }).join('')}
      </ol>`;

  const pendingNotice = !paid && !cancelled
    ? `<div class="notice">Payment is <b>pending</b> (${esc(payMethodLabel(order.payment.method))}). Complete it to confirm your order.</div>`
    : '';

  return `
    <div class="track-head">
      <div class="track-emoji" aria-hidden="true">${paid ? '🎉' : '⏳'}</div>
      <h3>${paid ? 'Order confirmed!' : (cancelled ? 'Order cancelled' : 'Waiting for payment')}</h3>
      <div class="track-code">Order ${esc(order.code)}</div>
      ${order.status !== 'delivered' && !cancelled ? `<p class="muted" style="margin:6px 0 0;font-size:13px">Arriving in about ${order.etaMinutes} minutes</p>` : ''}
    </div>
    ${state.paymentNotice ? `<div class="notice ${esc(state.paymentNotice.type)}">${esc(state.paymentNotice.text)}</div>` : ''}
    ${order.payment.demo ? '<div class="notice">🧪 <b>Demo payment:</b> this order was marked paid in test mode — no real money was charged.</div>' : ''}
    ${pendingNotice}
    ${order.payment.status === 'failed' ? `<div class="notice bad">${esc(order.payment.failureReason || 'Payment failed. Please retry.')}</div>` : ''}
    ${timeline}
    <div class="summary-box">
      <h4>Items</h4>
      ${order.items.map((i) => `<div class="line"><span>${esc(i.emoji)} ${esc(i.name)} × ${i.qty}</span><b>${money(i.lineTotal)}</b></div>`).join('')}
      <div class="line" style="border-top:1px solid var(--line);margin-top:6px;padding-top:6px"><span>Item total</span><b>${money(order.subtotal)}</b></div>
      <div class="line"><span>Delivery fee</span><b>${order.deliveryFee === 0 ? 'FREE' : money(order.deliveryFee)}</b></div>
      <div class="line"><span><b>Total paid</b></span><b>${money(order.total)}</b></div>
    </div>
    <div class="summary-box">
      <h4>Payment &amp; delivery</h4>
      <div class="line"><span>Method</span><b>${esc(payMethodLabel(order.payment.method))}</b></div>
      <div class="line"><span>Status</span><span class="pay-badge ${paid ? '' : (order.payment.status === 'failed' ? 'failed' : 'pending')}${order.payment.demo ? ' demo' : ''}">${esc(order.payment.status)}</span></div>
      <div class="line"><span>Deliver to</span><b style="text-align:right;max-width:62%">${esc(order.customer.name)}<br /><span style="font-weight:400;color:var(--muted)">${esc(order.customer.address)}</span></b></div>
    </div>
    <div class="sheet-actions">
      ${!paid && !cancelled ? `<button class="btn btn-green btn-block" type="button" id="retryPayBtn" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Processing…' : `Pay ${money(order.total)} now`}</button>` : ''}
      ${order.payment.method === 'paytm' && order.payment.provider === 'paytm' && !paid ? '<button class="btn btn-ghost btn-block" type="button" id="refreshPaytmBtn">Check Paytm payment status</button>' : ''}
      <button class="btn btn-ghost btn-block" type="button" id="continueShoppingBtn">Continue shopping</button>
    </div>`;
}

// ---------- polling for order status ----------

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    if (state.view !== 'track' || !state.order) return;
    if (['delivered', 'cancelled'].includes(state.order.status) && state.order.payment.status === 'paid') {
      stopPolling();
      return;
    }
    try {
      const { order } = await api(`/api/orders/${state.order.code}`);
      if (state.view === 'track' && state.order && order.updatedAt !== state.order.updatedAt) {
        const wasPaid = state.order.payment.status === 'paid';
        state.order = order;
        renderSheet();
        if (!wasPaid && order.payment.status === 'paid') {
          state.paymentNotice = { type: 'ok', text: 'Payment received — your order is confirmed! 🎉' };
          renderSheet();
        }
      }
    } catch { /* transient */ }
  }, 5000);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

// ---------- checkout & payment ----------

function validateCheckout() {
  const d = state.checkoutDraft;
  const errors = {};
  if (!d.name || d.name.trim().length < 2) errors.name = 'Enter your full name';
  const phone = String(d.phone || '').replace(/[\s-]/g, '');
  if (!/^(\+?\d{1,3})?\d{10}$/.test(phone)) errors.phone = 'Enter a valid 10 digit phone number';
  if (!d.address || d.address.trim().length < 10) errors.address = 'Enter a complete delivery address';
  if (!d.method) errors.method = 'Choose a payment method';
  state.fieldErrors = errors;
  return Object.keys(errors).length === 0;
}

async function handlePlaceOrder(event) {
  event.preventDefault();
  if (state.busy) return;
  state.formError = '';
  if (!validateCheckout()) {
    renderSheet();
    return;
  }
  state.busy = true;
  renderSheet();
  try {
    const items = state.cart.map((l) => ({ productId: l.productId, qty: l.qty }));
    const { order } = await api('/api/orders', {
      method: 'POST',
      body: {
        items,
        customer: {
          name: state.checkoutDraft.name,
          phone: state.checkoutDraft.phone,
          address: state.checkoutDraft.address,
          instructions: state.checkoutDraft.instructions,
        },
        paymentMethod: state.checkoutDraft.method,
      },
    });
    state.order = order;
    await payOrder(order, state.checkoutDraft.method);
  } catch (err) {
    state.formError = err.message || 'Could not place the order. Please try again.';
    state.busy = false;
    renderSheet();
  }
}

async function payOrder(order, method) {
  state.busy = true;
  state.formError = '';
  renderSheet();
  try {
    const result = await api(`/api/orders/${order.code}/pay`, { method: 'POST', body: { method } });
    state.busy = false;
    if (result.status === 'paid') {
      state.order = result.order;
      state.cart = [];
      writeCart();
      renderCartBar();
      state.paymentNotice = result.demo
        ? { type: 'ok', text: 'Demo payment successful — your order is confirmed.' }
        : { type: 'ok', text: 'Payment received — your order is confirmed!' };
      openSheet('track');
      startPolling();
      return;
    }
    if (result.provider === 'stripe' && result.redirectUrl) {
      window.location.href = result.redirectUrl;
      return;
    }
    if (result.provider === 'paytm' && result.paytm) {
      submitPaytmForm(result.paytm);
      return;
    }
    throw new Error('Unexpected payment response');
  } catch (err) {
    state.busy = false;
    state.formError = err.message || 'Payment could not be started. Please try again.';
    if (state.view === 'track') {
      state.paymentNotice = { type: 'bad', text: state.formError };
    }
    renderSheet();
    toast(state.formError, 'error');
  }
}

function submitPaytmForm(paytm) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = `${paytm.host}/theia/api/v1/showPaymentPage`;
  form.style.display = 'none';
  for (const [name, value] of [['mid', paytm.mid], ['orderId', paytm.orderId], ['txnToken', paytm.txnToken]]) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

// ---------- boot ----------

function bindStaticEvents() {
  $('categoryChips').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-category]');
    if (!chip) return;
    state.category = chip.dataset.category;
    renderChips();
    renderCatalog();
  });

  let searchTimer = null;
  $('searchInput').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = event.target.value;
      renderCatalog();
    }, 120);
  });

  $('productGrid').addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, id } = target.dataset;
    if (action === 'add') {
      setCartQty(id, 1);
      toast('Added to cart');
    } else if (action === 'inc') {
      const product = productById(id);
      const current = cartQty(id);
      if (product && current >= Math.min(20, product.stock)) {
        toast(`Only ${Math.min(20, product.stock)} available`, 'error');
        return;
      }
      setCartQty(id, current + 1);
    } else if (action === 'dec') {
      setCartQty(id, cartQty(id) - 1);
    } else if (action === 'detail') {
      state.detailId = id;
      openSheet('product');
    }
  });

  $('openCartBtn').addEventListener('click', () => openSheet('cart'));
  $('sheetClose').addEventListener('click', closeSheet);
  $('sheetBack').addEventListener('click', () => openSheet('cart'));
  $('overlay').addEventListener('click', (event) => {
    if (event.target === $('overlay')) closeSheet();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.view) closeSheet();
  });

  // Delegated clicks inside the sheet.
  $('sheetBody').addEventListener('click', async (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      const { action, id } = actionEl.dataset;
      if (action === 'inc') setCartQty(id, cartQty(id) + 1);
      else if (action === 'dec') setCartQty(id, cartQty(id) - 1);
      else if (action === 'remove') { setCartQty(id, 0); toast('Removed from cart'); }
      return;
    }
    const id = event.target.id;
    if (id === 'proceedBtn') {
      openSheet('checkout');
    } else if (id === 'backToCartBtn') {
      openSheet('cart');
    } else if (id === 'detailAddBtn') {
      const product = productById(state.detailId);
      if (product) { setCartQty(product.id, 1); toast('Added to cart'); renderSheet(); }
    } else if (id === 'goToCartBtn') {
      openSheet('cart');
    } else if (id === 'retryPayBtn') {
      if (!state.order) return;
      const method = state.order.payment.method;
      if (!state.config.payments.methods[method]?.enabled) {
        state.paymentNotice = { type: 'bad', text: `${payMethodLabel(method)} is not configured on the server. Add the gateway keys to enable live payments.` };
        renderSheet();
        return;
      }
      await payOrder(state.order, method);
    } else if (id === 'refreshPaytmBtn') {
      state.busy = true;
      renderSheet();
      try {
        const res = await api(`/api/orders/${state.order.code}/paytm-status`, { method: 'POST' });
        state.order = res.order;
        state.paymentNotice = res.order.payment.status === 'paid'
          ? { type: 'ok', text: 'Payment received — your order is confirmed! 🎉' }
          : { type: 'info', text: `Paytm status: ${res.paytmStatus}` };
      } catch (err) {
        state.paymentNotice = { type: 'bad', text: err.message };
      }
      state.busy = false;
      renderSheet();
    } else if (id === 'continueShoppingBtn') {
      closeSheet();
    }
  });
}

async function restoreFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('order');
  if (!code) return;
  const sessionId = params.get('session_id');
  const payment = params.get('payment');
  try {
    let { order } = await api(`/api/orders/${code}`);
    if (sessionId) {
      const res = await api(`/api/orders/${code}/confirm-stripe`, { method: 'POST', body: { sessionId } });
      order = res.order;
      state.paymentNotice = order.payment.status === 'paid'
        ? { type: 'ok', text: 'Payment received — your order is confirmed! 🎉' }
        : { type: 'info', text: 'Payment is processing. This page updates automatically once Stripe confirms.' };
    } else if (payment === 'paytm_success' || payment === 'paytm_failed' || payment === 'cancelled') {
      if (order.payment.status !== 'paid' && order.payment.provider === 'paytm' && payment !== 'cancelled') {
        try {
          const res = await api(`/api/orders/${code}/paytm-status`, { method: 'POST' });
          order = res.order;
        } catch { /* fall through with pending state */ }
      }
      if (order.payment.status === 'paid') {
        state.paymentNotice = { type: 'ok', text: 'Payment received — your order is confirmed! 🎉' };
      } else if (payment === 'cancelled') {
        state.paymentNotice = { type: 'bad', text: 'Payment was cancelled. You can retry payment below.' };
      } else if (payment === 'paytm_failed') {
        state.paymentNotice = { type: 'bad', text: 'Paytm payment did not complete. You can retry below.' };
      } else {
        state.paymentNotice = { type: 'info', text: 'Payment is still being confirmed. This page updates automatically.' };
      }
    }
    state.order = order;
    openSheet('track');
    startPolling();
    window.history.replaceState({}, '', window.location.pathname);
  } catch (err) {
    toast(err.message || 'Could not load that order', 'error');
  }
}

async function init() {
  bindStaticEvents();
  try {
    const [config, catalog] = await Promise.all([api('/api/config'), api('/api/products')]);
    state.config = config;
    state.products = catalog.products;
  } catch (err) {
    $('productGrid').innerHTML = `<div class="empty" style="grid-column:1/-1"><h3>Could not load the bakery</h3><p class="muted">${esc(err.message)}</p></div>`;
    return;
  }
  const store = state.config.store;
  document.title = `${store.name} — Cakes, cookies & bakes in ${store.etaMinutes} minutes`;
  $('brandName').textContent = store.name;
  $('brandTagline').textContent = store.tagline;
  $('etaMinutes').textContent = store.etaMinutes;
  $('etaMinutes2').textContent = store.etaMinutes;
  $('freeAbove').textContent = money(store.freeDeliveryAbove);
  renderChips();
  renderCatalog();
  renderCartBar();
  restoreFromUrl();
}

init();
