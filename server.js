'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadEnv(filename = '.env') {
  if (!fs.existsSync(filename)) return;
  const lines = fs.readFileSync(filename, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && !process.env[key]) process.env[key] = value;
  }
}

loadEnv();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_ATTACHMENT_TYPES = new Set([
  'text/plain', 'text/markdown', 'text/csv', 'application/json',
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp'
]);
const TEXT_ATTACHMENT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json']);
const IMAGE_ATTACHMENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const REQUEST_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 20;
const MAX_VIDEO_REQUESTS_PER_WINDOW = 5;
const MAX_API_REQUESTS_PER_WINDOW = 120;
const VIDEO_TIMEOUT_MS = 30 * 60 * 1000;
const IMAGE_TIMEOUT_MS = 5 * 60 * 1000;
const NEXIS_VIDEO_TIMEOUT_MS = 30 * 60 * 1000;
const LONG_VIDEO_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const SESSION_DAYS = 30;
const OWNER_NAME = String(process.env.OWNER_NAME || 'N. Sudhan').trim() || 'N. Sudhan';

const SYSTEM_PROMPT = [
  'You are Nexis AI, a helpful, accurate, and friendly AI assistant.',
  `Nexis AI is owned and operated by ${OWNER_NAME}. If asked who owns Nexis AI, answer ${OWNER_NAME}.`,
  'Answer clearly and practically. Use markdown when it improves readability.',
  'If you are uncertain, say so. Never invent facts, sources, or capabilities.',
  'Keep responses focused unless the user asks for more detail.'
].join(' ');

const providers = {
  'nexis-ai': {
    label: 'Nexis AI',
    kind: 'nexis',
    keyName: null,
    url: null
  },
  'uncensored-ai': {
    label: 'Uncensored AI',
    kind: 'uncensored',
    keyName: 'UNCENSORED_API_KEY',
    url: 'https://api.uncensored.com/api/v1/chat/completions',
    model: process.env.UNCENSORED_MODEL || 'qwen-4-35b-a3b-uncensored'
  },
  'gemini-3.1-flash-lite': {
    label: 'Gemini 3.1 Flash-Lite',
    keyName: 'GEMINI_API_KEY',
    kind: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent'
  },
  'gpt-6.3-astra': {
    label: 'GPT-6.3 Astra',
    keyName: 'OPENAI_API_KEY',
    kind: 'openai',
    url: 'https://api.openai.com/v1/chat/completions'
  },
  'claude-fable-5-2': {
    label: 'Claude Fable 5.2',
    keyName: 'ANTHROPIC_API_KEY',
    kind: 'anthropic',
    url: 'https://api.anthropic.com/v1/messages'
  },
  'grok-4.7': {
    label: 'Grok 4.7',
    keyName: 'XAI_API_KEY',
    kind: 'xai',
    url: 'https://api.x.ai/v1/chat/completions'
  },
  'stepfun-3.5-flash': {
    label: 'StepFun 3.5 Flash',
    keyName: 'STEPFUN_API_KEY',
    kind: 'stepfun',
    url: 'https://api.stepfun.ai/v1/chat/completions',
    model: process.env.STEPFUN_MODEL || 'step-3.5-flash-2603'
  },
  'stepfun-5': {
    label: 'StepFun 5',
    keyName: 'STEPFUN_API_KEY',
    kind: 'stepfun',
    url: 'https://api.stepfun.ai/v1/chat/completions',
    model: process.env.STEPFUN_5_MODEL || 'step-5'
  }
};

const rateLimits = new Map();
const authRateLimits = new Map();
const videoRateLimits = new Map();
const imageRateLimits = new Map();
const imageUsageByClient = new Map();
const apiRateLimits = new Map();
const localAgents = new Map();
const localAgentCommands = new Map();
let modelCatalogCache = { at: 0, data: [] };
const usageByClient = new Map();
const videoUsageByClient = new Map();
const DATA_DIR = path.join(ROOT, 'data');
const PRO_USERS_FILE = path.join(DATA_DIR, 'pro-users.json');
const PRO_REQUESTS_FILE = path.join(DATA_DIR, 'pro-requests.json');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const API_KEYS_FILE = path.join(DATA_DIR, 'api-keys.json');
const BRANDING_FILE = path.join(DATA_DIR, 'branding.json');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');
const CHATS_FILE = path.join(DATA_DIR, 'chats.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.json');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');
const VIDEO_JOBS_FILE = path.join(DATA_DIR, 'video-jobs.json');
const API_TOPUP_REQUESTS_FILE = path.join(DATA_DIR, 'api-topup-requests.json');
const API_TOPUP_KEYS_FILE = path.join(DATA_DIR, 'api-topup-keys.json');
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
const PRO_MODELS = new Set(['nexis-ai', 'gpt-6.3-astra', 'claude-fable-5-2', 'grok-4.7', 'uncensored-ai', 'stepfun-3.5-flash', 'stepfun-5']);
const FREE_DAILY_LIMIT = 100;
const PRO_DAILY_LIMIT = 1000;
const PLANS = {
  pro: { label: 'Pro', price: Number(process.env.PRO_PRICE ?? 100), days: Number(process.env.PRO_DAYS ?? 30), credits: Number(process.env.PRO_API_CREDITS ?? 100000) },
  superpro: { label: 'Super Pro', price: Number(process.env.SUPERPRO_PRICE ?? 250), days: Number(process.env.SUPERPRO_DAYS ?? 30), credits: Number(process.env.SUPERPRO_API_CREDITS ?? 500000) },
  yearly: { label: 'Yearly', price: Number(process.env.YEARLY_PRICE ?? 999), days: Number(process.env.YEARLY_DAYS ?? 365), credits: Number(process.env.YEARLY_API_CREDITS ?? 5000000) }
};
const API_CREDIT_PACKS = {
  starter: { label: 'Starter', price: 49, credits: 25000 },
  plus: { label: 'Plus', price: 99, credits: 75000 },
  power: { label: 'Power', price: 249, credits: 250000 },
  mega: { label: 'Mega', price: 499, credits: 600000 }
};
const PROVIDER_API_RATES = {
  'nexis-ai': 2,
  'gemini-3.1-flash-lite': 1,
  'gpt-6.3-astra': 3,
  'claude-fable-5-2': 3,
  'grok-4.7': 2,
  'uncensored-ai': 1,
  'stepfun-3.5-flash': 1,
  'stepfun-5': 2
};
const FREE_VIDEO_DAILY_LIMIT = 1;
const PRO_VIDEO_DAILY_LIMIT = 30;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(VIDEO_DIR, { recursive: true });

const persistentFiles = new Map([
  [PRO_USERS_FILE, 'pro-users'],
  [PRO_REQUESTS_FILE, 'pro-requests'],
  [ACCOUNTS_FILE, 'accounts'],
  [SESSIONS_FILE, 'sessions'],
  [API_KEYS_FILE, 'api-keys'],
  [BRANDING_FILE, 'branding'],
  [PAYMENTS_FILE, 'payments'],
  [CHATS_FILE, 'chats'],
  [AUDIT_FILE, 'audit'],
  [ANALYTICS_FILE, 'analytics'],
  [VIDEO_JOBS_FILE, 'video-jobs'],
  [API_TOPUP_REQUESTS_FILE, 'api-topup-requests'],
  [API_TOPUP_KEYS_FILE, 'api-topup-keys']
]);
const persistentMemory = new Map();
const persistentChains = new Map();
const persistentConfig = {
  enabled: Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN),
  url: String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, ''),
  token: process.env.UPSTASH_REDIS_REST_TOKEN || ''
};

