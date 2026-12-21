"""Builds the /assistant/ agent network files (Dec 20, 2026; Open Agentic Web Challenge).

Our own small version of the agentify-website skill's build step (we don't run that downloaded
script): it turns assistant/signalcheckerhq_assistant.hocon into the published JSON network,
adds a toolbox agent for each website_* tool an agent lists (as neuro-san does), checks the
network against agent-manifest.json, and writes the discovery and bridge files.

  python3 build_assistant.py          write the files
  python3 build_assistant.py --check  fail if any file is missing or out of date
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(HERE, "assistant")
NAME = "signalcheckerhq_assistant"


def parse_hocon(text):
    """The HOCON subset we use: JSON with # or // comments and triple-quoted strings."""
    out, i, n = [], 0, len(text)
    while i < n:
        if text.startswith('"""', i):
            j = text.index('"""', i + 3)
            out.append(json.dumps(text[i + 3:j]))
            i = j + 3
        elif text[i] == '"':
            j = i + 1
            while text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            out.append(text[i:j + 1])
            i = j + 1
        elif text[i] == "#" or text.startswith("//", i):
            while i < n and text[i] != "\n":
                i += 1
        else:
            out.append(text[i])
            i += 1
    return json.loads("".join(out))


def check(net, man):
    errs = []
    agents = {a["name"]: a for a in net["tools"]}
    acts = man["actions"]["agentTools"]
    front = man["networks"][0]["front_man"]
    if net["tools"][0]["name"] != front:
        errs.append("the front agent must be first")
    if man["networks"][0]["name"] != NAME or man["agent_mcp"]["network"] != NAME:
        errs.append("manifest network name")
    if man["networks"][0]["sample_queries"] != net["metadata"]["sample_queries"]:
        errs.append("manifest sample_queries differ from the HOCON")
    if man["llm_router"].get("publisher_funded") and man["llm_router"]["base_url"] == man["llm_router"]["byok_router"]:
        errs.append("byok_router must differ from base_url")
    reps = net.get("commondefs", {}).get("replacement_strings", {})
    used_actions = set()
    for a in net["tools"]:
        if "toolbox" in a:
            continue
        for p in re.findall(r"\{([a-z_]+)\}", a.get("instructions", "")):
            if p not in reps:
                errs.append(f"{a['name']}: unknown placeholder {{{p}}}")
        for t in a.get("tools", []):
            if t.startswith("website_"):
                if t[8:] not in acts:
                    errs.append(f"{a['name']}: {t} not in agentTools")
                used_actions.add(t[8:])
            elif t not in agents:
                errs.append(f"{a['name']}: unknown tool {t}")
        for m in re.findall(r"website_([a-z_]+)", a.get("instructions", "")):
            if m not in acts:
                errs.append(f"{a['name']}: instructions name website_{m}, not in agentTools")
    for x in acts:
        if x not in used_actions:
            errs.append(f"action {x} is listed but no agent uses it")
    # every agent reachable from the front agent
    seen, todo = set(), [front]
    while todo:
        k = todo.pop()
        if k in seen:
            continue
        seen.add(k)
        todo += [t for t in agents.get(k, {}).get("tools", []) if t in agents]
    for k in agents:
        if k not in seen:
            errs.append(f"agent {k} is not reachable from {front}")
    for v in [json.dumps(net), json.dumps(man)]:
        if "TODO" in v or re.search(r"<[a-z_]+>", v):
            errs.append("leftover TODO or <placeholder>")
    return errs


def outputs():
    with open(os.path.join(DIR, NAME + ".hocon"), encoding="utf-8") as f:
        net = parse_hocon(f.read())
    with open(os.path.join(DIR, "agent-manifest.json"), encoding="utf-8") as f:
        man = json.load(f)
    acts = man["actions"]["agentTools"]
    have = {a["name"] for a in net["tools"]}
    added = []
    for a in list(net["tools"]):
        for t in a.get("tools", []):
            if t.startswith("website_") and t[8:] in acts and t not in have and t not in added:
                added.append(t)
    for t in added:
        net["tools"].append({"name": t, "toolbox": t})
    errs = check(net, man)
    dump = lambda o: json.dumps(o, indent=2, ensure_ascii=False) + "\n"
    proto = man["linking"]["protocol"].split("-link/")[0]
    with open(os.path.join(HERE, "tools", "agentic", "bridge-template.html"), encoding="utf-8") as f:
        bridge_page = f.read()
    files = {
        NAME + ".network.json": dump(net),
        "agent-mcp.json": dump(man["agent_mcp"]),
        f".well-known/{proto}.json": dump(man["linking"]),
        f".well-known/{proto}-agent.json": dump(man["agent_mcp"]),
        "bridge/action-bridge.html": bridge_page,
        "bridge/agent-manifest.json": dump({"networks": [{"name": NAME}], "actions": {"version": 1}}),
    }
    return files, errs, net


def main():
    files, errs, net = outputs()
    if errs:
        print("ERRORS:\n  " + "\n  ".join(errs))
        sys.exit(1)
    stale = []
    for rel, text in files.items():
        p = os.path.join(DIR, rel)
        cur = open(p, encoding="utf-8").read() if os.path.exists(p) else None
        if cur != text:
            stale.append(rel)
            if "--check" not in sys.argv:
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, "w", encoding="utf-8") as f:
                    f.write(text)
    agents = [a for a in net["tools"] if "toolbox" not in a]
    print(f"Network {NAME}: {len(agents)} agents, {len(net['tools']) - len(agents)} toolbox agents")
    for a in agents:
        print(f"  - {a['name']}: {len(a['instructions'])} chars; tools {a['tools']}")
    if "--check" in sys.argv and stale:
        print("OUT OF DATE: " + ", ".join(stale))
        sys.exit(1)
    print("written: " + (", ".join(stale) or "nothing changed"))


if __name__ == "__main__":
    main()
