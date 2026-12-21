import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

// Isolated data dir + no gateway keys => demo payment mode.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cakecart-test-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-admin-pass';
for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', 'PAYTM_MID', 'PAYTM_MERCHANT_KEY', 'PAYTM_WEBSITE', 'PAYTM_ENV', 'PUBLIC_BASE_URL', 'ADMIN_SESSION_SECRET']) {
  delete process.env[key];
}

const { createApp } = await import('../server.js');
const server = createApp().listen(0, '0.0.0.0');
await once(server, 'listening');
const base = `http://${server.address().address}:${server.address().port}`;

test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(pathname, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

const customer = {
  name: 'Ananya Sharma',
  phone: '9876543210',
  address: '12 Rose Villa, Linking Road, Bandra West, Mumbai 400050',
};

let adminToken = '';
let createdId = '';

test('health and storefront config expose demo payment mode without keys', async () => {
  const health = await call('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);

  const config = await call('/api/config');
  assert.equal(config.status, 200);
  assert.equal(config.data.payments.demoMode, true);
  assert.equal(config.data.payments.methods.google_pay.enabled, false);
  assert.equal(config.data.payments.methods.card.enabled, false);
  assert.equal(config.data.payments.methods.paytm.enabled, false);
  assert.equal(config.data.payments.methods.demo.enabled, true);
  assert.equal(config.data.store.categories.length, 5);
  assert.equal(config.data.payments.stripePublishableKey, null);
});

test('storefront html, admin html and static assets are served', async () => {
  for (const [pathname, needle] of [['/', 'CakeCart'], ['/admin', 'Bakery admin'], ['/app.js', 'handlePlaceOrder'], ['/admin.js', 'saveProduct'], ['/styles.css', '.cart-bar']]) {
    const res = await fetch(base + pathname);
    assert.equal(res.status, 200, pathname);
    const text = await res.text();
    assert.ok(text.includes(needle), `${pathname} should contain ${needle}`);
  }
});

test('seeded catalog has priced items with descriptions and supports filters', async () => {
  const all = await call('/api/products');
  assert.equal(all.status, 200);
  assert.ok(all.data.products.length >= 15);
  for (const p of all.data.products) {
    assert.ok(p.price > 0, `${p.name} has a price`);
    assert.ok(p.description.length >= 10, `${p.name} has a description`);
    assert.equal(typeof p.stock, 'number');
  }
  const cakes = await call('/api/products?category=cakes');
  assert.ok(cakes.data.products.length > 0);
  assert.ok(cakes.data.products.every((p) => p.category === 'cakes'));

  const search = await call('/api/products?q=truffle');
  assert.ok(search.data.products.some((p) => p.name === 'Chocolate Truffle Cake'));

  const one = await call(`/api/products/${all.data.products[0].id}`);
  assert.equal(one.status, 200);
  assert.equal(one.data.product.id, all.data.products[0].id);
});

test('admin login rejects wrong password and protects admin routes', async () => {
  const bad = await call('/api/admin/login', { method: 'POST', body: { password: 'nope' } });
  assert.equal(bad.status, 401);

  const noAuth = await call('/api/admin/products');
  assert.equal(noAuth.status, 401);
  const forged = await call('/api/admin/products', { token: 'abc.def' });
  assert.equal(forged.status, 401);

  const good = await call('/api/admin/login', { method: 'POST', body: { password: 'test-admin-pass' } });
  assert.equal(good.status, 200);
  adminToken = good.data.token;
  assert.ok(adminToken.includes('.'));

  const session = await call('/api/admin/session', { token: adminToken });
  assert.equal(session.status, 200);
  assert.equal(session.data.defaultPassword, false);
});

test('admin can add an item with price and description; validation rejects bad input', async () => {
  const invalid = await call('/api/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { name: 'X', category: 'cakes', description: 'short', price: -5, stock: -1 },
  });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.data.errors.name);
  assert.ok(invalid.data.errors.description);
  assert.ok(invalid.data.errors.price);
  assert.ok(invalid.data.errors.stock);

  const badMrp = await call('/api/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Bad MRP Cake', category: 'cakes', description: 'Description long enough here', price: 500, mrp: 400, stock: 5 },
  });
  assert.equal(badMrp.status, 400);
  assert.ok(badMrp.data.errors.mrp);

  const created = await call('/api/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Rasmalai Fusion Cake',
      category: 'cakes',
      description: 'Soft rasmalai soaked vanilla sponge with saffron cream and pistachio crumble.',
      price: 725,
      mrp: 850,
      unit: '500 g',
      emoji: '🎂',
      stock: 4,
      featured: true,
    },
  });
  assert.equal(created.status, 201);
  createdId = created.data.product.id;
  assert.equal(created.data.product.price, 725);
  assert.equal(created.data.product.stock, 4);

  // Visible on the public storefront with pricing + description
  const publicList = await call('/api/products?q=rasmalai');
  const found = publicList.data.products.find((p) => p.id === createdId);
  assert.ok(found, 'new item appears on storefront');
  assert.equal(found.price, 725);
  assert.equal(found.description, 'Soft rasmalai soaked vanilla sponge with saffron cream and pistachio crumble.');

  // Admin listing includes it too
  const adminList = await call('/api/admin/products', { token: adminToken });
  assert.ok(adminList.data.products.some((p) => p.id === createdId));
});

