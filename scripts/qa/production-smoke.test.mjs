import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAcademySandboxResponse, validateWorkerReadinessPayload } from './production-smoke.mjs';

const validSandbox = {
  status: 200,
  headers: new Headers({
    'content-type': 'text/html; charset=utf-8',
    'x-frame-options': 'SAMEORIGIN',
    'content-security-policy': "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src 'none'; img-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts",
  }),
  text: "<script>const parentWindow = window.parent; const isOpaqueSandbox = parentWindow !== window && self.origin === 'null';</script>",
};

test('production smoke accepts the scoped opaque-origin Academy sandbox policy', () => {
  const results = evaluateAcademySandboxResponse(validSandbox);
  assert.equal(results.length, 4);
  assert.deepEqual(results.filter((item) => item.status !== 'PASS'), []);
});

test('production smoke rejects an Academy sandbox that can connect to the network', () => {
  const response = {
    ...validSandbox,
    headers: new Headers({
      ...Object.fromEntries(validSandbox.headers.entries()),
      'content-security-policy': "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src https:; frame-ancestors 'self'; sandbox allow-scripts",
    }),
  };
  const results = evaluateAcademySandboxResponse(response);
  const network = results.find((item) => item.id === 'academy:sandbox:network-policy');
  assert.equal(network?.status, 'FAIL');
});

test('production smoke rejects a same-origin-capable Academy sandbox frame', () => {
  const response = {
    ...validSandbox,
    text: validSandbox.text.replace("self.origin === 'null'", "self.origin === window.location.origin") + ' allow-same-origin',
  };
  const results = evaluateAcademySandboxResponse(response);
  const origin = results.find((item) => item.id === 'academy:sandbox:origin-guard');
  assert.equal(origin?.status, 'FAIL');
});

test('production smoke rejects missing opaque-frame response protections', () => {
  const response = {
    ...validSandbox,
    headers: new Headers({
      'content-type': 'text/html',
      'content-security-policy': "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src 'none'",
      'x-frame-options': 'DENY',
    }),
  };
  const results = evaluateAcademySandboxResponse(response);
  assert.equal(results.find((item) => item.id === 'academy:sandbox:frame-policy')?.status, 'FAIL');
});


test('production readiness rejects degraded D1 health instead of reporting a pass', () => {
  assert.equal(validateWorkerReadinessPayload({ status: 'ready', db: true }), null);
  assert.match(
    validateWorkerReadinessPayload({ status: 'degraded', db: false }) ?? '',
    /degraded|unavailable/i,
  );
  assert.match(
    validateWorkerReadinessPayload({ status: 'ready', db: false }) ?? '',
    /degraded|unavailable/i,
  );
  assert.match(validateWorkerReadinessPayload(null) ?? '', /JSON object/i);
});
