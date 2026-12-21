// Site-paid model router for the open agentic assistant at /assistant/ (Dec 20, 2026; Open Agentic Web Challenge).
// The browser runtime (agentic-web spec §4 "Default inference", publisher_funded) calls
// POST /api/llm/v1/chat/completions in the OpenAI format with stream: true and no key.
// We answer with Cloudflare Workers AI (env.AI, the same binding the picture reader uses) and
// send the reply back as OpenAI-style server-sent events. No key ever reaches the browser.
//
// Limits, because the URL is public: only our assistant's own system prompt, only our one model,
// a request size cap, max_tokens set here, and a per-visitor hourly cap. When a limit is hit, the
// reply is text/plain, which the runtime shows to the visitor as written.
// Nothing from the conversation is logged or stored: the IP is only hashed into a short-lived counter key.
import { chat, note } from "../../../../_lib/trace.js";

export const PUBLIC_MODEL = "signalcheckerhq-assistant";
// First model that answers wins. All support function calling on Workers AI.
// Dec 21: Llama 3.3 70B (fp8-fast) first: same right tool calls and grounded answers in our tests, 1.5–4 s per call
// instead of 10–30 s for Llama 4 Scout; Scout stays as the fallback.
export const MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct", "@cf/qwen/qwen3-30b-a3b-fp8"];
// Models tried in order. ?m=<n> starts at another one of these (for comparing them; still only this list).
export function modelOrder(url) {
  const n = parseInt(new URL(url).searchParams.get("m") || "0", 10);
  const i = Number.isInteger(n) && n > 0 && n < MODELS.length ? n : 0;
  return [MODELS[i], ...MODELS.filter((_, k) => k !== i)].slice(0, 2);
}