test('admin can edit price/description/stock and remove an item', async () => {
  const updated = await call(`/api/admin/products/${createdId}`, {
    method: 'PUT',
    token: adminToken,
    body: { price: 699, description: 'Updated description: rasmalai soaked sponge with saffron cream.' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.product.price, 699);
  assert.equal(updated.data.product.mrp, 850, 'untouched MRP is preserved');

  const badPatch = await call(`/api/admin/products/${createdId}`, {
    method: 'PUT',
    token: adminToken,
    body: { mrp: 100 },
  });
  assert.equal(badPatch.status, 400);

  const temp = await call('/api/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Temp Cookie Pack', category: 'cookies', description: 'Temporary cookie pack for delete test', price: 99, stock: 3 },
  });
  const del = await call(`/api/admin/products/${temp.data.product.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(del.status, 200);
  const gone = await call(`/api/products/${temp.data.product.id}`);
  assert.equal(gone.status, 404);
});

test('order validation rejects bad customer, bad quantities and unconfigured gateways', async () => {
  const badCustomer = await call('/api/orders', {
    method: 'POST',
    body: { items: [{ productId: createdId, qty: 1 }], customer: { ...customer, phone: '123' }, paymentMethod: 'demo' },
  });
  assert.equal(badCustomer.status, 400);
  assert.ok(badCustomer.data.errors.phone);

  const tooMany = await call('/api/orders', {
    method: 'POST',
    body: { items: [{ productId: createdId, qty: 99 }], customer, paymentMethod: 'demo' },
  });
  assert.equal(tooMany.status, 400);

  const overStock = await call('/api/orders', {
    method: 'POST',
    body: { items: [{ productId: createdId, qty: 5 }], customer, paymentMethod: 'demo' },
  });
  assert.equal(overStock.status, 400, 'stock limit enforced');

  const empty = await call('/api/orders', { method: 'POST', body: { items: [], customer, paymentMethod: 'demo' } });
  assert.equal(empty.status, 400);

  for (const method of ['card', 'google_pay', 'paytm']) {
    const res = await call('/api/orders', {
      method: 'POST',
      body: { items: [{ productId: createdId, qty: 1 }], customer, paymentMethod: method },
    });
    assert.equal(res.status, 503, `${method} reports not configured`);
    assert.equal(res.data.code, 'not_configured');
  }
});

test('placing an order uses server-side catalog prices, not client-sent totals', async () => {
  const cookie = (await call('/api/products?category=cookies')).data.products[0];
  const res = await call('/api/orders', {
    method: 'POST',
    body: {
      items: [
        { productId: createdId, qty: 2, price: 1 }, // tampered price must be ignored
        { productId: cookie.id, qty: 1 },
      ],
      customer,
      paymentMethod: 'demo',
      total: 1, // tampered total must be ignored
    },
  });
  assert.equal(res.status, 201);
  const order = res.data.order;
  assert.match(order.code, /^CC-[A-Z2-9]{6}$/);
  const expectedSubtotal = 699 * 2 + cookie.price;
  assert.equal(order.subtotal, expectedSubtotal);
  assert.equal(order.deliveryFee, expectedSubtotal >= 499 ? 0 : 29);
  assert.equal(order.total, expectedSubtotal + order.deliveryFee);
  assert.equal(order.payment.status, 'pending');
  assert.equal(order.status, 'placed');
  assert.equal(Object.hasOwn(order.payment, 'reference'), false, 'internal payment reference is not public');

  const fetched = await call(`/api/orders/${order.code}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.order.code, order.code);
  assert.equal((await call('/api/orders/CC-NOPE99')).status, 404);
});