async function persistentCommand(command) {
  if (!persistentConfig.enabled) return null;
  const response = await fetch(persistentConfig.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${persistentConfig.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  if (!response.ok) throw new Error(`Persistent database returned HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.error) throw new Error(String(payload.error));
  return payload.result ?? null;
}

async function initPersistentStore() {
  if (!persistentConfig.enabled) return;
  for (const [filename, key] of persistentFiles) {
    const redisKey = `nexis-ai:${key}`;
    try {
      const stored = await persistentCommand(['get', redisKey]);
      if (stored !== null) {
        persistentMemory.set(filename, typeof stored === 'string' ? JSON.parse(stored) : stored);
      } else if (fs.existsSync(filename)) {
        const local = JSON.parse(fs.readFileSync(filename, 'utf8'));
        persistentMemory.set(filename, local);
        await persistentCommand(['set', redisKey, JSON.stringify(local)]);
      }
    } catch (error) {
      console.error(`[Persistence] ${key}: ${error.message}`);
    }
  }
  console.log('Persistent database connected');
}

function queuePersistentWrite(filename, value) {
  if (!persistentConfig.enabled) return;
  const key = persistentFiles.get(filename);
  if (!key) return;
  const previous = persistentChains.get(filename) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    try {
      await persistentCommand(['set', `nexis-ai:${key}`, JSON.stringify(value)]);
    } catch (error) {
      console.error(`[Persistence] ${key}: ${error.message}`);
    }
  });
  persistentChains.set(filename, next);
}

async function flushPersistentStore() {
  await Promise.all([...persistentChains.values()].map(chain => chain.catch(() => {})));
}

function readDataFile(filename, fallback) {
  if (persistentMemory.has(filename)) return persistentMemory.get(filename);
  try {
    if (!fs.existsSync(filename)) return fallback;
    const value = JSON.parse(fs.readFileSync(filename, 'utf8'));
    persistentMemory.set(filename, value);
    return value;
  } catch (_) {
    return fallback;
  }
}

function writeDataFile(filename, value) {
  persistentMemory.set(filename, value);
  fs.writeFileSync(filename, JSON.stringify(value, null, 2));
  queuePersistentWrite(filename, value);
}

function recordAudit(action, req, metadata = {}) {
  const logs = readDataFile(AUDIT_FILE, []);
  logs.push({
    id: crypto.randomBytes(8).toString('hex'),
    at: new Date().toISOString(),
    action,
    email: getAccountSession(req)?.email || null,
    ip: getClientIp(req),
    ...metadata
  });
  writeDataFile(AUDIT_FILE, logs.slice(-500));
}

function recordAnalytics(type, metadata = {}) {
  const data = readDataFile(ANALYTICS_FILE, { events: [], totals: {}, updatedAt: null });
  const event = { id: crypto.randomBytes(8).toString('hex'), at: new Date().toISOString(), type, ...metadata };
  data.events = Array.isArray(data.events) ? data.events : [];
  data.events.push(event);
  data.events = data.events.slice(-5000);
  data.totals = data.totals || {};
  data.totals[type] = Number(data.totals[type] || 0) + 1;
  if (Number(metadata.cost) > 0) data.totals.cost = Number(data.totals.cost || 0) + Number(metadata.cost);
  data.updatedAt = event.at;
  writeDataFile(ANALYTICS_FILE, data);
}

async function getUncensoredModelCatalog() {
  if (modelCatalogCache.data.length && Date.now() - modelCatalogCache.at < 15 * 60 * 1000) return modelCatalogCache.data;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.UNCENSORED_API_KEY) headers['x-api-key'] = process.env.UNCENSORED_API_KEY;
    const response = await fetch('https://api.uncensored.com/api/v1/models', { headers });
    if (!response.ok) return modelCatalogCache.data;
    const payload = await response.json();
    const models = Array.isArray(payload.data) ? payload.data : [];
    modelCatalogCache = {
      at: Date.now(),
      data: models.filter(model => model?.type === 'text' && typeof model.id === 'string').map(model => ({
        id: model.id,
        name: model.model_spec?.name || model.id,
        provider: model.owned_by || 'Uncensored AI',
        traits: Array.isArray(model.model_spec?.traits) ? model.model_spec.traits : [],
        sets: Array.isArray(model.model_spec?.model_sets) ? model.model_spec.model_sets : [],
        context: Number(model.model_spec?.availableContextTokens || 0),
        maxOutput: Number(model.model_spec?.maxOutputTokens || 0),
        created: Number(model.created || 0),
        pro: true,
        source: 'uncensored'
      }))
    };
  } catch (error) {
    console.error(`[Model Catalog] ${error.message}`);
  }
  return modelCatalogCache.data;
}

function getFixedModelCatalog() {
  return [
    { id: 'nexis-ai', name: 'Nexis AI', provider: 'Nexis AI', pro: true, featured: true, source: 'nexis', desc: 'Combined intelligence from multiple providers' },
    { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash-Lite', provider: 'Google', pro: false, featured: true, source: 'gemini', desc: 'Fast everyday answers' },
    { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', provider: 'OpenAI', pro: true, featured: true, source: 'openai', desc: 'Reasoning, coding, and research' },
    { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', provider: 'Anthropic', pro: true, featured: true, source: 'anthropic', desc: 'Deep analysis and writing' },
    { id: 'grok-4.7', name: 'Grok 4.7', provider: 'xAI', pro: true, featured: true, source: 'xai', desc: 'Fast answers and reasoning' },
    { id: 'uncensored-ai', name: 'Uncensored AI', provider: 'Uncensored AI', pro: true, featured: true, source: 'uncensored', desc: 'Open-ended chat model' },
    { id: 'stepfun-3.5-flash', name: 'StepFun 3.5 Flash', provider: 'StepFun', pro: true, featured: true, source: 'stepfun', desc: 'Fast reasoning and agentic intelligence' },
    { id: 'stepfun-5', name: 'StepFun 5', provider: 'StepFun', pro: true, featured: true, source: 'stepfun', desc: 'StepFun flagship reasoning model' }
  ];
}

function getRazorpayConfig() {
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  return { keyId, keySecret, webhookSecret, enabled: Boolean(keyId && keySecret) };
}

async function razorpayRequest(pathname, options = {}) {
  const config = getRazorpayConfig();
  if (!config.enabled) throw new Error('Razorpay is not configured yet.');
  const response = await fetch(`https://api.razorpay.com/v1${pathname}`, {
    ...options,
    headers: {
      Authorization: `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Razorpay request failed (${response.status}): ${raw.slice(0, 300)}`);
  return raw ? JSON.parse(raw) : {};
}

function activatePurchasedPlan(email, planId, payment = {}) {
  const plan = PLANS[planId];
  if (!plan) throw new Error('Invalid plan.');
  const payments = readDataFile(PAYMENTS_FILE, {});
  const paymentId = String(payment.paymentId || payment.id || `payment_${Date.now()}`);
  if (payments[paymentId]?.status === 'captured') return readDataFile(ACCOUNTS_FILE, {})[email];
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  const now = Date.now();
  const account = accounts[email] || { email, passwordHash: '', plan: 'free', proExpiresAt: null, apiCredits: 0, createdAt: new Date().toISOString() };
  const currentExpiry = Number(account.proExpiresAt || 0);
  const startsAt = currentExpiry > now ? currentExpiry : now;
  const carriedCredits = currentExpiry > now ? Number(account.apiCredits || 0) : 0;
  account.plan = planId;
  account.proExpiresAt = startsAt + Number(plan.days) * 24 * 60 * 60 * 1000;
  account.apiCredits = carriedCredits + Number(plan.credits || 0);
  account.lastPaymentAt = new Date().toISOString();
  accounts[email] = account;
  writeDataFile(ACCOUNTS_FILE, accounts);
  payments[paymentId] = {
    email,
    plan: planId,
    amount: Number(payment.amount || plan.price * 100),
    currency: payment.currency || 'INR',
    orderId: payment.orderId || null,
    paymentId,
    status: 'captured',
    createdAt: payment.createdAt || new Date().toISOString(),
    at: payment.createdAt || new Date().toISOString()
  };
  writeDataFile(PAYMENTS_FILE, payments);
  recordAnalytics('payment.activated', { email, plan: planId, amount: Number(payment.amount || plan.price * 100) });
  return account;
}

function getProviderApiRate(modelId) {
  return Number(PROVIDER_API_RATES[modelId] || 1);
}

function calculateApiCredits(modelId, totalTokens) {
  return Math.max(1, Math.ceil(Number(totalTokens || 0) * getProviderApiRate(modelId)));
}

function recordProviderApiUsage(email, modelId, totalTokens, credits) {
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  const account = accounts[email];
  if (!account) return;
  const usage = account.apiUsageByProvider && typeof account.apiUsageByProvider === 'object' ? { ...account.apiUsageByProvider } : {};
  const provider = providers[modelId]?.label || modelId;
  const current = usage[provider] || { tokens: 0, credits: 0, requests: 0, lastUsedAt: null };
  usage[provider] = {
    tokens: Number(current.tokens || 0) + Number(totalTokens || 0),
    credits: Number(current.credits || 0) + Number(credits || 0),
    requests: Number(current.requests || 0) + 1,
    lastUsedAt: new Date().toISOString()
  };
  account.apiUsageByProvider = usage;
  account.updatedAt = new Date().toISOString();
  accounts[email] = account;
  writeDataFile(ACCOUNTS_FILE, accounts);
}

function getApiBilling(email) {
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  const account = accounts[email] || {};
  const usage = account.apiUsageByProvider && typeof account.apiUsageByProvider === 'object' ? account.apiUsageByProvider : {};
  const payments = readDataFile(PAYMENTS_FILE, {});
  return {
    balance: account.apiCredits === null ? null : Number(account.apiCredits || 0),
    unlimited: account.plan === 'owner',
    packs: API_CREDIT_PACKS,
    rates: PROVIDER_API_RATES,
    usage,
    payments: Object.values(payments).filter(payment => payment.email === email).sort((a, b) => String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || ''))).slice(0, 30)
  };
}

function activateCreditPack(email, packId, payment = {}) {
  const pack = API_CREDIT_PACKS[packId];
  if (!pack) throw new Error('Invalid API credit pack.');
  const payments = readDataFile(PAYMENTS_FILE, {});
  const paymentId = String(payment.paymentId || payment.id || `credits_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
  if (payments[paymentId]?.status === 'captured') return readDataFile(ACCOUNTS_FILE, {})[email];
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  const account = accounts[email] || { email, passwordHash: '', plan: 'free', proExpiresAt: null, apiCredits: 0, createdAt: new Date().toISOString() };
  account.apiCredits = Number(account.apiCredits || 0) + Number(pack.credits);
  account.updatedAt = new Date().toISOString();
  accounts[email] = account;
  writeDataFile(ACCOUNTS_FILE, accounts);
  payments[paymentId] = {
    kind: 'api_credits',
    email,
    packId,
    credits: pack.credits,
    amount: Number(payment.amount || pack.price * 100),
    currency: payment.currency || 'INR',
    orderId: payment.orderId || null,
    paymentId,
    status: 'captured',
    createdAt: payment.createdAt || new Date().toISOString(),
    at: payment.createdAt || new Date().toISOString()
  };
  writeDataFile(PAYMENTS_FILE, payments);
  recordAnalytics('api_credit.purchase', { email, packId, credits: pack.credits, amount: Number(payment.amount || pack.price * 100) });
  return account;
}

function verifyRazorpaySignature(orderId, paymentId, signature) {
  const config = getRazorpayConfig();
  if (!config.keySecret || !signature) return false;
  const expected = crypto.createHmac('sha256', config.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  const actualBuffer = Buffer.from(String(signature));
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, salt, expected] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

function parseCookies(req) {
  const cookies = {};
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return cookies;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function getSessionSecret() {
  return process.env.AUTH_SECRET || process.env.OWNER_EMAIL || 'nexis-ai-session-secret-v1';
}

function signSessionPayload(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifySessionToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, signature] = token.split('.');
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const actualBuffer = Buffer.from(signature || '');
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.email || Number(payload.exp) <= Date.now()) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function createAccountSession(email) {
  return signSessionPayload({ email, exp: Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000 });
}

function getAccountSession(req) {
  const payload = verifySessionToken(parseCookies(req).nexis_session);
  if (!payload) return null;
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  const account = accounts[payload.email];
  if (account) {
    const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
    if (ownerEmail && account.email === ownerEmail) account.plan = 'owner';
    return account;
  }
  const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const isOwner = Boolean(ownerEmail && payload.email === ownerEmail);
  return { email: payload.email, plan: isOwner ? 'owner' : 'free', proExpiresAt: null, apiCredits: isOwner ? null : 0 };
}

function deleteAccountSession() {
  // Stateless sessions end when the browser clears the cookie.
}

function setSessionCookie(res, req, token) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', `nexis_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 60 * 60}${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', `nexis_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}

function getBranding() {
  const data = readDataFile(BRANDING_FILE, {});
  return { logo: typeof data.logo === 'string' ? data.logo : '', updatedAt: data.updatedAt || null };
}

function saveBranding(logo) {
  writeDataFile(BRANDING_FILE, { logo, updatedAt: new Date().toISOString() });
}

function ensureOwnerAccount() {
  const email = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  if (!email) return;
  const ownerPassword = String(process.env.OWNER_PASSWORD || '');
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  if (accounts[email]) {
    let changed = false;
    if (accounts[email].plan !== 'owner' || accounts[email].apiCredits !== null || accounts[email].proExpiresAt !== null) {
      accounts[email].plan = 'owner';
      accounts[email].apiCredits = null;
      accounts[email].proExpiresAt = null;
      changed = true;
    }
    if (ownerPassword && (!accounts[email].passwordHash || process.env.OWNER_PASSWORD_RESET === 'true')) {
      accounts[email].passwordHash = hashPassword(ownerPassword);
      changed = true;
    }
    if (changed) writeDataFile(ACCOUNTS_FILE, accounts);
    return;
  }
  accounts[email] = {
    email,
    passwordHash: ownerPassword ? hashPassword(ownerPassword) : '',
    plan: 'owner',
    proExpiresAt: null,
    apiCredits: null,
    createdAt: new Date().toISOString()
  };
  writeDataFile(ACCOUNTS_FILE, accounts);
  console.log(`Owner account recovered: ${email}`);
}

function createApiKey(email, name) {
  const rawKey = `nxa_${crypto.randomBytes(24).toString('hex')}`;
  const id = crypto.randomBytes(8).toString('hex');
  const keys = readDataFile(API_KEYS_FILE, {});
  keys[id] = {
    id,
    email,
    name: name || 'Owner API key',
    keyHash: hashToken(rawKey),
    prefix: rawKey.slice(0, 12),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null
  };
  writeDataFile(API_KEYS_FILE, keys);
  return { id, rawKey, record: keys[id] };
}

function listApiKeys(email) {
  const keys = readDataFile(API_KEYS_FILE, {});
  return Object.values(keys)
    .filter(key => key.email === email && !key.revokedAt)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(key => ({
      id: key.id,
      name: key.name,
      prefix: key.prefix,
      createdAt: key.createdAt,
      lastUsedAt: key.lastUsedAt
    }));
}

function revokeApiKey(email, id) {
  const keys = readDataFile(API_KEYS_FILE, {});
  const key = keys[id];
  if (!key || key.email !== email || key.revokedAt) return false;
  key.revokedAt = new Date().toISOString();
  keys[id] = key;
  writeDataFile(API_KEYS_FILE, keys);
  return true;
}

function authenticateApiKey(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token.startsWith('nxa_')) return null;
  const ownerApiKey = String(process.env.OWNER_API_KEY || '').trim();
  if (ownerApiKey && token === ownerApiKey) {
    const accounts = readDataFile(ACCOUNTS_FILE, {});
    const storedOwner = Object.values(accounts).find(account => account.plan === 'owner');
    const ownerEmail = String(process.env.OWNER_EMAIL || storedOwner?.email || '').trim().toLowerCase();
    const account = { email: ownerEmail, plan: 'owner', proExpiresAt: null, apiCredits: null };
    return { record: { id: 'owner-env', email: ownerEmail, keyHash: hashToken(token) }, account, plan: 'owner' };
  }
  const keys = readDataFile(API_KEYS_FILE, {});
  const record = Object.values(keys).find(key => key.keyHash === hashToken(token) && !key.revokedAt);
  if (!record) return null;
  const accounts = readDataFile(ACCOUNTS_FILE, {});
  const account = accounts[record.email];
  if (!account) return null;
  const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const plan = account.plan === 'owner' || (ownerEmail && account.email === ownerEmail)
    ? 'owner'
    : (PLANS[account.plan] && Number(account.proExpiresAt || 0) > Date.now() ? account.plan : 'free');
  return { record, account, plan };
}

function localAgentConnected(email) {
  const agent = localAgents.get(email);
  return Boolean(agent && Date.now() - agent.lastSeen < 20000);
}

function queueLocalAgentCommand(email, command, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomBytes(12).toString('hex');
    const timer = setTimeout(() => {
      localAgentCommands.delete(id);
      reject(Object.assign(new Error('The laptop agent did not respond. Make sure Nexis Control is running.'), { statusCode: 504 }));
    }, timeoutMs);
    localAgentCommands.set(id, { email, command, resolve, reject, timer });
    const agent = localAgents.get(email);
    if (agent) agent.queue.push({ id, command });
  });
}

function takeLocalAgentCommand(email) {
  const agent = localAgents.get(email);
  const item = agent?.queue?.shift();
  if (!item) return null;
  return item;
}

function touchApiKey(id) {
  const keys = readDataFile(API_KEYS_FILE, {});
  if (!keys[id]) return;
  keys[id].lastUsedAt = new Date().toISOString();
  writeDataFile(API_KEYS_FILE, keys);
}

function isApiRateLimited(id) {
  const now = Date.now();
  let entry = apiRateLimits.get(id);
  if (!entry || now - entry.startedAt > REQUEST_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    apiRateLimits.set(id, entry);
  }
  entry.count += 1;
  return entry.count > MAX_API_REQUESTS_PER_WINDOW;
}

function getProRecord(key) {
  if (!key || typeof key !== 'string') return null;
  const normalized = key.trim().toUpperCase();
  const ownerKey = String(process.env.OWNER_PRO_KEY || '').trim().toUpperCase();
  if (ownerKey && normalized === ownerKey) {
    return { email: 'owner', key: ownerKey, plan: 'owner', expiresAt: null };
  }
  const users = readDataFile(PRO_USERS_FILE, {});
  const record = Object.values(users).find(user => String(user.key || '').toUpperCase() === normalized);
  if (!record) return null;
  if (!record.expiresAt || Number(record.expiresAt) <= Date.now()) return null;
  return record;
}

function getApiTopupRecord(key) {
  if (!key || typeof key !== 'string') return null;
  const normalized = key.trim().toUpperCase();
  const keys = readDataFile(API_TOPUP_KEYS_FILE, {});
  const entry = Object.entries(keys).find(([, record]) => String(record.key || '').toUpperCase() === normalized && !record.usedAt && (!record.expiresAt || Number(new Date(record.expiresAt).getTime()) > Date.now()));
  return entry ? { ...entry[1], id: entry[0] } : null;
}

function getClientId(req) {
  const account = getAccountSession(req);
  if (account && account.email) return `account:${account.email}`;
  const header = req.headers['x-client-id'];
  if (typeof header === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(header)) return header;
  return getClientIp(req);
}

function getUsageKey(clientId) {
  const day = new Date().toISOString().slice(0, 10);
  return `${clientId}:${day}`;
}

function getUsage(clientId) {
  return Number(usageByClient.get(getUsageKey(clientId)) || 0);
}

function incrementUsage(clientId) {
  const key = getUsageKey(clientId);
  const next = getUsage(clientId) + 1;
  usageByClient.set(key, next);
  return next;
}

function getVideoUsageKey(clientId) {
  const day = new Date().toISOString().slice(0, 10);
  return `${clientId}:${day}`;
}

function getVideoUsage(clientId) {
  return Number(videoUsageByClient.get(getVideoUsageKey(clientId)) || 0);
}

function incrementVideoUsage(clientId) {
  const key = getVideoUsageKey(clientId);
  const next = getVideoUsage(clientId) + 1;
  videoUsageByClient.set(key, next);
  return next;
}

function getVideoLimit(plan) {
  if (plan === 'owner') return null;
  if (PLANS[plan]) return PRO_VIDEO_DAILY_LIMIT;
  return FREE_VIDEO_DAILY_LIMIT;
}

function getImageUsageKey(clientId) {
  const day = new Date().toISOString().slice(0, 10);
  return `${clientId}:${day}`;
}

function getImageUsage(clientId) {
  return imageUsageByClient.get(getImageUsageKey(clientId)) || 0;
}

function incrementImageUsage(clientId) {
  const key = getImageUsageKey(clientId);
  const next = getImageUsage(clientId) + 1;
  imageUsageByClient.set(key, next);
  return next;
}

function getImageLimit(plan) {
  if (plan === 'owner') return null;
  if (PLANS[plan]) return PRO_VIDEO_DAILY_LIMIT;
  return FREE_VIDEO_DAILY_LIMIT;
}

