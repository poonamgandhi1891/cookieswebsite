// CakeCart admin panel — vanilla ES module.

const TOKEN_KEY = 'cakecart:admin-token';

const state = {
  token: readToken(),
  tab: 'products',
  products: [],
  orders: [],
  stats: null,
  config: null,
  editingId: null,
  formValues: null,
  fieldErrors: {},
  busy: false,
};

const $ = (id) => document.getElementById(id);

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function money(value) {
  const n = Number(value) || 0;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function readToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function writeToken(token) {
  state.token = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable */ }
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 401 && path !== '/api/admin/login') {
    showLogin();
    throw new Error(data?.error || 'Please sign in again');
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.errors = data?.errors || {};
    err.status = res.status;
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
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

function setNotice(message, type = 'info') {
  const el = $('notice');
  if (!message) { el.hidden = true; el.textContent = ''; return; }
  el.className = `notice ${type}`;
  el.textContent = message;
  el.hidden = false;
}

// ---------- auth ----------

function showLogin() {
  writeToken('');
  $('tabs').hidden = true;
  $('logoutBtn').hidden = true;
  $('appView').hidden = true;
  $('loginView').hidden = false;
  $('loginPassword').focus();
}

async function showApp() {
  $('loginView').hidden = true;
  $('appView').hidden = false;
  $('tabs').hidden = false;
  $('logoutBtn').hidden = false;
  await loadAll();
  renderTabs();
  render();
}

async function loadAll() {
  const [config, productsRes, ordersRes, statsRes] = await Promise.all([
    fetch('/api/config').then((r) => r.json()),
    api('/api/admin/products'),
    api('/api/admin/orders'),
    api('/api/admin/stats'),
  ]);
  state.config = config;
  state.products = productsRes.products;
  state.orders = ordersRes.orders;
  state.stats = statsRes;
  if (config.adminUsesDefaultPassword) {
    setNotice('You are using the default admin password (admin123). Set ADMIN_PASSWORD in Settings → Environment variables to secure the admin panel.', 'info');
  } else {
    setNotice('');
  }
}

function renderTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.tab === state.tab));
  });
}

// ---------- render ----------

function render() {
  renderTabs();
  const panel = $('panel');
  if (state.tab === 'products') panel.innerHTML = productsViewHtml();
  else if (state.tab === 'orders') panel.innerHTML = ordersViewHtml();
  else panel.innerHTML = overviewViewHtml();
  bindPanel();
}

// ----- products tab -----

const CATEGORY_OPTIONS = [
  { id: 'cakes', label: 'Cakes' },
  { id: 'cookies', label: 'Cookies' },
  { id: 'cupcakes', label: 'Cupcakes' },
  { id: 'brownies', label: 'Brownies' },
  { id: 'hampers', label: 'Hampers' },
];

function blankForm() {
  return {
    name: '', category: 'cakes', description: '', price: '', mrp: '', unit: '', emoji: '🎂',
    imageUrl: '', stock: '20', available: true, veg: true, featured: false,
  };
}

function formFromProduct(p) {
  return {
    name: p.name || '', category: p.category || 'cakes', description: p.description || '',
    price: String(p.price ?? ''), mrp: String(p.mrp ?? ''), unit: p.unit || '', emoji: p.emoji || '🍰',
    imageUrl: p.imageUrl || '', stock: String(p.stock ?? 0),
    available: p.available !== false, veg: p.veg !== false, featured: Boolean(p.featured),
  };
}

