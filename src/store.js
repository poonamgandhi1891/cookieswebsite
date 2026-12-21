import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { seedProducts, CATEGORIES } from './seed.js';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

export const DELIVERY_FEE = 29;
export const FREE_DELIVERY_ABOVE = 499;
export const MAX_QTY_PER_ITEM = 20;

export const ORDER_STATUSES = ['placed', 'confirmed', 'packing', 'out_for_delivery', 'delivered', 'cancelled'];
export const PAYMENT_METHODS = ['google_pay', 'card', 'paytm', 'demo'];

let state = null;

function blankState() {
  return { products: [], orders: [], meta: { version: 1 } };
}

function load() {
  if (state) return state;
  try {
    state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!Array.isArray(state.products)) state.products = [];
    if (!Array.isArray(state.orders)) state.orders = [];
  } catch {
    state = blankState();
  }
  if (state.products.length === 0) {
    state.products = seedProducts().map((item) => newProduct(item));
    persist();
  }
  return state;
}

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

const now = () => new Date().toISOString();

function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function newProduct(input) {
  const product = {
    id: `prd_${crypto.randomBytes(6).toString('hex')}`,
    name: input.name,
    slug: slugify(input.name),
    description: input.description,
    category: input.category,
    price: input.price,
    mrp: input.mrp ?? input.price,
    unit: input.unit || '',
    emoji: input.emoji || '🍰',
    imageUrl: input.imageUrl || '',
    stock: input.stock ?? 15,
    available: input.available ?? true,
    veg: input.veg ?? true,
    featured: input.featured ?? false,
    sold: 0,
    createdAt: now(),
    updatedAt: now(),
  };
  return product;
}

// ---------- validation ----------

export class ValidationError extends Error {
  constructor(errors) {
    super('Validation failed');
    this.name = 'ValidationError';
    this.status = 400;
    this.errors = errors;
  }
}

function num(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

function validateProduct(input, { partial = false } = {}) {
  const errors = {};
  const out = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(input ?? {}, key) && !(partial && input[key] === undefined);

  if (!partial || has('name')) {
    const name = String(input?.name ?? '').trim();
    if (name.length < 2) errors.name = 'Name must be at least 2 characters';
    else if (name.length > 80) errors.name = 'Name must be under 80 characters';
    else out.name = name;
  }

  if (!partial || has('description')) {
    const description = String(input?.description ?? '').trim();
    if (description.length < 10) errors.description = 'Add a description of at least 10 characters';
    else if (description.length > 800) errors.description = 'Description must be under 800 characters';
    else out.description = description;
  }

  if (!partial || has('category')) {
    const category = String(input?.category ?? '').trim().toLowerCase();
    if (!CATEGORIES.some((c) => c.id === category)) {
      errors.category = `Category must be one of: ${CATEGORIES.map((c) => c.id).join(', ')}`;
    } else out.category = category;
  }

  if (!partial || has('price')) {
    const price = num(input?.price);
    if (!Number.isFinite(price) || price <= 0) errors.price = 'Price must be greater than 0';
    else if (price > 100000) errors.price = 'Price seems too high';
    else out.price = Math.round(price * 100) / 100;
  }

  if (!partial || has('mrp')) {
    let mrp = input?.mrp === '' || input?.mrp === null || input?.mrp === undefined ? undefined : num(input?.mrp);
    if (mrp !== undefined && !Number.isFinite(mrp)) errors.mrp = 'MRP must be a number';
    else if (mrp !== undefined && out.price !== undefined && mrp < out.price) errors.mrp = 'MRP cannot be lower than the selling price';
    else if (mrp !== undefined) out.mrp = Math.round(mrp * 100) / 100;
    else if (!partial) out.mrp = out.price;
  }

  if (has('unit')) out.unit = String(input.unit ?? '').trim().slice(0, 40);

  if (has('emoji')) out.emoji = String(input.emoji ?? '').trim().slice(0, 8) || '🍰';

  if (has('imageUrl')) {
    const imageUrl = String(input.imageUrl ?? '').trim();
    if (imageUrl && !/^https?:\/\//i.test(imageUrl)) errors.imageUrl = 'Image URL must start with http:// or https://';
    else out.imageUrl = imageUrl.slice(0, 500);
  }

  if (!partial || has('stock')) {
    const stock = num(input?.stock);
    if (!Number.isInteger(stock) || stock < 0) errors.stock = 'Stock must be a whole number (0 or more)';
    else out.stock = stock;
  }

  for (const flag of ['available', 'veg', 'featured']) {
    if (has(flag)) out[flag] = Boolean(input[flag]);
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

// ---------- products ----------

export function listProducts({ category, q, includeUnavailable = false } = {}) {
  const db = load();
  let items = db.products.slice();
  if (!includeUnavailable) items = items.filter((p) => p.available);
  if (category && category !== 'all') items = items.filter((p) => p.category === category);
  if (q) {
    const needle = String(q).toLowerCase().trim();
    items = items.filter((p) =>
      p.name.toLowerCase().includes(needle) ||
      p.description.toLowerCase().includes(needle) ||
      p.category.includes(needle));
  }
  return items.sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name));
}

export function getProduct(id) {
  return load().products.find((p) => p.id === id) || null;
}

export function createProduct(input) {
  const db = load();
  const value = validateProduct(input);
  const product = newProduct(value);
  db.products.push(product);
  persist();
  return product;
}

export function updateProduct(id, patch) {
  const db = load();
  const product = getProduct(id);
  if (!product) return null;
  const value = validateProduct(patch, { partial: true });
  // On a partial update the untouched half of the price pair comes from the
  // stored product, so validate the pair as it will look after the update.
  const nextPrice = value.price !== undefined ? value.price : product.price;
  if (value.mrp !== undefined && value.mrp < nextPrice) {
    throw new ValidationError({ mrp: 'MRP cannot be lower than the selling price' });
  }
  if (value.price !== undefined && value.mrp === undefined && patch.mrp === undefined) {
    if (value.price > product.mrp) value.mrp = value.price;
  }
  Object.assign(product, value, { updatedAt: now() });
  if (value.name) product.slug = slugify(value.name);
  persist();
  return product;
}

export function deleteProduct(id) {
  const db = load();
  const index = db.products.findIndex((p) => p.id === id);
  if (index === -1) return false;
  db.products.splice(index, 1);
  persist();
  return true;
}

// ---------- orders ----------

function orderCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i += 1) code += alphabet[bytes[i] % alphabet.length];
  return `CC-${code}`;
}