function isImageRateLimited(ip) {
  const now = Date.now();
  let entry = imageRateLimits.get(ip);
  if (!entry || now - entry.startedAt > REQUEST_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    imageRateLimits.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > MAX_VIDEO_REQUESTS_PER_WINDOW;
}

async function callUncensoredImage(prompt, { model = 'model-dev', width = 1024, height = 1024 } = {}) {
  const apiKey = process.env.UNCENSORED_API_KEY;
  if (!apiKey) throw new Error('Image Studio is not configured. Add UNCENSORED_API_KEY.');
  const endpoint = 'https://api.uncensored.com/api/v1/images/generations';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, model, image_width: width, image_height: height })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Image Studio request failed (${response.status}): ${raw.slice(0, 300)}`);
  const job = JSON.parse(raw);
  const statusUrl = job.status_url || `${endpoint}/jobs/${job.job_id}`;
  const started = Date.now();
  while (Date.now() - started < IMAGE_TIMEOUT_MS) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    const statusResponse = await fetch(statusUrl, { headers: { 'x-api-key': apiKey } });
    const statusRaw = await statusResponse.text();
    if (!statusResponse.ok) throw new Error(`Image Studio status failed (${statusResponse.status}): ${statusRaw.slice(0, 300)}`);
    const status = JSON.parse(statusRaw);
    if (status.error) throw new Error(`Image Studio generation failed: ${status.error}`);
    if (status.status === 'completed' && status.image_url) {
      const imageResponse = await fetch(status.image_url);
      if (!imageResponse.ok) throw new Error(`Image Studio download failed (${imageResponse.status})`);
      return Buffer.from(await imageResponse.arrayBuffer());
    }
    if (['failed', 'error', 'cancelled'].includes(status.status)) throw new Error(`Image Studio generation failed: ${status.error || status.status}`);
  }
  throw new Error('Image Studio generation timed out.');
}

function listChats(email) {
  const chats = readDataFile(CHATS_FILE, {});
  return Object.values(chats)
    .filter(chat => chat.email === email)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .map(chat => ({ id: chat.id, title: chat.title, model: chat.model, createdAt: chat.createdAt, updatedAt: chat.updatedAt, messageCount: Array.isArray(chat.messages) ? chat.messages.length : 0 }));
}

function getChat(email, id) {
  const chats = readDataFile(CHATS_FILE, {});
  const chat = chats[id];
  return chat && chat.email === email ? chat : null;
}

function saveChat(email, input) {
  const chats = readDataFile(CHATS_FILE, {});
  const now = new Date().toISOString();
  const id = typeof input.id === 'string' && /^[a-zA-Z0-9_-]{6,80}$/.test(input.id) ? input.id : crypto.randomBytes(12).toString('hex');
  const existing = chats[id];
  if (existing && existing.email !== email) return null;
  const messages = validateMessages(Array.isArray(input.messages) ? input.messages.slice(-30) : input.messages);
  const title = String(input.title || messages.find(message => message.role === 'user')?.content || 'New chat').trim().slice(0, 90) || 'New chat';
  const chat = {
    id,
    email,
    title,
    model: typeof input.model === 'string' ? input.model.slice(0, 80) : 'gemini-3.1-flash-lite',
    messages,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
  chats[id] = chat;
  writeDataFile(CHATS_FILE, chats);
  return chat;
}

function deleteChat(email, id) {
  const chats = readDataFile(CHATS_FILE, {});
  if (!chats[id] || chats[id].email !== email) return false;
  delete chats[id];
  writeDataFile(CHATS_FILE, chats);
  return true;
}

function getSession(req) {
  const proKey = req.headers['x-pro-key'];
  const record = getProRecord(proKey);
  const account = getAccountSession(req);
  const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const accountIsOwner = Boolean(account && ownerEmail && account.email === ownerEmail);
  const accountIsPaid = Boolean(account && PLANS[account.plan] && Number(account.proExpiresAt || 0) > Date.now());
  const plan = accountIsOwner
    ? 'owner'
    : (record && PLANS[record.plan] ? record.plan : (accountIsPaid ? account.plan : 'free'));
  const pro = plan !== 'free';
  const clientId = getClientId(req);
  const usage = getUsage(clientId);
  const limit = plan === 'owner' ? null : (pro ? PRO_DAILY_LIMIT : FREE_DAILY_LIMIT);
  const videoLimit = getVideoLimit(plan);
  const videoUsage = getVideoUsage(clientId);
  return {
    pro,
    plan,
    account: account ? { email: account.email, plan: account.plan } : null,
    usage,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - usage),
    videoUsage,
    videoLimit,
    videoRemaining: videoLimit === null ? null : Math.max(0, videoLimit - videoUsage),
    imageUsage: getImageUsage(clientId),
    imageLimit: getImageLimit(plan),
    imageRemaining: getImageLimit(plan) === null ? null : Math.max(0, getImageLimit(plan) - getImageUsage(clientId)),
    apiCredits: plan === 'owner' ? null : Number(account?.apiCredits || 0),
    apiUnlimited: plan === 'owner',
    planLabel: plan === 'owner' ? 'Owner' : (PLANS[plan]?.label || 'Free')
  };
}

function getOwnershipReply(messages) {
  const lastUser = [...messages].reverse().find(message => message.role === 'user');
  if (!lastUser) return null;
  const text = String(lastUser.content || '').toLowerCase();
  const asksOwner = /\b(who|whom)\b.*\b(owns?|owned|owner|created|made|developed|operates?)\b|\bownership\b|\bowner of\b/.test(text);
  const refersToNexis = /\b(nexis|your|you|u|this|ai)\b/.test(text);
  if (asksOwner && refersToNexis) return `Nexis AI is owned and operated by **${OWNER_NAME}**.`;
  return null;
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return originHost === requestHost;
  } catch (_) {
    return false;
  }
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
}

function isRateLimited(ip) {
  const now = Date.now();
  let entry = rateLimits.get(ip);
  if (!entry || now - entry.startedAt > REQUEST_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    rateLimits.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > MAX_REQUESTS_PER_WINDOW;
}

function isAuthRateLimited(ip) {
  const now = Date.now();
  let entry = authRateLimits.get(ip);
  if (!entry || now - entry.startedAt > REQUEST_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    authRateLimits.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > 10;
}

function isVideoRateLimited(ip) {
  const now = Date.now();
  let entry = videoRateLimits.get(ip);
  if (!entry || now - entry.startedAt > REQUEST_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    videoRateLimits.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > MAX_VIDEO_REQUESTS_PER_WINDOW;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  applySecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body is too large. Attachments must total 10 MB or less.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('At least one message is required.');
  }
  if (messages.length > 30) {
    throw new Error('Too many messages. Please start a new chat.');
  }
  return messages.map((message, index) => {
    if (!message || !['user', 'assistant'].includes(message.role)) {
      throw new Error(`Invalid message role at position ${index}.`);
    }
    if (typeof message.content !== 'string' || !message.content.trim()) {
      throw new Error(`Message ${index + 1} must contain text.`);
    }
    if (message.content.length > 12000) {
      throw new Error(`Message ${index + 1} is too long.`);
    }
    return { role: message.role, content: message.content.trim() };
  });
}

function validateApiMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) throw new Error('At least one message is required.');
  if (messages.length > 30) throw new Error('Too many messages. Please start a new chat.');
  return messages.map((message, index) => {
    if (!message || !['system', 'user', 'assistant', 'tool'].includes(message.role)) {
      throw new Error(`Invalid message role at position ${index}.`);
    }
    const clean = { role: message.role, content: typeof message.content === 'string' ? message.content : '' };
    if (clean.content.length > 12000) throw new Error(`Message ${index + 1} is too long.`);
    if (message.role === 'tool') {
      if (typeof message.tool_call_id !== 'string' || !message.tool_call_id) throw new Error(`Tool message ${index + 1} needs a tool_call_id.`);
      if (!clean.content) throw new Error(`Tool message ${index + 1} must contain text.`);
      clean.tool_call_id = message.tool_call_id;
      if (typeof message.name === 'string') clean.name = message.name;
    }
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      if (!message.tool_calls.length || message.tool_calls.length > 12) throw new Error('Invalid number of tool calls.');
      clean.tool_calls = message.tool_calls.map(call => {
        if (!call || typeof call.id !== 'string' || call.type !== 'function' || !call.function || typeof call.function.name !== 'string' || typeof call.function.arguments !== 'string') {
          throw new Error('Invalid tool call format.');
        }
        return { id: call.id, type: 'function', function: { name: call.function.name.slice(0, 80), arguments: call.function.arguments.slice(0, 12000) } };
      });
    }
    return clean;
  });
}

function validateTools(tools) {
  if (tools === undefined || tools === null) return [];
  if (!Array.isArray(tools) || tools.length > 1000000) throw new Error('Tools must be a list of up to 1000000 functions.');
  return tools.map(tool => {
    if (!tool || tool.type !== 'function' || !tool.function || typeof tool.function.name !== 'string') throw new Error('Invalid tool definition.');
    const name = tool.function.name.trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new Error('Tool names must use letters, numbers, underscores, or hyphens.');
    return {
      type: 'function',
      function: {
        name,
        description: typeof tool.function.description === 'string' ? tool.function.description.slice(0, 500) : '',
        parameters: tool.function.parameters && typeof tool.function.parameters === 'object' ? tool.function.parameters : { type: 'object', properties: {} }
      }
    };
  });
}

function validateAttachments(attachments) {
  if (attachments === undefined || attachments === null) return [];
  if (!Array.isArray(attachments)) throw new Error('Attachments must be a list.');
  if (attachments.length > MAX_ATTACHMENTS) throw new Error(`You can attach up to ${MAX_ATTACHMENTS} files.`);
  let total = 0;
  return attachments.map((attachment, index) => {
    if (!attachment || typeof attachment !== 'object') throw new Error(`Invalid attachment at position ${index + 1}.`);
    const name = typeof attachment.name === 'string' ? attachment.name.trim() : '';
    const type = typeof attachment.type === 'string' ? attachment.type.toLowerCase() : '';
    const data = typeof attachment.data === 'string' ? attachment.data : '';
    const size = Number(attachment.size || 0);
    if (!name || name.length > 200) throw new Error(`Attachment ${index + 1} has an invalid filename.`);
    if (!ALLOWED_ATTACHMENT_TYPES.has(type)) throw new Error(`Unsupported file type for ${name}. Use text, JSON, CSV, PDF, PNG, JPG, or WebP.`);
    if (!data || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error(`Attachment ${name} is not valid file data.`);
    const actualSize = Buffer.byteLength(data, 'base64');
    if (!actualSize || actualSize > MAX_ATTACHMENT_BYTES) throw new Error(`${name} is too large. Each file must be 5 MB or less.`);
    total += actualSize;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error('Total attachments must be 10 MB or less.');
    return { name, type, size: actualSize, data };
  });
}

function splitAttachments(attachments) {
  return {
    text: attachments.filter(item => TEXT_ATTACHMENT_TYPES.has(item.type)),
    images: attachments.filter(item => IMAGE_ATTACHMENT_TYPES.has(item.type)),
    pdfs: attachments.filter(item => item.type === 'application/pdf')
  };
}

function attachmentTextSuffix(attachments) {
  return attachments.map(attachment => {
    const text = Buffer.from(attachment.data, 'base64').toString('utf8');
    const limited = text.length > 100000 ? `${text.slice(0, 100000)}\n\n[File truncated to 100,000 characters]` : text;
    return `\n\n[Attached file: ${attachment.name}]\n${limited}`;
  }).join('');
}

function applyTextAttachments(messages, attachments) {
  const suffix = attachmentTextSuffix(attachments);
  if (!suffix) return messages;
  return messages.map((message, index) => index === messages.length - 1 && message.role === 'user'
    ? { ...message, content: message.content + suffix }
    : message);
}

function providerHeaders(provider) {
  const apiKey = process.env[provider.keyName];
  if (!apiKey) throw new Error(`${provider.label} is not configured.`);

  if (provider.kind === 'anthropic') {
    return {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    };
  }

  if (provider.kind === 'gemini') {
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    };
  }

  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };
}

function buildProviderRequest(provider, messages, attachments = []) {
  const grouped = splitAttachments(attachments);

  if (provider.kind === 'gemini') {
    if (attachments.length && messages[messages.length - 1]?.role !== 'user') {
      throw new Error('Attachments must be sent with a user message.');
    }
    return {
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: messages.map((message, messageIndex) => {
        const parts = [{ text: message.content }];
        if (messageIndex === messages.length - 1 && message.role === 'user' && attachments.length) {
          for (const attachment of attachments) {
            parts.push({ inline_data: { mime_type: attachment.type, data: attachment.data } });
          }
        }
        return {
          role: message.role === 'assistant' ? 'model' : 'user',
          parts
        };
      }),
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 1600
      }
    };
  }

  const preparedMessages = applyTextAttachments(messages, grouped.text);

  if (provider.kind === 'anthropic') {
    return {
      model: 'claude-fable-5-2',
      max_tokens: 1600,
      system: SYSTEM_PROMPT,
      messages: preparedMessages.map((message, messageIndex) => {
        if (messageIndex !== preparedMessages.length - 1 || message.role !== 'user' || (!grouped.images.length && !grouped.pdfs.length)) {
          return { role: message.role, content: message.content };
        }
        const content = [{ type: 'text', text: message.content }];
        for (const image of grouped.images) {
          content.push({ type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } });
        }
        for (const pdf of grouped.pdfs) {
          content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.data } });
        }
        return { role: message.role, content };
      })
    };
  }

  const payload = {
    model: provider.kind === 'openai' ? 'gpt-6.3-astra' : (['uncensored', 'stepfun'].includes(provider.kind) ? provider.model : 'grok-4.7'),
    messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...preparedMessages]
  };

  if (provider.kind === 'openai') payload.max_completion_tokens = 1600;
  else payload.max_tokens = 1600;

  if (grouped.images.length || grouped.pdfs.length) {
    const lastIndex = payload.messages.length - 1;
    const lastMessage = payload.messages[lastIndex];
    if (lastMessage.role !== 'user') throw new Error('Attachments must be sent with a user message.');
    const content = [{ type: 'text', text: lastMessage.content }];
    for (const image of grouped.images) {
      content.push({ type: 'image_url', image_url: { url: `data:${image.type};base64,${image.data}` } });
    }
    if (provider.kind === 'openai') {
      for (const pdf of grouped.pdfs) {
        content.push({ type: 'file', file: { filename: pdf.name, file_data: `data:application/pdf;base64,${pdf.data}` } });
      }
    } else if (provider.kind === 'uncensored' && grouped.pdfs.length) {
      throw new Error('PDF attachments are not supported by Uncensored AI yet.');
    }
    payload.messages[lastIndex] = { role: 'user', content };
  }

  return payload;
}

function extractText(provider, data) {
  if (provider.kind === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    return parts.map(part => typeof part.text === 'string' ? part.text : '').join('\n').trim();
  }

  if (provider.kind === 'anthropic') {
    if (!Array.isArray(data.content)) return '';
    return data.content
      .filter(block => block && block.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
      .trim();
  }

  if (provider.kind === 'xai' && Array.isArray(data?.output)) {
    const parts = [];
    for (const item of data.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (typeof part?.text === 'string') parts.push(part.text);
        }
      }
    }
    if (parts.length) return parts.join('\n').trim();
  }

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content.map(part => typeof part === 'string' ? part : part?.text || '').join('\n').trim();
  }
  return '';
}

async function uploadXaiFile(attachment, apiKey, signal) {
  const form = new FormData();
  form.append('purpose', 'assistants');
  form.append('file', new Blob([Buffer.from(attachment.data, 'base64')], { type: attachment.type }), attachment.name);
  const response = await fetch('https://api.grok.com/v1/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = {}; }
  if (!response.ok || !data.id) {
    const detail = data?.error?.message || data?.message || `HTTP ${response.status}`;
    console.error(`[Grok Files] ${response.status}: ${String(detail).slice(0, 500)}`);
    throw new Error(`Grok file upload failed: ${String(detail).slice(0, 300)}`);
  }
  return data.id;
}

function buildXaiResponsesRequest(messages, attachments, pdfFileIds) {
  const grouped = splitAttachments(attachments);
  const preparedMessages = applyTextAttachments(messages, grouped.text);
  return {
    model: 'grok-4.7',
    instructions: SYSTEM_PROMPT,
    max_output_tokens: 1600,
    input: preparedMessages.map((message, messageIndex) => {
      if (messageIndex !== preparedMessages.length - 1 || message.role !== 'user') {
        return { role: message.role, content: message.content };
      }
      const content = [{ type: 'input_text', text: message.content }];
      for (const image of grouped.images) {
        content.push({ type: 'input_image', image_url: `data:${image.type};base64,${image.data}` });
      }
      grouped.pdfs.forEach((pdf, index) => {
        content.push({ type: 'input_file', file_id: pdfFileIds[index] });
      });
      return { role: 'user', content };
    })
  };
}

function getNexisChatProvider() {
  const configured = String(process.env.NEXIS_CHAT_PROVIDER || 'native').trim();
  if (configured === 'native') return 'native';
  return providers[configured] ? configured : 'auto';
}

function getNexisToolProvider() {
  const configured = String(process.env.NEXIS_TOOL_PROVIDER || 'stepfun-5').trim();
  return providers[configured] ? configured : 'stepfun-5';
}

function nativeNexisReply(messages) {
  const lastUser = [...messages].reverse().find(message => message.role === 'user');
  const text = String(lastUser?.content || '').trim();
  const lower = text.toLowerCase();
  if (!text) return 'Nexis AI model provider is not connected. Nexis AI is running in native mode.';
  if (/^(hi|hello|hey|namaste)\b/.test(lower)) return 'Hi, I am Nexis AI. Nexis AI model provider is not connected. I am running in native mode.';
  if (/what can you do|capabilities|help/.test(lower)) return 'I can control approved laptop functions: system information, files and folders, apps, Microsoft Store, web search, downloads, screenshots, clipboard, windows, volume, brightness, battery, processes, lock, sleep, restart, and shutdown. General conversation requires a connected model provider.';
  if (/time|date/.test(lower)) return new Date().toString();
  if (/thank|thanks/.test(lower)) return 'You are welcome.';
  if (/who owns|owner|who made|who created/.test(lower) && /nexis|you|this ai/.test(lower)) return getOwnershipReply(messages) || 'Nexis AI is owned and operated by Ganesan.';
  return 'Nexis AI model provider is not connected. Nexis AI is running in native mode and can only handle built-in laptop controls and simple commands.';
}

async function callNexisProvider(messages, attachments) {
  const configuredProvider = getNexisChatProvider();
  if (configuredProvider === 'native') return nativeNexisReply(messages);
  if (configuredProvider !== 'auto') return callProvider(configuredProvider, messages, attachments);
  const modelIds = ['gemini-3.1-flash-lite', 'gpt-6.3-astra', 'claude-fable-5-2', 'grok-4.7', 'uncensored-ai', 'stepfun-3.5-flash']
    .filter(modelId => Boolean(process.env[providers[modelId].keyName]));
  if (!modelIds.length) {
    const error = new Error('Nexis AI is not configured. Add at least one provider API key.');
    error.statusCode = 503;
    throw error;
  }

  const settled = await Promise.allSettled(modelIds.map(modelId => callProvider(modelId, messages, attachments)));
  const answers = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled' && result.value) {
      answers.push({ modelId: modelIds[index], label: providers[modelIds[index]].label, text: result.value });
    } else if (result.status === 'rejected') {
      console.error(`[Nexis AI] ${providers[modelIds[index]].label}: ${result.reason?.message || 'failed'}`);
    }
  });

  if (!answers.length) {
    const error = new Error('Nexis AI could not get a response from any configured provider.');
    error.statusCode = 502;
    throw error;
  }
  if (answers.length === 1) return answers[0].text;

  if (process.env.GEMINI_API_KEY) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 60000);
      const prompt = [
        'You are Nexis AI, a master synthesizer.',
        'Combine the best parts of the following AI answers into one clear, accurate final answer.',
        'Remove repetition, resolve contradictions, and do not mention the other models or this synthesis process.',
        'Answer the user directly using the conversation context and the provider answers below.',
        '',
        'Conversation:',
        JSON.stringify(messages),
        '',
        ...answers.map(answer => `--- ${answer.label} ---\n${answer.text}`)
      ].join('\n');
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are Nexis AI. Create one polished final answer from multiple AI perspectives.' }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 2000 }
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        const synthesized = extractText(providers['gemini-3.1-flash-lite'], data);
        if (synthesized) return synthesized;
      }
    } catch (error) {
      console.error(`[Nexis AI] Synthesis failed: ${error.message}`);
    }
  }

  return answers.map(answer => `### ${answer.label}\n${answer.text}`).join('\n\n');
}

