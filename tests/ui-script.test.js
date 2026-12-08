import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('RIN browser application inline script parses before deployment', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start, 'application script must exist');
  const script = html.slice(start + '<script>'.length, end);
  let syntaxError = null;
  try { new vm.Script(script, { filename: 'rin-inline-app.js' }); }
  catch (error) { syntaxError = error; }
  assert.equal(syntaxError, null, syntaxError?.stack || 'inline application script has invalid syntax');
});
