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

test('embedded auth keeps the Supabase bearer in iframe memory instead of posting it for KV persistence', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.match(html, /async function acceptToken\\(token\\)\\{state\\.token=token;await bootstrap\\(\\);\\}/);
  assert.doesNotMatch(html, /post\\(['"]\\/api\\/auth\\/session/);
});
test('RIN UI exposes a local Markdown conversation export without changing generation APIs', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /id="exportChat"/);
  assert.match(html, /function exportChat\(\)/);
  assert.match(html, /text\/markdown;charset=utf-8/);
  assert.match(html, /link\.download=safe\+'\.md'/);
  assert.match(html, /\.top-title\{flex:1 1 100%;font-size:12px\}/);
});

test('RIN assistant messages expose a safe per-message copy action', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /function copyMessage\(content,button\)/);
  assert.match(html, /navigator\.clipboard\.writeText\(content\)/);
  assert.match(html, /className='msg-actions'/);
  assert.match(html, /copy\.textContent='Копировать'/);
  assert.match(html, /copy\.onclick=\(\)=>copyMessage/);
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
test('legacy Supabase session endpoint is disabled and never stores bearer tokens', async () => {
  const kv = makeKv();
  let networkCalls = 0;
  await withFetch(async () => {
    networkCalls += 1;
    return new Response(JSON.stringify({ id: 'user-1' }), { status: 200 });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/auth/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ access_token: 'valid.session.token' })
    }), { AUTH_SESSIONS: kv });
    const d = await r.json();
    assert.equal(r.status, 410);
    assert.equal(d.error, 'session_cookie_storage_disabled');
    assert.equal(kv.map.size, 0);
    assert.equal(networkCalls, 0);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('set-cookie'), null);
  });
});

test('embedded bearer authentication works without a session KV binding', async () => {
  const calls = [];
  await withFetch(async (url, init) => {
    calls.push({ url: String(url), authorization: init.headers.authorization });
    return new Response(JSON.stringify({ ok: true, result: { user: { id: 'user-1' } } }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/rin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer in-memory-rim-token' },
      body: JSON.stringify({ action: 'profile' })
    }), {});
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].authorization, 'Bearer in-memory-rim-token');
  });
});

test('RIM ID OAuth start creates a short-lived PKCE verifier and S256 challenge', async () => {
  const kv = makeKv();
  const r = await worker.fetch(new Request('https://rin.test/auth/start'), { AUTH_SESSIONS: kv });
  const d = await r.json();
  assert.equal(r.status, 200);
  const auth = new URL(d.auth_url);
  assert.equal(auth.origin, 'https://dikijkot965-cpu.github.io');
  assert.equal(auth.pathname, '/Rim/');
  assert.equal(auth.searchParams.get('rin_oauth_start'), '1');
  assert.match(auth.searchParams.get('state'), /^[0-9a-f-]{36}$/i);
  assert.match(auth.searchParams.get('challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(auth.searchParams.get('redirect_uri'), 'https://rin-ai.dikijkot965.workers.dev/auth/callback');
  const state = auth.searchParams.get('state');
  const record = JSON.parse(kv.map.get('oauth:' + state));
  assert.match(record.verifier, /^[0-9a-f]{96}$/);
});
test('RIM ID OAuth callback exchanges the one-time code and sets an HttpOnly session cookie', async () => {
  const kv = makeKv();
  await kv.put('oauth:test-state', JSON.stringify({ verifier: 'a'.repeat(96) }), { expirationTtl: 600 });
  const requests = [];
  await withFetch(async (url, init) => {
    requests.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body || '{}') });
    if (String(url).endsWith('/token')) return new Response(JSON.stringify({
      access_token: 'rim-access', refresh_token: 'rim-refresh', expires_in: 3600, user_id: 'user-42'
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).endsWith('/userinfo')) return new Response(JSON.stringify({ sub: 'user-42' }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
    throw new Error('unexpected OAuth URL');
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/auth/callback?code=one-time-code&state=test-state'), { AUTH_SESSIONS: kv });
    const body = await r.text();
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /HttpOnly/);
    assert.match(body, /RIN_OAUTH_COMPLETE/);
    assert.equal(requests[0].body.grant_type, 'authorization_code');
    assert.equal(requests[0].body.code_verifier, 'a'.repeat(96));
    assert.equal(requests[1].headers.authorization, 'Bearer rim-access');
    assert.equal(await kv.get('oauth:test-state'), null);
    const cookie = r.headers.get('set-cookie').match(/rin_session=([^;]+)/)[1];
    const session = JSON.parse(await kv.get('session:' + decodeURIComponent(cookie)));
    assert.equal(session.rim_id_access_token, 'rim-access');
    assert.equal(session.rim_id_refresh_token, 'rim-refresh');
    assert.equal(session.user_id, 'user-42');
  });
});

test('404', async () => {
  const r = await worker.fetch(new Request('https://rin.test/404'), {});
  assert.equal(r.status, 404);
});