async function callProvider(modelId, messages, attachments = []) {
  const provider = providers[modelId] || { ...providers['uncensored-ai'], model: modelId, label: modelId };
  if (!provider) throw new Error('Unsupported model selected.');
  if (provider.kind === 'nexis') return callNexisProvider(messages, attachments);
  const apiKey = process.env[provider.keyName];
  if (!apiKey) {
    const error = new Error(`${provider.label} is not configured. Add ${provider.keyName} to your environment.`);
    error.statusCode = 503;
    throw error;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    let requestUrl = provider.url;
    let requestPayload;
    if (provider.kind === 'xai' && attachments.some(item => item.type === 'application/pdf')) {
      const pdfs = attachments.filter(item => item.type === 'application/pdf');
      const pdfFileIds = [];
      for (const pdf of pdfs) pdfFileIds.push(await uploadXaiFile(pdf, apiKey, controller.signal));
      requestUrl = 'https://api.grok.com/v1/responses';
      requestPayload = buildXaiResponsesRequest(messages, attachments, pdfFileIds);
    } else {
      requestPayload = buildProviderRequest(provider, messages, attachments);
    }
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: providerHeaders(provider),
      body: JSON.stringify(requestPayload),
      signal: controller.signal
    });

    const raw = await response.text();
    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_) {
      data = {};
    }

    if (!response.ok) {
      const detail = data?.error?.message || data?.message || `HTTP ${response.status}`;
      console.error(`[${provider.label}] ${response.status}: ${String(detail).slice(0, 500)}`);
      const error = new Error(`${provider.label} request failed (${response.status}): ${String(detail).slice(0, 300)}`);
      error.statusCode = 502;
      throw error;
    }

    const text = extractText(provider, data);
    if (!text) {
      const error = new Error(`${provider.label} returned an empty response.`);
      error.statusCode = 502;
      throw error;
    }

    return text;
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error(`${provider.label} took too long to respond. Please try again.`);
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function formatNexisToolResult(message) {
  let payload = {};
  try { payload = JSON.parse(message.content || '{}'); } catch (_) {}
  const tool = message.name || '';
  const data = payload.result || payload;
  if (data.status === 'declined') return 'Permission denied. Nothing was changed.';
  if (payload.ok === false) return data.message || 'The laptop action failed.';
  if (tool === 'system_info') {
    return [
      'Here is your system information:',
      `• Computer: ${data.computer || 'Unknown'}`,
      `• User: ${data.user || 'Unknown'}`,
      `• OS: ${data.os || 'Unknown'} (${data.arch || 'Unknown'})`,
      `• CPU: ${data.cpu || 'Unknown'}`,
      `• Cores: ${data.cores || 'Unknown'}`,
      `• RAM: ${data.memory_gb ?? 'Unknown'} GB`,
      `• Free RAM: ${data.free_memory_gb ?? 'Unknown'} GB`
    ].join('\n');
  }
  if (tool === 'list_processes') {
    const rows = Array.isArray(data.processes) ? data.processes : [];
    return rows.length ? `Running processes:\n${rows.slice(0, 20).map(row => `• ${row.name} (PID ${row.pid})`).join('\n')}` : 'No running processes were returned.';
  }
  if (tool === 'list_drives') return `Available drives: ${(data.drives || []).join(', ') || 'None'}`;
  if (tool === 'disk_info') return `Disk space:\n${(data.drives || []).map(drive => `• ${drive.drive} — ${drive.free_gb} GB free of ${drive.total_gb} GB`).join('\n') || 'No drives found.'}`;
  if (tool === 'network_info') {
    const interfaces = Object.entries(data.interfaces || {}).map(([name, addresses]) => `${name}: ${(addresses || []).map(item => item.address).filter(Boolean).join(', ')}`).filter(Boolean);
    return `Network information:\n• Hostname: ${data.hostname || 'Unknown'}\n${interfaces.map(line => `• ${line}`).join('\n')}`;
  }
  if (tool === 'search_files') {
    const matches = Array.isArray(data.matches) ? data.matches : [];
    return matches.length ? `Found ${data.count ?? matches.length} match(es) for “${data.query || ''}”:\n${matches.slice(0, 30).map(item => `• ${item}`).join('\n')}` : `No files found for “${data.query || ''}”.`;
  }
  if (tool === 'list_files') {
    const entries = Array.isArray(data.entries) ? data.entries : [];
    return entries.length ? `Contents of ${data.path}:\n${entries.slice(0, 50).map(item => `• ${item.name} (${item.type})`).join('\n')}` : `No files found in ${data.path || 'that folder'}.`;
  }
  if (tool === 'read_text_file') return `Contents of ${data.path}:\n\n${String(data.content || '').slice(0, 12000)}`;
  if (tool === 'open_folder') return `Opened folder: ${data.path || 'requested folder'}.`;
  if (tool === 'open_app') return `Opened ${data.app || 'application'}.`;
  if (tool === 'open_url') return `Opened website: ${data.url || 'requested website'}.`;
  if (tool === 'download_file') return `Downloaded ${data.filename || 'file'} to ${data.path || 'Downloads'}.`;
  if (tool === 'write_text_file') return `Saved file: ${data.path || 'requested file'} (${data.bytes || 0} bytes).`;
  if (tool === 'create_folder') return `Created folder: ${data.path || 'requested folder'}.`;
  if (data.status) return String(data.status);
  return 'Done.';
}

