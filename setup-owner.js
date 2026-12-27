'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const envPath = path.join(__dirname, '.env');
const key = `NEXIS-OWNER-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;

let env = '';
if (fs.existsSync(envPath)) env = fs.readFileSync(envPath, 'utf8');

const lines = env.split(/\r?\n/).filter(line => !line.trim().startsWith('OWNER_PRO_KEY='));
lines.push(`OWNER_PRO_KEY=${key}`);
fs.writeFileSync(envPath, lines.join('\n'));

console.log('Lifetime Owner Pro key created and saved to .env.');
console.log(`Owner key: ${key}`);
console.log('Keep this key private. Enter it in the Nexis AI Activate Pro section.');
console.log('Anyone with this key gets lifetime Owner Pro access.');