// Some models write a tool call as text, e.g. [leverage_desk(request="SOL")] or {"name": "x", "parameters": {...}}.
// When the text is only that and the name is one of the offered tools, turn it into a real tool call.
export function rescueToolCall(res, tools) {
  if (!res || res.toolCalls.length || !res.content || !Array.isArray(tools)) return res;
  const names = new Set(tools.map(t => t && t.function && t.function.name).filter(Boolean));
  // A disclaimer line after the call text does not make it an answer.
  const t = res.content.trim().replace(/\s*\n?\s*Past prices[^\n]*$/i, "").trim();
  const id = "call_rescued_" + Date.now().toString(36);
  const parseArgs = s => {
    const args = {};
    const re = /([A-Za-z_]\w*)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,]+)/g;
    let a; while ((a = re.exec(s))) { let v = a[2].trim(); if (/^["']/.test(v)) v = v.slice(1, -1); else if (v !== "" && !isNaN(Number(v))) v = Number(v); args[a[1]] = v; }
    return args;
  };
  // A list of calls: [a(x="1"), b(y=2)]. Only when the text is nothing but known calls (at most 4).
  const CALL = /([A-Za-z_][\w-]*)\s*\(((?:[^()"']|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*)\)/g;
  const inner = t.replace(/^\[\s*|\s*\]$/g, "");
  const found = [...inner.matchAll(CALL)];
  if (found.length > 1 && inner.replace(CALL, "").replace(/[\s,]/g, "") === "") {
    if (found.length > 4 || !found.every(x => names.has(x[1]))) return res;   // anything we don't offer: leave the text
    return { content: "", toolCalls: found.map((x, k) => ({ id: id + "_" + k, name: x[1], arguments: JSON.stringify(parseArgs(x[2])) })) };
  }
  let m = t.match(/^\[?\s*([A-Za-z_][\w-]*)\s*\(([\s\S]*)\)\s*\]?$/);
  if (!(m && names.has(m[1]))) {
    // A sentence or two, then the call in brackets: [leverage_desk(request="...")]. Use it only when there is exactly one.
    const all = [...t.matchAll(/\[\s*([A-Za-z_][\w-]*)\s*\(([^()\]]*)\)\s*\]/g)].filter(x => names.has(x[1]));
    m = all.length === 1 ? all[0] : null;
  }
  if (m && names.has(m[1])) {
    return { content: "", toolCalls: [{ id, name: m[1], arguments: JSON.stringify(parseArgs(m[2])) }] };
  }
  const j = t.replace(/^```(?:json)?\s*|\s*```$/g, "");
  if (j.startsWith("{") || j.startsWith("[")) {
    try {
      const parsed = JSON.parse(j);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const calls = [];
      for (const [k, o] of list.entries()) {
        const f = o && typeof o === "object" ? (o.function && typeof o.function === "object" ? o.function : o) : null;
        const n = f && f.name;
        let a = f && (f.parameters ?? f.arguments ?? o.parameters ?? o.arguments);
        if (!names.has(n)) return res;            // anything we don't offer: leave the text as it is
        calls.push({ id: id + "_" + k, name: n, arguments: typeof a === "string" ? a : JSON.stringify(a || {}) });
      }
      if (calls.length && calls.length <= 4) return { content: "", toolCalls: calls };
    } catch {}
  }
  return res;
}
// Some models send numbers as text ("45000") where the tool wants a number. Use the tool's own schema to fix that.
export function fixArgTypes(res, tools) {
  if (!res || !res.toolCalls.length || !Array.isArray(tools)) return res;
  const schema = {};
  for (const t of tools) if (t && t.function && t.function.name) schema[t.function.name] = (t.function.parameters && t.function.parameters.properties) || {};
  const toolCalls = res.toolCalls.map(c => {
    let a; try { a = JSON.parse(c.arguments || "{}"); } catch { return c; }
    if (!a || typeof a !== "object" || Array.isArray(a)) return c;
    const props = schema[c.name] || {};
    for (const [k, v] of Object.entries(a)) {
      const ty = props[k] && props[k].type;
      if ((ty === "number" || ty === "integer") && typeof v === "string" && v.trim() !== "" && !isNaN(Number(v.replace(/,/g, "")))) a[k] = Number(v.replace(/,/g, ""));
      else if (ty === "boolean" && (v === "true" || v === "false")) a[k] = v === "true";
    }
    return { ...c, arguments: JSON.stringify(a) };
  });
  return { ...res, toolCalls };
}
// True when every tool call in this reply was already made, with the same arguments, earlier in the chat
// (some models call the same tool again and again after getting a good result).
export function repeatsEarlierCall(res, messages) {
  if (!res || !res.toolCalls.length || !Array.isArray(messages)) return false;
  const key = (n, a) => { let o; try { o = JSON.parse(a || "{}"); } catch { o = a; } return n + "|" + JSON.stringify(o); };
  const seen = new Set();
  for (const m of messages) if (m && m.role === "assistant" && Array.isArray(m.tool_calls))
    for (const c of m.tool_calls) if (c && c.function) seen.add(key(c.function.name, typeof c.function.arguments === "string" ? c.function.arguments : JSON.stringify(c.function.arguments || {})));
  return res.toolCalls.every(c => seen.has(key(c.name, c.arguments)));
}
export const LIMITS = { bodyBytes: 60000, messages: 60, maxTokens: 800, perHour: 60, perDaySite: 3000, tools: 12 };
const SITE = "https://signalcheckerhq.org";
const MARK = "You are the assistant on the SignalCheckerHQ website";
// The tool names our two agents send (network tools + the runtime's render tool).
export const TOOLS = new Set(["website_check_signal_call", "website_site_links", "leverage_desk", "website_liquidation_price",
  "website_position_size", "website_leverage_survival", "website_leverage_ceiling", "website_crash_check", "render_cruse"]);

const CORS = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
const text = (msg, status) => new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...CORS } });

export const MSG = {
  busy: "The free assistant on this site is busy right now. Please try again in a minute, or add your own AI key in ⚙ AI model settings.",
  limit: "You reached this hour's free limit for the assistant. Try again later, or add your own AI key in ⚙ AI model settings.",
  refused: "This address only serves the SignalCheckerHQ assistant at https://signalcheckerhq.org/assistant/.",
};

// Is this a call from our own assistant? The runtime always sends the front or specialist agent's
// instructions as the first system message; both start with MARK.
export function isOurs(body) {
  if (!body || typeof body !== "object" || !Array.isArray(body.messages) || !body.messages.length) return false;
  if (body.model !== PUBLIC_MODEL) return false;
  const sys = body.messages[0];
  if (!sys || sys.role !== "system") return false;
  const t = typeof sys.content === "string" ? sys.content : Array.isArray(sys.content) ? sys.content.map(p => p && p.text || "").join("") : "";
  if (!t.trimStart().startsWith(MARK)) return false;
  // Only our agents' tools may be offered to the model.
  if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length > LIMITS.tools ||
      !body.tools.every(x => x && x.function && TOOLS.has(x.function.name)))) return false;
  return true;
}

// OpenAI messages -> the shape Workers AI function-calling models take: plain string content,
// assistant tool calls kept, tool results as role "tool" with the call id and name.
// Our instructions (the first system message) always stay, even in long chats; any other system message is dropped.
export function toWorkers(messages) {
  const names = {};
  const first = messages[0] && messages[0].role === "system" ? [messages[0]] : [];
  const rest = messages.slice(first.length).filter(m => m && m.role !== "system").slice(-(LIMITS.messages - first.length));
  return first.concat(rest).map(m => {
    const content = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map(p => p && p.text || "").join("") : m.content == null ? "" : JSON.stringify(m.content);
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      for (const c of m.tool_calls) if (c && c.id) names[c.id] = c.function && c.function.name;
      return { role: "assistant", content, tool_calls: m.tool_calls.map(c => ({ id: c.id, type: "function", function: { name: c.function && c.function.name, arguments: typeof (c.function && c.function.arguments) === "string" ? c.function.arguments : JSON.stringify(c.function && c.function.arguments || {}) } })) };
    }
    if (m.role === "tool") return { role: "tool", tool_call_id: m.tool_call_id, name: m.name || names[m.tool_call_id] || "tool", content };
    return { role: m.role === "system" || m.role === "assistant" ? m.role : "user", content };
  });
}

