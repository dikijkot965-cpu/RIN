import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.js';

const makeKv = () => {
  const map = new Map();
  return { get: async k => map.get(k) ?? null, put: async (k,v) => map.set(k,v), delete: async k => map.delete(k), map };
};
const originalFetch = globalThis.fetch;
const withFetch = async (handler, fn) => {
  globalThis.fetch = handler;
  try { await fn(); } finally { globalThis.fetch = originalFetch; }
};
test('health reports the active model', async () => {
  const r = await worker.fetch(new Request('https://rin.test/api/health'), {});
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.model, '@cf/google/gemma-4-26b-a4b-it');
});
test('root serves the RIN application', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  assert.match(await r.text(), /Войти через RIM ID/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors/);
});
test('model catalog contains the default model', async () => {
  const r = await worker.fetch(new Request('https://rin.test/api/models'), {});
  const d = await r.json();
  assert.ok(d.models.some(x => x.id === d.default));
});
test('generation requires an authenticated RIM session', async () => {
  const r = await worker.fetch(new Request('https://rin.test/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ storage_mode: 'browser', messages: [{ role: 'user', content: 'Привет' }] })
  }), { AI: { run: async () => ({ response: 'x' }) } });
  assert.equal(r.status, 401);
});
test('authenticated browser generation reserves quota and saves through RIN API', async () => {
  const calls = [];
  await withFetch(async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: calls.length === 1
      ? { messages: [{ role: 'system', content: 'RIN personality' }, { role: 'user', content: 'Привет' }], quota: { used: 1, limit: 30 }, storage_mode: 'browser', source: 'chat' }
      : { saved: false } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-session' },
      body: JSON.stringify({ storage_mode: 'browser', messages: [{ role: 'user', content: 'Привет' }] })
    }), {
      RATE_LIMIT: makeKv(),
      AI: { run: async (model, input) => {
        assert.equal(model, '@cf/google/gemma-4-26b-a4b-it');
        assert.equal(input.chat_template_kwargs.enable_thinking, false);
        assert.equal(input.temperature, 0.78);
        return { response: 'Здравствуйте.' };
      }}
    });
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(d.response, 'Здравствуйте.');
    assert.equal(d.quota.limit, 30);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.action, 'prepare_generation');
    assert.equal(calls[1].body.action, 'complete_generation');
  });
});
test('RIM session cookie is HttpOnly and server stored', async () => {
  await withFetch(async () => new Response(JSON.stringify({ id: 'user-1', email: 'test@example.invalid' }), {
    status: 200, headers: { 'content-type': 'application/json' }
  }), async () => {
    const kv = makeKv();
    const r = await worker.fetch(new Request('https://rin.test/api/auth/session', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ access_token: 'valid.session.token' })
    }), { AUTH_SESSIONS: kv });
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(d.user.id, 'user-1');
    assert.match(r.headers.get('set-cookie'), /HttpOnly/);
    assert.equal(kv.map.size, 1);
  });
});
test('404', async () => {
  const r = await worker.fetch(new Request('https://rin.test/404'), {});
  assert.equal(r.status, 404);
});
