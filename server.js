import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './src/store.js';
import { CATEGORIES } from './src/seed.js';
import { checkPassword, issueToken, requireAdmin, usingDefaultPassword } from './src/auth.js';
import * as payments from './src/payments.js';
import { PaymentError } from './src/payments.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data: https:",
        "style-src 'self' 'unsafe-inline'",
        "script-src 'self'",
        "connect-src 'self'",
        "frame-src https://checkout.stripe.com https://securegw.paytm.in https://securegw-stage.paytm.in",
        "form-action 'self' https://checkout.stripe.com https://securegw.paytm.in https://securegw-stage.paytm.in",
        "base-uri 'self'",
      ].join('; '),
    );
    next();
  });

  // Stripe webhooks need the raw body, so capture it while parsing JSON.
  app.use(express.json({
    limit: '200kb',
    verify: (req, _res, buf) => { req.rawBody = buf; },
  }));
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: '1h' }));

  // ---------- tiny in-memory rate limiter ----------
  const buckets = new Map();
  function rateLimit(name, windowMs, max) {
    return (req, res, next) => {
      const key = `${name}:${req.ip}`;
      const now = Date.now();
      const entry = buckets.get(key);
      if (!entry || entry.resetAt < now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        next();
        return;
      }
      entry.count += 1;
      if (entry.count > max) {
        res.status(429).json({ error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      next();
    };
  }
  const limiterInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) if (entry.resetAt < now) buckets.delete(key);
  }, 60_000);
  limiterInterval.unref?.();

  function baseUrl(req) {
    const configured = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (configured) return configured;
    return `${req.protocol}://${req.get('host')}`;
  }

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- public config & catalog ----------

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'cake-cart', time: new Date().toISOString() });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      store: {
        name: process.env.STORE_NAME || 'CakeCart',
        tagline: 'Cakes, cookies & bakes delivered in minutes',
        etaMinutes: 18,
        deliveryFee: store.DELIVERY_FEE,
        freeDeliveryAbove: store.FREE_DELIVERY_ABOVE,
        currency: 'INR',
        categories: CATEGORIES,
      },
      payments: payments.publicPaymentConfig(),
      adminUsesDefaultPassword: usingDefaultPassword(),
    });
  });

  app.get('/api/products', (req, res) => {
    const { category, q } = req.query;
    res.json({ products: store.listProducts({ category, q: q ? String(q) : undefined }) });
  });

  app.get('/api/products/:id', (req, res) => {
    const product = store.getProduct(req.params.id);
    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json({ product });
  });

  // ---------- orders ----------

  function publicOrder(order) {
    return {
      code: order.code,
      status: order.status,
      items: order.items,
      subtotal: order.subtotal,
      mrpTotal: order.mrpTotal,
      savings: order.savings,
      deliveryFee: order.deliveryFee,
      total: order.total,
      currency: order.currency,
      customer: { name: order.customer.name, phone: order.customer.phone, address: order.customer.address, instructions: order.customer.instructions },
      payment: { method: order.payment.method, status: order.payment.status, provider: order.payment.provider, demo: Boolean(order.payment.demo), paidAt: order.payment.paidAt, failureReason: order.payment.failureReason || null },
      etaMinutes: order.etaMinutes,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }

  app.post('/api/orders', rateLimit('order', 60_000, 40), (req, res, next) => {
    try {
      const { items, customer, paymentMethod } = req.body || {};
      const method = String(paymentMethod || '');
      const config = payments.paymentConfig();
      const methodAvailable =
        (method === 'demo' && config.demo) ||
        (method === 'paytm' && config.paytm.configured) ||
        ((method === 'card' || method === 'google_pay') && config.stripe.configured);
      if (!methodAvailable) {
        const gatewayMissing =
          (method === 'paytm' && !config.paytm.configured) ||
          ((method === 'card' || method === 'google_pay') && !config.stripe.configured);
        if (gatewayMissing) {
          res.status(503).json({
            error: method === 'paytm'
              ? 'Paytm is not configured yet. Add PAYTM_MID, PAYTM_MERCHANT_KEY and PAYTM_WEBSITE in the environment.'
              : 'Card and Google Pay are not configured yet. Add STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY in the environment.',
            code: 'not_configured',
          });
          return;
        }
        res.status(400).json({ error: 'Choose an available payment method', code: 'invalid_method' });
        return;
      }
      const order = store.createOrder({ items, customer, paymentMethod: method });
      res.status(201).json({ order: publicOrder(order) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/orders/:code', (req, res) => {
    const order = store.getOrder(req.params.code);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json({ order: publicOrder(order) });
  });

  app.post('/api/orders/:code/pay', rateLimit('pay', 60_000, 40), wrap(async (req, res) => {
    const order = store.getOrder(req.params.code);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.status === 'cancelled') {
      res.status(409).json({ error: 'This order was cancelled' });
      return;
    }
    if (order.payment.status === 'paid') {
      res.json({ status: 'paid', order: publicOrder(order) });
      return;
    }
    const method = String(req.body?.method || order.payment.method || '');
    const config = payments.paymentConfig();

    if (method === 'demo') {
      if (!config.demo) {
        res.status(400).json({ error: 'Demo payment is only available when no gateway keys are configured' });
        return;
      }
      const paid = store.markOrderPaid(order.code, { provider: 'demo', reference: payments.demoReference(), demo: true });
      res.json({ status: 'paid', demo: true, order: publicOrder(paid) });
      return;
    }

    if (method === 'card' || method === 'google_pay') {
      const session = await payments.createStripeCheckout(order, baseUrl(req));
      store.setOrderPaymentReference(order.code, 'stripe', session.sessionId);
      if (order.payment.method !== method) order.payment.method = method;
      res.json({ status: 'redirect', provider: 'stripe', redirectUrl: session.redirectUrl, sessionId: session.sessionId });
      return;
    }

    if (method === 'paytm') {
      const txn = await payments.createPaytmTransaction(order, baseUrl(req));
      store.setOrderPaymentReference(order.code, 'paytm', txn.paytmOrderId);
      res.json({
        status: 'redirect',
        provider: 'paytm',
        paytm: { mid: txn.mid, orderId: txn.paytmOrderId, txnToken: txn.txnToken, host: txn.host },
      });
      return;
    }

    res.status(400).json({ error: 'Unknown payment method' });
  }));

  app.post('/api/orders/:code/confirm-stripe', wrap(async (req, res) => {
    const order = store.getOrder(req.params.code);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const sessionId = String(req.body?.sessionId || order.payment.reference || '');
    if (order.payment.provider !== 'stripe' || !sessionId) {
      res.status(400).json({ error: 'No Stripe checkout session for this order' });
      return;
    }
    const session = await payments.retrieveStripeSession(sessionId);
    const sessionOrderCode = session.metadata?.orderCode || session.client_reference_id;
    if (sessionOrderCode && sessionOrderCode !== order.code) {
      res.status(400).json({ error: 'Stripe session does not belong to this order' });
      return;
    }
    if (session.payment_status === 'paid') {
      const paid = store.markOrderPaid(order.code, {
        provider: 'stripe',
        reference: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
      });
      res.json({ order: publicOrder(paid), stripeStatus: session.payment_status });
      return;
    }
    res.json({ order: publicOrder(order), stripeStatus: session.payment_status });
  }));

  app.post('/api/orders/:code/paytm-status', wrap(async (req, res) => {
    const order = store.getOrder(req.params.code);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.payment.provider !== 'paytm' || !order.payment.reference) {
      res.status(400).json({ error: 'No Paytm transaction for this order' });
      return;
    }
    if (order.payment.status === 'paid') {
      res.json({ order: publicOrder(order), paytmStatus: 'TXN_SUCCESS' });
      return;
    }
    const result = await payments.fetchPaytmStatus(order.payment.reference);
    if (!result.signatureOk) {
      res.status(502).json({ error: 'Paytm status response failed signature verification' });
      return;
    }
    if (result.status === 'TXN_SUCCESS') {
      const paid = store.markOrderPaid(order.code, { provider: 'paytm', reference: result.txnId || order.payment.reference });
      res.json({ order: publicOrder(paid), paytmStatus: result.status });
      return;
    }
    if (result.status === 'TXN_FAILURE') {
      store.markOrderPaymentFailed(order.code, { provider: 'paytm', reason: result.resultInfo?.resultMsg || 'Paytm payment failed' });
    }
    const fresh = store.getOrder(order.code);
    res.json({ order: publicOrder(fresh), paytmStatus: result.status });
  }));

  // ---------- provider callbacks ----------

  app.post('/api/payments/stripe/webhook', wrap(async (req, res) => {
    const signature = req.get('stripe-signature');
    let event;
    try {
      event = payments.verifyStripeWebhook(req.rawBody, signature);
    } catch (err) {
      if (err instanceof PaymentError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid Stripe webhook signature' });
      return;
    }
    const session = event.data?.object;
    const orderCode = session?.metadata?.orderCode || session?.client_reference_id;
    if (
      ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type) &&
      session?.payment_status === 'paid' &&
      orderCode
    ) {
      store.markOrderPaid(orderCode, {
        provider: 'stripe',
        reference: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
      });
    }
    res.json({ received: true });
  }));

  app.post('/api/payments/paytm/callback', wrap(async (req, res) => {
    const params = { ...(req.body || {}) };
    const checksum = params.CHECKSUMHASH;
    let verified = false;
    try {
      verified = await payments.verifyPaytmChecksum(params, checksum);
    } catch {
      verified = false;
    }
    const paytmOrderId = params.ORDERID;
    const order = paytmOrderId
      ? store.listOrders().find((o) => o.payment.reference === paytmOrderId)
      : null;

    if (!order) {
      res.redirect(302, '/?payment=unknown');
      return;
    }
    if (!verified) {
      store.markOrderPaymentFailed(order.code, { provider: 'paytm', reference: paytmOrderId, reason: 'Paytm checksum verification failed' });
      res.redirect(302, `/?order=${order.code}&payment=paytm_failed#track`);
      return;
    }
    if (params.STATUS === 'TXN_SUCCESS') {
      store.markOrderPaid(order.code, { provider: 'paytm', reference: params.TXNID || paytmOrderId });
      res.redirect(302, `/?order=${order.code}&payment=paytm_success#track`);
      return;
    }
    store.markOrderPaymentFailed(order.code, {
      provider: 'paytm',
      reference: params.TXNID || paytmOrderId,
      reason: params.RESPMSG || 'Paytm payment was not completed',
    });
    res.redirect(302, `/?order=${order.code}&payment=paytm_failed#track`);
  }));

  // ---------- admin ----------

  app.post('/api/admin/login', rateLimit('login', 10 * 60_000, 15), (req, res) => {
    if (!checkPassword(req.body?.password)) {
      res.status(401).json({ error: 'Incorrect password' });
      return;
    }
    res.json({ token: issueToken(), defaultPassword: usingDefaultPassword() });
  });

  app.get('/api/admin/session', requireAdmin, (_req, res) => {
    res.json({ ok: true, defaultPassword: usingDefaultPassword() });
  });

  app.get('/api/admin/products', requireAdmin, (_req, res) => {
    res.json({ products: store.listProducts({ includeUnavailable: true }) });
  });

  app.post('/api/admin/products', requireAdmin, (req, res, next) => {
    try {
      const product = store.createProduct(req.body || {});
      res.status(201).json({ product });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/admin/products/:id', requireAdmin, (req, res, next) => {
    try {
      const product = store.updateProduct(req.params.id, req.body || {});
      if (!product) {
        res.status(404).json({ error: 'Product not found' });
        return;
      }
      res.json({ product });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
    const removed = store.deleteProduct(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/orders', requireAdmin, (req, res) => {
    res.json({ orders: store.listOrders({ status: req.query.status ? String(req.query.status) : undefined }) });
  });

  app.patch('/api/admin/orders/:code/status', requireAdmin, (req, res, next) => {
    try {
      const order = store.updateOrderStatus(req.params.code, String(req.body?.status || ''));
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      res.json({ order: publicOrder(order) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/admin/stats', requireAdmin, (_req, res) => {
    res.json(store.stats());
  });

  // ---------- pages ----------

  app.get(['/admin', '/admin/'], (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // ---------- errors ----------

  app.use((err, _req, res, _next) => {
    if (err instanceof store.ValidationError) {
      res.status(400).json({ error: Object.values(err.errors)[0] || 'Invalid input', errors: err.errors });
      return;
    }
    if (err instanceof PaymentError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
    console.error('[error]', err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const host = '0.0.0.0';
  const app = createApp();
  app.listen(port, host, () => {
    const config = payments.paymentConfig();
    console.log(`CakeCart listening on http://${host}:${port}`);
    console.log(`Payments: stripe=${config.stripe.configured ? 'on' : 'off'} paytm=${config.paytm.configured ? 'on' : 'off'} demo=${config.demo ? 'on' : 'off'}`);
    if (usingDefaultPassword()) console.log('Admin password is the default (admin123). Set ADMIN_PASSWORD to change it.');
  });
}