export function validateCustomer(input) {
  const errors = {};
  const name = String(input?.name ?? '').trim();
  const phone = String(input?.phone ?? '').replace(/[\s-]/g, '');
  const address = String(input?.address ?? '').trim();
  if (name.length < 2) errors.name = 'Enter your full name';
  if (!/^(\+?\d{1,3})?\d{10}$/.test(phone)) errors.phone = 'Enter a valid 10 digit phone number';
  if (address.length < 10) errors.address = 'Enter a complete delivery address';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    name: name.slice(0, 80),
    phone,
    address: address.slice(0, 300),
    instructions: String(input?.instructions ?? '').trim().slice(0, 200),
  };
}

export function priceCart(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ValidationError({ items: 'Your cart is empty' });
  }
  if (rawItems.length > 50) throw new ValidationError({ items: 'Too many different items in one order' });

  const lines = [];
  const errors = {};
  for (const raw of rawItems) {
    const product = getProduct(String(raw?.productId ?? ''));
    const qty = num(raw?.qty);
    if (!product) {
      errors.items = 'One of the items in your cart is no longer available';
      continue;
    }
    if (!product.available) {
      errors[product.id] = `${product.name} is currently unavailable`;
      continue;
    }
    if (!Number.isInteger(qty) || qty < 1) {
      errors[product.id] = `Invalid quantity for ${product.name}`;
      continue;
    }
    if (qty > MAX_QTY_PER_ITEM) {
      errors[product.id] = `You can order at most ${MAX_QTY_PER_ITEM} of ${product.name}`;
      continue;
    }
    if (qty > product.stock) {
      errors[product.id] = `Only ${product.stock} left of ${product.name}`;
      continue;
    }
    lines.push({
      productId: product.id,
      name: product.name,
      description: product.description,
      unit: product.unit,
      emoji: product.emoji,
      imageUrl: product.imageUrl,
      price: product.price,
      mrp: product.mrp,
      qty,
      lineTotal: Math.round(product.price * qty * 100) / 100,
    });
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const subtotal = Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;
  const mrpTotal = Math.round(lines.reduce((sum, l) => sum + l.mrp * l.qty, 0) * 100) / 100;
  const deliveryFee = subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE;
  const total = Math.round((subtotal + deliveryFee) * 100) / 100;
  return { lines, subtotal, mrpTotal, savings: Math.round((mrpTotal - subtotal) * 100) / 100, deliveryFee, total };
}

