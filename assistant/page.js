// The /assistant/ page's own functions (Dec 20, 2026). Each one asks SignalCheckerHQ's public,
// read-only check service (the same one Claude, ChatGPT and the Telegram bot use, at /mcp) and
// returns what it answered. The page's quick-check form and the assistant's website_* tools both
// call these same functions, so they follow one set of rules. Nothing here changes anything.

const ENDPOINT = new URL("/mcp", import.meta.url).href;
export const COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "LINK", "AVAX", "LTC", "DOT", "SUI", "XLM"];

/** Plain links to the site's own pages, for answers and for things the assistant cannot do here. */
export const LINKS = {
  signal_checker: "https://signalcheckerhq.org/signal-checker-demo/",
  verified_calls_for_channel_owners: "https://signalcheckerhq.org/verified/",
  how_results_are_counted: "https://signalcheckerhq.org/how-we-count/",
  leverage_ceiling: "https://signalcheckerhq.org/leverage-ceiling/",
  crash_check: "https://signalcheckerhq.org/crash-check/",
  liquidation_calculator: "https://signalcheckerhq.org/liquidation-calculator/",
  position_size_calculator: "https://signalcheckerhq.org/position-size-calculator/",
  research_and_open_data: "https://signalcheckerhq.org/research/",
  telegram_bot: "https://t.me/signalcheckerhq_bot",
  mcp_server_for_ai_assistants: "https://signalcheckerhq.org/mcp-server/",
  contact: "https://signalcheckerhq.org/contact/",
};

export class App {
  static page = null;
}

/** The page object: one method per check, plus a read of the site's links. */
export class AssistantPage {
  /**
   * :param fetchImpl: fetch to use (tests pass a stand-in).
   * :param now: clock in ms (tests pass a fixed one).
   */
  constructor(fetchImpl = (...a) => fetch(...a), now = () => Date.now()) {
    this.fetch = fetchImpl;
    this.now = now;
    this.seq = 0;
  }

  /** Call one check by name. Returns {ok: true, answer, data?} or {ok: false, reason}. */
  async run(tool, args) {
    let res;
    try {
      res = await this.fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++this.seq, method: "tools/call", params: { name: tool, arguments: args } }),
      });
    } catch (e) {
      return { ok: false, reason: "The check service could not be reached. Try again in a minute." };
    }
    if (!res || !res.ok) return { ok: false, reason: `The check service answered with HTTP ${res ? res.status : "?"}. Try again in a minute.` };
    const body = await res.json().catch(() => null);
    if (!body || body.error) return { ok: false, reason: (body && body.error && body.error.message) || "The check service sent an empty answer." };
    const r = body.result || {};
    const answer = (r.content || []).filter(c => c && c.type === "text").map(c => c.text).join("\n").replace(/\?utm_source=mcp\b/g, "").trim();
    if (r.isError) return { ok: false, reason: answer || "The check could not run with these numbers." };
    return { ok: true, answer, ...(r.structuredContent ? { data: r.structuredContent } : {}) };
  }

  checkSignalCall(args) {
    if (!args || typeof args.text !== "string" || !args.text.trim()) return { ok: false, reason: "Paste the signal post: coin, long or short, entry, stop and targets.", field: "text" };
    const a = { text: args.text.trim().slice(0, 2000) };
    if (args.posted_at) {
      const t = Date.parse(args.posted_at);
      if (!Number.isFinite(t)) return { ok: false, reason: "The posting time is not a date. Use a date and time such as 2026-12-15T09:00:00Z.", field: "posted_at" };
      if (t > this.now() - 3600e3) return { ok: false, reason: "The call must be at least 1 hour old, so its result exists on real prices.", field: "posted_at" };
      a.posted_at = new Date(t).toISOString();
    }
    return this.run("check_signal_call", a).then((r) => {
      const calls = r && r.ok && r.data && Array.isArray(r.data.calls) ? r.data.calls : [];
      if (calls.length && calls.every((c) => c && c.status === "no_time")) {
        return { ok: false, reason: "The posting time is missing: add when the call was posted (date and time, with the time zone).", field: "posted_at" };
      }
      return r;
    });
  }

  liquidationPrice(args) { return this.run("liquidation_price", clean(args, ["side", "entry", "leverage", "stop", "maintenance_margin_pct", "coin"])); }
  positionSize(args) { return this.run("position_size", clean(args, ["account", "risk_pct", "entry", "stop", "leverage", "fee_pct", "coin"])); }
  leverageSurvival(args) { return this.run("leverage_survival", clean(args, ["coin", "side", "hold_hours", "maintenance_margin_pct"])); }
  leverageCeiling(args) { return this.run("leverage_ceiling", clean(args, ["coin"])); }
  crashCheck(args) { return this.run("crash_check", clean(args, ["window", "coin"])); }

  /** The site's pages, for links in answers. */
  siteLinks() { return { ok: true, links: { ...LINKS }, note: "Free tools, no sign-up. Past prices only; nothing on the site is a forecast or financial advice." }; }
}

function clean(args, keys) {
  const out = {};
  for (const k of keys) if (args && args[k] !== undefined && args[k] !== null && args[k] !== "") out[k] = args[k];
  return out;
}

App.page = new AssistantPage();

// The page's own quick-check form works without the assistant.
if (typeof document !== "undefined") {
  const form = document.querySelector("#quick-check");
  if (form) {
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const out = document.querySelector("#quick-out");
      const text = form.querySelector("[name=text]").value;
      const when = form.querySelector("[name=posted_at]").value;
      out.textContent = "Checking on real prices…";
      const r = await App.page.checkSignalCall({ text, ...(when ? { posted_at: new Date(when).toISOString() } : {}) });
      out.textContent = r.ok ? r.answer : r.reason;
    });
  }
}
