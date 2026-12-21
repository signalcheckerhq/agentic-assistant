// Tiny tracing helper. When Sentry is on (the API middleware sets globalThis.__schqTrace), work is recorded as
// Sentry spans; otherwise every helper just runs the function. No Sentry import here, so tests and local runs
// never load the SDK. Spans carry only counts, names and outcomes: never message text, pictures, ids or tokens.

const T = () => globalThis.__schqTrace || null;

// One step of the agent (a "tool"): reading a picture, looking up prices, replaying a call.
export function tool(name, attrs, fn) {
  const t = T();
  if (!t) return fn(null);
  return t.startSpan({ name: "execute_tool " + name, op: "gen_ai.execute_tool",
    attributes: { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": name, "gen_ai.agent.name": "signal-checker", ...clean(attrs) } }, fn);
}

// One whole run of the agent, as its own trace (used for work that runs after the HTTP answer was sent).
export async function agent(name, attrs, fn) {
  const t = T();
  if (!t) return fn(null);
  try {
    return await t.startNewTrace(() => t.startSpan({ name: "invoke_agent " + name, op: "gen_ai.invoke_agent", forceTransaction: true,
      attributes: { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": name, ...clean(attrs) } }, fn));
  } finally { await t.flush(2000).catch(() => {}); }
}

// One model call (Workers AI), as a gen_ai.chat span with the model name and the token counts the model reports.
// Only names and numbers are recorded: never the prompt, the picture or the answer.
export function chat(model, attrs, fn) {
  const t = T();
  if (!t) return fn(null);
  return t.startSpan({ name: "chat " + model, op: "gen_ai.chat",
    attributes: { "gen_ai.operation.name": "chat", "gen_ai.system": "cloudflare-workers-ai", "gen_ai.provider.name": "cloudflare-workers-ai",
      "gen_ai.request.model": model, "gen_ai.agent.name": "signal-checker", ...clean(attrs) } }, async (span) => {
    const out = await fn(span);
    const u = out && typeof out === "object" ? out.usage : null;
    if (span && u) span.setAttributes(clean({
      "gen_ai.usage.input_tokens": num(u.prompt_tokens ?? u.input_tokens),
      "gen_ai.usage.output_tokens": num(u.completion_tokens ?? u.output_tokens),
      "gen_ai.usage.total_tokens": num(u.total_tokens) }));
    if (span) span.setAttributes({ "gen_ai.response.model": model });
    return out;
  });
}
const num = v => (typeof v === "number" && isFinite(v) && v >= 0 ? v : null);

// Add facts to the current span (outcome, counts). Strings are cut short.
export function note(attrs) {
  const t = T(), s = t && t.getActiveSpan && t.getActiveSpan();
  if (s) s.setAttributes(clean(attrs));
}

function clean(a) {
  const o = {};
  for (const [k, v] of Object.entries(a || {})) {
    if (v == null) continue;
    o[k] = typeof v === "string" ? v.slice(0, 80) : typeof v === "number" || typeof v === "boolean" ? v : String(v).slice(0, 80);
  }
  return o;
}
