'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const email = String(process.argv[2] || '').trim().toLowerCase();
const days = Number(process.argv[3] || 30);

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: node activate-pro.js user@example.com [days]');
  process.exit(1);
}

if (!Number.isFinite(days) || days < 1 || days > 365) {
  console.error('Days must be between 1 and 365.');
  process.exit(1);
}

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

const key = `NEXIS-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
const now = Date.now();

users[email] = {
  email,
  key,
  plan: 'pro',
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

console.log('Pro activated successfully.');
console.log(`Email: ${email}`);
console.log(`Valid for: ${days} days`);
console.log(`Pro key: ${key}`);
console.log('Send this key to the customer. They can enter it in the Activate Pro section.');