test('demo payment confirms the order, decrements stock once and is idempotent', async () => {
  const before = (await call(`/api/products/${createdId}`)).data.product.stock;
  const created = await call('/api/orders', {
    method: 'POST',
    body: { items: [{ productId: createdId, qty: 2 }], customer, paymentMethod: 'demo' },
  });
  assert.equal(created.status, 201);
  const code = created.data.order.code;

  const paid = await call(`/api/orders/${code}/pay`, { method: 'POST', body: { method: 'demo' } });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.status, 'paid');
  assert.equal(paid.data.demo, true);
  assert.equal(paid.data.order.payment.status, 'paid');
  assert.equal(paid.data.order.payment.demo, true);
  assert.equal(paid.data.order.status, 'confirmed');

  const after = (await call(`/api/products/${createdId}`)).data.product.stock;
  assert.equal(after, before - 2, 'stock reserved on payment');

  // Paying again must not double-decrement stock or change the paid state.
  const again = await call(`/api/orders/${code}/pay`, { method: 'POST', body: { method: 'demo' } });
  assert.equal(again.status, 200);
  assert.equal(again.data.order.payment.status, 'paid');
  const afterAgain = (await call(`/api/products/${createdId}`)).data.product.stock;
  assert.equal(afterAgain, after, 'idempotent payment');

  const tracked = await call(`/api/orders/${code}`);
  assert.equal(tracked.data.order.payment.status, 'paid');
});

test('small orders pay the delivery fee and free delivery kicks in above the threshold', async () => {
  const pastry = (await call('/api/products?q=pastry')).data.products.find((p) => p.price < 200);
  assert.ok(pastry, 'a low priced item exists');
  const res = await call('/api/orders', {
    method: 'POST',
    body: { items: [{ productId: pastry.id, qty: 1 }], customer, paymentMethod: 'demo' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.order.deliveryFee, 29);
  assert.equal(res.data.order.total, pastry.price + 29);
});

test('admin sees orders, updates delivery status and stats reflect paid orders', async () => {
  const orders = await call('/api/admin/orders', { token: adminToken });
  assert.equal(orders.status, 200);
  assert.ok(orders.data.orders.length >= 3);
  const target = orders.data.orders.find((o) => o.payment.status === 'paid');
  assert.ok(target);

  const patched = await call(`/api/admin/orders/${target.code}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'packing' },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.order.status, 'packing');

  const invalid = await call(`/api/admin/orders/${target.code}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'teleported' },
  });
  assert.equal(invalid.status, 400);

  const customerView = await call(`/api/orders/${target.code}`);
  assert.equal(customerView.data.order.status, 'packing');

  const stats = await call('/api/admin/stats', { token: adminToken });
  assert.equal(stats.status, 200);
  // Exactly one order in this suite reaches the "paid" state (the demo-order test).
  assert.equal(stats.data.paidOrders, 1);
  assert.ok(stats.data.revenue >= 1398, 'revenue counts the paid order total');
  assert.equal(stats.data.products, (await call('/api/admin/products', { token: adminToken })).data.products.length);
});

test('unknown api routes return json 404 and malformed json is rejected', async () => {
  const unknown = await call('/api/does-not-exist');
  assert.equal(unknown.status, 404);
  assert.ok(unknown.data.error);

  const res = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.ok(data.error);
});

test('payment config switches to live mode flags when gateway keys exist', async () => {
  const { paymentConfig, publicPaymentConfig } = await import('../src/payments.js');
  process.env.STRIPE_SECRET_KEY = 'sk_test_dummy_value_for_config_check';
  process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_dummy_value_for_config_check';
  try {
    const cfg = paymentConfig();
    assert.equal(cfg.stripe.configured, true);
    assert.equal(cfg.demo, false);
    const pub = publicPaymentConfig();
    assert.equal(pub.demoMode, false);
    assert.equal(pub.methods.card.enabled, true);
    assert.equal(pub.methods.google_pay.enabled, true);
    assert.equal(pub.methods.paytm.enabled, false);
    assert.equal(pub.stripePublishableKey, 'pk_test_dummy_value_for_config_check');
  } finally {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_PUBLISHABLE_KEY;
  }

  process.env.PAYTM_MID = 'MID123';
  process.env.PAYTM_MERCHANT_KEY = '1234567890123456';
  process.env.PAYTM_WEBSITE = 'WEBSTAGING';
  try {
    const { publicPaymentConfig: pub2 } = await import('../src/payments.js');
    const p = pub2();
    assert.equal(p.methods.paytm.enabled, true);
    assert.equal(p.paytmEnv, 'stage');
    assert.equal(p.demoMode, false);
  } finally {
    delete process.env.PAYTM_MID;
    delete process.env.PAYTM_MERCHANT_KEY;
    delete process.env.PAYTM_WEBSITE;
  }
});
