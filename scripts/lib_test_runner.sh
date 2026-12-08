#!/usr/bin/env bash
# Shared HTTP & telemetry test runner library for Apigee AI Gateway E2E verification scripts.
# Records structured per-test JSONL records (latency, status, request, response, headers, x-gateway-* telemetry)
# consumed by scripts/generate_test_report.py to produce an interactive HTML report.

REPORT_DIR="${REPORT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/reports}"
mkdir -p "${REPORT_DIR}"
REPORT_JSONL="${REPORT_JSONL:-${REPORT_DIR}/test-results.jsonl}"
REPORT_HTML="${REPORT_HTML:-${REPORT_DIR}/test-report.html}"
REPORT_JSON="${REPORT_JSON:-${REPORT_DIR}/test-results.json}"

# Last HTTP call state populated by http_call
LAST_CODE=""
LAST_LATENCY_MS="0"
LAST_HDR_FILE=""
LAST_BODY_FILE=""
LAST_METHOD=""
LAST_URL=""
LAST_REQ_BODY=""
LAST_CURL_CMD=""

init_report_jsonl() {
  if [ "${APPEND_REPORT:-false}" != "true" ]; then
    : > "${REPORT_JSONL}"
  fi
}

cleanup_last_http() {
  [ -n "${LAST_HDR_FILE:-}" ] && rm -f "${LAST_HDR_FILE}" || true
  [ -n "${LAST_BODY_FILE:-}" ] && rm -f "${LAST_BODY_FILE}" || true
  LAST_HDR_FILE=""
  LAST_BODY_FILE=""
}

hdr_val() {
  local file="$1" name="$2"
  [ -f "$file" ] || return 0
  grep -i "^${name}:" "$file" | head -n 1 | cut -d':' -f2- | sed 's/^[[:space:]]*//;s/\r$//' || true
}

# Usage:
#   http_call METHOD URL BODY_STRING [STREAM_BOOL] [HEADER_1] [HEADER_2] ...
http_call() {
  cleanup_last_http
  local method="$1"
  local url="$2"
  local body="$3"
  local is_stream="${4:-false}"
  shift 4 || true

  LAST_METHOD="$method"
  LAST_URL="$url"
  LAST_REQ_BODY="$body"
  LAST_HDR_FILE="$(mktemp)"
  LAST_BODY_FILE="$(mktemp)"

  local curl_args=(-4 -s -D "$LAST_HDR_FILE" -o "$LAST_BODY_FILE" -w "%{http_code} %{time_total}" -X "$method")
  if [ "$is_stream" = "true" ]; then
    curl_args=(-4 -sN -D "$LAST_HDR_FILE" -o "$LAST_BODY_FILE" -w "%{http_code} %{time_total}" -X "$method")
  fi

  local display_hdrs=""
  local h
  for h in "$@"; do
    curl_args+=(-H "$h")
    # Mask secret header values in reproducible curl snippet
    local h_masked
    h_masked="$(printf '%s' "$h" | sed -E \
      -e 's/^([Aa]uthorization:[[:space:]]*[Bb]earer[[:space:]]+).*/\1$API_KEY/' \
      -e 's/^([Xx]-[Aa]pi-?[Kk]ey:[[:space:]]*).*/\1$API_KEY/' \
      -e 's/^([Aa]pi-[Kk]ey:[[:space:]]*).*/\1$API_KEY/' \
      -e 's/^([Xx]-[Gg]oog-[Aa]pi-[Kk]ey:[[:space:]]*).*/\1$API_KEY/')"
    display_hdrs="${display_hdrs} \\\n  -H \"${h_masked}\""
  done

  if [ -n "$body" ]; then
    curl_args+=(-d "$body")
  fi

  local stream_flag=""
  [ "$is_stream" = "true" ] && stream_flag="-N "
  if [ -n "$body" ]; then
    LAST_CURL_CMD="$(printf "curl %s-sS -X %s \"%s\"%b \\\\\n  -d '%s'" "$stream_flag" "$method" "$url" "$display_hdrs" "$body")"
  else
    LAST_CURL_CMD="$(printf "curl %s-sS -X %s \"%s\"%b" "$stream_flag" "$method" "$url" "$display_hdrs")"
  fi

  local metrics=""
  metrics="$(curl "${curl_args[@]}" "$url" 2>/dev/null || echo "000 0")"
  LAST_CODE="$(printf '%s' "$metrics" | awk '{print $1}')"
  local secs
  secs="$(printf '%s' "$metrics" | awk '{print $2}')"
  LAST_LATENCY_MS="$(python3 -c 'import sys; print(int(round(float(sys.argv[1])*1000)))' "${secs:-0}" 2>/dev/null || echo "0")"
}