function productsViewHtml() {
  const editing = state.editingId ? state.products.find((p) => p.id === state.editingId) : null;
  const v = state.formValues || (editing ? formFromProduct(editing) : blankForm());
  const errs = state.fieldErrors || {};
  const field = (id, label, key, opts = {}) => `
    <label class="field${errs[key] ? ' has-error' : ''}${opts.className ? ` ${opts.className}` : ''}">
      <span>${label}</span>
      ${opts.textarea
    ? `<textarea id="${id}" name="${key}" placeholder="${esc(opts.placeholder || '')}">${esc(v[key])}</textarea>`
    : opts.select
      ? `<select id="${id}" name="${key}">${opts.select.map((o) => `<option value="${esc(o.id)}" ${v[key] === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
      : `<input id="${id}" name="${key}" type="${opts.type || 'text'}" value="${esc(v[key])}" placeholder="${esc(opts.placeholder || '')}" ${opts.step ? `step="${opts.step}"` : ''} ${opts.min !== undefined ? `min="${opts.min}"` : ''} />`}
      ${errs[key] ? `<div class="field-error">${esc(errs[key])}</div>` : ''}
    </label>`;

  const rows = state.products.map((p) => {
    const out = p.stock <= 0 || !p.available;
    return `
      <tr class="${p.available ? '' : 'unavailable'}">
        <td class="cell-name">${esc(p.emoji)} ${esc(p.name)}<div class="cell-desc">${esc(p.description.slice(0, 90))}${p.description.length > 90 ? '…' : ''}</div></td>
        <td>${esc(p.category)}</td>
        <td>${money(p.price)}${p.mrp > p.price ? `<div class="cell-desc">MRP ${money(p.mrp)}</div>` : ''}</td>
        <td>${p.stock <= 0 ? '<span class="pill bad">Out of stock</span>' : (p.stock <= 5 ? `<span class="pill warn">${p.stock} left</span>` : p.stock)}</td>
        <td>${p.available ? '<span class="pill">Live</span>' : '<span class="pill muted-pill">Hidden</span>'}</td>
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${esc(p.id)}">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="delete" data-id="${esc(p.id)}">Delete</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  return `
    <div class="admin-bar">
      <div>
        <h2>Menu items</h2>
        <span class="muted">${state.products.length} item${state.products.length === 1 ? '' : 's'} · changes appear on the storefront immediately</span>
      </div>
      ${state.editingId ? '' : '<button type="button" class="btn btn-green btn-sm" id="newItemBtn">+ Add new item</button>'}
    </div>

    <form class="product-form" id="productForm" novalidate>
      <h3>${editing ? `Edit item — ${esc(editing.name)}` : 'Add a new item'}</h3>
      <input type="hidden" id="p_id" value="${esc(state.editingId || '')}" />
      <div class="form-grid">
        ${field('p_name', 'Item name', 'name', { placeholder: 'e.g. Chocolate Truffle Cake' })}
        ${field('p_category', 'Category', 'category', { select: CATEGORY_OPTIONS })}
        ${field('p_price', 'Selling price (₹)', 'price', { type: 'number', step: '0.01', min: 0, placeholder: 'e.g. 549' })}
        ${field('p_mrp', 'MRP (optional, ₹)', 'mrp', { type: 'number', step: '0.01', min: 0, placeholder: 'e.g. 649' })}
        ${field('p_unit', 'Pack / weight', 'unit', { placeholder: 'e.g. 500 g, 6 pcs' })}
        ${field('p_emoji', 'Emoji icon', 'emoji', { placeholder: '🎂' })}
        ${field('p_stock', 'Stock quantity', 'stock', { type: 'number', step: '1', min: 0, placeholder: 'e.g. 20' })}
        ${field('p_imageUrl', 'Image URL (optional)', 'imageUrl', { placeholder: 'https://… (leave blank to use emoji)' })}
        ${field('p_description', 'Description (shown to customers)', 'description', { textarea: true, className: 'span-all', placeholder: 'Describe the bake: flavours, weight, ingredients, what makes it special…' })}
      </div>
      <div class="check-row">
        <label><input type="checkbox" id="p_available" ${v.available ? 'checked' : ''} /> Available on storefront</label>
        <label><input type="checkbox" id="p_featured" ${v.featured ? 'checked' : ''} /> Bestseller badge</label>
        <label><input type="checkbox" id="p_veg" ${v.veg ? 'checked' : ''} /> Vegetarian</label>
      </div>
      <div class="notice bad" id="formError" hidden></div>
      <div class="form-actions">
        <button type="submit" class="btn btn-green" id="saveItemBtn" ${state.busy ? 'disabled' : ''}>${editing ? 'Save changes' : 'Add item to menu'}</button>
        ${editing ? '<button type="button" class="btn btn-ghost" id="cancelEditBtn">Cancel</button>' : ''}
      </div>
    </form>

    <div class="admin-table-wrap">
      <table class="admin-table">
        <thead>
          <tr><th>Item</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="6"><div class="empty-admin">No items yet. Add your first bake above.</div></td></tr>'}</tbody>
      </table>
    </div>`;
}

function collectForm() {
  return {
    name: $('p_name').value,
    category: $('p_category').value,
    description: $('p_description').value,
    price: $('p_price').value,
    mrp: $('p_mrp').value,
    unit: $('p_unit').value,
    emoji: $('p_emoji').value,
    imageUrl: $('p_imageUrl').value,
    stock: $('p_stock').value,
    available: $('p_available').checked,
    featured: $('p_featured').checked,
    veg: $('p_veg').checked,
  };
}

async function saveProduct(event) {
  event.preventDefault();
  if (state.busy) return;
  const values = collectForm();
  state.formValues = values;
  state.fieldErrors = {};
  $('formError').hidden = true;
  state.busy = true;
  $('saveItemBtn').disabled = true;
  $('saveItemBtn').textContent = 'Saving…';
  try {
    const payload = {
      name: values.name,
      category: values.category,
      description: values.description,
      price: values.price === '' ? '' : Number(values.price),
      unit: values.unit,
      emoji: values.emoji,
      imageUrl: values.imageUrl,
      stock: values.stock === '' ? '' : Number(values.stock),
      available: values.available,
      featured: values.featured,
      veg: values.veg,
    };
    if (values.mrp !== '') payload.mrp = Number(values.mrp);
    let result;
    if (state.editingId) {
      result = await api(`/api/admin/products/${state.editingId}`, { method: 'PUT', body: payload });
      toast('Item updated — storefront refreshed');
    } else {
      result = await api('/api/admin/products', { method: 'POST', body: payload });
      toast('Item added to the menu');
    }
    await loadAll();
    state.editingId = null;
    state.formValues = null;
    state.busy = false;
    render();
    return result;
  } catch (err) {
    state.busy = false;
    state.fieldErrors = err.errors || {};
    render();
    if (Object.keys(state.fieldErrors).length === 0) {
      $('formError').textContent = err.message;
      $('formError').hidden = false;
    }
    return null;
  }
}

async function deleteProduct(id) {
  const product = state.products.find((p) => p.id === id);
  if (!product) return;
  if (!window.confirm(`Delete “${product.name}” from the menu? Existing orders are not affected.`)) return;
  try {
    await api(`/api/admin/products/${id}`, { method: 'DELETE' });
    if (state.editingId === id) { state.editingId = null; state.formValues = null; state.fieldErrors = {}; }
    await loadAll();
    render();
    toast('Item deleted');
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ----- orders tab -----

const STATUS_LABELS = {
  placed: 'Placed',
  confirmed: 'Confirmed',
  packing: 'Packing',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

function payLabel(method) {
  return { google_pay: 'Google Pay', card: 'Credit / Debit Card', paytm: 'Paytm', demo: 'Demo (test)' }[method] || method;
}

function ordersViewHtml() {
  if (state.orders.length === 0) {
    return `<div class="admin-bar"><div><h2>Orders</h2><span class="muted">No orders yet</span></div></div>
      <div class="admin-table-wrap"><div class="empty-admin">When customers place orders they will show up here.</div></div>`;
  }
  const cards = state.orders.map((o) => {
    const payPill = o.payment.status === 'paid'
      ? `<span class="pill">${esc(o.payment.status)}${o.payment.demo ? ' · demo' : ''}</span>`
      : (o.payment.status === 'failed' ? '<span class="pill bad">failed</span>' : '<span class="pill warn">pending</span>');
    const when = new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    return `
      <article class="order-card" data-code="${esc(o.code)}">
        <div class="order-head">
          <h4>${esc(o.code)} <span class="when">· ${esc(when)}</span></h4>
          <div>${payPill} <span class="pill muted-pill">${esc(payLabel(o.payment.method))}</span></div>
        </div>
        <div class="order-meta">
          <div><b>Customer</b>${esc(o.customer.name)}<br />${esc(o.customer.phone)}</div>
          <div><b>Address</b>${esc(o.customer.address)}${o.customer.instructions ? `<br /><em>Note: ${esc(o.customer.instructions)}</em>` : ''}</div>
          <div><b>Total</b><strong>${money(o.total)}</strong><br /><span class="muted">incl. delivery ${o.deliveryFee === 0 ? 'FREE' : money(o.deliveryFee)}</span></div>
        </div>
        <div class="order-items">
          ${o.items.map((i) => `<div class="it"><span>${esc(i.emoji)} ${esc(i.name)} × ${i.qty}</span><span>${money(i.lineTotal)}</span></div>`).join('')}
        </div>
        <div class="order-foot">
          <span class="muted">Status: <strong id="status-${esc(o.code)}">${esc(STATUS_LABELS[o.status] || o.status)}</strong></span>
          <label class="muted" style="display:inline-flex;align-items:center;gap:8px;font-size:13px">
            Update status
            <select data-action="status" data-code="${esc(o.code)}">
              ${Object.entries(STATUS_LABELS).map(([k, label]) => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
          </label>
        </div>
      </article>`;
  }).join('');
  return `
    <div class="admin-bar">
      <div>
        <h2>Orders</h2>
        <span class="muted">${state.orders.length} order${state.orders.length === 1 ? '' : 's'} · update delivery status as you go</span>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" id="refreshOrdersBtn">Refresh</button>
    </div>
    <div class="order-cards">${cards}</div>`;
}

async function updateOrderStatus(code, status) {
  try {
    await api(`/api/admin/orders/${code}/status`, { method: 'PATCH', body: { status } });
    const order = state.orders.find((o) => o.code === code);
    if (order) order.status = status;
    const label = $(`status-${code}`);
    if (label) label.textContent = STATUS_LABELS[status] || status;
    toast(`${code} → ${STATUS_LABELS[status] || status}`);
    api('/api/admin/stats').then((s) => { state.stats = s; }).catch(() => {});
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ----- overview tab -----

function overviewViewHtml() {
  const s = state.stats || { products: 0, outOfStock: 0, orders: 0, paidOrders: 0, revenue: 0 };
  const payments = state.config?.payments || { methods: {} };
  const m = payments.methods || {};
  const statusRow = (label, enabled, detail) => `<li>${enabled ? '<span class="pill">Configured</span>' : '<span class="pill warn">Not configured</span>'} <strong>${label}</strong> <span class="muted">${detail}</span></li>`;
  return `
    <div class="admin-bar"><div><h2>Overview</h2><span class="muted">Live snapshot of the bakery</span></div></div>
    <div class="stats-grid">
      <div class="stat-card"><b>${s.products}</b><span>menu items</span></div>
      <div class="stat-card"><b>${s.outOfStock}</b><span>out of stock</span></div>
      <div class="stat-card"><b>${s.orders}</b><span>orders received</span></div>
      <div class="stat-card"><b>${s.paidOrders}</b><span>paid orders</span></div>
      <div class="stat-card"><b>${money(s.revenue)}</b><span>collected revenue</span></div>
    </div>
    <div class="payments-status">
      <h3>Payment gateways</h3>
      <ul>
        ${statusRow('Stripe — Credit/Debit Card &amp; Google Pay', m.card?.enabled, m.card?.enabled ? 'live checkout enabled' : 'add STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY in Settings → Environment variables')}
        ${statusRow('Paytm', m.paytm?.enabled, m.paytm?.enabled ? `live checkout enabled (${esc(payments.paytmEnv || 'stage')} environment)` : 'add PAYTM_MID, PAYTM_MERCHANT_KEY and PAYTM_WEBSITE in Settings → Environment variables')}
        ${payments.demoMode ? '<li><span class="pill warn">Test mode</span> <strong>Demo payment</strong> <span class="muted">customers can place orders that are marked paid without a real charge</span></li>' : ''}
      </ul>
      <p class="muted small" style="margin-top:12px">Webhook URLs for your gateway dashboards: Stripe → <code>/api/payments/stripe/webhook</code> (set <code>STRIPE_WEBHOOK_SECRET</code>), Paytm → <code>/api/payments/paytm/callback</code>.</p>
    </div>`;
}

// ---------- wiring ----------

function bindPanel() {
  const panel = $('panel');
  const form = $('productForm');
  if (form) form.addEventListener('submit', saveProduct);

  const newBtn = $('newItemBtn');
  if (newBtn) {
    newBtn.addEventListener('click', () => {
      state.editingId = null;
      state.formValues = blankForm();
      state.fieldErrors = {};
      render();
      $('p_name').focus();
    });
  }
  const cancelBtn = $('cancelEditBtn');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      state.editingId = null;
      state.formValues = null;
      state.fieldErrors = {};
      render();
    });
  }
  const refreshBtn = $('refreshOrdersBtn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      try {
        await loadAll();
        render();
        toast('Orders refreshed');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  panel.querySelectorAll('[data-action="edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const product = state.products.find((p) => p.id === btn.dataset.id);
      if (!product) return;
      state.editingId = product.id;
      state.formValues = formFromProduct(product);
      state.fieldErrors = {};
      render();
      $('p_name')?.focus();
    });
  });
  panel.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', () => deleteProduct(btn.dataset.id));
  });
  panel.querySelectorAll('select[data-action="status"]').forEach((select) => {
    select.addEventListener('change', () => updateOrderStatus(select.dataset.code, select.value));
  });
}

function bindStatic() {
  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errEl = $('loginError');
    errEl.hidden = true;
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: $('loginPassword').value }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || 'Sign in failed');
      writeToken(data.token);
      $('loginPassword').value = '';
      await showApp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $('logoutBtn').addEventListener('click', () => {
    showLogin();
    toast('Signed out');
  });

  $('tabs').addEventListener('click', (event) => {
    const btn = event.target.closest('.tab-btn');
    if (!btn) return;
    state.tab = btn.dataset.tab;
    render();
  });
}

async function init() {
  bindStatic();
  if (!state.token) {
    showLogin();
    return;
  }
  try {
    await api('/api/admin/session');
    await showApp();
  } catch {
    showLogin();
  }
}

init();
