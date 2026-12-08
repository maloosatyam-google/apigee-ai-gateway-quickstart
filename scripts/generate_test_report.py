#!/usr/bin/env python3
"""Generate a self-contained, interactive HTML5 E2E verification report (stdlib only).

Usage:
  python3 scripts/generate_test_report.py \
    --input reports/test-results.jsonl \
    --html-out reports/test-report.html \
    --json-out reports/test-results.json \
    [--title "Apigee X AI Gateway — E2E Verification Report"] \
    [--org my-org] [--env dev] [--host gateway.example.com] [--anonymize]
"""
import argparse
import datetime
import html
import json
import math
import os
import re
import sys


SECRET_PATTERNS = [
    (re.compile(r"(Authorization:\s*Bearer\s+)[^\s\"'\\]+", re.I), r"\1$API_KEY"),
    (re.compile(r"((?:x-api-?key|api-key|x-goog-api-key):\s*)[^\s\"'\\]+", re.I), r"\1$API_KEY"),
    (re.compile(r"(Identifier\s*:\s*)[A-Za-z0-9_\-]{16,}", re.I), r"\1$API_KEY"),
    (re.compile(r"AIza[0-9A-Za-z_\-]{35}"), "$REDACTED_GOOGLE_KEY"),
    (re.compile(r"ya29\.[0-9A-Za-z_\-\.]{20,}"), "$REDACTED_OAUTH_TOKEN"),
]


def scrub(text, extra_replacements=None):
    if not text:
        return ""
    s = str(text)
    for rx, rep in SECRET_PATTERNS:
        s = rx.sub(rep, s)
    if extra_replacements:
        for k, v in extra_replacements.items():
            if k:
                s = s.replace(k, v)
    return s


