const MODEL_DEFAULT = "@cf/google/gemma-4-26b-a4b-it";
const MODELS = new Set([MODEL_DEFAULT]);
const HTML = __RIN_HTML__;
const SUPABASE_URL = "https://xxvcsaomkyknudoaixbs.supabase.co";
const SUPABASE_KEY = "sb_publishable_8uEQ0o-7uF66sPZi8EVp5g_SDHXXJx0";
const RIN_API = SUPABASE_URL + "/functions/v1/rim-rin";
const RIM_ORIGIN = "https://dikijkot965-cpu.github.io";
const RIM_URL = RIM_ORIGIN + "/Rim/";
const RIM_ID = SUPABASE_URL + "/functions/v1/rim-id";
const RIM_ID_CLIENT_ID = "9f7b1d5e-5c24-4c6b-8f7a-3d2e1a0b9c8d";
const RIM_ID_REDIRECT = "https://rin-ai.dikijkot965.workers.dev/auth/callback";
const json = (data, status = 200, extraHeaders = {}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders }
});
const cookieValue = (request, name) => {
  const raw = request.headers.get("cookie") || "";
  const part = raw.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : "";
};
const SESSION_ENVELOPE_PREFIX = "rinenc:v1:";
const sessionEncoder = new TextEncoder();
const sessionDecoder = new TextDecoder();
const base64UrlEncode = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const base64UrlDecode = value => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
};
async function sessionEncryptionKey(env) {
  const secret = String(env.RIN_SESSION_ENCRYPTION_KEY || "");
  if (secret.length < 32) throw new Error("session_encryption_key_missing_or_weak");
  const material = await crypto.subtle.importKey("raw", sessionEncoder.encode(secret), "HKDF", false, ["deriveKey"]);
  return await crypto.subtle.deriveKey({
    name: "HKDF",
    hash: "SHA-256",
    salt: sessionEncoder.encode("RIN_AUTH_SESSIONS_V1"),
    info: sessionEncoder.encode("AES_256_GCM")
  }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function encodeAuthSession(env, storageKey, value) {
  const key = await sessionEncryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = sessionEncoder.encode("RIN_AUTH_SESSIONS:v1:" + storageKey);
  const ciphertext = await crypto.subtle.encrypt({
    name: "AES-GCM", iv, additionalData
  }, key, sessionEncoder.encode(value));
  return SESSION_ENVELOPE_PREFIX + base64UrlEncode(iv) + "." + base64UrlEncode(new Uint8Array(ciphertext));
}
async function decodeAuthSession(env, storageKey, stored) {
  if (!stored.startsWith("rinenc:")) return stored; // Legacy values remain readable until their original KV TTL expires.
  const match = /^rinenc:v1:([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(stored);
  if (!match) throw new Error("invalid_session_envelope");
  const key = await sessionEncryptionKey(env);
  const iv = base64UrlDecode(match[1]);
  const ciphertext = base64UrlDecode(match[2]);
  const additionalData = sessionEncoder.encode("RIN_AUTH_SESSIONS:v1:" + storageKey);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM", iv, additionalData
  }, key, ciphertext);
  return sessionDecoder.decode(plaintext);
}
async function getAuthSession(env, storageKey) {
  const stored = await env.AUTH_SESSIONS.get(storageKey);
  if (stored === null || stored === undefined) return null;
  return await decodeAuthSession(env, storageKey, stored);
}
async function putAuthSession(env, storageKey, value, options) {
  const encrypted = await encodeAuthSession(env, storageKey, value);
  return await env.AUTH_SESSIONS.put(storageKey, encrypted, options);
}
const bearer = request => (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
async function sessionToken(request, env) {
  const direct = bearer(request);
  if (direct) return direct;
  const id = cookieValue(request, "rin_session");
  if (!id || !env.AUTH_SESSIONS) return null;
  let raw;
  try { raw = await getAuthSession(env, "session:" + id); }
  catch (error) {
    console.error("rin_session_decrypt_failed", error?.name);
    return null;
  }
  if (!raw) return null;
  let record;
  try { record = JSON.parse(raw); } catch { return raw; }
  if (record.supabase_access_token) return record.supabase_access_token;
  if (!record.rim_id_access_token) return null;
  if (Number(record.expires_at || 0) > Date.now() + 60000) return record.rim_id_access_token;
  if (!record.rim_id_refresh_token) return null;
  const refreshed = await fetch(RIM_ID + "/token", {
    method: "POST",
    headers: { "content-type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({ grant_type: "refresh_token", client_id: RIM_ID_CLIENT_ID, refresh_token: record.rim_id_refresh_token })
  });
  if (!refreshed.ok) return null;
  const next = await refreshed.json().catch(() => ({}));
  if (!next.access_token || !next.refresh_token) return null;
  record.rim_id_access_token = next.access_token;
  record.rim_id_refresh_token = next.refresh_token;
  record.expires_at = Date.now() + Number(next.expires_in || 3600) * 1000;
  try {
    await putAuthSession(env, "session:" + id, JSON.stringify(record), { expirationTtl: 2592000 });
  } catch (error) {
    console.error("rin_session_refresh_persist_failed", error?.name);
    return null;
  }
  return record.rim_id_access_token;
}
async function rinApi(token, body) {
  return await fetch(RIN_API, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: SUPABASE_KEY, authorization: "Bearer " + token },
    body: JSON.stringify(body)
  });
}
async function authenticate(request, env) {
  const token = await sessionToken(request, env);
  if (!token) return null;
  return { token };
}
async function infer(request, env, body, token) {
  if (!env.AI) return json({ error: "Workers AI binding is not configured" }, 503);
  if (!Array.isArray(body.messages) && body.storage_mode !== "server") return json({ error: "Invalid messages" }, 400);
  const prepareResponse = await rinApi(token, {
    action: "prepare_generation",
    storage_mode: body.storage_mode,
    source: body.source,
    conversation_id: body.conversation_id,
    message: body.message,
    messages: body.messages
  });
  const prepared = await prepareResponse.json().catch(() => ({}));
  if (!prepareResponse.ok || prepared.ok === false) {
    const status = prepareResponse.status === 429 ? 429 : (prepareResponse.status || 502);
    return json({ error: prepared.error || "generation_preparation_failed", quota: prepared.quota }, status);
  }
  const context = prepared.result || prepared;
  if (!Array.isArray(context.messages) || !context.messages.length) return json({ error: "empty_generation_context" }, 502);
  const model = MODELS.has(body.model) ? body.model : MODEL_DEFAULT;
  const maxTokens = Math.min(Math.max(Number(body.max_tokens) || 900, 64), 1400);
  const result = await env.AI.run(model, {
    messages: context.messages,
    max_tokens: maxTokens,
    temperature: 0.78,
    stream: false,
    chat_template_kwargs: { enable_thinking: false }
  });
  const answer = String(result?.response ?? result?.choices?.[0]?.message?.content ?? "").trim();
  if (!answer) return json({ error: "empty_model_response" }, 502);
  const completeResponse = await rinApi(token, {
    action: "complete_generation",
    storage_mode: context.storage_mode || body.storage_mode,
    source: context.source || body.source,
    conversation_id: body.conversation_id,
    answer,
    model
  });
  const complete = await completeResponse.json().catch(() => ({}));
  if (!completeResponse.ok) return json({ error: "answer_generated_but_persistence_failed", response: answer, model, quota: context.quota }, 502);
  return json({ response: answer, model, quota: context.quota, saved: complete?.result?.saved === true });
}
async function ipKey(request) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request.headers.get("CF-Connecting-IP") || "unknown"));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/" || url.pathname === "/index.html") {
    const embedded = url.searchParams.get("embedded") === "1";
    const page = embedded
      ? HTML
        .replace('id="login"', 'id="login" hidden')
        .replace("Доступ к перепискам RIM по умолчанию выключен.", "Ожидаем защищённую сессию из RIM…")
      : HTML;
    return new Response(page, { headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, max-age=0, must-revalidate",
      "pragma": "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'self' " + RIM_ORIGIN + "; base-uri 'none'"
    }});
  }
  if (url.pathname === "/api/health") return json({ ok: true, app: "RIN", version: "0.3.2", model: MODEL_DEFAULT, provider: "Cloudflare Workers AI" });
  if (url.pathname === "/api/models") return json({ default: MODEL_DEFAULT, models: [...MODELS].map(id => ({ id })) });
  if (url.pathname === "/auth/start" && request.method === "GET") {
    try {
    if (!env.AUTH_SESSIONS) return json({ error: "RIN session storage is not configured" }, 503);
    if (!env.RIN_SESSION_ENCRYPTION_KEY || String(env.RIN_SESSION_ENCRYPTION_KEY).length < 32) return json({ error: "session_encryption_not_configured" }, 503);
    const bytes = crypto.getRandomValues(new Uint8Array(48));
    const verifier = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const state = crypto.randomUUID();
    await putAuthSession(env, "oauth:" + state, JSON.stringify({ verifier }), { expirationTtl: 600 });
    const authUrl = new URL(RIM_URL);
    authUrl.searchParams.set("rin_oauth_start", "1");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("challenge", challenge);
    authUrl.searchParams.set("redirect_uri", RIM_ID_REDIRECT);
    return json({ auth_url: authUrl.toString() });
    } catch (error) {
      console.error("rin_oauth_start_failed", error?.name, error?.message, error?.stack);
      return json({ error: "oauth_start_failed", detail: String(error?.message || error).slice(0, 180) }, 500);
    }
  }
  if (url.pathname === "/auth/callback" && request.method === "GET") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state || !env.AUTH_SESSIONS) return json({ error: "invalid_oauth_callback" }, 400);
    if (!env.RIN_SESSION_ENCRYPTION_KEY || String(env.RIN_SESSION_ENCRYPTION_KEY).length < 32) return json({ error: "session_encryption_not_configured" }, 503);
    const stateRaw = await getAuthSession(env, "oauth:" + state);
    if (!stateRaw) return json({ error: "oauth_state_expired" }, 400);
    const { verifier } = JSON.parse(stateRaw);
    const tokenResponse = await fetch(RIM_ID + "/token", {
      method: "POST",
      headers: { "content-type": "application/json", apikey: SUPABASE_KEY },
      body: JSON.stringify({ grant_type: "authorization_code", client_id: RIM_ID_CLIENT_ID, redirect_uri: RIM_ID_REDIRECT, code, code_verifier: verifier })
    });
    const tokenSet = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenSet.access_token || !tokenSet.refresh_token) {
      return json({ error: "rim_id_token_exchange_failed", detail: tokenSet.error || "invalid_token_response" }, 401);
    }
    const userInfoResponse = await fetch(RIM_ID + "/userinfo", {
      headers: { apikey: SUPABASE_KEY, authorization: "Bearer " + tokenSet.access_token }
    });
    const userInfo = await userInfoResponse.json().catch(() => ({}));
    if (!userInfoResponse.ok || !userInfo.sub || userInfo.sub !== tokenSet.user_id) return json({ error: "rim_id_userinfo_failed" }, 401);
    const id = crypto.randomUUID();
    const record = {
      rim_id_access_token: tokenSet.access_token,
      rim_id_refresh_token: tokenSet.refresh_token,
      user_id: userInfo.sub,
      expires_at: Date.now() + Number(tokenSet.expires_in || 3600) * 1000
    };
    await putAuthSession(env, "session:" + id, JSON.stringify(record), { expirationTtl: 2592000 });
    await env.AUTH_SESSIONS.delete("oauth:" + state);
    const html = `<!doctype html><meta charset="utf-8"><title>RIN — вход выполнен</title><p>RIM ID подтверждён. Возвращаемся в РИН…</p><script>if(window.opener){window.opener.postMessage({type:"RIN_OAUTH_COMPLETE"},${JSON.stringify(url.origin)});window.close()}else{location.replace("/")}</script>`;
    return new Response(html, { headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "set-cookie": "rin_session=" + encodeURIComponent(id) + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"
    }});
  }
  if (url.pathname === "/api/auth/session" && request.method === "POST") {
    return json({
      error: "session_cookie_storage_disabled",
      detail: "Embedded RIM sessions are held in iframe memory and sent as bearer tokens; use RIM ID PKCE for standalone login."
    }, 410);
  }
  if (url.pathname === "/api/auth/me" && request.method === "GET") {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: "login_required" }, 401);
    const response = await rinApi(auth.token, { action: "profile" });
    const data = await response.json().catch(() => ({}));
    return json(data, response.status);
  }
  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    const id = cookieValue(request, "rin_session");
    if (id && env.AUTH_SESSIONS) await env.AUTH_SESSIONS.delete("session:" + id);
    return json({ ok: true }, 200, { "set-cookie": "rin_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
  }
  if (url.pathname === "/api/rin" && request.method === "POST") {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: "login_required" }, 401);
    let body; try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    if (!body || typeof body.action !== "string") return json({ error: "action_required" }, 400);
    const response = await rinApi(auth.token, body);
    const data = await response.json().catch(() => ({}));
    return json(data, response.status);
  }
  if (url.pathname === "/api/analyze-own-messages" && request.method === "POST") {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: "login_required" }, 401);
    let body; try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    if (!body || typeof body.conversation_id !== "string" || !body.conversation_id) return json({ error: "conversation_required" }, 400);
    try {
      if (env.RATE_LIMIT) {
        const key = "rin-own-analysis:" + new Date().toISOString().slice(0, 10) + ":" + await ipKey(request);
        const count = Number(await env.RATE_LIMIT.get(key) || 0);
        if (count >= 40) return json({ error: "analysis_rate_limit_reached" }, 429);
        await env.RATE_LIMIT.put(key, String(count + 1), { expirationTtl: 86400 });
      }
      return await infer(request, env, {
        storage_mode: "server", source: "own_analysis",
        conversation_id: body.conversation_id, max_tokens: 1200
      }, auth.token);
    } catch (error) {
      return json({ error: "own_message_analysis_failed", detail: String(error?.message || error).slice(0, 300) }, 502);
    }
  }
  if (url.pathname === "/api/analyze-shared-messages" && request.method === "POST") {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: "login_required" }, 401);
    let body; try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    if (!body || typeof body.conversation_id !== "string" || !body.conversation_id ||
        typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 4000) {
      return json({ error: "conversation_and_analysis_prompt_required" }, 400);
    }
    try {
      if (env.RATE_LIMIT) {
        const key = "rin-shared-analysis:" + new Date().toISOString().slice(0, 10) + ":" + await ipKey(request);
        const count = Number(await env.RATE_LIMIT.get(key) || 0);
        if (count >= 40) return json({ error: "analysis_rate_limit_reached" }, 429);
        await env.RATE_LIMIT.put(key, String(count + 1), { expirationTtl: 86400 });
      }
      return await infer(request, env, {
        storage_mode: "server", source: "shared_analysis",
        conversation_id: body.conversation_id, message: body.prompt.trim(), max_tokens: 1200
      }, auth.token);
    } catch (error) {
      return json({ error: "shared_message_analysis_failed", detail: String(error?.message || error).slice(0, 300) }, 502);
    }
  }
  if (url.pathname === "/api/chat" && request.method === "POST") {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: "login_required" }, 401);
    let body; try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    if (!body || typeof body !== "object") return json({ error: "invalid_request" }, 400);
    if (body.storage_mode === "browser" && (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 32)) return json({ error: "invalid_messages" }, 400);
    if (body.storage_mode === "server" && (!body.conversation_id || typeof body.message !== "string")) return json({ error: "server_message_required" }, 400);
    try {
      if (env.RATE_LIMIT) {
        const key = "rin-ip:" + new Date().toISOString().slice(0, 10) + ":" + await ipKey(request);
        const count = Number(await env.RATE_LIMIT.get(key) || 0);
        if (count >= 120) return json({ error: "ip_daily_limit_reached" }, 429);
        await env.RATE_LIMIT.put(key, String(count + 1), { expirationTtl: 86400 });
      }
      return await infer(request, env, body, auth.token);
    } catch (error) {
      return json({ error: "model_inference_failed", detail: String(error?.message || error).slice(0, 300) }, 502);
    }
  }
  if (url.pathname === "/v1/models") return json({ object: "list", data: [...MODELS].map(id => ({ id, object: "model", owned_by: "cloudflare" })) });
  if (url.pathname === "/v1/chat/completions" && request.method === "POST") {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: "login_required" }, 401);
    let body; try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 32) return json({ error: "invalid_messages" }, 400);
    const messages = body.messages.filter(m => m && ["user","assistant"].includes(m.role) && typeof m.content === "string").map(m => ({ role: m.role, content: m.content }));
    if (!messages.length) return json({ error: "invalid_messages" }, 400);
    const response = await infer(request, env, { storage_mode: "browser", messages, model: body.model, max_tokens: body.max_tokens }, auth.token);
    const data = await response.json();
    if (!response.ok) return json(data, response.status);
    return json({ id: crypto.randomUUID(), object: "chat.completion", model: data.model, choices: [{ index: 0, message: { role: "assistant", content: data.response }, finish_reason: "stop" }] });
  }
  return json({ error: "Not found" }, 404);
}};
