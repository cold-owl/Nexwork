import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const headers = fs.readFileSync(path.resolve('public/_headers'), 'utf8');
const mainPolicy = headers.split('/academy-sandbox.html')[0];
const sandboxPolicy = headers.split('/academy-sandbox.html')[1] ?? '';

test('main app CSP permits local and Blob-backed Three.js decoder workers without unsafe-eval', () => {
  assert.match(mainPolicy, /worker-src\s+'self'\s+blob:/i);
  assert.match(mainPolicy, /connect-src\s+'self'\s+wss:\/\/draftwork-api\.saikiadhrishit\.workers\.dev/i);
  assert.match(mainPolicy, /script-src\s+'self'\s+'wasm-unsafe-eval'/i);
  assert.doesNotMatch(mainPolicy, /script-src[^\n]*'unsafe-eval'/i);
});

test('Academy execution frame remains opaque-origin and network-isolated', () => {
  assert.match(sandboxPolicy, /default-src\s+'none'/i);
  assert.match(sandboxPolicy, /worker-src\s+blob:/i);
  assert.match(sandboxPolicy, /connect-src\s+'none'/i);
  assert.match(sandboxPolicy, /sandbox\s+allow-scripts/i);
});
