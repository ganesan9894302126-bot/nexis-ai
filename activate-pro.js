'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const email = String(process.argv[2] || '').trim().toLowerCase();
const planArg = String(process.argv[3] || 'pro').toLowerCase();
const plans = {
  pro: { days: Number(process.env.PRO_DAYS || 30), credits: Number(process.env.PRO_API_CREDITS || 100000), prefix: 'NEXIS-PRO' },
  superpro: { days: Number(process.env.SUPERPRO_DAYS || 30), credits: Number(process.env.SUPERPRO_API_CREDITS || 500000), prefix: 'NEXIS-SUPER' },
  yearly: { days: Number(process.env.YEARLY_DAYS || 365), credits: Number(process.env.YEARLY_API_CREDITS || 5000000), prefix: 'NEXIS-YEAR' }
};

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: node activate-pro.js user@example.com [pro|superpro|yearly]');
  process.exit(1);
}

const plan = plans[planArg] ? planArg : 'pro';
const config = plans[plan];
const days = Number.isFinite(Number(process.argv[4])) && Number(process.argv[4]) > 0
  ? Math.min(365, Number(process.argv[4]))
  : config.days;

const dataDir = path.join(__dirname, 'data');
const usersFile = path.join(dataDir, 'pro-users.json');
const requestsFile = path.join(dataDir, 'pro-requests.json');

fs.mkdirSync(dataDir, { recursive: true });

let users = {};
try {
  if (fs.existsSync(usersFile)) users = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
} catch (_) {
  users = {};
}

const key = `${config.prefix}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
const now = Date.now();

users[email] = {
  email,
  key,
  plan,
  credits: config.credits,
  activatedAt: new Date(now).toISOString(),
  expiresAt: now + days * 24 * 60 * 60 * 1000
};

fs.writeFileSync(usersFile, JSON.stringify(users, null, 2));

let requests = [];
try {
  if (fs.existsSync(requestsFile)) requests = JSON.parse(fs.readFileSync(requestsFile, 'utf8'));
} catch (_) {
  requests = [];
}

requests = requests.map(request => request.email === email ? { ...request, status: 'approved', approvedAt: new Date().toISOString() } : request);
fs.writeFileSync(requestsFile, JSON.stringify(requests, null, 2));

console.log(`${config.prefix} activated successfully.`);
console.log(`Email: ${email}`);
console.log(`Plan: ${plan}`);
console.log(`Valid for: ${days} days`);
console.log(`API credits: ${config.credits.toLocaleString()}`);
console.log(`Activation key: ${key}`);
console.log('Send this key to the customer. They can enter it in the activation section.');
