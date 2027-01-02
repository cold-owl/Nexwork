import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('Zod v4 runs in jitless mode and never invokes Function constructor during import or parsing', async () => {
  const OriginalFunction = globalThis.Function;
  let functionConstructorCalls = 0;

  // Trap new Function / Function(...) calls while dynamically importing zodConfig & validation
  const GuardedFunction = new Proxy(OriginalFunction, {
    apply(target, thisArg, argArray) {
      functionConstructorCalls += 1;
      return Reflect.apply(target, thisArg, argArray);
    },
    construct(target, argArray, newTarget) {
      functionConstructorCalls += 1;
      return Reflect.construct(target, argArray, newTarget);
    },
  });

  (globalThis as unknown as { Function: typeof Function }).Function = GuardedFunction;
  try {
    await import('./zodConfig.ts');
    const validation = await import('./validation.ts');
    const { z } = await import('zod');

    assert.equal(z.config().jitless, true, 'Zod global config must enable jitless mode');

    // Exercise representative schemas to guarantee parsing stays eval-free
    assert.equal(validation.loginSchema.safeParse({ email: 'dev@example.com', password: 'secret' }).success, true);
    assert.equal(
      validation.registerSchema.safeParse({
        displayName: 'Test User',
        username: 'test-user',
        email: 'dev@example.com',
        password: 'strongpassword',
      }).success,
      true,
    );
    assert.equal(
      validation.forgotPasswordSchema.safeParse({ email: 'dev@example.com' }).success,
      true,
    );
    assert.equal(
      validation.verifyEmailSchema.safeParse({ token: 'a'.repeat(32) }).success,
      true,
    );

    assert.equal(functionConstructorCalls, 0, 'Zod must never invoke the Function constructor under strict CSP');
  } finally {
    (globalThis as unknown as { Function: typeof Function }).Function = OriginalFunction;
  }
});

test('src/main.tsx imports zodConfig as its first import', () => {
  const mainSource = fs.readFileSync(path.resolve('src/main.tsx'), 'utf8');
  const firstNonEmptyLine = mainSource
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  assert.equal(firstNonEmptyLine, "import './lib/zodConfig';");
});

test('public/_headers allows WebAssembly decoders without enabling JavaScript eval or direct Worker connect-src', () => {
  const headers = fs.readFileSync(path.resolve('public/_headers'), 'utf8');
  const cspLine = headers
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.toLowerCase().startsWith('content-security-policy:'));
  assert.ok(cspLine, 'Content-Security-Policy header must exist in public/_headers');

  const scriptSrcMatch = cspLine.match(/script-src\s+([^;]+)/i);
  assert.ok(scriptSrcMatch, 'CSP must specify script-src');
  const scriptSources = new Set(scriptSrcMatch[1].trim().split(/\s+/));
  assert.ok(scriptSources.has("'self'"), 'scripts must remain same-origin');
  assert.ok(scriptSources.has("'wasm-unsafe-eval'"), 'local Three.js WASM decoders require the narrowly scoped WebAssembly permission');
  assert.equal(scriptSources.has("'unsafe-eval'"), false, 'CSP must never allow general JavaScript eval');

  const connectSrcMatch = cspLine.match(/connect-src\s+([^;]+)/i);
  assert.ok(connectSrcMatch, 'CSP must specify connect-src');
  const connectSources = connectSrcMatch[1].trim().split(/\s+/);
  assert.ok(connectSources.includes("'self'"), 'connect-src must retain same-origin API access');
  assert.deepEqual(
    connectSources.filter((source) => source !== "'self'"),
    ['wss://draftwork-api.saikiadhrishit.workers.dev'],
    'only the exact production realtime WebSocket origin may be cross-origin',
  );
  assert.equal(
    connectSources.some((source) => source.startsWith('https://') && source.includes('workers.dev')),
    false,
    'connect-src must not expose direct cross-origin Worker HTTP/API access',
  );
});