// Workers AI answer (either {response, tool_calls:[{name, arguments}]} or an OpenAI-style
// {choices:[{message}]}) -> {content, toolCalls:[{id, name, arguments(string)}]}.
export function fromWorkers(out) {
  if (typeof out === "string") return { content: out, toolCalls: [] };
  const msg = out && out.choices && out.choices[0] && out.choices[0].message;
  const content = msg ? (msg.content || "") : (out && (out.response ?? out.result?.response)) || "";
  const raw = (msg ? msg.tool_calls : out && (out.tool_calls || out.result?.tool_calls)) || [];
  const toolCalls = raw.map((c, i) => {
    const fn = c.function || c;
    const args = fn.arguments;
    return { id: c.id || `call_${Date.now().toString(36)}_${i}`, name: fn.name, arguments: typeof args === "string" ? args : JSON.stringify(args || {}) };
  }).filter(c => c.name);
  return { content: typeof content === "string" ? content : JSON.stringify(content), toolCalls };
}

// One reply as OpenAI chat.completion.chunk events, then [DONE].
export function toSse(res, model = PUBLIC_MODEL) {
  const id = "chatcmpl-" + Math.random().toString(36).slice(2, 12), created = Math.floor(Date.now() / 1000);
  const ev = (delta, finish) => "data: " + JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
  let s = ev({ role: "assistant" }, null);
  if (res.content) s += ev({ content: res.content }, null);
  res.toolCalls.forEach((c, i) => { s += ev({ tool_calls: [{ index: i, id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } }] }, null); });
  s += ev({}, res.toolCalls.length ? "tool_calls" : "stop");
  return s + "data: [DONE]\n\n";
}

// Per-visitor hourly counter in the Cache API (per data center; no storage of the IP itself).
// Also a whole-site daily counter (per data center too), so a flood from many addresses stops each day.
async function bump(name, limit, maxAge) {
  const key = new Request(`${SITE}/__llm_count/${name}`);
  const hit = await caches.default.match(key);
  const n = hit ? parseInt(await hit.text(), 10) || 0 : 0;
  if (n >= limit) return true;
  await caches.default.put(key, new Response(String(n + 1), { headers: { "Cache-Control": "max-age=" + maxAge } }));
  return false;
}
async function overLimit(request, limit = LIMITS.perHour) {
  try {
    if (typeof caches === "undefined" || !caches.default) return false;
    const ip = request.headers.get("cf-connecting-ip") || "0";
    const now = new Date().toISOString();
    const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip + "|" + now.slice(0, 13))))).slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
    if (await bump("day-" + now.slice(0, 10), LIMITS.perDaySite, 86400)) return true;
    return await bump(h, limit, 3600);
  } catch { return false; }
}

export async function handle({ request, env }) {
  const len = parseInt(request.headers.get("content-length") || "0", 10);
  if (len > LIMITS.bodyBytes) return text(MSG.refused, 413);
  let raw;
  try { raw = await request.text(); } catch { return text(MSG.refused, 400); }
  if (raw.length > LIMITS.bodyBytes) return text(MSG.refused, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return text(MSG.refused, 400); }
  if (!isOurs(body)) return text(MSG.refused, 403);
  if (!env || !env.AI) return text(MSG.busy, 503);
  if (await overLimit(request)) return text(MSG.limit, 429);
  const messages = toWorkers(body.messages);
  const tools = Array.isArray(body.tools) ? body.tools.slice(0, LIMITS.tools) : undefined;
  let res = null, tries = 0;
  for (const model of modelOrder(request.url)) {
    tries++;
    try {
      const out = await chat(model, { "gen_ai.request.max_tokens": LIMITS.maxTokens, "gen_ai.request.temperature": 0.2, "assistant.try": tries },
        () => env.AI.run(model, { messages, ...(tools && tools.length ? { tools } : {}), max_tokens: LIMITS.maxTokens, temperature: 0.2 }));
      res = fixArgTypes(rescueToolCall(fromWorkers(out), tools), tools);
      // Same call again after its result is already here: ask the same model once more without tools, for the answer.
      if (repeatsEarlierCall(res, messages)) {
        const again = await chat(model, { "gen_ai.request.max_tokens": LIMITS.maxTokens, "assistant.try": tries, "assistant.repeat_stopped": true },
          () => env.AI.run(model, { messages, max_tokens: LIMITS.maxTokens, temperature: 0.2 }));
        const txt = fromWorkers(again);
        if (txt.content) res = { content: txt.content, toolCalls: [] };
      }
      if (res.content || res.toolCalls.length) break;
    } catch (e) { res = null; }
  }
  note({ "assistant.tries": tries, "assistant.ok": !!res, "assistant.tool_calls": res ? res.toolCalls.length : 0 });
  if (!res || (!res.content && !res.toolCalls.length)) return text(MSG.busy, 503);
  return new Response(toSse(res), { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
}

export async function onRequestOptions() { return new Response(null, { status: 204, headers: CORS }); }
export const onRequestPost = handle;
export async function onRequestGet() { return text("POST only. This router serves the SignalCheckerHQ assistant at https://signalcheckerhq.org/assistant/.", 405); }