export function createOrder({ items, customer, paymentMethod }) {
  const db = load();
  const priced = priceCart(items);
  const cust = validateCustomer(customer);
  const method = String(paymentMethod || '');
  if (!PAYMENT_METHODS.includes(method)) {
    throw new ValidationError({ paymentMethod: 'Choose a payment method' });
  }
  const order = {
    code: orderCode(),
    status: 'placed',
    items: priced.lines,
    subtotal: priced.subtotal,
    mrpTotal: priced.mrpTotal,
    savings: priced.savings,
    deliveryFee: priced.deliveryFee,
    total: priced.total,
    currency: 'INR',
    customer: cust,
    payment: { method, status: 'pending', provider: null, reference: null, paidAt: null, demo: false },
    etaMinutes: 18,
    createdAt: now(),
    updatedAt: now(),
  };
  while (db.orders.some((o) => o.code === order.code)) order.code = orderCode();
  db.orders.push(order);
  persist();
  return order;
}

export function getOrder(code) {
  return load().orders.find((o) => o.code.toUpperCase() === String(code).toUpperCase()) || null;
}

export function getOrderByField(field, value) {
  return load().orders.find((o) => o[field] === value) || null;
}

export function listOrders({ status } = {}) {
  let orders = load().orders.slice().reverse();
  if (status) orders = orders.filter((o) => o.status === status);
  return orders;
}

export function markOrderPaid(code, { provider, reference, demo = false }) {
  const db = load();
  const order = getOrder(code);
  if (!order) return null;
  if (order.payment.status === 'paid') return order; // idempotent
  order.payment = {
    method: order.payment.method,
    status: 'paid',
    provider,
    reference: reference ? String(reference) : null,
    paidAt: now(),
    demo,
  };
  order.status = order.status === 'placed' ? 'confirmed' : order.status;
  order.updatedAt = now();
  // Reserve stock once payment is confirmed.
  for (const line of order.items) {
    const product = getProduct(line.productId);
    if (product) {
      product.stock = Math.max(0, product.stock - line.qty);
      product.sold = (product.sold || 0) + line.qty;
      product.updatedAt = now();
    }
  }
  persist();
  return order;
}

export function markOrderPaymentFailed(code, { provider, reference, reason } = {}) {
  const order = getOrder(code);
  if (!order || order.payment.status === 'paid') return order;
  order.payment.status = 'failed';
  order.payment.provider = provider || order.payment.provider;
  order.payment.reference = reference || order.payment.reference;
  order.payment.failureReason = reason || 'Payment was not completed';
  order.updatedAt = now();
  persist();
  return order;
}

export function setOrderPaymentReference(code, provider, reference) {
  const order = getOrder(code);
  if (!order) return null;
  order.payment.provider = provider;
  order.payment.reference = reference;
  order.updatedAt = now();
  persist();
  return order;
}

export function updateOrderStatus(code, status) {
  const order = getOrder(code);
  if (!order) return null;
  if (!ORDER_STATUSES.includes(status)) throw new ValidationError({ status: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });
  order.status = status;
  order.updatedAt = now();
  persist();
  return order;
}

export function stats() {
  const db = load();
  const paidOrders = db.orders.filter((o) => o.payment.status === 'paid');
  return {
    products: db.products.length,
    outOfStock: db.products.filter((p) => p.stock === 0).length,
    orders: db.orders.length,
    paidOrders: paidOrders.length,
    revenue: Math.round(paidOrders.reduce((sum, o) => sum + o.total, 0) * 100) / 100,
    categories: CATEGORIES,
  };
}

export function resetForTests() {
  state = null;
  try { fs.rmSync(DB_FILE, { force: true }); } catch { /* ignore */ }
}
