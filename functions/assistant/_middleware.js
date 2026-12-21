// /assistant/ public agent files (Dec 20, 2026; open agentic web spec §3.3-3.4): other agent websites read the
// manifest and network from their own origin, so these files get Access-Control-Allow-Origin: *.
// Done here, not in _headers. Only these public, read-only JSON files; the page, scripts and actions stay same-origin.
const PUBLIC = /^\/assistant\/(agent-manifest\.json|signalcheckerhq_assistant\.network\.json|signalcheckerhq_assistant\.hocon|links\.json|agent-mcp\.json|\.well-known\/nsdeploy(-agent)?\.json|bridge\/agent-manifest\.json)$/;

// The action bridge page: other agent sites load it in a hidden frame before they run this network
// (agentic-web skill, linking.md). It shares no actions, so any site may frame it: drop the site-wide frame-ancestors rule.
const BRIDGE = /^\/assistant\/bridge\/action-bridge(\.html)?$/;

// The network's own address (the linking name other agent sites use, shown on the page) serves its JSON.
const NETWORK = "/assistant/signalcheckerhq_assistant";

// Drop only the frame-ancestors rule from a CSP header; keep any other rules.
export function withoutFrameAncestors(csp) {
  return String(csp || "").split(";").map(s => s.trim()).filter(s => s && !/^frame-ancestors\b/i.test(s)).join("; ");
}

export async function onRequest({ request, next, env }) {
  const path = new URL(request.url).pathname;
  if (path === NETWORK || path === NETWORK + "/") {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Max-Age": "86400" } });
    const src = env && env.ASSETS ? await env.ASSETS.fetch(new URL(NETWORK + ".network.json", request.url)) : await next();
    const out = new Response(src.body, src);
    out.headers.set("Access-Control-Allow-Origin", "*");
    out.headers.set("Content-Type", "application/json; charset=utf-8");
    return out;
  }
  if (BRIDGE.test(path)) {
    const res = await next();
    const out = new Response(res.body, res);
    const csp = withoutFrameAncestors(out.headers.get("Content-Security-Policy"));
    if (csp) out.headers.set("Content-Security-Policy", csp); else out.headers.delete("Content-Security-Policy");
    out.headers.delete("X-Frame-Options");
    return out;
  }
  if (!PUBLIC.test(path)) return next();
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Max-Age": "86400" } });
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set("Access-Control-Allow-Origin", "*");
  if (path.endsWith(".hocon")) out.headers.set("Content-Type", "text/plain; charset=utf-8");
  return out;
}
