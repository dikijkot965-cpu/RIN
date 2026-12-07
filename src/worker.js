const MODEL_DEFAULT = "@cf/google/gemma-4-26b-a4b-it";
const MODELS = new Set([MODEL_DEFAULT, "@cf/zai-org/glm-4.7-flash", "@cf/openai/gpt-oss-20b"]);
const HTML = __RIN_HTML__;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
async function ipKey(request) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request.headers.get("CF-Connecting-IP") || "unknown"));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/" || url.pathname === "/index.html") return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'" } });
  if (url.pathname === "/api/health") return json({ ok: true, app: "RIN", version: "0.1.0", model: MODEL_DEFAULT, provider: "Cloudflare Workers AI" });
  if (url.pathname === "/api/models") return json({ default: MODEL_DEFAULT, models: [...MODELS].map((id) => ({ id })) });
  if ((url.pathname === "/api/chat" || url.pathname === "/v1/chat/completions") && request.method === "POST") {
    if (!env.AI) return json({ error: "Workers AI binding is not configured" }, 503);
    try {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Request body must be valid JSON" }, 400); }
      if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 40) return json({ error: "Invalid messages" }, 400);
      let total = 0, invalid = false;
      const messages = body.messages.map((m) => {
        if (!m || !["system", "user", "assistant"].includes(m.role) || typeof m.content !== "string" || !m.content.trim() || m.content.length > 12000) { invalid = true; return null; }
        total += m.content.length; return { role: m.role, content: m.content };
      });
      if (invalid || total > 24000) return json({ error: "Invalid or oversized conversation" }, 400);
      if (env.RATE_LIMIT) {
        const key = "rin:" + new Date().toISOString().slice(0, 10) + ":" + await ipKey(request);
        const count = Number(await env.RATE_LIMIT.get(key) || 0);
        if (count >= 30) return json({ error: "Daily per-IP request limit reached" }, 429);
        await env.RATE_LIMIT.put(key, String(count + 1), { expirationTtl: 86400 });
      }
      const model = MODELS.has(body.model) ? body.model : MODEL_DEFAULT;
      const stream = body.stream !== false;
      const result = await env.AI.run(model, { messages, max_tokens: Math.min(Math.max(Number(body.max_tokens) || 768, 64), 1200), temperature: 0.65, stream, chat_template_kwargs: { enable_thinking: false } });
      if (stream && result instanceof ReadableStream) return new Response(result, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
      const answer = result?.response ?? result?.choices?.[0]?.message?.content ?? "";
      if (url.pathname === "/v1/chat/completions") return json({ id: crypto.randomUUID(), object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }] });
      return json({ response: answer, model });
    } catch (error) { return json({ error: "Model inference failed", detail: String(error.message || error).slice(0, 400) }, 502); }
  }
  if (url.pathname === "/v1/models") return json({ object: "list", data: [...MODELS].map((id) => ({ id, object: "model", owned_by: "cloudflare" })) });
  return json({ error: "Not found" }, 404);
} };
