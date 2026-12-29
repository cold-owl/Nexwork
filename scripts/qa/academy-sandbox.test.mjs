import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

test('Academy sandbox document and generated Worker source are valid JavaScript', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'public/academy-sandbox.html'), 'utf8');
  const scriptMatch = html.match(/<script>([\\s\\S]*?)<\\/script>/i);
  assert.ok(scriptMatch, 'expected one inline sandbox bootstrap script');

  const inlineScript = scriptMatch[1];
  assert.doesNotThrow(() => new vm.Script(inlineScript, { filename: 'academy-sandbox.html' }));

  const workerTemplate = inlineScript.match(/const workerSource = String\\.raw`([\\s\\S]*?)`;\\s*let activeWorker/);
  assert.ok(workerTemplate, 'expected a literal String.raw Worker template');
  const workerSource = vm.runInNewContext(`String.raw` + '`' + workerTemplate[1] + '`');
  assert.doesNotThrow(() => new vm.Script(workerSource, { filename: 'academy-sandbox.worker.js' }));

  assert.match(inlineScript, /self\\.origin === 'null'/);
  assert.match(inlineScript, /worker-src blob:/);
  assert.match(inlineScript, /connect-src 'none'/);
});
