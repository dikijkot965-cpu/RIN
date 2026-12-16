import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.js';

const makeKv = () => {
  const map = new Map();
  return { get: async k => map.get(k) ?? null, put: async (k,v) => map.set(k,v), delete: async k => map.delete(k), map };
};
const TEST_SESSION_KEY = 'rin-test-session-encryption-key-0123456789-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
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
  assert.ok(html.includes('async function acceptToken(token){state.token=token;await bootstrap();}'));
  assert.equal(html.includes("post('/api/auth/session'"), false);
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
  const r = await worker.fetch(new Request('https://rin.test/auth/start'), { AUTH_SESSIONS: kv, RIN_SESSION_ENCRYPTION_KEY: TEST_SESSION_KEY });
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
  const stored = kv.map.get('oauth:' + state);
  assert.match(stored, /^rinenc:v1:/);
  assert.equal(stored.includes(state), false);
  assert.equal(stored.includes('verifier'), false);
});
test('RIM ID OAuth callback exchanges the one-time code and sets an HttpOnly session cookie', async () => {
  const kv = makeKv();
  const start = await worker.fetch(new Request('https://rin.test/auth/start'), {
    AUTH_SESSIONS: kv, RIN_SESSION_ENCRYPTION_KEY: TEST_SESSION_KEY
  });
  const startData = await start.json();
  assert.equal(start.status, 200);
  const state = new URL(startData.auth_url).searchParams.get('state');
  const encryptedState = kv.map.get('oauth:' + state);
  assert.match(encryptedState, /^rinenc:v1:/);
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
    const r = await worker.fetch(new Request('https://rin.test/auth/callback?code=one-time-code&state=' + state), {
      AUTH_SESSIONS: kv, RIN_SESSION_ENCRYPTION_KEY: TEST_SESSION_KEY
    });
    const body = await r.text();
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /HttpOnly/);
    assert.match(body, /RIN_OAUTH_COMPLETE/);
    assert.equal(requests[0].body.grant_type, 'authorization_code');
    assert.match(requests[0].body.code_verifier, /^[0-9a-f]{96}$/);
    assert.equal(requests[1].headers.authorization, 'Bearer rim-access');
    assert.equal(await kv.get('oauth:' + state), null);
    const cookie = r.headers.get('set-cookie').match(/rin_session=([^;]+)/)[1];
    const sessionKey = 'session:' + decodeURIComponent(cookie);
    const storedSession = await kv.get(sessionKey);
    assert.match(storedSession, /^rinenc:v1:/);
    assert.equal(storedSession.includes('rim-access'), false);
    assert.equal(storedSession.includes('rim-refresh'), false);
    let forwardedAuthorization = null;
    await withFetch(async (url, init) => {
      forwardedAuthorization = init.headers.authorization;
      return new Response(JSON.stringify({ ok: true, result: { user: { id: 'user-42' } } }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }, async () => {
      const profile = await worker.fetch(new Request('https://rin.test/api/rin', {
        method: 'POST',
        headers: { cookie: 'rin_session=' + decodeURIComponent(cookie), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'profile' })
      }), { AUTH_SESSIONS: kv, RIN_SESSION_ENCRYPTION_KEY: TEST_SESSION_KEY });
      assert.equal(profile.status, 200);
    });
    assert.equal(forwardedAuthorization, 'Bearer rim-access');
  });
});


test('RIM ID OAuth refuses to create plaintext sessions when the encryption secret is missing', async () => {
  const kv = makeKv();
  const r = await worker.fetch(new Request('https://rin.test/auth/start'), { AUTH_SESSIONS: kv });
  const d = await r.json();
  assert.equal(r.status, 503);
  assert.equal(d.error, 'session_encryption_not_configured');
  assert.equal(kv.map.size, 0);
});

test('tampered encrypted KV sessions fail closed without calling the RIN API', async () => {
  const kv = makeKv();
  await kv.put('session:tampered', 'rinenc:v1:AAAA.AAAA');
  let networkCalls = 0;
  await withFetch(async () => {
    networkCalls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/rin', {
      method: 'POST',
      headers: { cookie: 'rin_session=tampered', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'profile' })
    }), { AUTH_SESSIONS: kv, RIN_SESSION_ENCRYPTION_KEY: TEST_SESSION_KEY });
    assert.equal(r.status, 401);
    assert.equal(networkCalls, 0);
  });
});

test('legacy plaintext RIM ID sessions remain readable and are encrypted on refresh', async () => {
  const kv = makeKv();
  await kv.put('session:legacy', JSON.stringify({
    rim_id_access_token: 'old-access',
    rim_id_refresh_token: 'old-refresh',
    user_id: 'user-legacy',
    expires_at: Date.now() - 1000
  }), { expirationTtl: 2592000 });
  const calls = [];
  await withFetch(async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body || '{}') });
    if (String(url).endsWith('/token')) return new Response(JSON.stringify({
      access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ ok: true, result: { user: { id: 'user-legacy' } } }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/rin', {
      method: 'POST',
      headers: { cookie: 'rin_session=legacy', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'profile' })
    }), { AUTH_SESSIONS: kv, RIN_SESSION_ENCRYPTION_KEY: TEST_SESSION_KEY });
    assert.equal(r.status, 200);
  });
  const migrated = await kv.get('session:legacy');
  assert.match(migrated, /^rinenc:v1:/);
  assert.equal(migrated.includes('new-refresh'), false);
  assert.equal(calls[0].body.grant_type, 'refresh_token');
  assert.equal(calls[1].headers.authorization, 'Bearer new-access');
});

