# SignalCheckerHQ Assistant: an open agentic website

Live: **https://signalcheckerhq.org/assistant/**

Crypto "signal" channels post calls like `BTC LONG entry 44500 SL 43600 TP1 45500 10x` and then show only the winners. This assistant checks what really happened. Paste a call and the time it was posted, and it replays the call hour by hour on real exchange prices: did the entry fill, which came first (a target or the stop), and the result after fees and on margin. It also answers leverage questions with data (liquidation price, position size, how much leverage a coin's real swings allowed, the daily Leverage Ceiling, the last crash).

It refuses what it should: no signals, no predictions, no channel recommendations. Every answer is about past prices, not advice.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) on the [open agentic web specification](https://github.com/cognizant-ai-labs/agentic-web), in December 2026.

## How it follows the specification

| Part | File |
|---|---|
| Agent network, data only (Neuro SAN HOCON) with two agents: the main assistant and a leverage desk | `assistant/signalcheckerhq_assistant.hocon` |
| Resolved network JSON, public, CORS-open | `assistant/signalcheckerhq_assistant.network.json` |
| Agent manifest (brand, model router, linking, sample queries) | `assistant/agent-manifest.json` |
| Browser runtime (runs the network in the visitor's browser) | `assistant/runtime/` (reference runtime, Apache-2.0) |
| Site actions: 7 read-only tools that are the page's own functions | `assistant/site-actions.js`, `assistant/page.js` |
| Action bridge and discovery files for other agentic websites | `assistant/bridge/`, `assistant/.well-known/`, `assistant/links.json`, `assistant/agent-mcp.json` |
| Publisher-funded model router (the site pays; visitors need no key) | `functions/api/llm/v1/chat/completions.js` |
| CORS for the public agent files, network address, frameable bridge | `functions/assistant/_middleware.js` |
| Builder: HOCON to network JSON, manifest checks, discovery files | `build_assistant.py` |

### The model router (publisher-funded inference)
An OpenAI-compatible endpoint on Cloudflare Pages Functions that calls Cloudflare Workers AI (Llama 3.3 70B fast first, Llama 4 Scout as fallback). It serves only this site's assistant:
- the first message must be our own agent instructions, and only our agents' tool names are accepted;
- per-visitor hourly limit and a site-wide daily limit; small request size; 800 output tokens;
- it recovers tool calls that small open models sometimes write as plain text (`[tool(arg="x")]`, lists of calls, JSON);
- if the model repeats a tool call it already made (same arguments, result already in the chat), the same model is asked once more without tools for the answer;
- numbers sent as text ("45000") are turned into numbers from the tool's own schema;
- it never sees or stores a key; visitor IPs are only hashed for the hourly counter.

Visitors can switch to their own provider and key in the page's settings (BYOK).

### Grounding
The tools call SignalCheckerHQ's public, read-only check service (the same one behind the [MCP server](https://signalcheckerhq.org/mcp-server/)), with real Coinbase, Binance and Gate.io hourly prices and a 0.1% fee per side. The agents are told to use only tool results: no invented prices, results or leverage levels.

## Use it from your own agentic website
The network is public: `https://signalcheckerhq.org/assistant/signalcheckerhq_assistant` (JSON). Load it with the reference runtime, or ask it to check a call through the action bridge at `https://signalcheckerhq.org/assistant/bridge/action-bridge`.

## Run the tests
```
TZ=UTC node --test tests/*.test.mjs     # router, rescue of text tool calls, page functions, action schemas
python3 build_assistant.py --check      # network JSON and discovery files are up to date
```
Node 18+ and Python 3. No install needed.

## Files not here
The rest of signalcheckerhq.org (calculators, data studies, the check service itself) lives in a private repository. This repository holds everything the assistant needs on the page and on the server.

## License
Apache License 2.0 (see `LICENSE` and `NOTICE`). The runtime in `assistant/runtime/` is Cognizant AI Lab's, Apache-2.0.

Past prices, not a forecast. Not financial advice.
