// Payment provider integrations.
// - Stripe Checkout for credit/debit cards and Google Pay (Stripe surfaces the
//   Google Pay wallet button automatically in card checkout when the buyer's
//   browser/device supports it).
// - Paytm Payment Gateway (initiateTransaction + showPaymentPage + callback
//   verification + order status API).
// - A clearly labelled demo path, only used when no gateway keys are configured,
//   so the ordering flow can still be exercised end to end.

import crypto from 'node:crypto';
import Stripe from 'stripe';
import PaytmChecksum from 'paytmchecksum';

export class PaymentError extends Error {
  constructor(message, status = 502, code = 'payment_error') {
    super(message);
    this.name = 'PaymentError';
    this.status = status;
    this.code = code;
  }
}

const env = (name) => (process.env[name] || '').trim();

export function paymentConfig() {
  const stripeSecret = env('STRIPE_SECRET_KEY');
  const stripePublishable = env('STRIPE_PUBLISHABLE_KEY');
  const paytmMid = env('PAYTM_MID');
  const paytmMerchantKey = env('PAYTM_MERCHANT_KEY');
  const paytmWebsite = env('PAYTM_WEBSITE');
  const paytmEnvName = (env('PAYTM_ENV') || (paytmWebsite === 'WEB' || paytmWebsite === 'DEFAULT' ? 'prod' : 'stage')).toLowerCase();

  const stripeConfigured = Boolean(stripeSecret && stripePublishable);
  const paytmConfigured = Boolean(paytmMid && paytmMerchantKey && paytmWebsite);

  return {
    stripe: {
      configured: stripeConfigured,
      secretKey: stripeSecret,
      publishableKey: stripeConfigured ? stripePublishable : null,
    },
    paytm: {
      configured: paytmConfigured,
      mid: paytmMid,
      merchantKey: paytmMerchantKey,
      website: paytmWebsite,
      env: paytmEnvName === 'prod' ? 'prod' : 'stage',
      host: paytmEnvName === 'prod' ? 'https://securegw.paytm.in' : 'https://securegw-stage.paytm.in',
    },
    demo: !stripeConfigured && !paytmConfigured,
  };
}

export function publicPaymentConfig() {
  const config = paymentConfig();
  return {
    demoMode: config.demo,
    methods: {
      google_pay: { enabled: config.stripe.configured, provider: 'stripe' },
      card: { enabled: config.stripe.configured, provider: 'stripe' },
      paytm: { enabled: config.paytm.configured, provider: 'paytm' },
      demo: { enabled: config.demo },
    },
    stripePublishableKey: config.stripe.publishableKey,
    paytmEnv: config.paytm.configured ? config.paytm.env : null,
  };
}

// ---------- Stripe: cards + Google Pay ----------

export async function createStripeCheckout(order, baseUrl) {
  const config = paymentConfig();
  if (!config.stripe.configured) {
    throw new PaymentError('Card and Google Pay payments need Stripe keys configured', 503, 'not_configured');
  }
  const stripe = new Stripe(config.stripe.secretKey);
  const lineItems = order.items.map((item) => ({
    quantity: item.qty,
    price_data: {
      currency: order.currency.toLowerCase(),
      unit_amount: Math.round(item.price * 100),
      product_data: {
        name: item.name,
        description: String(item.description || '').slice(0, 300),
      },
    },
  }));
  if (order.deliveryFee > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: order.currency.toLowerCase(),
        unit_amount: Math.round(order.deliveryFee * 100),
        product_data: { name: 'Delivery fee' },
      },
    });
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'], // Stripe shows Google Pay / Apple Pay wallets here automatically
    line_items: lineItems,
    client_reference_id: order.code,
    customer_email: undefined,
    metadata: { orderCode: order.code, paymentMethod: order.payment.method },
    payment_intent_data: { metadata: { orderCode: order.code } },
    success_url: `${baseUrl}/?order=${order.code}&session_id={CHECKOUT_SESSION_ID}#track`,
    cancel_url: `${baseUrl}/?order=${order.code}&payment=cancelled#track`,
  });

  return { provider: 'stripe', sessionId: session.id, redirectUrl: session.url };
}