def percentile(sorted_vals, pct):
    if not sorted_vals:
        return 0
    idx = min(len(sorted_vals) - 1, max(0, math.ceil((pct / 100.0) * len(sorted_vals)) - 1))
    return sorted_vals[idx]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", default="reports/test-results.jsonl")
    ap.add_argument("--html-out", default="reports/test-report.html")
    ap.add_argument("--json-out", default="reports/test-results.json")
    ap.add_argument("--title", default="Apigee X AI Gateway — End-to-End Verification Report")
    ap.add_argument("--org", default="")
    ap.add_argument("--env", default="")
    ap.add_argument("--host", default="")
    ap.add_argument("--anonymize", action="store_true", help="Replace live org/hostname strings with generic placeholders")
    args = ap.parse_args()

    if not os.path.isfile(args.input):
        sys.exit(f"Input JSONL not found: {args.input}")

    extra_rep = {}
    if args.anonymize:
        if args.org:
            extra_rep[args.org] = "<apigee-org>"
        if args.host:
            extra_rep[args.host] = "<gateway-host>"

    records = []
    with open(args.input, "r", encoding="utf-8") as f:
        for idx, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            rec["id"] = idx
            for field in ("url", "path", "detail", "request_body", "response_body", "response_headers", "curl"):
                rec[field] = scrub(rec.get(field, ""), extra_rep)
            gw = rec.get("gateway") or {}
            rec["gateway"] = {k: scrub(v, extra_rep) for k, v in gw.items()}
            # Extract numeric tokens & cost for sorting/aggregation
            try:
                rec["total_tokens"] = int(gw.get("total-tokens") or 0)
            except ValueError:
                rec["total_tokens"] = 0
            try:
                rec["prompt_tokens"] = int(gw.get("prompt-tokens") or 0)
            except ValueError:
                rec["prompt_tokens"] = 0
            try:
                rec["completion_tokens"] = int(gw.get("completion-tokens") or gw.get("candidates-tokens") or 0)
            except ValueError:
                rec["completion_tokens"] = 0
            try:
                rec["cost_usd"] = float(gw.get("cost-usd") or 0.0)
            except ValueError:
                rec["cost_usd"] = 0.0
            records.append(rec)

    total = len(records)
    passed = sum(1 for r in records if r.get("status") == "PASS")
    failed = sum(1 for r in records if r.get("status") == "FAIL")
    skipped = sum(1 for r in records if r.get("status") == "SKIP")
    pass_rate = round((passed / total) * 100, 1) if total else 0.0

    http_latencies = sorted(r["latency_ms"] for r in records if r.get("method") != "CHECK" and r.get("latency_ms", 0) > 0)
    avg_lat = int(round(sum(http_latencies) / len(http_latencies))) if http_latencies else 0
    p95_lat = percentile(http_latencies, 95)

    total_tokens = sum(r["total_tokens"] for r in records)
    total_prompt = sum(r["prompt_tokens"] for r in records)
    total_comp = sum(r["completion_tokens"] for r in records)
    total_cost = round(sum(r["cost_usd"] for r in records), 6)

    auto_routed_cnt = sum(1 for r in records if (r.get("gateway") or {}).get("auto-routed") == "true")
    fallback_cnt = sum(1 for r in records if (r.get("gateway") or {}).get("fallback") == "true")
    guardrail_cnt = sum(1 for r in records if r.get("http_code") in (400, 401, 403, 429) and r.get("status") == "PASS")

    suites = {}
    proxies = {}
    for r in records:
        s = r.get("suite") or "General"
        st = suites.setdefault(s, {"suite": s, "total": 0, "passed": 0, "failed": 0, "skipped": 0, "avg_ms": 0, "_lats": []})
        st["total"] += 1
        if r.get("status") == "PASS":
            st["passed"] += 1
        elif r.get("status") == "FAIL":
            st["failed"] += 1
        else:
            st["skipped"] += 1
        if r.get("latency_ms", 0) > 0:
            st["_lats"].append(r["latency_ms"])

        p = r.get("proxy") or "ai-gateway-v1"
        pr = proxies.setdefault(p, {"proxy": p, "total": 0, "passed": 0, "failed": 0})
        pr["total"] += 1
        if r.get("status") == "PASS":
            pr["passed"] += 1
        elif r.get("status") == "FAIL":
            pr["failed"] += 1

    suite_list = []
    for st in suites.values():
        lats = st.pop("_lats")
        st["avg_ms"] = int(round(sum(lats) / len(lats))) if lats else 0
        suite_list.append(st)

    generated_at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    display_org = "<apigee-org>" if args.anonymize else (args.org or "Apigee X")
    display_host = "<gateway-host>" if args.anonymize else (args.host or "")

    summary_payload = {
        "title": args.title,
        "generated_at": generated_at,
        "organization": display_org,
        "environment": args.env or "dev",
        "gateway_host": display_host,
        "summary": {
            "total": total,
            "passed": passed,
            "failed": failed,
            "skipped": skipped,
            "pass_rate_pct": pass_rate,
            "avg_latency_ms": avg_lat,
            "p95_latency_ms": p95_lat,
            "total_tokens": total_tokens,
            "prompt_tokens": total_prompt,
            "completion_tokens": total_comp,
            "total_cost_usd": total_cost,
            "auto_routed_tests": auto_routed_cnt,
            "failover_recoveries": fallback_cnt,
            "security_and_budget_blocks": guardrail_cnt,
        },
        "proxies": list(proxies.values()),
        "suites": suite_list,
        "tests": records,
    }

    if args.json_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.json_out)), exist_ok=True)
        with open(args.json_out, "w", encoding="utf-8") as jf:
            json.dump(summary_payload, jf, indent=2)

    # Escape </script> inside embedded JSON data
    embedded_json = json.dumps(summary_payload).replace("</", "<\\/")

    html_doc = HTML_TEMPLATE.replace("__REPORT_TITLE__", html.escape(args.title)).replace("__REPORT_DATA_JSON__", embedded_json)
    os.makedirs(os.path.dirname(os.path.abspath(args.html_out)), exist_ok=True)
    with open(args.html_out, "w", encoding="utf-8") as hf:
        hf.write(html_doc)

    print(f"Interactive HTML report written to: {os.path.abspath(args.html_out)}")
    if args.json_out:
        print(f"Structured JSON results written to: {os.path.abspath(args.json_out)}")


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>__REPORT_TITLE__</title>
  <script>
    {
      const savedScheme = localStorage.getItem("apigee-report-color-scheme");
      if (savedScheme === "light" || savedScheme === "dark") {
        document.querySelector('meta[name="color-scheme"]').content = savedScheme;
        document.documentElement.classList.add("theme-" + savedScheme);
      }
    }
  </script>
  <style>
    :root {
      color-scheme: light dark;

      --bg-light: #f6f8fc;
      --bg-dark: #0d1117;
      --surface-light: #ffffff;
      --surface-dark: #161b22;
      --surface-muted-light: #eef2f8;
      --surface-muted-dark: #1f2630;
      --border-light: #d8e0ec;
      --border-dark: #30363d;
      --text-light: #0f172a;
      --text-dark: #e6edf3;
      --muted-light: #475569;
      --muted-dark: #8b949e;
      --accent-light: #1a73e8;
      --accent-dark: #58a6ff;
      --accent-soft-light: #e8f0fe;
      --accent-soft-dark: rgba(88, 166, 255, 0.14);
      --pass-light: #137333;
      --pass-dark: #3fb950;
      --pass-bg-light: #e6f4ea;
      --pass-bg-dark: rgba(63, 185, 80, 0.15);
      --fail-light: #c5221f;
      --fail-dark: #f85149;
      --fail-bg-light: #fce8e6;
      --fail-bg-dark: rgba(248, 81, 73, 0.15);
      --warn-light: #b06000;
      --warn-dark: #d29922;
      --warn-bg-light: #fef7e0;
      --warn-bg-dark: rgba(210, 153, 34, 0.15);

      --bg: var(--bg-light);
      --surface: var(--surface-light);
      --surface-muted: var(--surface-muted-light);
      --border: var(--border-light);
      --text: var(--text-light);
      --muted: var(--muted-light);
      --accent: var(--accent-light);
      --accent-soft: var(--accent-soft-light);
      --pass: var(--pass-light);
      --pass-bg: var(--pass-bg-light);
      --fail: var(--fail-light);
      --fail-bg: var(--fail-bg-light);
      --warn: var(--warn-light);
      --warn-bg: var(--warn-bg-light);

      accent-color: var(--accent);
    }

    @media (prefers-color-scheme: dark) {
      :root:not(.theme-light) {
        --bg: var(--bg-dark);
        --surface: var(--surface-dark);
        --surface-muted: var(--surface-muted-dark);
        --border: var(--border-dark);
        --text: var(--text-dark);
        --muted: var(--muted-dark);
        --accent: var(--accent-dark);
        --accent-soft: var(--accent-soft-dark);
        --pass: var(--pass-dark);
        --pass-bg: var(--pass-bg-dark);
        --fail: var(--fail-dark);
        --fail-bg: var(--fail-bg-dark);
        --warn: var(--warn-dark);
        --warn-bg: var(--warn-bg-dark);
      }
    }

    :root.theme-dark {
      --bg: var(--bg-dark);
      --surface: var(--surface-dark);
      --surface-muted: var(--surface-muted-dark);
      --border: var(--border-dark);
      --text: var(--text-dark);
      --muted: var(--muted-dark);
      --accent: var(--accent-dark);
      --accent-soft: var(--accent-soft-dark);
      --pass: var(--pass-dark);
      --pass-bg: var(--pass-bg-dark);
      --fail: var(--fail-dark);
      --fail-bg: var(--fail-bg-dark);
      --warn: var(--warn-dark);
      --warn-bg: var(--warn-bg-dark);
    }

    @supports (color: light-dark(white, black)) {
      :root {
        --bg: light-dark(var(--bg-light), var(--bg-dark));
        --surface: light-dark(var(--surface-light), var(--surface-dark));
        --surface-muted: light-dark(var(--surface-muted-light), var(--surface-muted-dark));
        --border: light-dark(var(--border-light), var(--border-dark));
        --text: light-dark(var(--text-light), var(--text-dark));
        --muted: light-dark(var(--muted-light), var(--muted-dark));
        --accent: light-dark(var(--accent-light), var(--accent-dark));
        --accent-soft: light-dark(var(--accent-soft-light), var(--accent-soft-dark));
        --pass: light-dark(var(--pass-light), var(--pass-dark));
        --pass-bg: light-dark(var(--pass-bg-light), var(--pass-bg-dark));
        --fail: light-dark(var(--fail-light), var(--fail-dark));
        --fail-bg: light-dark(var(--fail-bg-light), var(--fail-bg-dark));
        --warn: light-dark(var(--warn-light), var(--warn-dark));
        --warn-bg: light-dark(var(--warn-bg-light), var(--warn-bg-dark));
      }
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      font-size: 14px;
    }

    .container {
      max-width: 1360px;
      margin: 0 auto;
      padding: 20px 24px 48px;
    }

    header.top-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 18px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 20px;
    }

    h1 {
      margin: 0 0 6px;
      font-size: 1.45rem;
      font-weight: 700;
      letter-spacing: -0.02em;
    }

    .meta-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      color: var(--muted);
      font-size: 12px;
    }

    .meta-pill {
      background: var(--surface);
      border: 1px solid var(--border);
      padding: 3px 10px;
      border-radius: 999px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .header-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    button, select, input[type="search"] {
      font: inherit;
      color: var(--text);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 13px;
    }

    button {
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 500;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }

    button:hover {
      background: var(--surface-muted);
      border-color: var(--accent);
    }

    button.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 16px;
    }

    .kpi-label {
      font-size: 12px;
      color: var(--muted);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .kpi-value {
      font-size: 1.65rem;
      font-weight: 700;
      margin: 4px 0;
      font-variant-numeric: tabular-nums;
    }

    .kpi-sub {
      font-size: 12px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    .progress-track {
      height: 6px;
      border-radius: 999px;
      background: var(--surface-muted);
      overflow: hidden;
      margin-top: 8px;
    }

    .progress-fill {
      height: 100%;
      background: var(--pass);
      width: var(--pass-pct, 0%);
    }

    .viz-grid {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      gap: 14px;
      margin-bottom: 20px;
    }

    @media (max-width: 960px) {
      .viz-grid { grid-template-columns: 1fr; }
    }

    h2.section-title {
      margin: 0 0 12px;
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .suite-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(215px, 1fr));
      gap: 8px;
    }

    .suite-btn {
      text-align: left;
      justify-content: space-between;
      padding: 9px 12px;
      border-radius: 9px;
      width: 100%;
    }

    .suite-name {
      font-weight: 600;
      font-size: 12.5px;
      display: block;
      margin-bottom: 2px;
    }

    .suite-meta {
      font-size: 11.5px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    .latency-bars {
      display: flex;
      align-items: flex-end;
      gap: 4px;
      height: 148px;
      padding: 12px 6px 4px;
      overflow-x: auto;
      border-bottom: 1px solid var(--border);
    }

    .lat-bar-btn {
      flex: 1 0 14px;
      max-width: 28px;
      height: 100%;
      padding: 0;
      border: 0;
      background: transparent;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      align-items: center;
      border-radius: 4px;
    }

    .lat-bar-btn:hover {
      background: var(--surface-muted);
    }

    .lat-bar-fill {
      width: 100%;
      min-height: 4px;
      height: var(--bar-h, 10%);
      border-radius: 4px 4px 0 0;
      background: var(--accent);
      transition: opacity 0.15s ease;
    }

    .lat-bar-fill.fail { background: var(--fail); }

    .lat-caption {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: var(--muted);
      margin-top: 8px;
      min-height: 18px;
    }

    search.filter-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px 14px;
      margin-bottom: 14px;
    }

    .filter-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    input[type="search"] {
      min-width: 260px;
    }

    .table-wrap {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
    }

    th {
      font-size: 11.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      padding: 11px 12px;
      border-bottom: 1px solid var(--border);
      background: var(--surface-muted);
      white-space: nowrap;
    }

    td {
      padding: 11px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
      font-variant-numeric: tabular-nums;
    }

    tbody tr {
      cursor: pointer;
      transition: background-color 0.12s ease;
    }

    tbody tr:hover, tbody tr:focus-visible {
      background: var(--accent-soft);
      outline: none;
    }

    tbody tr:last-child td { border-bottom: 0; }

    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }

    .badge-PASS { background: var(--pass-bg); color: var(--pass); }
    .badge-FAIL { background: var(--fail-bg); color: var(--fail); }
    .badge-SKIP { background: var(--warn-bg); color: var(--warn); }

    .chip {
      display: inline-block;
      padding: 1px 7px;
      border-radius: 6px;
      font-size: 11.5px;
      background: var(--surface-muted);
      border: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      margin: 2px 4px 2px 0;
    }

    .chip-accent {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
    }

    .test-title {
      font-weight: 600;
      margin-bottom: 2px;
    }

    .test-detail {
      font-size: 12px;
      color: var(--muted);
    }

    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
    }

    dialog#inspector-dialog {
      width: min(980px, 94vw);
      max-height: 88vh;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 0;
      background: var(--surface);
      color: var(--text);
      box-shadow: 0 24px 48px rgba(0, 0, 0, 0.35);
    }

    dialog#inspector-dialog::backdrop {
      background-color: rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(2px);
    }

    .dialog-shell {
      display: flex;
      flex-direction: column;
      max-height: 88vh;
    }

    .dialog-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }

    .dialog-tabs {
      display: flex;
      gap: 6px;
      padding: 10px 20px;
      border-bottom: 1px solid var(--border);
      background: var(--surface-muted);
      overflow-x: auto;
    }

    .dialog-body {
      padding: 18px 20px 24px;
      overflow-y: auto;
    }

    .kv-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
      gap: 10px;
      margin-top: 12px;
    }

    .kv-box {
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 9px 11px;
    }

    .kv-k {
      font-size: 11px;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }

    .kv-v {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      font-weight: 600;
      margin-top: 2px;
      word-break: break-all;
    }

    .code-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin: 12px 0 6px;
    }

    pre {
      margin: 0;
      padding: 12px 14px;
      border-radius: 10px;
      background: #0d1117;
      color: #e6edf3;
      color-scheme: dark;
      border: 1px solid var(--border);
      overflow-x: auto;
      font-size: 12.5px;
      line-height: 1.45;
    }

    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="container">
    <header class="top-bar">
      <div>
        <h1 id="report-heading">__REPORT_TITLE__</h1>
        <div class="meta-pills" id="meta-pills"></div>
      </div>
      <div class="header-actions">
        <button type="button" id="btn-reset-filters">Reset Filters</button>
        <button type="button" id="btn-export-json">Export JSON</button>
        <button type="button" id="btn-theme-toggle" aria-label="Toggle color theme">Switch Theme</button>
      </div>
    </header>

    <main>
      <section class="kpi-grid" id="kpi-grid" aria-label="Verification Summary Metrics"></section>

      <section class="viz-grid" aria-label="Suite Breakdown and Latency Chart">
        <div class="card">
          <h2 class="section-title">
            <span>Capability Suites (click to filter)</span>
            <span class="mono" id="active-suite-label">All Suites</span>
          </h2>
          <div class="suite-grid" id="suite-grid"></div>
        </div>
        <div class="card">
          <h2 class="section-title">
            <span>End-to-End Request Latency (click bar to inspect)</span>
            <span class="mono" id="lat-stats-label"></span>
          </h2>
          <div class="latency-bars" id="latency-bars" role="list" aria-label="Latency per HTTP test"></div>
          <div class="lat-caption" id="lat-caption">
            <span>Hover or focus any bar to preview latency; click to inspect full payload &amp; headers.</span>
          </div>
        </div>
      </section>

      <search class="filter-bar">
        <div class="filter-group">
          <label for="search-input" class="kpi-label">Search</label>
          <input type="search" id="search-input" placeholder="Filter by test, path, model, header, payload... (press /)">
        </div>
        <div class="filter-group" id="status-filters" aria-label="Filter by status"></div>
        <div class="filter-group" id="proxy-filters" aria-label="Filter by proxy"></div>
        <div class="filter-group">
          <label for="sort-select" class="kpi-label">Sort</label>
          <select id="sort-select">
            <option value="id-asc">Execution Order</option>
            <option value="lat-desc">Latency: Slowest → Fastest</option>
            <option value="lat-asc">Latency: Fastest → Slowest</option>
            <option value="cost-desc">Cost: Highest → Lowest</option>
            <option value="tok-desc">Tokens: Highest → Lowest</option>
          </select>
        </div>
      </search>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Status</th>
              <th>Proxy</th>
              <th>Suite</th>
              <th>Test Case &amp; Governance Signals</th>
              <th>Endpoint</th>
              <th>HTTP</th>
              <th>Tokens</th>
              <th>Cost (USD)</th>
              <th>Latency</th>
            </tr>
          </thead>
          <tbody id="results-tbody"></tbody>
        </table>
      </div>
    </main>
  </div>

  <dialog id="inspector-dialog" closedby="any" aria-labelledby="dialog-title">
    <div class="dialog-shell">
      <div class="dialog-header">
        <div>
          <div id="dialog-badges" style="margin-bottom:6px;"></div>
          <h2 id="dialog-title" style="margin:0;font-size:1.15rem;">Test Details</h2>
          <div id="dialog-subtitle" class="test-detail mono" style="margin-top:4px;"></div>
        </div>
        <div class="header-actions">
          <button type="button" id="btn-prev-test" aria-label="Previous test">← Prev</button>
          <button type="button" id="btn-next-test" aria-label="Next test">Next →</button>
          <form method="dialog" style="margin:0;">
            <button type="submit">Close (Esc)</button>
          </form>
        </div>
      </div>
      <div class="dialog-tabs" role="tablist" aria-label="Inspector views">
        <button type="button" class="tab-btn active" data-tab="overview">Telemetry &amp; Governance</button>
        <button type="button" class="tab-btn" data-tab="request">Request &amp; curl</button>
        <button type="button" class="tab-btn" data-tab="response">Response / SSE Stream</button>
        <button type="button" class="tab-btn" data-tab="headers">HTTP Headers</button>
      </div>
      <div class="dialog-body">
        <div id="tab-overview" class="tab-pane"></div>
        <div id="tab-request" class="tab-pane hidden"></div>
        <div id="tab-response" class="tab-pane hidden"></div>
        <div id="tab-headers" class="tab-pane hidden"></div>
      </div>
    </div>
  </dialog>

  <script id="report-data" type="application/json">__REPORT_DATA_JSON__</script>
  <script>
    (function () {
      const DATA = JSON.parse(document.getElementById("report-data").textContent);
      const state = {
        query: "",
        status: "ALL",
        proxy: "ALL",
        suite: "ALL",
        sort: "id-asc",
        filtered: [],
        activeIndex: -1,
        activeTab: "overview"
      };

      const esc = (s) => String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

      const prettyJson = (raw) => {
        if (!raw) return "";
        const trimmed = String(raw).trim();
        if (!trimmed) return "";
        try {
          return JSON.stringify(JSON.parse(trimmed), null, 2);
        } catch (_) {
          return String(raw);
        }
      };

      // Mandatory Safari fallback for <dialog closedby="any">
      const dialog = document.getElementById("inspector-dialog");
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        dialog.addEventListener("click", (event) => {
          if (event.target !== dialog) return;
          const rect = dialog.getBoundingClientRect();
          const inside = (
            rect.top <= event.clientY &&
            event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX &&
            event.clientX <= rect.left + rect.width
          );
          if (!inside) dialog.close();
        });
      }

      // 2-state comfort theme toggle (Modern Web Guidance)
      const themeBtn = document.getElementById("btn-theme-toggle");
      const metaScheme = document.querySelector('meta[name="color-scheme"]');
      const isDarkNow = () => {
        if (document.documentElement.classList.contains("theme-dark")) return true;
        if (document.documentElement.classList.contains("theme-light")) return false;
        return window.matchMedia("(prefers-color-scheme: dark)").matches;
      };
      const syncThemeLabel = () => {
        themeBtn.textContent = isDarkNow() ? "Light Mode" : "Dark Mode";
      };
      syncThemeLabel();
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeLabel);
      themeBtn.addEventListener("click", () => {
        const target = isDarkNow() ? "light" : "dark";
        document.documentElement.classList.remove("theme-light", "theme-dark");
        document.documentElement.classList.add("theme-" + target);
        metaScheme.content = target;
        localStorage.setItem("apigee-report-color-scheme", target);
        syncThemeLabel();
      });

      // Render header metadata
      const S = DATA.summary;
      const pills = [
        `Org: ${DATA.organization}`,
        `Env: ${DATA.environment}`,
        DATA.gateway_host ? `Host: ${DATA.gateway_host}` : "",
        `Generated: ${DATA.generated_at}`
      ].filter(Boolean);
      document.getElementById("meta-pills").innerHTML = pills.map(p => `<span class="meta-pill">${esc(p)}</span>`).join("");

      // Render KPI cards
      document.getElementById("kpi-grid").innerHTML = `
        <div class="card">
          <div class="kpi-label">Pass Rate</div>
          <div class="kpi-value" style="color:${S.failed === 0 ? "var(--pass)" : "var(--fail)"}">${S.pass_rate_pct}%</div>
          <div class="kpi-sub">${S.passed} passed · ${S.failed} failed · ${S.skipped} skipped (${S.total} total)</div>
          <div class="progress-track"><div class="progress-fill" style="--pass-pct:${S.pass_rate_pct}%"></div></div>
        </div>
        <div class="card">
          <div class="kpi-label">Gateway Latency</div>
          <div class="kpi-value">${S.avg_latency_ms} ms</div>
          <div class="kpi-sub">Average · p95: ${S.p95_latency_ms} ms</div>
        </div>
        <div class="card">
          <div class="kpi-label">Governed LLM Tokens</div>
          <div class="kpi-value">${S.total_tokens.toLocaleString()}</div>
          <div class="kpi-sub">Prompt: ${S.prompt_tokens.toLocaleString()} · Output/Thinking: ${S.completion_tokens.toLocaleString()}</div>
        </div>
        <div class="card">
          <div class="kpi-label">KVM FinOps Spend</div>
          <div class="kpi-value">$${S.total_cost_usd.toFixed(5)}</div>
          <div class="kpi-sub">Real-time rate-card costing + micro-dollar caps</div>
        </div>
        <div class="card">
          <div class="kpi-label">Resilience &amp; Guardrails</div>
          <div class="kpi-value">${S.security_and_budget_blocks + S.failover_recoveries + S.auto_routed_tests}</div>
          <div class="kpi-sub">${S.auto_routed_tests} auto-routed · ${S.failover_recoveries} 503 failovers · ${S.security_and_budget_blocks} blocks</div>
        </div>
      `;

      document.getElementById("lat-stats-label").textContent = `avg ${S.avg_latency_ms} ms · p95 ${S.p95_latency_ms} ms`;

      // Render Suite buttons
      const suiteGrid = document.getElementById("suite-grid");
      const renderSuites = () => {
        suiteGrid.innerHTML = DATA.suites.map(st => {
          const active = state.suite === st.suite ? "active" : "";
          const badgeCls = st.failed > 0 ? "badge-FAIL" : "badge-PASS";
          return `
            <button type="button" class="suite-btn ${active}" data-suite="${esc(st.suite)}">
              <span>
                <span class="suite-name">${esc(st.suite)}</span>
                <span class="suite-meta">${st.passed}/${st.total} passed · avg ${st.avg_ms} ms</span>
              </span>
              <span class="badge ${badgeCls}">${st.failed > 0 ? st.failed + " FAIL" : "100%"}</span>
            </button>
          `;
        }).join("");
        document.getElementById("active-suite-label").textContent = state.suite === "ALL" ? "All Suites" : state.suite;
        suiteGrid.querySelectorAll(".suite-btn").forEach(btn => {
          btn.addEventListener("click", () => {
            const s = btn.getAttribute("data-suite");
            state.suite = state.suite === s ? "ALL" : s;
            renderAll();
          });
        });
      };

      // Status & Proxy filter buttons
      const renderFilterPills = () => {
        const statuses = [
          ["ALL", `All (${S.total})`],
          ["PASS", `Passed (${S.passed})`],
          ["FAIL", `Failed (${S.failed})`],
          ...(S.skipped > 0 ? [["SKIP", `Skipped (${S.skipped})`]] : [])
        ];
        const statusWrap = document.getElementById("status-filters");
        statusWrap.innerHTML = statuses.map(([val, label]) =>
          `<button type="button" class="${state.status === val ? "active" : ""}" data-status="${val}">${esc(label)}</button>`
        ).join("");
        statusWrap.querySelectorAll("button").forEach(b => {
          b.addEventListener("click", () => {
            state.status = b.getAttribute("data-status");
            renderAll();
          });
        });

        const proxyWrap = document.getElementById("proxy-filters");
        if (DATA.proxies.length > 1) {
          const items = [["ALL", "All Proxies"], ...DATA.proxies.map(p => [p.proxy, `${p.proxy} (${p.passed}/${p.total})`])];
          proxyWrap.innerHTML = items.map(([val, label]) =>
            `<button type="button" class="${state.proxy === val ? "active" : ""}" data-proxy="${esc(val)}">${esc(label)}</button>`
          ).join("");
          proxyWrap.querySelectorAll("button").forEach(b => {
            b.addEventListener("click", () => {
              state.proxy = b.getAttribute("data-proxy");
              renderAll();
            });
          });
        } else {
          proxyWrap.innerHTML = "";
        }
      };

      const renderLatencyChart = () => {
        const barsEl = document.getElementById("latency-bars");
        const captionEl = document.getElementById("lat-caption");
        const httpTests = state.filtered.filter(t => t.method !== "CHECK");
        if (!httpTests.length) {
          barsEl.innerHTML = `<span class="kpi-sub">No HTTP requests match current filter.</span>`;
          return;
        }
        const maxLat = Math.max(100, ...httpTests.map(t => t.latency_ms || 1));
        barsEl.innerHTML = httpTests.map(t => {
          const pct = Math.max(5, Math.round(((t.latency_ms || 0) / maxLat) * 100));
          const failCls = t.status === "FAIL" ? "fail" : "";
          return `
            <button type="button" class="lat-bar-btn" role="listitem" data-id="${t.id}" aria-label="Test #${t.id}: ${esc(t.title)} (${t.latency_ms} ms)">
              <span class="lat-bar-fill ${failCls}" style="--bar-h:${pct}%"></span>
            </button>
          `;
        }).join("");

        barsEl.querySelectorAll(".lat-bar-btn").forEach(btn => {
          const id = Number(btn.getAttribute("data-id"));
          const test = DATA.tests.find(x => x.id === id);
          const showPreview = () => {
            if (test) {
              captionEl.innerHTML = `<span><strong>#${test.id} ${esc(test.title)}</strong></span><span class="mono">${test.method} ${esc(test.path)} · HTTP ${test.http_code} · ${test.latency_ms} ms</span>`;
            }
          };
          btn.addEventListener("mouseenter", showPreview);
          btn.addEventListener("focus", showPreview);
          btn.addEventListener("click", () => openInspectorById(id));
        });
      };

      const buildSignalsHtml = (t) => {
        const g = t.gateway || {};
        const chips = [];
        if (g.model) chips.push(`<span class="chip">${esc(g.model)}</span>`);
        if (g.provider) chips.push(`<span class="chip">${esc(g.provider)}</span>`);
        if (g["auto-routed"] === "true") chips.push(`<span class="chip chip-accent">auto → ${esc(g["router-category"] || "routed")}</span>`);
        if (g["routing-tier"]) chips.push(`<span class="chip chip-accent">tier:${esc(g["routing-tier"])}</span>`);
        if (g["canary-bucket"]) chips.push(`<span class="chip chip-accent">${esc(g["canary-bucket"])}</span>`);
        if (g.fallback === "true") chips.push(`<span class="chip chip-accent">fallback (${esc(g["fallback-reason"] || "5xx")})</span>`);
        if (g["budget-warning"] === "true") chips.push(`<span class="chip chip-accent">budget-warn</span>`);
        if (g["mcp-operation"]) chips.push(`<span class="chip chip-accent">${esc(g["mcp-operation"])}</span>`);
        if (g.limit) chips.push(`<span class="chip chip-accent">limit:${esc(g.limit)}</span>`);
        return chips.join("");
      };

      const renderTable = () => {
        const q = state.query.trim().toLowerCase();
        let list = DATA.tests.filter(t => {
          if (state.status !== "ALL" && t.status !== state.status) return false;
          if (state.proxy !== "ALL" && t.proxy !== state.proxy) return false;
          if (state.suite !== "ALL" && t.suite !== state.suite) return false;
          if (q) {
            const hay = [
              t.id, t.title, t.detail, t.proxy, t.suite, t.method, t.path, t.http_code,
              JSON.stringify(t.gateway || {}), t.request_body, t.response_body
            ].join(" ").toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        list = list.slice().sort((a, b) => {
          if (state.sort === "lat-desc") return (b.latency_ms || 0) - (a.latency_ms || 0);
          if (state.sort === "lat-asc") return (a.latency_ms || 0) - (b.latency_ms || 0);
          if (state.sort === "cost-desc") return (b.cost_usd || 0) - (a.cost_usd || 0);
          if (state.sort === "tok-desc") return (b.total_tokens || 0) - (a.total_tokens || 0);
          return a.id - b.id;
        });
        state.filtered = list;

        const tbody = document.getElementById("results-tbody");
        if (!list.length) {
          tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:28px;color:var(--muted);">No test cases match your current search or filter criteria.</td></tr>`;
          return;
        }

        tbody.innerHTML = list.map((t, idx) => `
          <tr tabindex="0" data-idx="${idx}" aria-label="Inspect test ${t.id}: ${esc(t.title)}">
            <td class="mono">${t.id}</td>
            <td><span class="badge badge-${esc(t.status)}">${esc(t.status)}</span></td>
            <td><span class="chip">${esc(t.proxy)}</span></td>
            <td>${esc(t.suite)}</td>
            <td>
              <div class="test-title">${esc(t.title)}</div>
              <div class="test-detail">${esc(t.detail)}</div>
              <div style="margin-top:4px;">${buildSignalsHtml(t)}</div>
            </td>
            <td class="mono">${esc(t.method)} ${esc(t.path)}</td>
            <td class="mono">${t.method === "CHECK" ? "—" : t.http_code}</td>
            <td class="mono">${t.total_tokens ? t.total_tokens.toLocaleString() : "—"}</td>
            <td class="mono">${t.cost_usd ? "$" + t.cost_usd.toFixed(6) : "—"}</td>
            <td class="mono">${t.latency_ms ? t.latency_ms + " ms" : "—"}</td>
          </tr>
        `).join("");

        tbody.querySelectorAll("tr[data-idx]").forEach(row => {
          const idx = Number(row.getAttribute("data-idx"));
          row.addEventListener("click", () => openInspector(idx));
          row.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openInspector(idx);
            }
          });
        });
      };

      const renderAll = () => {
        renderSuites();
        renderFilterPills();
        renderTable();
        renderLatencyChart();
      };

      const setTab = (tabName) => {
        state.activeTab = tabName;
        document.querySelectorAll(".tab-btn").forEach(b => {
          b.classList.toggle("active", b.getAttribute("data-tab") === tabName);
        });
        ["overview", "request", "response", "headers"].forEach(name => {
          document.getElementById("tab-" + name).classList.toggle("hidden", name !== tabName);
        });
      };

      document.querySelectorAll(".tab-btn").forEach(btn => {
        btn.addEventListener("click", () => setTab(btn.getAttribute("data-tab")));
      });

      const bindCopyButtons = (root) => {
        root.querySelectorAll("button[data-copy-target]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const targetId = btn.getAttribute("data-copy-target");
            const el = document.getElementById(targetId);
            if (!el) return;
            try {
              await navigator.clipboard.writeText(el.textContent);
              const prev = btn.textContent;
              btn.textContent = "Copied!";
              setTimeout(() => { btn.textContent = prev; }, 1400);
            } catch (_) {}
          });
        });
      };

      const openInspectorById = (id) => {
        const idx = state.filtered.findIndex(t => t.id === id);
        if (idx !== -1) openInspector(idx);
      };

      const openInspector = (idx) => {
        if (idx < 0 || idx >= state.filtered.length) return;
        state.activeIndex = idx;
        const t = state.filtered[idx];
        const g = t.gateway || {};

        document.getElementById("dialog-badges").innerHTML = `
          <span class="badge badge-${esc(t.status)}">${esc(t.status)}</span>
          <span class="chip">${esc(t.proxy)}</span>
          <span class="chip">${esc(t.suite)}</span>
          ${t.method !== "CHECK" ? `<span class="chip">HTTP ${t.http_code}</span>` : ""}
          ${t.latency_ms ? `<span class="chip">${t.latency_ms} ms</span>` : ""}
        `;
        document.getElementById("dialog-title").textContent = `#${t.id} — ${t.title}`;
        document.getElementById("dialog-subtitle").textContent = t.url ? `${t.method} ${t.url}` : t.detail;

        document.getElementById("btn-prev-test").disabled = idx === 0;
        document.getElementById("btn-next-test").disabled = idx === state.filtered.length - 1;

        // Overview tab
        const gwEntries = Object.entries(g);
        const kvHtml = gwEntries.length
          ? `<div class="kv-grid">${gwEntries.map(([k, v]) => `
              <div class="kv-box">
                <div class="kv-k">x-gateway-${esc(k)}</div>
                <div class="kv-v">${esc(v)}</div>
              </div>`).join("")}</div>`
          : `<p class="kpi-sub" style="margin-top:12px;">No <code>x-gateway-*</code> response headers on this check (e.g., pre-target auth/Model Armor block or control-plane check).</p>`;

        document.getElementById("tab-overview").innerHTML = `
          <div class="card" style="background:var(--surface-muted);">
            <div class="kpi-label">Assertion Result</div>
            <div style="font-weight:600;margin-top:4px;">${esc(t.detail)}</div>
          </div>
          ${kvHtml}
        `;

        // Request & curl tab
        document.getElementById("tab-request").innerHTML = `
          ${t.curl ? `
            <div class="code-header">
              <span class="kpi-label">Reproducible curl Command</span>
              <button type="button" data-copy-target="code-curl">Copy curl</button>
            </div>
            <pre tabindex="0"><code id="code-curl">${esc(t.curl)}</code></pre>
          ` : ""}
          <div class="code-header">
            <span class="kpi-label">Request Payload</span>
            ${t.request_body ? `<button type="button" data-copy-target="code-req">Copy JSON</button>` : ""}
          </div>
          <pre tabindex="0"><code id="code-req">${esc(prettyJson(t.request_body) || "(empty request body)")}</code></pre>
        `;
        bindCopyButtons(document.getElementById("tab-request"));

        // Response tab
        document.getElementById("tab-response").innerHTML = `
          <div class="code-header">
            <span class="kpi-label">Response Payload / SSE Stream Capture</span>
            ${t.response_body ? `<button type="button" data-copy-target="code-resp">Copy Output</button>` : ""}
          </div>
          <pre tabindex="0"><code id="code-resp">${esc(prettyJson(t.response_body) || "(empty response body)")}</code></pre>
        `;
        bindCopyButtons(document.getElementById("tab-response"));

        // Headers tab
        document.getElementById("tab-headers").innerHTML = `
          <div class="code-header">
            <span class="kpi-label">Raw HTTP Response Headers</span>
            ${t.response_headers ? `<button type="button" data-copy-target="code-hdrs">Copy Headers</button>` : ""}
          </div>
          <pre tabindex="0"><code id="code-hdrs">${esc(t.response_headers || "(no HTTP headers recorded)")}</code></pre>
        `;
        bindCopyButtons(document.getElementById("tab-headers"));

        if (!dialog.open) {
          setTab("overview");
          dialog.showModal();
        }
      };

      document.getElementById("btn-prev-test").addEventListener("click", () => openInspector(state.activeIndex - 1));
      document.getElementById("btn-next-test").addEventListener("click", () => openInspector(state.activeIndex + 1));

      dialog.addEventListener("keydown", (e) => {
        if (e.key === "ArrowLeft" && state.activeIndex > 0) openInspector(state.activeIndex - 1);
        if (e.key === "ArrowRight" && state.activeIndex < state.filtered.length - 1) openInspector(state.activeIndex + 1);
      });

      const searchInput = document.getElementById("search-input");
      searchInput.addEventListener("input", () => {
        state.query = searchInput.value;
        renderAll();
      });

      window.addEventListener("keydown", (e) => {
        if (e.key === "/" && !dialog.open && document.activeElement !== searchInput) {
          e.preventDefault();
          searchInput.focus();
        }
      });

      document.getElementById("sort-select").addEventListener("change", (e) => {
        state.sort = e.target.value;
        renderAll();
      });

      document.getElementById("btn-reset-filters").addEventListener("click", () => {
        state.query = "";
        state.status = "ALL";
        state.proxy = "ALL";
        state.suite = "ALL";
        state.sort = "id-asc";
        searchInput.value = "";
        document.getElementById("sort-select").value = "id-asc";
        renderAll();
      });

      document.getElementById("btn-export-json").addEventListener("click", () => {
        const blob = new Blob([JSON.stringify(DATA, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "apigee-ai-gateway-test-results.json";
        a.click();
        URL.revokeObjectURL(a.href);
      });

      renderAll();
    })();
  </script>
</body>
</html>
"""

if __name__ == "__main__":
    main()
