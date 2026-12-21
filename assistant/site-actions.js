// Registers the /assistant/ page's functions with the agent runtime (agent-manifest.json
// "actions.module"). Each action wraps a method of App.page from page.js; every one is "read":
// it only asks the public check service and changes nothing, so no dialog is needed.
import { App, COINS } from "./page.js";

const coinProp = { type: "string", maxLength: 12, description: "Ticker, e.g. BTC, ETH, SOL." };

class SiteActions {
  static registerActions(actions) {
    for (const a of SiteActions.list()) actions.register(a);
  }

  static list() {
    return [
      {
        name: "check_signal_call",
        description: "Replay a crypto signal call (long or short, entry, stop, targets, optional leverage) on real exchange prices from the time it was posted, after fees, and return what really happened: entry filled or not, targets hit, stop or liquidation first, result. Call it whenever the visitor shares a signal post and asks whether it won. The post must be at least 1 hour and at most about 30 days old. Pass the post text as written. Pass posted_at (ISO 8601, UTC) only when the visitor gave the date and time; never guess it. Without it, the result asks for the time, and you ask the visitor.",
        effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["text"],
          properties: {
            text: { type: "string", minLength: 3, maxLength: 2000, description: "The signal post as written, e.g. 'BTC LONG entry 44500 SL 43600 TP1 45500 10x'." },
            posted_at: { type: "string", maxLength: 40, description: "When it was posted, ISO 8601 in UTC, e.g. 2026-12-15T09:00:00Z." },
          },
        },
        execute: (a) => App.page.checkSignalCall(a),
      },
      {
        name: "liquidation_price",
        description: "Liquidation price of an isolated-margin long or short from entry and leverage, the distance to it, and, with a stop, whether liquidation comes first and the highest leverage the stop allows. Pure calculation.",
        effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["side", "entry", "leverage"],
          properties: {
            side: { type: "string", enum: ["long", "short"], description: "long or short." },
            entry: { type: "number", minimum: 0.00000001, description: "Entry price." },
            leverage: { type: "number", minimum: 1, maximum: 200, description: "Leverage, e.g. 10 for 10x." },
            stop: { type: "number", minimum: 0.00000001, description: "Optional stop-loss price." },
            coin: coinProp,
          },
        },
        execute: (a) => App.page.liquidationPrice(a),
      },
      {
        name: "position_size",
        description: "Position size so that hitting the stop loses only the chosen percent of the account, fees included, plus the margin needed at a leverage and whether liquidation comes before the stop. Pure calculation.",
        effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["account", "risk_pct", "entry", "stop"],
          properties: {
            account: { type: "number", minimum: 0.00000001, description: "Account size in USD." },
            risk_pct: { type: "number", minimum: 0.00000001, maximum: 100, description: "Percent of the account to risk, e.g. 1." },
            entry: { type: "number", minimum: 0.00000001, description: "Planned entry price." },
            stop: { type: "number", minimum: 0.00000001, description: "Stop-loss price." },
            leverage: { type: "number", minimum: 1, maximum: 200, description: "Optional leverage, default 1." },
            coin: coinProp,
          },
        },
        execute: (a) => App.page.positionSize(a),
      },
      {
        name: "leverage_survival",
        description: "For any coin: tests about the last 1,000 hourly entries and reports, for 2x to 100x, the share liquidated within the holding time by normal price swings, and the highest leverage 90% and 99% of entries survived. Use for 'how much leverage did this coin allow' questions on any coin or hold time.",
        effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["coin"],
          properties: {
            coin: coinProp,
            side: { type: "string", enum: ["long", "short"], description: "Default long." },
            hold_hours: { type: "integer", minimum: 1, maximum: 168, description: "Hours held. Default 24." },
          },
        },
        execute: (a) => App.page.leverageSurvival(a),
      },
      {
        name: "leverage_ceiling",
        description: `Today's Leverage Ceiling: the highest leverage 99 in 100 real hourly entries survived, 1-day and 1-week hold, long and short, with the value 7 and 30 days ago. Only for ${COINS.join(", ")}. Leave coin empty for all 12.`,
        effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false,
          properties: { coin: { type: "string", enum: COINS, description: "One of the 12 coins; omit for all." } },
        },
        execute: (a) => App.page.leverageCeiling(a),
      },
      {
        name: "crash_check",
        description: `Crash Check, updated twice a day: for the biggest 24-hour Bitcoin drop of the last 30 days ('biggest'), the last 24 hours ('last24') or the biggest 24-hour rise ('rally', for shorts): each coin's move and the share of leveraged entries liquidated at 2x to 100x. Coins: ${COINS.join(", ")}.`,
        effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false,
          properties: {
            window: { type: "string", enum: ["biggest", "last24", "rally", "both"], description: "Default both (biggest + last24)." },
            coin: { type: "string", enum: COINS, description: "One coin; omit for all 12." },
          },
        },
        execute: (a) => App.page.crashCheck(a),
      },
      {
        name: "site_links",
        description: "Links to SignalCheckerHQ's own pages: the signal checker, Verified Calls for channel owners, how results are counted, calculators, research and open data, the Telegram bot and contact. Call it before pointing the visitor to a page or when they ask for something this assistant cannot do.",
        effect: "read",
        inputSchema: { type: "object", additionalProperties: false, properties: {} },
        execute: () => App.page.siteLinks(),
      },
    ];
  }
}

export const registerActions = SiteActions.registerActions;
export const listActions = SiteActions.list;