# Usage:
#   record_http_result STATUS PROXY SUITE TITLE ASSERTION_DETAIL [EXPECTED_CODE]
record_http_result() {
  local status="$1"
  local proxy="$2"
  local suite="$3"
  local title="$4"
  local detail="$5"
  local expected="${6:-200}"

  python3 - "$REPORT_JSONL" "$status" "$proxy" "$suite" "$title" "$detail" "$expected" \
    "$LAST_METHOD" "$LAST_URL" "$LAST_CODE" "$LAST_LATENCY_MS" \
    "${LAST_HDR_FILE:-}" "${LAST_BODY_FILE:-}" "$LAST_REQ_BODY" "$LAST_CURL_CMD" <<'PY'
import datetime, json, os, re, sys

(
    out_jsonl, status, proxy, suite, title, detail, expected,
    method, url, code, latency_ms, hdr_file, body_file, req_body, curl_cmd
) = sys.argv[1:16]

raw_headers = ""
headers_map = {}
if hdr_file and os.path.isfile(hdr_file):
    raw_headers = open(hdr_file, "r", encoding="utf-8", errors="replace").read()
    for line in raw_headers.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            headers_map[k.strip().lower()] = v.strip()

raw_body = ""
if body_file and os.path.isfile(body_file):
    raw_body = open(body_file, "r", encoding="utf-8", errors="replace").read(16384)

for env_secret in ("API_KEY", "QUOTA_API_KEY", "BUDGET_TEST_API_KEY"):
    sv = os.environ.get(env_secret, "")
    if sv and len(sv) >= 8:
        raw_body = raw_body.replace(sv, "$API_KEY")
        raw_headers = raw_headers.replace(sv, "$API_KEY")
raw_body = re.sub(r"(Identifier\s*:\s*)[A-Za-z0-9_\-]{16,}", r"\1$API_KEY", raw_body, flags=re.I)

path_only = re.sub(r"^https?://[^/]+", "", url)
gw = {k[10:]: v for k, v in headers_map.items() if k.startswith("x-gateway-") and v != ""}

rec = {
    "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "status": status,
    "proxy": proxy,
    "suite": suite,
    "title": title,
    "detail": detail,
    "expected": expected,
    "method": method,
    "url": url,
    "path": path_only,
    "http_code": int(code) if code.isdigit() else 0,
    "latency_ms": int(latency_ms) if latency_ms.isdigit() else 0,
    "request_body": req_body,
    "response_body": raw_body,
    "response_headers": raw_headers,
    "curl": curl_cmd,
    "gateway": gw,
}
with open(out_jsonl, "a", encoding="utf-8") as f:
    f.write(json.dumps(rec) + "\n")
PY
}

# Usage for non-HTTP checks (Cloud Logging, Apigee Analytics Custom Report, etc.):
#   record_custom_result STATUS PROXY SUITE TITLE DETAIL EVIDENCE_TEXT [LATENCY_MS]
record_custom_result() {
  local status="$1"
  local proxy="$2"
  local suite="$3"
  local title="$4"
  local detail="$5"
  local evidence="${6:-}"
  local latency_ms="${7:-0}"

  python3 - "$REPORT_JSONL" "$status" "$proxy" "$suite" "$title" "$detail" "$evidence" "$latency_ms" <<'PY'
import datetime, json, sys

out_jsonl, status, proxy, suite, title, detail, evidence, latency_ms = sys.argv[1:9]
rec = {
    "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "status": status,
    "proxy": proxy,
    "suite": suite,
    "title": title,
    "detail": detail,
    "expected": "verified",
    "method": "CHECK",
    "url": "",
    "path": suite,
    "http_code": 200 if status == "PASS" else (0 if status == "SKIP" else 500),
    "latency_ms": int(latency_ms) if latency_ms.isdigit() else 0,
    "request_body": "",
    "response_body": evidence[:16384],
    "response_headers": "",
    "curl": "",
    "gateway": {},
}
with open(out_jsonl, "a", encoding="utf-8") as f:
    f.write(json.dumps(rec) + "\n")
PY
}