test('RIN UI exposes immutable imperial identity controls, timestamps, forwarding and response feedback', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /Манера РИН/);
  assert.match(html, /Резкость/);
  assert.match(html, /Теплота/);
  assert.match(html, /Ирония/);
  assert.match(html, /formatStamp/);
  assert.match(html, /assistant-time/);
  assert.match(html, /user-time/);
  assert.match(html, /RIN_FORWARD_REQUEST/);
  assert.match(html, /feedback_submit/);
  assert.match(html, /admin_list_feedback/);
  assert.match(html, /Оценка сохранена только в этом браузере/);
  assert.match(html, /storage_mode:'server'/);
  assert.doesNotMatch(html, /response_excerpt:String\(content/);
  assert.match(html, /Основа личности неизменна/);
});
test('one-user chat analysis sends only the authenticated own-analysis request to RIM', async () => {
  const calls = [];
  await withFetch(async (url, init) => {
    const body = JSON.parse(init.body || '{}');
    calls.push({ url: String(url), body });
    if (body.action === 'prepare_generation') {
      assert.equal(body.source, 'own_analysis');
      assert.equal(body.storage_mode, 'server');
      assert.equal(body.conversation_id, 'conversation-123');
      assert.equal(body.message, undefined);
      assert.equal(body.messages, undefined);
      return new Response(JSON.stringify({ ok: true, result: {
        messages: [{ role: 'system', content: 'RIN identity' }, { role: 'user', content: 'Analyze only my messages' }],
        quota: { used: 1, limit: 10 }, storage_mode: 'server', source: 'own_analysis'
      }}), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    assert.equal(body.action, 'complete_generation');
    assert.equal(body.source, 'own_analysis');
    return new Response(JSON.stringify({ ok: true, result: { saved: false } }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/analyze-own-messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer rim-user-token' },
      body: JSON.stringify({ conversation_id: 'conversation-123' })
    }), { AI: { run: async (_model, input) => {
      assert.equal(input.messages.length, 2);
      return { response: 'Анализ только ваших сообщений.' };
    }}});
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(d.response, 'Анализ только ваших сообщений.');
    assert.equal(calls.length, 2);
  });
});

test('404', async () => {
  const r = await worker.fetch(new Request('https://rin.test/404'), {});
  assert.equal(r.status, 404);
});


test('embedded root response hides RIM ID login server-side and disables stale HTML caching', async () => {
  const embedded = await worker.fetch(new Request('https://rin.test/?embedded=1'), {});
  const embeddedHtml = await embedded.text();
  assert.equal(embedded.status, 200);
  assert.match(embeddedHtml, /id="login" hidden/);
  assert.match(embeddedHtml, /Ожидаем защищённую сессию из RIM/);
  assert.match(embedded.headers.get('cache-control') || '', /no-store/);

  const standalone = await worker.fetch(new Request('https://rin.test/'), {});
  const standaloneHtml = await standalone.text();
  assert.equal(standalone.status, 200);
  assert.match(standaloneHtml, /id="login" style=/);
  assert.doesNotMatch(standaloneHtml, /id="login" hidden/);
});


test('mobile history drawer closes from backdrop and swipe, and chat scroll has a two-way jump control', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /id="historyBackdrop"/);
  assert.match(html, /function closeHistory\(\)/);
  assert.match(html, /historyPanel\?\.addEventListener\('touchend'/);
  assert.match(html, /id="jumpButton"/);
  assert.match(html, /function updateJumpButton\(\)/);
  assert.match(html, /Перейти к последнему сообщению/);
});
test('RIN hides the generic disclaimer and provides versioned editing for both user and assistant messages', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.doesNotMatch(html, /РИН может ошибаться/);
  assert.match(html, /async function editMessage\(/);
  assert.match(html, /async function showMessageVersions\(/);
  assert.match(html, /async function restoreMessageVersion\(/);
  assert.match(html, /message_versions/);
  assert.match(html, /restore_message_version/);
  assert.match(html, /id="messageVersionList"/);
});
test('each history item exposes an explicit delete action', async () => {
  const r = await worker.fetch(new Request('https://rin.test/'), {});
  const html = await r.text();
  assert.match(html, /className='history-delete'/);
  assert.match(html, /async function deleteChat\(/);
});


test('shared-chat analysis is invoked only through an explicit authenticated request', async () => {
  const calls = [];
  await withFetch(async (url, init) => {
    const body = JSON.parse(init.body || '{}');
    calls.push({ url: String(url), body });
    if (body.action === 'prepare_generation') {
      assert.equal(body.source, 'shared_analysis');
      assert.equal(body.storage_mode, 'server');
      assert.equal(body.conversation_id, 'shared-chat-1');
      assert.equal(body.message, 'Summarize unresolved decisions');
      return new Response(JSON.stringify({ ok: true, result: {
        messages: [{ role: 'system', content: 'RIN identity' }, { role: 'user', content: 'Consented transcript' }],
        quota: { used: 2, limit: 10 }, storage_mode: 'server', source: 'shared_analysis'
      }}), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    assert.equal(body.action, 'complete_generation');
    assert.equal(body.source, 'shared_analysis');
    return new Response(JSON.stringify({ ok: true, result: { saved: false } }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  }, async () => {
    const r = await worker.fetch(new Request('https://rin.test/api/analyze-shared-messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer rim-user-token' },
      body: JSON.stringify({ conversation_id: 'shared-chat-1', prompt: 'Summarize unresolved decisions' })
    }), { AI: { run: async (_model, input) => {
      assert.equal(input.messages.length, 2);
      return { response: 'Сводка нерешённых решений.' };
    }}});
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(d.response, 'Сводка нерешённых решений.');
    assert.equal(calls.length, 2);
  });
});