export async function retrieveStripeSession(sessionId) {
  const config = paymentConfig();
  if (!config.stripe.configured) {
    throw new PaymentError('Stripe is not configured', 503, 'not_configured');
  }
  const stripe = new Stripe(config.stripe.secretKey);
  return stripe.checkout.sessions.retrieve(sessionId);
}

export function verifyStripeWebhook(rawBody, signature) {
  const config = paymentConfig();
  const webhookSecret = env('STRIPE_WEBHOOK_SECRET');
  if (!config.stripe.configured || !webhookSecret) {
    throw new PaymentError('Stripe webhook secret is not configured', 503, 'not_configured');
  }
  const stripe = new Stripe(config.stripe.secretKey);
  const event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  return event;
}

// ---------- Paytm ----------

function paytmEnsure() {
  const config = paymentConfig();
  if (!config.paytm.configured) {
    throw new PaymentError('Paytm payments need PAYTM_MID, PAYTM_MERCHANT_KEY and PAYTM_WEBSITE configured', 503, 'not_configured');
  }
  if (config.paytm.merchantKey.length !== 16) {
    throw new PaymentError('PAYTM_MERCHANT_KEY must be the 16 character merchant key from the Paytm dashboard', 503, 'bad_config');
  }
  return config.paytm;
}

export async function createPaytmTransaction(order, baseUrl) {
  const paytm = paytmEnsure();
  const orderId = `CC${order.code.replace(/[^A-Z0-9]/gi, '')}${Date.now().toString(36).toUpperCase()}`;
  const body = {
    requestType: 'Payment',
    mid: paytm.mid,
    orderId,
    websiteName: paytm.website,
    txnAmount: { value: order.total.toFixed(2), currency: order.currency },
    userInfo: { custId: `cust${order.code.replace(/[^A-Z0-9]/gi, '')}` },
    callbackUrl: `${baseUrl}/api/payments/paytm/callback`,
  };
  const signature = await PaytmChecksum.generateSignature(JSON.stringify(body), paytm.merchantKey);

  const response = await fetch(
    `${paytm.host}/theia/api/v1/initiateTransaction?mid=${encodeURIComponent(paytm.mid)}&orderId=${encodeURIComponent(orderId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body, head: { signature } }),
      signal: AbortSignal.timeout(15000),
    },
  );
  const data = await response.json().catch(() => null);
  const txnToken = data?.body?.txnToken;
  if (!response.ok || !txnToken) {
    const message = data?.body?.resultInfo?.resultMsg || data?.message || `Paytm replied with HTTP ${response.status}`;
    throw new PaymentError(`Paytm could not start the transaction: ${message}`, 502, 'paytm_init_failed');
  }
  return {
    provider: 'paytm',
    paytmOrderId: orderId,
    txnToken,
    mid: paytm.mid,
    host: paytm.host,
  };
}

export async function verifyPaytmChecksum(params, checksum) {
  const paytm = paytmEnsure();
  if (!checksum) return false;
  const copy = { ...params };
  return PaytmChecksum.verifySignature(copy, paytm.merchantKey, checksum);
}

export async function fetchPaytmStatus(paytmOrderId) {
  const paytm = paytmEnsure();
  const body = { mid: paytm.mid, orderId: paytmOrderId };
  const signature = await PaytmChecksum.generateSignature(JSON.stringify(body), paytm.merchantKey);
  const response = await fetch(`${paytm.host}/v3/order/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body, head: { signature } }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new PaymentError(`Paytm status check failed (HTTP ${response.status})`, 502, 'paytm_status_failed');
  }
  // Verify the response signature when present.
  let signatureOk = true;
  const responseSignature = data?.head?.signature;
  if (responseSignature) {
    try {
      signatureOk = await PaytmChecksum.verifySignature(data.body, paytm.merchantKey, responseSignature);
    } catch {
      signatureOk = false;
    }
  }
  return { status: data?.body?.status || 'UNKNOWN', resultInfo: data?.body?.resultInfo || null, txnId: data?.body?.txnId || null, signatureOk };
}

// ---------- Demo mode (no gateway keys configured) ----------

export function demoReference() {
  return `DEMO-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}