function buildNexisToolPlan(messages, tools) {
  const lastMessage = messages[messages.length - 1];
  const lastUser = [...messages].reverse().find(message => message.role === 'user');
  const text = String(lastUser?.content || '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (/what can you do|your capabilities|what can nexis do|help me control/.test(lower)) {
    return { message: { role: 'assistant', content: 'I can control this PC with permission: system and disk information, files and folders, installed apps, Microsoft Store, web search, downloads, screenshots, clipboard, windows, volume, brightness, battery, processes, lock, sleep, restart, and shutdown. I cannot run arbitrary terminal commands or cheat in games.' }, finishReason: 'stop', usage: null, source: 'nexis-native' };
  }
  const available = new Set(tools.map(tool => tool.function.name));
  const makeCall = (name, args) => ({
    message: { role: 'assistant', content: null, tool_calls: [{ id: `nexis_${Date.now()}_${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
    finishReason: 'tool_calls',
    usage: null,
    source: 'nexis-native'
  });
  if (lastMessage?.role === 'tool') {
    const completed = new Set(messages.filter(message => message.role === 'tool').map(message => message.name));
    const folder = lower.match(/open (?:my |the )?(desktop|documents|downloads)/)?.[1];
    if (available.has('open_folder') && folder && !completed.has('open_folder')) {
      return makeCall('open_folder', { path: folder.charAt(0).toUpperCase() + folder.slice(1) });
    }
    if (available.has('search_files') && /search|find|locate/.test(lower) && !completed.has('search_files')) {
      const query = text.match(/(?:search|find|locate)\s+(?:for\s+)?(.+)$/i)?.[1]
        ?.replace(/\b(?:in|inside)\s+(?:my\s+|the\s+)?(?:downloads?|documents?|desktop)(?:\s+folder)?\b.*$/i, '')
        .replace(/[?.!]+$/, '').trim() || '';
      const folderName = lower.includes('downloads') ? 'Downloads' : (lower.includes('documents') ? 'Documents' : (lower.includes('desktop') ? 'Desktop' : ''));
      return makeCall('search_files', folderName ? { query, path: folderName } : { query });
    }
    if (available.has('open_microsoft_store') && /open (?:the )?microsoft store|open (?:the )?windows store|open store/.test(lower) && !completed.has('open_microsoft_store')) {
      return makeCall('open_microsoft_store', {});
    }
    if (available.has('install_app') && /install/.test(lower) && !completed.has('install_app')) {
      const app = ['whatsapp', 'telegram', 'vlc', 'chrome', 'firefox', 'spotify', 'zoom', 'notepadplusplus', 'vscode', 'python', 'nodejs'].find(name => new RegExp(`\\b${name}\\b`, 'i').test(text));
      if (app) return makeCall('install_app', { app });
    }
    return { message: { role: 'assistant', content: formatNexisToolResult(lastMessage) }, finishReason: 'stop', usage: null, source: 'nexis-native' };
  }
  const extractPath = () => {
    const match = text.match(/(?:[a-zA-Z]:[\\/]|~?[\\/])[^"'\n]+/i);
    if (match) return match[0].replace(/[.,;]+$/, '').trim();
    const quoted = text.match(/["'`]([^"'`]+)["'`]/);
    return quoted ? quoted[1].trim() : '';
  };
  const extractUrl = () => {
    const match = text.match(/https?:\/\/[^\s]+/i);
    return match ? match[0].replace(/[.,;]+$/, '') : '';
  };

  if (available.has('open_microsoft_store') && /open (?:the )?microsoft store|open (?:the )?windows store|open store/.test(lower)) {
    return makeCall('open_microsoft_store', {});
  }
  if (available.has('install_app') && /install/.test(lower)) {
    const app = ['whatsapp', 'telegram', 'vlc', 'chrome', 'firefox', 'spotify', 'zoom', 'notepadplusplus', 'vscode', 'python', 'nodejs'].find(name => new RegExp(`\\b${name}\\b`, 'i').test(text));
    if (app) return makeCall('install_app', { app });
  }
  if (available.has('web_search') && /search (?:the )?web|google (?:for|search)|search google/.test(lower)) {
    const query = text.match(/(?:search (?:the )?web (?:for|about)?|google (?:for|search)?)\s*(.+)$/i)?.[1]?.replace(/[?.!]+$/, '').trim() || '';
    if (query) return makeCall('web_search', { query });
  }
  if (available.has('system_info') && /system info|system information|pc info|computer info|my pc|my computer|hardware info/.test(lower)) {
    return makeCall('system_info', {});
  }
  if (available.has('list_drives') && /list (?:my |the )?drives?|show (?:my |the )?drives?|available drives?|disk drives?/.test(lower)) {
    return makeCall('list_drives', {});
  }
  if (available.has('disk_info') && /disk space|disk usage|drive space|storage space|how much space|free space/.test(lower)) {
    return makeCall('disk_info', {});
  }
  if (available.has('network_info') && /network info|network information|ip address|wifi info|wi-fi info|my network/.test(lower)) {
    return makeCall('network_info', {});
  }
  if (available.has('lock_computer') && /lock (?:my )?(?:pc|computer|laptop)|lock screen|lock the screen/.test(lower)) {
    return makeCall('lock_computer', {});
  }
  if (available.has('restart_explorer') && /restart explorer|restart windows explorer/.test(lower)) {
    return makeCall('restart_explorer', {});
  }
  if (available.has('shutdown_computer') && /shut ?down|turn off (?:my )?(?:pc|computer|laptop)|power off/.test(lower)) {
    return makeCall('shutdown_computer', {});
  }
  if (available.has('restart_computer') && /restart (?:my )?(?:pc|computer|laptop)|reboot/.test(lower)) {
    return makeCall('restart_computer', {});
  }
  if (available.has('empty_recycle_bin') && /empty (?:the )?recycle bin|clear (?:the )?recycle bin/.test(lower)) {
    return makeCall('empty_recycle_bin', {});
  }
  if (available.has('list_processes') && /running process|list process|task manager|running apps?/.test(lower)) {
    return makeCall('list_processes', {});
  }
  const url = extractUrl();
  if (available.has('download_file') && url && /download|install|get/.test(lower)) {
    return makeCall('download_file', { url });
  }
  if (available.has('download_file') && /download|install/.test(lower) && /game|app|file/.test(lower) && !url) {
    return { message: { role: 'assistant', content: 'Please send the official download link for the game or app. I will ask permission before downloading it.' }, finishReason: 'stop', usage: null, source: 'nexis-native' };
  }
  if (available.has('open_url') && url && /open|visit|browse|go to/.test(lower)) {
    return makeCall('open_url', { url });
  }
  if (available.has('open_folder') && /open (?:my |the )?(desktop|documents|downloads)/.test(lower)) {
    const folder = lower.match(/open (?:my |the )?(desktop|documents|downloads)/)[1];
    return makeCall('open_folder', { path: folder.charAt(0).toUpperCase() + folder.slice(1) });
  }
  if (available.has('search_files') && /search|find|locate/.test(lower)) {
    const query = text.match(/(?:search|find|locate)\s+(?:for\s+)?(.+)$/i)?.[1]
      ?.replace(/\b(?:in|inside)\s+(?:my\s+|the\s+)?(?:downloads?|documents?|desktop)(?:\s+folder)?\b.*$/i, '')
      .replace(/[?.!]+$/, '').trim() || '';
    const folder = lower.includes('downloads') ? 'Downloads' : (lower.includes('documents') ? 'Documents' : (lower.includes('desktop') ? 'Desktop' : ''));
    return makeCall('search_files', folder ? { query, path: folder } : { query });
  }
  if (available.has('open_app')) {
    const appTool = tools.find(tool => tool.function.name === 'open_app');
    const apps = appTool?.function?.parameters?.properties?.name?.enum || [];
    const app = apps.find(name => new RegExp(`\\bopen\\s+(?:the\s+)?${name}\\b`, 'i').test(text));
    if (app) return makeCall('open_app', { name: app });
  }
  if (available.has('list_files') && /list|show|see|view/.test(lower) && /files?|folder|directory/.test(lower) && !/create|write|read/.test(lower)) {
    return makeCall('list_files', extractPath() ? { path: extractPath() } : {});
  }
  if (available.has('read_text_file') && /read|open|show/.test(lower) && /file/.test(lower)) {
    const filePath = extractPath();
    if (filePath) return makeCall('read_text_file', { path: filePath });
  }
  if (available.has('create_folder') && /create|make|new/.test(lower) && /folder|directory/.test(lower)) {
    const folderPath = extractPath();
    if (folderPath) return makeCall('create_folder', { path: folderPath });
  }
  if (available.has('write_text_file') && /create|write|save|make/.test(lower) && /file|document|notes?/.test(lower)) {
    const filePath = extractPath();
    const nameMatch = text.match(/(?:called|named|file)\s+["'`]?([\w.-]+\.[a-zA-Z0-9]+)/i);
    const contentMatch = text.match(/(?:with(?: the)? text|content|saying)\s*:?\s*(.+)$/i);
    let target = filePath;
    if (!target && nameMatch) {
      const folder = lower.includes('desktop') ? 'Desktop' : (lower.includes('documents') ? 'Documents' : (lower.includes('downloads') ? 'Downloads' : 'Desktop'));
      target = `${folder}/${nameMatch[1]}`;
    }
    if (target) return makeCall('write_text_file', { path: target, content: contentMatch ? contentMatch[1].trim() : '' });
  }
  return null;
}

async function callProviderTool(modelId, messages, tools, toolChoice = 'auto') {
  let provider = providers[modelId] || { ...providers['uncensored-ai'], model: modelId, label: modelId };
  if (provider.kind === 'nexis') provider = providers[getNexisToolProvider()];
  if (!['openai', 'xai', 'uncensored', 'stepfun'].includes(provider.kind)) {
    const error = new Error('Tool calling is supported only by OpenAI-compatible models. Choose StepFun 3.5 Flash, StepFun 5, Grok, GPT, or Uncensored AI.');
    error.statusCode = 400;
    throw error;
  }
  const apiKey = process.env[provider.keyName];
  if (!apiKey) {
    const error = new Error(`${provider.label} is not configured. Add ${provider.keyName} to your environment.`);
    error.statusCode = 503;
    throw error;
  }
  const payload = {
    model: provider.kind === 'openai' ? 'gpt-6.3-astra' : (['uncensored', 'stepfun'].includes(provider.kind) ? provider.model : 'grok-4.7'),
    messages,
    tools,
    tool_choice: toolChoice,
    stream: false
  };
  if (provider.kind === 'openai') payload.max_completion_tokens = 1600;
  else payload.max_tokens = 1600;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(provider.url, {
      method: 'POST',
      headers: providerHeaders(provider),
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = {}; }
    if (!response.ok) {
      const detail = data?.error?.message || data?.message || `HTTP ${response.status}`;
      console.error(`[${provider.label}] tool call ${response.status}: ${String(detail).slice(0, 500)}`);
      const error = new Error(`${provider.label} tool request failed (${response.status}): ${String(detail).slice(0, 300)}`);
      error.statusCode = 502;
      throw error;
    }
    const message = data?.choices?.[0]?.message;
    if (!message || (!message.content && !Array.isArray(message.tool_calls))) {
      const error = new Error(`${provider.label} returned an empty tool response.`);
      error.statusCode = 502;
      throw error;
    }
    return { message, finishReason: data?.choices?.[0]?.finish_reason || (message.tool_calls ? 'tool_calls' : 'stop'), usage: data?.usage || null };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error(`${provider.label} tool request took too long.`);
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function emitChunkedText(text, onToken) {
  const chunks = String(text).match(/[\s\S]{1,48}/g) || [];
  for (const chunk of chunks) {
    onToken(chunk);
    await new Promise(resolve => setTimeout(resolve, 12));
  }
  return text;
}

async function consumeSse(response, onData) {
  if (!response.body) throw new Error('Streaming response body is unavailable.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (line.startsWith('data:')) onData(line.slice(5).trim());
      }
    }
    if (buffer.trim()) onData(buffer.trim());
  } finally {
    reader.releaseLock();
  }
}

async function streamProvider(modelId, messages, attachments, onToken) {
  const provider = providers[modelId] || { ...providers['uncensored-ai'], model: modelId, label: modelId };
  if (provider.kind === 'nexis') return emitChunkedText(await callNexisProvider(messages, attachments), onToken);
  const apiKey = process.env[provider.keyName];
  if (!apiKey) {
    const error = new Error(`${provider.label} is not configured. Add ${provider.keyName} to your environment.`);
    error.statusCode = 503;
    throw error;
  }
  if (provider.kind === 'xai' && attachments.some(item => item.type === 'application/pdf')) {
    return emitChunkedText(await callProvider(modelId, messages, attachments), onToken);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    let requestUrl = provider.url;
    const payload = buildProviderRequest(provider, messages, attachments);
    if (provider.kind === 'gemini') {
      requestUrl = provider.url.replace(':generateContent', ':streamGenerateContent') + '?alt=sse';
    } else {
      payload.stream = true;
    }
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: providerHeaders(provider),
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!response.ok) {
      const raw = await response.text();
      const detail = raw.slice(0, 300);
      const error = new Error(`${provider.label} streaming failed (${response.status}): ${detail}`);
      error.statusCode = 502;
      throw error;
    }

    let fullText = '';
    await consumeSse(response, raw => {
      if (!raw || raw === '[DONE]') return;
      let data;
      try { data = JSON.parse(raw); } catch (_) { return; }
      let token = '';
      if (provider.kind === 'gemini') {
        token = (data?.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('');
      } else if (provider.kind === 'anthropic') {
        if (data?.type === 'content_block_delta' && data?.delta?.type === 'text_delta') token = data.delta.text || '';
      } else {
        token = data?.choices?.[0]?.delta?.content || '';
      }
      if (token) {
        fullText += token;
        onToken(token);
      }
    });
    if (!fullText.trim()) {
      const error = new Error(`${provider.label} returned an empty streamed response.`);
      error.statusCode = 502;
      throw error;
    }
    return fullText;
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error(`${provider.label} streaming timed out.`);
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function extractGeminiVideo(data) {
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  for (const step of steps) {
    const content = Array.isArray(step?.content) ? step.content : [];
    for (const item of content) {
      if (item?.type !== 'video') continue;
      if (typeof item.data === 'string' && item.data) {
        return { data: Buffer.from(item.data, 'base64'), mimeType: item.mime_type || 'video/mp4' };
      }
      if (typeof item.uri === 'string' && item.uri) {
        return { uri: item.uri, mimeType: item.mime_type || 'video/mp4' };
      }
    }
  }
  if (typeof data?.output_video?.data === 'string' && data.output_video.data) {
    return { data: Buffer.from(data.output_video.data, 'base64'), mimeType: data.output_video.mime_type || 'video/mp4' };
  }
  if (typeof data?.output_video?.uri === 'string' && data.output_video.uri) {
    return { uri: data.output_video.uri, mimeType: data.output_video.mime_type || 'video/mp4' };
  }
  return null;
}

async function callUncensoredVideo(prompt, { aspectRatio, resolution, duration }) {
  const apiKey = process.env.UNCENSORED_API_KEY;
  if (!apiKey) throw new Error('Nexis 1.1 Omni is not configured. Add UNCENSORED_API_KEY.');
  const endpoint = 'https://api.uncensored.com/api/v1/videos/generations';
  const providerResolution = resolution === '360p' ? '480p' : resolution.toLowerCase();
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      model: 'seedance-2.5-t2v',
      seconds: duration,
      resolution: providerResolution,
      aspect_ratio: aspectRatio,
      additional_settings: { generate_audio: true },
      enable_fallback: true
    })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Nexis 1.1 Omni request failed (${response.status}): ${raw.slice(0, 300)}`);
  const job = JSON.parse(raw);
  const statusUrl = job.status_url || `${endpoint}/jobs/${job.job_id}`;
  const started = Date.now();
  while (Date.now() - started < VIDEO_TIMEOUT_MS) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const statusResponse = await fetch(statusUrl, { headers: { 'x-api-key': apiKey } });
    const statusRaw = await statusResponse.text();
    if (!statusResponse.ok) throw new Error(`Nexis 1.1 Omni status failed (${statusResponse.status}): ${statusRaw.slice(0, 300)}`);
    const status = JSON.parse(statusRaw);
    if (status.error) throw new Error(`Nexis 1.1 Omni generation failed: ${status.error}`);
    if (status.status === 'completed' && status.video_url) {
      const videoResponse = await fetch(status.video_url);
      if (!videoResponse.ok) throw new Error(`Nexis 1.1 Omni download failed (${videoResponse.status})`);
      return Buffer.from(await videoResponse.arrayBuffer());
    }
    if (['failed', 'error', 'cancelled'].includes(status.status)) {
      throw new Error(`Nexis 1.1 Omni generation failed: ${status.error || status.status}`);
    }
  }
  throw new Error('Nexis 1.1 Omni generation timed out.');
}

async function callNexisNativeVideo(prompt, { aspectRatio, resolution, duration }) {
  const baseUrl = String(process.env.NEXIS_VIDEO_API_URL || '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('Nexis Video Engine is not configured. Set NEXIS_VIDEO_API_URL.');
  const apiKey = process.env.NEXIS_VIDEO_API_KEY;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NEXIS_VIDEO_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify({ prompt, duration: Number(duration), aspect_ratio: aspectRatio, resolution }),
      signal: controller.signal
    });
    if (!response.ok) {
      const raw = await response.text();
      throw new Error(`Nexis Video Engine request failed (${response.status}): ${raw.slice(0, 300)}`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      const videoUrl = data.video_url || data.url;
      if (!videoUrl) throw new Error('Nexis Video Engine returned no video URL.');
      const videoResponse = await fetch(videoUrl, { signal: controller.signal });
      if (!videoResponse.ok) throw new Error(`Nexis Video Engine download failed (${videoResponse.status})`);
      return Buffer.from(await videoResponse.arrayBuffer());
    }
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Nexis Video Engine generation timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function callGeminiVideo(prompt, options) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const error = new Error('Gemini video generation is not configured. Add GEMINI_API_KEY to your environment.');
    error.statusCode = 503;
    throw error;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VIDEO_TIMEOUT_MS);
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        model: options.model === 'nexis-omni-1.1' ? 'gemini-omni-1.1-flash' : 'gemini-omni-1.2-flash',
        input: prompt,
        response_format: {
          type: 'video',
          aspect_ratio: options.aspectRatio,
          resolution: options.resolution,
          duration: `${options.duration}s`
        }
      }),
      signal: controller.signal
    });

    const raw = await response.text();
    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_) {
      data = {};
    }

    if (!response.ok) {
      const detail = data?.error?.message || data?.message || `HTTP ${response.status}`;
      console.error(`[${options.model === 'nexis-omni-1.1' ? 'Nexis 1.1 Omni' : 'Gemini Omni 1.2 Flash'}] ${response.status}: ${String(detail).slice(0, 500)}`);
      const error = new Error(`${options.model === 'nexis-omni-1.1' ? 'Nexis 1.1 Omni' : 'Gemini Omni 1.2 Flash'} generation failed: ${String(detail).slice(0, 300)}`);
      error.statusCode = 502;
      throw error;
    }

    const video = extractGeminiVideo(data);
    if (!video) {
      const error = new Error('Gemini did not return a video. Please try a different prompt.');
      error.statusCode = 502;
      throw error;
    }

    if (video.data) return video.data;

    const downloadUrl = new URL(video.uri);
    if (!downloadUrl.pathname.includes(':download')) downloadUrl.pathname += ':download';
    downloadUrl.searchParams.set('alt', 'media');
    const download = await fetch(downloadUrl, {
      headers: { 'x-goog-api-key': apiKey },
      signal: controller.signal
    });
    if (!download.ok) {
      const error = new Error('The video was generated, but the download failed. Please try again.');
      error.statusCode = 502;
      throw error;
    }
    return Buffer.from(await download.arrayBuffer());
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Video generation took too long. Please try again with a shorter duration.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function callLongVideoProvider(prompt, { aspectRatio, resolution, durationMinutes }) {
  const baseUrl = String(process.env.LONG_VIDEO_API_URL || '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('Long-form video provider is not configured.');
  const apiKey = process.env.LONG_VIDEO_API_KEY;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LONG_VIDEO_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ prompt, aspect_ratio: aspectRatio, resolution, duration_minutes: durationMinutes }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Long-form video provider failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
    if ((response.headers.get('content-type') || '').includes('application/json')) {
      const data = await response.json();
      if (!data.video_url) throw new Error('Long-form provider returned no video URL.');
      const download = await fetch(data.video_url, { signal: controller.signal });
      if (!download.ok) throw new Error(`Long-form video download failed (${download.status})`);
      return Buffer.from(await download.arrayBuffer());
    }
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timeout);
  }
}

async function generateVideoBuffer(model, prompt, aspectRatio, resolution, duration, durationMinutes = 0) {
  if (model === 'nexis-longform') return callLongVideoProvider(prompt, { aspectRatio, resolution, durationMinutes });
  return model === 'nexis-omni-1.1'
    ? process.env.NEXIS_VIDEO_API_URL
      ? callNexisNativeVideo(prompt, { aspectRatio, resolution, duration })
      : callUncensoredVideo(prompt, { aspectRatio, resolution, duration })
    : callGeminiVideo(prompt, { aspectRatio, resolution, duration, model });
}

function getVideoJobs(ownerKey) {
  const jobs = readDataFile(VIDEO_JOBS_FILE, {});
  return Object.values(jobs)
    .filter(job => job.ownerKey === ownerKey)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 30)
    .map(job => ({ ...job, resultUrl: job.status === 'completed' ? `/api/video/jobs/${job.id}/result` : null }));
}

function updateVideoJob(id, patch) {
  const jobs = readDataFile(VIDEO_JOBS_FILE, {});
  if (!jobs[id]) return null;
  jobs[id] = { ...jobs[id], ...patch, updatedAt: new Date().toISOString() };
  writeDataFile(VIDEO_JOBS_FILE, jobs);
  return jobs[id];
}

async function processVideoJob(id) {
  const jobs = readDataFile(VIDEO_JOBS_FILE, {});
  const job = jobs[id];
  if (!job || job.status !== 'queued') return;
  updateVideoJob(id, { status: 'processing', progress: 20, message: 'Generating video…' });
  try {
    const video = await generateVideoBuffer(job.model, job.prompt, job.aspectRatio, job.resolution, job.durationSeconds, job.durationMinutes);
    const filename = `${id}.mp4`;
    fs.writeFileSync(path.join(VIDEO_DIR, filename), video);
    const nextUsage = incrementVideoUsage(job.clientId);
    updateVideoJob(id, { status: 'completed', progress: 100, message: 'Video ready.', filename, usage: nextUsage, completedAt: new Date().toISOString() });
    recordAnalytics('video.generated', { model: job.model, duration: job.durationSeconds, resolution: job.resolution });
  } catch (error) {
    updateVideoJob(id, { status: 'failed', progress: 0, message: error.message || 'Video generation failed.' });
    recordAnalytics('video.failed', { model: job.model, duration: job.durationSeconds });
  }
}

function createVideoJob(req, session, payload) {
  const jobs = readDataFile(VIDEO_JOBS_FILE, {});
  const id = crypto.randomBytes(12).toString('hex');
  const account = getAccountSession(req);
  const clientId = getClientId(req);
  const ownerKey = account?.email ? `account:${account.email}` : `client:${clientId}`;
  jobs[id] = {
    id,
    ownerKey,
    clientId,
    email: account?.email || null,
    prompt: payload.prompt,
    model: payload.model,
    aspectRatio: payload.aspectRatio,
    resolution: payload.resolution,
    durationSeconds: payload.durationSeconds,
    durationMinutes: payload.durationMinutes || 0,
    status: 'queued',
    progress: 5,
    message: 'Queued…',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  writeDataFile(VIDEO_JOBS_FILE, jobs);
  setImmediate(() => processVideoJob(id));
  return jobs[id];
}

async function parseVideoPayload(req, res, session) {
  const videoLimit = getVideoLimit(session.plan);
  const videoUsage = getVideoUsage(getClientId(req));
  if (videoLimit !== null && videoUsage >= videoLimit) {
    const message = session.pro
      ? 'Daily Pro video limit reached. You can generate 30 videos per day.'
      : 'Free plan includes 1 video per day. Upgrade to Pro for 30 videos per day.';
    sendJson(res, 429, { error: message, code: 'VIDEO_LIMIT_REACHED' });
    return null;
  }
  const body = await readJson(req);
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) throw new Error('Enter a video prompt.');
  if (prompt.length > 2000) throw new Error('Video prompt is too long. Keep it under 2,000 characters.');
  const aspectRatio = ['16:9', '9:16', '1:1', '4:3'].includes(body.aspectRatio) ? body.aspectRatio : '16:9';
  const supportedResolutions = ['360p', '720p', '1080p', '4K'];
  const requestedResolution = String(body.resolution || '360p');
  if (!supportedResolutions.includes(requestedResolution)) {
    sendJson(res, 400, { error: `Resolution ${requestedResolution} is not supported by the connected video provider. Supported: 360p, 720p, 1080p, 4K.` });
    return null;
  }
  const resolution = requestedResolution;
  const durationSeconds = Number(body.durationSeconds);
  const durationMinutes = Number(body.durationMinutes || 0);
  const model = body.model === 'nexis-longform' && process.env.LONG_VIDEO_API_URL ? 'nexis-longform' : (body.model === 'gemini-omni-1.2-flash' ? 'gemini-omni-1.2-flash' : 'nexis-omni-1.1');
  const allowedDurations = model === 'nexis-longform' ? [60, 120, 300] : (model === 'nexis-omni-1.1' ? [5, 8, 10, 15, 20, 25, 30] : [5, 8, 10, 15]);
  const checkedDuration = model === 'nexis-longform' ? durationMinutes * 60 : durationSeconds;
  if (!allowedDurations.includes(checkedDuration)) {
    const message = model === 'nexis-longform'
      ? 'Choose a supported long-form duration: 1, 2, or 5 minutes.'
      : (durationMinutes >= 5 ? 'Long-form minute videos require a long-form video provider. Nexis 1.1 Omni currently supports up to 30-second clips.' : `Choose a supported duration: ${allowedDurations.join(', ')} seconds.`);
    sendJson(res, 400, { error: message });
    return null;
  }
  if (session.plan === 'free' && resolution !== '360p') {
    sendJson(res, 403, { error: 'Free Video Studio supports 360p. Upgrade to Pro or Owner for higher resolutions.', code: 'PRO_REQUIRED' });
    return null;
  }
  if (model === 'nexis-omni-1.1' && process.env.NEXIS_VIDEO_API_URL && !['360p', '720p'].includes(resolution)) {
    sendJson(res, 400, { error: 'Self-hosted Nexis Video Engine supports 360p and 720p.' });
    return null;
  }
  return { prompt, aspectRatio, resolution, durationSeconds: checkedDuration, durationMinutes: model === 'nexis-longform' ? durationMinutes : 0, model };
}

function configuredProviders() {
  return Object.entries(providers).map(([id, provider]) => ({
    id,
    label: provider.label,
    configured: provider.kind === 'nexis'
      ? ['gemini-3.1-flash-lite', 'gpt-6.3-astra', 'claude-fable-5-2', 'grok-4.7', 'uncensored-ai', 'stepfun-3.5-flash', 'stepfun-5'].some(modelId => Boolean(process.env[providers[modelId].keyName]))
      : Boolean(process.env[provider.keyName])
  }));
}

function serveIndex(res, req) {
  const filePath = path.join(ROOT, 'index.html');
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('index.html not found.');
    return;
  }
  const html = fs.readFileSync(filePath);
  applySecurityHeaders(res);
  const secure = reqSecure;
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': html.length,
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:8765 http://localhost:8765; media-src 'self' blob: https:; frame-src https://checkout.razorpay.com https://api.razorpay.com; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
    ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {})
  });
  res.end(html);
}

function reqSecure(req) {
  return req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const stateChanging = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  const webhook = url.pathname === '/api/payments/razorpay/webhook';
  const apiKeyRequest = url.pathname.startsWith('/v1/') && Boolean(req.headers.authorization);
  if (stateChanging && !webhook && !apiKeyRequest && !isSameOrigin(req)) {
    sendJson(res, 403, { error: 'Cross-site request blocked.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'Nexis AI',
      providers: configuredProviders(),
      persistence: { enabled: persistentConfig.enabled, backend: persistentConfig.enabled ? 'upstash-redis' : 'local-files' },
      features: { streaming: true, savedChats: true, videoJobs: true, admin: true, pwa: true },
      video: { native: Boolean(process.env.NEXIS_VIDEO_API_URL), gemini: Boolean(process.env.GEMINI_API_KEY), uncensored: Boolean(process.env.UNCENSORED_API_KEY) }
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/models') {
    const uncensored = await getUncensoredModelCatalog();
    sendJson(res, 200, { object: 'list', data: [...getFixedModelCatalog(), ...uncensored] });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/config') {
    sendJson(res, 200, {
      upiId: process.env.UPI_ID || '',
      upiName: process.env.UPI_PAYEE_NAME || '',
      proPrice: PLANS.pro.price,
      proDays: PLANS.pro.days,
      plans: PLANS,
      razorpay: { enabled: getRazorpayConfig().enabled, keyId: getRazorpayConfig().keyId },
      videoNative: Boolean(process.env.NEXIS_VIDEO_API_URL),
      longVideo: Boolean(process.env.LONG_VIDEO_API_URL)
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/signup') {
    const ip = getClientIp(req);
    if (isAuthRateLimited(ip)) {
      sendJson(res, 429, { error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }
    try {
      const body = await readJson(req);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!isValidEmail(email)) throw new Error('Enter a valid email address.');
      if (password.length < 8) throw new Error('Password must be at least 8 characters.');
      if (password.length > 200) throw new Error('Password is too long.');
      const accounts = readDataFile(ACCOUNTS_FILE, {});
      if (accounts[email]) {
        sendJson(res, 409, { error: 'An account with this email already exists. Please sign in.' });
        return;
      }
      const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
      const plan = ownerEmail && email === ownerEmail ? 'owner' : 'free';
      accounts[email] = {
        email,
        passwordHash: hashPassword(password),
        plan,
        proExpiresAt: null,
        createdAt: new Date().toISOString()
      };
      writeDataFile(ACCOUNTS_FILE, accounts);
      const token = createAccountSession(email);
      setSessionCookie(res, req, token);
      recordAudit('account.signup', req, { email, plan });
      recordAnalytics('signup', { plan });
      sendJson(res, 201, { ok: true, account: { email, plan } });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not create account.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const ip = getClientIp(req);
    if (isAuthRateLimited(ip)) {
      sendJson(res, 429, { error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }
    try {
      const body = await readJson(req);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!isValidEmail(email) || !password) throw new Error('Enter your email and password.');
      const accounts = readDataFile(ACCOUNTS_FILE, {});
      const account = accounts[email];
      if (!account || !verifyPassword(password, account.passwordHash)) {
        sendJson(res, 401, { error: 'Invalid email or password.' });
        return;
      }
      const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
      if (ownerEmail && email === ownerEmail) account.plan = 'owner';
      accounts[email] = account;
      writeDataFile(ACCOUNTS_FILE, accounts);
      const token = createAccountSession(email);
      setSessionCookie(res, req, token);
      recordAudit('account.login', req, { email, plan: account.plan });
      sendJson(res, 200, { ok: true, account: { email: account.email, plan: account.plan } });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not sign in.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    deleteAccountSession(req);
    clearSessionCookie(res, req);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/auth/me') {
    sendJson(res, 200, getSession(req));
    return;
  }

  if (url.pathname.startsWith('/api/admin/')) {
    const session = getSession(req);
    if (session.plan !== 'owner') {
      sendJson(res, 403, { error: 'Owner access required.', code: 'OWNER_REQUIRED' });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/overview') {
      const accounts = readDataFile(ACCOUNTS_FILE, {});
      const chats = readDataFile(CHATS_FILE, {});
      const keys = readDataFile(API_KEYS_FILE, {});
      const payments = readDataFile(PAYMENTS_FILE, {});
      const jobs = readDataFile(VIDEO_JOBS_FILE, {});
      const analytics = readDataFile(ANALYTICS_FILE, { events: [], totals: {} });
      const audit = readDataFile(AUDIT_FILE, []);
      const providerUsage = {};
      Object.values(accounts).forEach(account => {
        Object.entries(account.apiUsageByProvider || {}).forEach(([provider, usage]) => {
          const current = providerUsage[provider] || { tokens: 0, credits: 0, requests: 0 };
          providerUsage[provider] = {
            tokens: Number(current.tokens || 0) + Number(usage.tokens || 0),
            credits: Number(current.credits || 0) + Number(usage.credits || 0),
            requests: Number(current.requests || 0) + Number(usage.requests || 0)
          };
        });
      });
      const creditPackRevenue = Object.values(payments).filter(payment => payment.kind === 'api_credits' && payment.status === 'captured').reduce((sum, payment) => sum + Number(payment.amount || 0), 0) / 100;
      sendJson(res, 200, {
        stats: {
          accounts: Object.keys(accounts).length,
          paidAccounts: Object.values(accounts).filter(account => PLANS[account.plan] && Number(account.proExpiresAt || 0) > Date.now()).length,
          chats: Object.keys(chats).length,
          apiKeys: Object.values(keys).filter(key => !key.revokedAt).length,
          payments: Object.keys(payments).length,
          videoJobs: Object.keys(jobs).length,
          activeVideoJobs: Object.values(jobs).filter(job => ['queued', 'processing'].includes(job.status)).length,
          apiCreditsOutstanding: Object.values(accounts).reduce((sum, account) => sum + Number(account.apiCredits || 0), 0),
          creditPackRevenue: Math.round(creditPackRevenue * 100) / 100
        },
        providerUsage,
        analytics: { totals: analytics.totals || {}, recent: Array.isArray(analytics.events) ? analytics.events.slice(-30).reverse() : [] },
        audit: Array.isArray(audit) ? audit.slice(-50).reverse() : []
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/users') {
      const accounts = readDataFile(ACCOUNTS_FILE, {});
      const users = Object.values(accounts).map(account => ({
        email: account.email,
        plan: account.plan,
        proExpiresAt: account.proExpiresAt || null,
        apiCredits: account.apiCredits ?? null,
        createdAt: account.createdAt || null
      })).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      sendJson(res, 200, { users });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/users') {
      try {
        const body = await readJson(req);
        const email = String(body.email || '').trim().toLowerCase();
        const accounts = readDataFile(ACCOUNTS_FILE, {});
        if (!accounts[email]) { sendJson(res, 404, { error: 'User not found.' }); return; }
        const requestedPlan = String(body.plan || '');
        const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
        if (!['free', 'pro', 'superpro', 'yearly'].includes(requestedPlan) && !(requestedPlan === 'owner' && email === ownerEmail)) {
          throw new Error('Choose a valid plan.');
        }
        const account = accounts[email];
        account.plan = requestedPlan;
        account.apiCredits = requestedPlan === 'owner' ? null : Math.max(0, Number(body.credits ?? account.apiCredits ?? 0));
        account.proExpiresAt = requestedPlan === 'free' || requestedPlan === 'owner' ? null : Date.now() + Number(body.days || PLANS[requestedPlan].days) * 86400000;
        account.updatedAt = new Date().toISOString();
        accounts[email] = account;
        writeDataFile(ACCOUNTS_FILE, accounts);
        recordAudit('admin.user.plan', req, { email, plan: requestedPlan, credits: account.apiCredits });
        sendJson(res, 200, { ok: true, user: { email, plan: account.plan, proExpiresAt: account.proExpiresAt, apiCredits: account.apiCredits } });
      } catch (error) {
        sendJson(res, 400, { error: error.message || 'Could not update user.' });
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/payments') {
      const payments = readDataFile(PAYMENTS_FILE, {});
      sendJson(res, 200, { payments: Object.values(payments).sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 200) });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/audit') {
      sendJson(res, 200, { audit: readDataFile(AUDIT_FILE, []).slice(-200).reverse() });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/jobs') {
      const jobs = readDataFile(VIDEO_JOBS_FILE, {});
      sendJson(res, 200, { jobs: Object.values(jobs).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 100) });
      return;
    }
    sendJson(res, 404, { error: 'Admin endpoint not found.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/branding') {
    sendJson(res, 200, getBranding());
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/branding') {
    const session = getSession(req);
    if (session.plan !== 'owner') {
      sendJson(res, 403, { error: 'Only the Owner can change the site logo.', code: 'OWNER_REQUIRED' });
      return;
    }
    try {
      const body = await readJson(req);
      const logo = typeof body.logo === 'string' ? body.logo : '';
      if (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(logo)) {
        throw new Error('Logo must be a PNG, JPG, WebP, or SVG data URL.');
      }
      if (logo.length > 1400000) throw new Error('Logo must be smaller than 1 MB.');
      saveBranding(logo);
      recordAudit('branding.update', req);
      sendJson(res, 200, { ok: true, ...getBranding() });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not save site logo.' });
    }
    return;
  }

  if (req.method === 'DELETE' && url.pathname === '/api/branding') {
    const session = getSession(req);
    if (session.plan !== 'owner') {
      sendJson(res, 403, { error: 'Only the Owner can change the site logo.', code: 'OWNER_REQUIRED' });
      return;
    }
    saveBranding('');
    recordAudit('branding.remove', req);
    sendJson(res, 200, { ok: true, ...getBranding() });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/keys') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to manage API keys.' });
      return;
    }
    sendJson(res, 200, { keys: listApiKeys(account.email) });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/keys') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to create API keys.' });
      return;
    }
    if (isRateLimited(getClientIp(req))) {
      sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
      return;
    }
    try {
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : 'Owner API key';
      const created = createApiKey(account.email, name || 'Owner API key');
      recordAudit('api_key.create', req, { keyId: created.id, name: created.record.name });
      sendJson(res, 201, {
        key: created.rawKey,
        record: { id: created.id, name: created.record.name, prefix: created.record.prefix, createdAt: created.record.createdAt }
      });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not create API key.' });
    }
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/keys/')) {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to manage API keys.' });
      return;
    }
    const id = url.pathname.slice('/api/keys/'.length);
    const revoked = revokeApiKey(account.email, id);
    recordAudit('api_key.revoke', req, { keyId: id, revoked });
    sendJson(res, revoked ? 200 : 404, revoked ? { ok: true } : { error: 'API key not found.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/session') {
    sendJson(res, 200, getSession(req));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/chats') {
    const account = getAccountSession(req);
    if (!account) { sendJson(res, 401, { error: 'Sign in to view saved chats.' }); return; }
    sendJson(res, 200, { chats: listChats(account.email) });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/chats') {
    const account = getAccountSession(req);
    if (!account) { sendJson(res, 401, { error: 'Sign in to save chats.' }); return; }
    if (isRateLimited(getClientIp(req))) { sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' }); return; }
    try {
      const body = await readJson(req);
      const chat = saveChat(account.email, body);
      if (!chat) { sendJson(res, 403, { error: 'Chat not found.' }); return; }
      recordAnalytics('chat.saved', { model: chat.model });
      sendJson(res, 200, { chat: { id: chat.id, title: chat.title, model: chat.model, createdAt: chat.createdAt, updatedAt: chat.updatedAt } });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not save chat.' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/chats/')) {
    const account = getAccountSession(req);
    if (!account) { sendJson(res, 401, { error: 'Sign in to open saved chats.' }); return; }
    const id = decodeURIComponent(url.pathname.slice('/api/chats/'.length));
    const chat = getChat(account.email, id);
    if (!chat) { sendJson(res, 404, { error: 'Chat not found.' }); return; }
    sendJson(res, 200, { chat });
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/chats/')) {
    const account = getAccountSession(req);
    if (!account) { sendJson(res, 401, { error: 'Sign in to delete chats.' }); return; }
    const id = decodeURIComponent(url.pathname.slice('/api/chats/'.length));
    const deleted = deleteChat(account.email, id);
    recordAudit('chat.delete', req, { chatId: id, deleted });
    sendJson(res, deleted ? 200 : 404, deleted ? { ok: true } : { error: 'Chat not found.' });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/payments/razorpay/order') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to purchase a plan.' });
      return;
    }
    const config = getRazorpayConfig();
    if (!config.enabled) {
      sendJson(res, 503, { error: 'Razorpay is not configured yet.' });
      return;
    }
    try {
      const body = await readJson(req);
      const planId = PLANS[body.plan] ? body.plan : 'pro';
      const plan = PLANS[planId];
      const amount = Math.round(Number(plan.price) * 100);
      const receipt = `nexis_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const order = await razorpayRequest('/orders', {
        method: 'POST',
        body: JSON.stringify({ amount, currency: 'INR', receipt, notes: { email: account.email, plan: planId } })
      });
      const payments = readDataFile(PAYMENTS_FILE, {});
      payments[order.id] = { orderId: order.id, email: account.email, plan: planId, amount, currency: 'INR', status: 'created', createdAt: new Date().toISOString() };
      writeDataFile(PAYMENTS_FILE, payments);
      sendJson(res, 201, { orderId: order.id, amount: order.amount, currency: order.currency, keyId: config.keyId, plan: planId, label: plan.label });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not create Razorpay order.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/payments/razorpay/verify') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to verify your payment.' });
      return;
    }
    try {
      const body = await readJson(req);
      const orderId = String(body.razorpay_order_id || '');
      const paymentId = String(body.razorpay_payment_id || '');
      const signature = String(body.razorpay_signature || '');
      if (!orderId || !paymentId || !verifyRazorpaySignature(orderId, paymentId, signature)) {
        sendJson(res, 400, { error: 'Payment signature verification failed.' });
        return;
      }
      const payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}`);
      if (payment.order_id !== orderId || !['captured', 'authorized'].includes(payment.status)) {
        sendJson(res, 400, { error: 'Payment is not completed.' });
        return;
      }
      const payments = readDataFile(PAYMENTS_FILE, {});
      const order = payments[orderId];
      const email = order?.email || payment.notes?.email || account.email;
      const planId = order?.plan || payment.notes?.plan;
      if (email !== account.email || !PLANS[planId]) {
        sendJson(res, 403, { error: 'Payment does not belong to this account.' });
        return;
      }
      if (Number(payment.amount) !== Math.round(Number(PLANS[planId].price) * 100)) {
        sendJson(res, 400, { error: 'Payment amount does not match the selected plan.' });
        return;
      }
      const activated = activatePurchasedPlan(email, planId, payment);
      sendJson(res, 200, { ok: true, plan: planId, proExpiresAt: activated.proExpiresAt, apiCredits: activated.apiCredits });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not verify payment.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/payments/razorpay/webhook') {
    const config = getRazorpayConfig();
    if (!config.webhookSecret) {
      sendJson(res, 503, { error: 'Razorpay webhook is not configured.' });
      return;
    }
    try {
      const raw = await readRawBody(req);
      const signature = req.headers['x-razorpay-signature'];
      const expected = crypto.createHmac('sha256', config.webhookSecret).update(raw).digest('hex');
      const actualBuffer = Buffer.from(String(signature || ''));
      const expectedBuffer = Buffer.from(expected);
      if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
        sendJson(res, 401, { error: 'Invalid webhook signature.' });
        return;
      }
      const event = JSON.parse(raw.toString('utf8'));
      if (['payment.captured', 'order.paid'].includes(event.event)) {
        const payment = event.payload?.payment?.entity;
        if (payment?.order_id && payment?.id) {
          const payments = readDataFile(PAYMENTS_FILE, {});
          const order = payments[payment.order_id];
          const email = order?.email || payment.notes?.email;
          const planId = order?.plan || payment.notes?.plan;
          if (order?.kind === 'api_credits' && email && API_CREDIT_PACKS[order.packId]) {
            activateCreditPack(email, order.packId, { paymentId: payment.id, orderId: payment.order_id, amount: payment.amount, currency: payment.currency, createdAt: new Date().toISOString() });
          } else if (email && PLANS[planId]) {
            activatePurchasedPlan(email, planId, payment);
          }
        }
      }
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Invalid webhook payload.' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/billing') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to view API billing.' });
      return;
    }
    const billing = getApiBilling(account.email);
    sendJson(res, 200, { ...billing, razorpayEnabled: getRazorpayConfig().enabled, upiId: process.env.UPI_ID || '', upiName: process.env.UPI_NAME || 'Nexis AI' });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/upi') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to buy API credits.' });
      return;
    }
    if (isRateLimited(getClientIp(req))) {
      sendJson(res, 429, { error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }
    try {
      const body = await readJson(req);
      const packId = API_CREDIT_PACKS[body.packId] ? body.packId : null;
      const utr = typeof body.utr === 'string' ? body.utr.trim() : '';
      if (!packId) throw new Error('Choose a valid API credit pack.');
      if (!/^[a-zA-Z0-9]{6,30}$/.test(utr)) throw new Error('Enter a valid UTR / transaction reference number.');
      const requests = readDataFile(API_TOPUP_REQUESTS_FILE, []);
      requests.push({ email: account.email, packId, utr, amount: API_CREDIT_PACKS[packId].price, status: 'pending', createdAt: new Date().toISOString() });
      writeDataFile(API_TOPUP_REQUESTS_FILE, requests.slice(-500));
      recordAudit('billing.api_credits.upi_request', req, { packId, amount: API_CREDIT_PACKS[packId].price });
      sendJson(res, 200, { ok: true, message: 'Payment submitted. Credits will be added after verification, or use the activation key sent to you.' });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not submit the payment.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/activate') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to activate API credits.' });
      return;
    }
    try {
      const body = await readJson(req);
      const record = getApiTopupRecord(typeof body.key === 'string' ? body.key : '');
      if (!record) throw new Error('Invalid or already used API credit key.');
      const pack = API_CREDIT_PACKS[record.packId];
      if (!pack) throw new Error('Invalid API credit pack on this key.');
      const keys = readDataFile(API_TOPUP_KEYS_FILE, {});
      if (keys[record.id]) keys[record.id] = { ...keys[record.id], usedAt: new Date().toISOString(), usedBy: account.email };
      const keyId = record.id;
      writeDataFile(API_TOPUP_KEYS_FILE, keys);
      const updated = activateCreditPack(account.email, record.packId, { paymentId: `manual_${record.key}`, amount: pack.price * 100, createdAt: new Date().toISOString() });
      recordAudit('billing.api_credits.activate', req, { packId: record.packId, credits: pack.credits });
      sendJson(res, 200, { ok: true, credits: pack.credits, balance: updated.apiCredits, keyId });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Invalid API credit key.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/razorpay/order') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to buy API credits.' });
      return;
    }
    const config = getRazorpayConfig();
    if (!config.enabled) {
      sendJson(res, 503, { error: 'Razorpay is not configured yet. Use UPI and the activation key.' });
      return;
    }
    try {
      const body = await readJson(req);
      const packId = API_CREDIT_PACKS[body.packId] ? body.packId : null;
      if (!packId) throw new Error('Choose a valid API credit pack.');
      const pack = API_CREDIT_PACKS[packId];
      const amount = Math.round(Number(pack.price) * 100);
      const receipt = `nexis_credits_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const order = await razorpayRequest('/orders', {
        method: 'POST',
        body: JSON.stringify({ amount, currency: 'INR', receipt, notes: { email: account.email, packId, kind: 'api_credits' } })
      });
      const payments = readDataFile(PAYMENTS_FILE, {});
      payments[order.id] = { kind: 'api_credits', orderId: order.id, email: account.email, packId, amount, currency: 'INR', status: 'created', createdAt: new Date().toISOString(), at: new Date().toISOString() };
      writeDataFile(PAYMENTS_FILE, payments);
      sendJson(res, 201, { orderId: order.id, amount: order.amount, currency: order.currency, keyId: config.keyId, packId, credits: pack.credits, label: pack.label });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not create Razorpay order.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/razorpay/verify') {
    const account = getAccountSession(req);
    if (!account) {
      sendJson(res, 401, { error: 'Sign in to verify the payment.' });
      return;
    }
    try {
      const body = await readJson(req);
      const orderId = String(body.razorpay_order_id || '');
      const paymentId = String(body.razorpay_payment_id || '');
      const signature = String(body.razorpay_signature || '');
      if (!orderId || !paymentId || !verifyRazorpaySignature(orderId, paymentId, signature)) throw new Error('Payment signature verification failed.');
      const payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}`);
      if (payment.order_id !== orderId || !['captured', 'authorized'].includes(payment.status)) throw new Error('Payment is not completed.');
      const payments = readDataFile(PAYMENTS_FILE, {});
      const order = payments[orderId];
      if (order?.kind !== 'api_credits' || order.email !== account.email || !API_CREDIT_PACKS[order.packId]) throw new Error('Payment does not belong to this account or credit pack.');
      if (Number(payment.amount) !== Math.round(Number(API_CREDIT_PACKS[order.packId].price) * 100)) throw new Error('Payment amount does not match the selected pack.');
      const updated = activateCreditPack(account.email, order.packId, { paymentId, orderId, amount: payment.amount, currency: payment.currency, createdAt: new Date().toISOString() });
      sendJson(res, 200, { ok: true, credits: API_CREDIT_PACKS[order.packId].credits, balance: updated.apiCredits });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not verify payment.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/pro/request') {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      sendJson(res, 429, { error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }
    try {
      const body = await readJson(req);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const utr = typeof body.utr === 'string' ? body.utr.trim() : '';
      if (!isValidEmail(email)) throw new Error('Enter a valid email address.');
      if (!/^[a-zA-Z0-9]{6,30}$/.test(utr)) throw new Error('Enter a valid UTR / transaction reference number.');
      const plan = PLANS[body.plan] ? body.plan : 'pro';
      const requests = readDataFile(PRO_REQUESTS_FILE, []);
      requests.push({ email, utr, plan, amount: PLANS[plan].price, status: 'pending', createdAt: new Date().toISOString() });
      writeDataFile(PRO_REQUESTS_FILE, requests.slice(-500));
      sendJson(res, 200, { ok: true, message: 'Payment request submitted. Pro will be activated after verification.' });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Could not submit the payment request.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/pro/validate') {
    try {
      const body = await readJson(req);
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      const record = getProRecord(key);
      const pro = Boolean(record);
      const account = getAccountSession(req);
      if (account && record) {
        const accounts = readDataFile(ACCOUNTS_FILE, {});
        account.plan = record.plan === 'owner' ? 'owner' : (PLANS[record.plan] ? record.plan : 'pro');
        account.proExpiresAt = record.expiresAt || null;
        account.apiCredits = record.plan === 'owner' ? null : Number(record.credits ?? PLANS[account.plan]?.credits ?? 0);
        accounts[account.email] = account;
        writeDataFile(ACCOUNTS_FILE, accounts);
      }
      sendJson(res, 200, { ok: true, pro, plan: record ? record.plan : null });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Invalid Pro key.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/image') {
    const ip = getClientIp(req);
    if (isImageRateLimited(ip)) {
      sendJson(res, 429, { error: 'Too many image requests. Please wait a minute and try again.' });
      return;
    }
    try {
      const session = getSession(req);
      const imageLimit = getImageLimit(session.plan);
      const imageUsage = getImageUsage(getClientId(req));
      if (imageLimit !== null && imageUsage >= imageLimit) {
        sendJson(res, 429, { error: session.pro ? 'Daily image limit reached.' : 'Free plan includes 1 image per day. Upgrade for more.', code: 'IMAGE_LIMIT_REACHED' });
        return;
      }
      const body = await readJson(req);
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) throw new Error('Enter an image prompt.');
      if (prompt.length > 2000) throw new Error('Image prompt is too long. Keep it under 2,000 characters.');
      const width = Math.max(256, Math.min(2048, Number(body.width) || 1024));
      const height = Math.max(256, Math.min(2048, Number(body.height) || 1024));
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'model-dev';
      const image = await callUncensoredImage(prompt, { model, width, height });
      const nextUsage = incrementImageUsage(getClientId(req));
      recordAnalytics('image.generated', { model, width, height });
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': image.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline; filename="nexis-image.jpg"',
        'X-Image-Usage': String(nextUsage),
        'X-Image-Limit': imageLimit === null ? 'unlimited' : String(imageLimit)
      });
      res.end(image);
    } catch (error) {
      sendJson(res, error.statusCode || 400, { error: error.message || 'Image generation failed.' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/video/jobs') {
    const ip = getClientIp(req);
    if (isVideoRateLimited(ip)) { sendJson(res, 429, { error: 'Too many video requests. Please wait a minute and try again.' }); return; }
    try {
      const session = getSession(req);
      const payload = await parseVideoPayload(req, res, session);
      if (!payload) return;
      const job = createVideoJob(req, session, payload);
      recordAnalytics('video.queued', { model: job.model, duration: job.durationSeconds, resolution: job.resolution });
      sendJson(res, 202, { job: { ...job, resultUrl: null } });
    } catch (error) {
      sendJson(res, error.statusCode || 400, { error: error.message || 'Could not queue video.' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/video/jobs') {
    const account = getAccountSession(req);
    const ownerKey = account?.email ? `account:${account.email}` : `client:${getClientId(req)}`;
    sendJson(res, 200, { jobs: getVideoJobs(ownerKey) });
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/video/jobs/')) {
    const account = getAccountSession(req);
    const ownerKey = account?.email ? `account:${account.email}` : `client:${getClientId(req)}`;
    const suffix = url.pathname.slice('/api/video/jobs/'.length);
    const isResult = suffix.endsWith('/result');
    const id = decodeURIComponent(isResult ? suffix.slice(0, -7) : suffix);
    const jobs = readDataFile(VIDEO_JOBS_FILE, {});
    const job = jobs[id];
    if (!job || job.ownerKey !== ownerKey) { sendJson(res, 404, { error: 'Video job not found.' }); return; }
    if (isResult) {
      if (job.status !== 'completed' || !job.filename) { sendJson(res, 409, { error: 'Video is not ready yet.' }); return; }
      const filePath = path.join(VIDEO_DIR, job.filename);
      if (!fs.existsSync(filePath)) { sendJson(res, 410, { error: 'Video file is no longer available.' }); return; }
      const video = fs.readFileSync(filePath);
      applySecurityHeaders(res);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': video.length, 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': 'inline; filename="nexis-video.mp4"' });
      res.end(video);
      return;
    }
    sendJson(res, 200, { job: { ...job, resultUrl: job.status === 'completed' ? `/api/video/jobs/${job.id}/result` : null } });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/video') {
    const ip = getClientIp(req);
    if (isVideoRateLimited(ip)) { sendJson(res, 429, { error: 'Too many video requests. Please wait a minute and try again.' }); return; }
    try {
      const session = getSession(req);
      const payload = await parseVideoPayload(req, res, session);
      if (!payload) return;
      const video = await generateVideoBuffer(payload.model, payload.prompt, payload.aspectRatio, payload.resolution, payload.durationSeconds, payload.durationMinutes);
      const nextVideoUsage = incrementVideoUsage(getClientId(req));
      recordAnalytics('video.generated', { model: payload.model, duration: payload.durationSeconds, resolution: payload.resolution });
      applySecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': video.length,
        'Cache-Control': 'no-store',
        'Content-Disposition': 'inline; filename="nexis-video.mp4"',
        'X-Video-Usage': String(nextVideoUsage),
        'X-Video-Limit': getVideoLimit(session.plan) === null ? 'unlimited' : String(getVideoLimit(session.plan))
      });
      res.end(video);
    } catch (error) {
      const statusCode = error.statusCode || 400;
      if (statusCode >= 500) console.error(error);
      sendJson(res, statusCode, { error: error.message || 'Video generation failed.' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    const auth = authenticateApiKey(req);
    if (!auth) {
      sendJson(res, 401, { error: 'Invalid or revoked Nexis AI API key.' });
      return;
    }
    if (isApiRateLimited(auth.record.id)) {
      sendJson(res, 429, { error: 'API rate limit reached. Please wait a minute.' });
      return;
    }
    touchApiKey(auth.record.id);
    const fixed = Object.entries(providers).map(([id, provider]) => ({
      id,
      object: 'model',
      created: 0,
      owned_by: 'nexis-ai',
      label: provider.label,
      configured: provider.kind === 'nexis'
        ? ['gemini-3.1-flash-lite', 'gpt-6.3-astra', 'claude-fable-5-2', 'grok-4.7', 'uncensored-ai', 'stepfun-3.5-flash', 'stepfun-5'].some(modelId => Boolean(process.env[providers[modelId].keyName]))
        : Boolean(process.env[provider.keyName])
    }));
    const catalog = await getUncensoredModelCatalog();
    const dynamic = catalog.map(model => ({ id: model.id, object: 'model', created: model.created, owned_by: model.provider, label: model.name, configured: Boolean(process.env.UNCENSORED_API_KEY) }));
    sendJson(res, 200, { object: 'list', data: [...fixed, ...dynamic] });
    return;
  }

  if (req.method === 'POST' && ['/v1/chat/completions', '/v1/nexis/chat/completions'].includes(url.pathname)) {
    const auth = authenticateApiKey(req);
    if (!auth) {
      sendJson(res, 401, { error: 'Invalid or revoked Nexis AI API key.' });
      return;
    }
    if (isApiRateLimited(auth.record.id)) {
      sendJson(res, 429, { error: 'API rate limit reached. Please wait a minute.' });
      return;
    }
    try {
      const body = await readJson(req);
      if (body.stream === true) throw new Error('Streaming is not supported yet. Set stream to false.');
      const modelId = url.pathname === '/v1/nexis/chat/completions' ? 'nexis-ai' : (typeof body.model === 'string' ? body.model : 'gemini-3.1-flash-lite');
      if (!providers[modelId] && auth.plan === 'free') {
        sendJson(res, 402, { error: { message: 'This model is available on Nexis AI Pro.', type: 'billing_required', code: 'PRO_REQUIRED' } });
        return;
      }
      const hasCredits = Number(auth.account.apiCredits || 0) > 0;
      if (auth.plan === 'free' && !hasCredits && auth.account.apiTrialUsed) {
        sendJson(res, 402, { error: { message: 'Free API trial used. Choose Pro, Super Pro, or Yearly to continue.', type: 'billing_required', code: 'BILLING_REQUIRED' } });
        return;
      }
      const tools = validateTools(body.tools);
      let toolChoice = body.tool_choice ?? 'auto';
      if (typeof toolChoice === 'string') {
        if (!['auto', 'none', 'required'].includes(toolChoice)) throw new Error('Invalid tool_choice.');
      } else if (toolChoice && typeof toolChoice === 'object') {
        if (toolChoice.type !== 'function' || typeof toolChoice.function?.name !== 'string') throw new Error('Invalid tool_choice.');
        toolChoice = { type: 'function', function: { name: toolChoice.function.name } };
      } else {
        throw new Error('Invalid tool_choice.');
      }
      if (tools.length && body.stream === true) throw new Error('Streaming is not supported with tools yet.');
      if (tools.length && body.attachments) throw new Error('Attachments are not supported with tools yet.');
      const messages = tools.length ? validateApiMessages(body.messages) : validateMessages(body.messages);
      const attachments = tools.length ? [] : validateAttachments(body.attachments);
      const promptText = tools.length
        ? JSON.stringify(messages) + JSON.stringify(tools)
        : messages.map(message => message.content).join(' ');
      const promptTokens = Math.ceil(promptText.length / 4);
      const reservedTokens = promptTokens + 1600;
      const reservedCredits = calculateApiCredits(modelId, reservedTokens);
      if (auth.plan !== 'owner' && (auth.plan !== 'free' || hasCredits) && Number(auth.account.apiCredits || 0) < reservedCredits) {
        sendJson(res, 402, { error: { message: 'Not enough API credits. Buy an API credit pack or upgrade your plan.', type: 'billing_required', code: 'CREDITS_REQUIRED' } });
        return;
      }
      if (tools.length) {
        const nativePlan = modelId === 'nexis-ai' ? buildNexisToolPlan(messages, tools) : null;
        const nativeFallback = modelId === 'nexis-ai' && getNexisChatProvider() === 'native'
          ? { message: { role: 'assistant', content: 'This request needs a connected AI model provider. Nexis native mode only handles built-in laptop controls.' }, finishReason: 'stop', usage: null, source: 'nexis-native' }
          : null;
        const toolResult = nativePlan || nativeFallback || await callProviderTool(modelId, messages, tools, toolChoice);
        touchApiKey(auth.record.id);
        const completionTokens = Math.ceil((toolResult.message.content || JSON.stringify(toolResult.message.tool_calls || [])).length / 4);
        const totalTokens = promptTokens + completionTokens;
        const creditsUsed = calculateApiCredits(modelId, totalTokens);
        let creditsRemaining = null;
        if (auth.plan === 'free' && !hasCredits) {
          const accounts = readDataFile(ACCOUNTS_FILE, {});
          accounts[auth.account.email] = { ...accounts[auth.account.email], apiTrialUsed: true };
          writeDataFile(ACCOUNTS_FILE, accounts);
        } else if (auth.plan !== 'owner') {
          const accounts = readDataFile(ACCOUNTS_FILE, {});
          const current = accounts[auth.account.email] || auth.account;
          const nextCredits = Math.max(0, Number(current.apiCredits || 0) - creditsUsed);
          accounts[auth.account.email] = { ...current, apiCredits: nextCredits };
          writeDataFile(ACCOUNTS_FILE, accounts);
          creditsRemaining = nextCredits;
        }
        recordProviderApiUsage(auth.account.email, modelId, totalTokens, creditsUsed);
        recordAnalytics('api.tool_request', { model: modelId, plan: auth.plan, totalTokens, creditsUsed, providerRate: getProviderApiRate(modelId), toolCount: tools.length, source: toolResult.source || 'provider' });
        sendJson(res, 200, {
          id: `chatcmpl-${crypto.randomBytes(12).toString('hex')}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: modelId,
          choices: [{ index: 0, message: toolResult.message, finish_reason: toolResult.finishReason }],
          usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens },
          credits_used: creditsUsed,
          provider_rate: getProviderApiRate(modelId),
          credits_remaining: creditsRemaining
        });
        return;
      }
      const ownershipReply = getOwnershipReply(messages);
      const reply = ownershipReply || await callProvider(modelId, messages, attachments);
      touchApiKey(auth.record.id);
      const completionTokens = Math.ceil(reply.length / 4);
      const totalTokens = promptTokens + completionTokens;
      const creditsUsed = calculateApiCredits(modelId, totalTokens);
      let creditsRemaining = null;
      if (auth.plan === 'free' && !hasCredits) {
        const accounts = readDataFile(ACCOUNTS_FILE, {});
        accounts[auth.account.email] = { ...accounts[auth.account.email], apiTrialUsed: true };
        writeDataFile(ACCOUNTS_FILE, accounts);
      } else if (auth.plan !== 'owner') {
        const accounts = readDataFile(ACCOUNTS_FILE, {});
        const current = accounts[auth.account.email] || auth.account;
        const nextCredits = Math.max(0, Number(current.apiCredits || 0) - creditsUsed);
        accounts[auth.account.email] = { ...current, apiCredits: nextCredits };
        writeDataFile(ACCOUNTS_FILE, accounts);
        creditsRemaining = nextCredits;
      }
      recordProviderApiUsage(auth.account.email, modelId, totalTokens, creditsUsed);
      recordAnalytics('api.request', { model: modelId, plan: auth.plan, totalTokens, creditsUsed, providerRate: getProviderApiRate(modelId) });
      sendJson(res, 200, {
        id: `chatcmpl-${crypto.randomBytes(12).toString('hex')}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: modelId,
        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens
        },
        credits_used: creditsUsed,
        provider_rate: getProviderApiRate(modelId),
        credits_remaining: creditsRemaining
      });
    } catch (error) {
      const statusCode = error.statusCode || 400;
      if (statusCode >= 500) console.error(error);
      sendJson(res, statusCode, { error: { message: error.message || 'Nexis AI API request failed.', type: 'api_error' } });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/nexis/route') {
    sendJson(res, 200, {
      model: 'nexis-ai',
      label: 'Nexis AI',
      native_planner: true,
      chat_provider: getNexisChatProvider(),
      tool_provider: getNexisToolProvider(),
      chat_endpoint: '/v1/nexis/chat/completions'
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/local/status') {
    const session = getSession(req);
    if (!session.account) {
      sendJson(res, 401, { error: 'Sign in to check laptop control.' });
      return;
    }
    const agent = localAgents.get(session.account.email);
    sendJson(res, 200, { connected: localAgentConnected(session.account.email), lastSeen: agent?.lastSeen || null });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/local/agent/poll') {
    const auth = authenticateApiKey(req);
    if (!auth) {
      sendJson(res, 401, { error: 'Invalid or revoked Nexis AI API key.' });
      return;
    }
    const email = auth.account.email;
    let agent = localAgents.get(email);
    if (!agent) {
      agent = { email, queue: [], lastSeen: Date.now() };
      localAgents.set(email, agent);
    }
    agent.lastSeen = Date.now();
    const item = takeLocalAgentCommand(email);
    const command = item ? { id: item.id, ...item.command } : null;
    sendJson(res, 200, { connected: true, command });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/local/agent/result') {
    const auth = authenticateApiKey(req);
    if (!auth) {
      sendJson(res, 401, { error: 'Invalid or revoked Nexis AI API key.' });
      return;
    }
    const body = await readJson(req);
    const record = localAgentCommands.get(String(body.request_id || ''));
    if (!record || record.email !== auth.account.email) {
      sendJson(res, 404, { error: 'Unknown or expired laptop command.' });
      return;
    }
    clearTimeout(record.timer);
    localAgentCommands.delete(String(body.request_id));
    record.resolve(body.result || { type: 'message', message: 'Done.' });
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/local/confirm') {
    const session = getSession(req);
    if (!session.account) {
      sendJson(res, 401, { error: 'Sign in to approve laptop actions.' });
      return;
    }
    if (!localAgentConnected(session.account.email)) {
      sendJson(res, 503, { error: 'Laptop agent is not connected.' });
      return;
    }
    const body = await readJson(req);
    const result = await queueLocalAgentCommand(session.account.email, {
      type: 'confirm',
      body: {
        confirmation_id: body.confirmation_id,
        approve: body.approve === true,
        messages: body.messages,
        pending_call: body.pending_call
      }
    });
    sendJson(res, 200, result);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat') {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      sendJson(res, 429, { error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }

    try {
      const body = await readJson(req);
      const modelId = url.pathname === '/v1/nexis/chat/completions' ? 'nexis-ai' : (typeof body.model === 'string' ? body.model : 'gemini-3.1-flash-lite');
      const session = getSession(req);
      if ((PRO_MODELS.has(modelId) || !providers[modelId]) && !session.pro) {
        sendJson(res, 403, { error: 'This model is available on Nexis AI Pro.', code: 'PRO_REQUIRED' });
        return;
      }
      if (session.limit !== null && session.usage >= session.limit) {
        sendJson(res, 429, { error: `Daily limit reached. ${session.pro ? 'Your Pro limit resets tomorrow.' : 'Upgrade to Pro for more messages.'}`, code: 'LIMIT_REACHED' });
        return;
      }
      const messages = validateMessages(body.messages);
      const attachments = validateAttachments(body.attachments);
      if (body.localControl === true) {
        if (!session.account) {
          sendJson(res, 401, { error: 'Sign in to control this laptop.' });
          return;
        }
        if (!localAgentConnected(session.account.email)) {
          sendJson(res, 503, { error: 'Laptop agent is not connected. Start Nexis Control on this laptop.' });
          return;
        }
        const result = await queueLocalAgentCommand(session.account.email, { type: 'chat', messages });
        sendJson(res, 200, result);
        return;
      }
      const ownershipReply = getOwnershipReply(messages);
      if (body.stream === true) {
        applySecurityHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        const sendEvent = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        sendEvent('start', { model: modelId });
        try {
          const reply = ownershipReply
            ? await emitChunkedText(ownershipReply, token => sendEvent('token', { token }))
            : await streamProvider(modelId, messages, attachments, token => sendEvent('token', { token }));
          const usage = incrementUsage(getClientId(req));
          recordAnalytics('chat.message', { model: modelId, plan: session.plan, streaming: true });
          sendEvent('done', { model: modelId, reply, usage, limit: session.limit });
        } catch (streamError) {
          sendEvent('error', { error: streamError.message || 'Streaming failed.' });
        }
        res.end();
        return;
      }
      const reply = ownershipReply || await callProvider(modelId, messages, attachments);
      const usage = incrementUsage(getClientId(req));
      recordAnalytics('chat.message', { model: modelId, plan: session.plan, streaming: false });
      sendJson(res, 200, { model: modelId, reply, usage, limit: session.limit });
    } catch (error) {
      const statusCode = error.statusCode || 400;
      if (statusCode >= 500) console.error(error);
      sendJson(res, statusCode, { error: error.message || 'Something went wrong.' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') {
    const filePath = path.join(ROOT, 'manifest.webmanifest');
    if (!fs.existsSync(filePath)) { sendJson(res, 404, { error: 'Manifest not found.' }); return; }
    const body = fs.readFileSync(filePath);
    applySecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=3600' });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/sw.js') {
    const filePath = path.join(ROOT, 'sw.js');
    if (!fs.existsSync(filePath)) { sendJson(res, 404, { error: 'Service worker not found.' }); return; }
    const body = fs.readFileSync(filePath);
    applySecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && ['/icon-192.png', '/icon-512.png'].includes(url.pathname)) {
    const filePath = path.join(ROOT, url.pathname.slice(1));
    if (!fs.existsSync(filePath)) { sendJson(res, 404, { error: 'Icon not found.' }); return; }
    const body = fs.readFileSync(filePath);
    applySecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=86400' });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/API.md') {
    const filePath = path.join(ROOT, 'API.md');
    if (!fs.existsSync(filePath)) {
      sendJson(res, 404, { error: 'API documentation not found.' });
      return;
    }
    const doc = fs.readFileSync(filePath);
    applySecurityHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Length': doc.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(doc);
    return;
  }

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    serveIndex(res, req);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  sendJson(res, 404, { error: 'Not found.' });
});

async function startServer() {
  await initPersistentStore();
  ensureOwnerAccount();
  const jobs = readDataFile(VIDEO_JOBS_FILE, {});
  let changed = false;
  for (const job of Object.values(jobs)) {
    if (['queued', 'processing'].includes(job.status) && Date.now() - Number(new Date(job.updatedAt || 0).getTime()) > 2 * 60 * 60 * 1000) {
      job.status = 'failed';
      job.message = 'The server restarted before this render completed. Please try again.';
      job.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) writeDataFile(VIDEO_JOBS_FILE, jobs);
  server.listen(PORT, HOST, () => {
    console.log(`Nexis AI server running at http://${HOST}:${PORT}`);
    console.log('Configured providers:', configuredProviders().filter(item => item.configured).map(item => item.label).join(', ') || 'none');
  });
}

startServer().catch(error => {
  console.error('Nexis AI failed to start:', error);
  process.exit(1);
});
