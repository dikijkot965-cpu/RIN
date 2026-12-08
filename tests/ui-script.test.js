import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('RIN browser application inline script parses before deployment', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)];
  assert.equal(scripts.length, 1, 'expected exactly one application script');
  assert.doesNotThrow(() => new vm.Script(scripts[0][1], { filename: 'rin-inline-app.js' }));
});
