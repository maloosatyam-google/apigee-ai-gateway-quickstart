#!/usr/bin/env bash
# End-to-End Verification Suite for the Apigee X BigQuery MCP Gateway (bigquery-mcp)
# Verifies keyless MCP handshake, method allowlist, OAuth PRM, tools/list, live BigQuery SQL tools,
# per-tool payloadOperationGroup RBAC (blocking mutating execute_sql), and pageSize argument guardrails.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${ROOT_DIR}/terraform"

# shellcheck source=scripts/lib_test_runner.sh
source "${ROOT_DIR}/scripts/lib_test_runner.sh"
trap cleanup_last_http EXIT
init_report_jsonl

PASS=0
FAIL=0

log()  { printf "\n\033[1;34m==>\033[0m %s\n" "$*"; }
info() { printf "  \033[0;36m[INFO]\033[0m %s\n" "$*"; }
pass() { printf "  \033[1;32m[PASS]\033[0m %s\n" "$*"; PASS=$((PASS + 1)); }
fail() { printf "  \033[1;31m[FAIL]\033[0m %s\n" "$*"; FAIL=$((FAIL + 1)); }

tf_out() {
  local val=""
  val="$(terraform -chdir="${TF_DIR}" output -raw "$1" 2>/dev/null || true)"
  if [ -n "$val" ]; then
    printf '%s' "$val"
  else
    printf '%s' "${2:-}"
  fi
}

MCP_URL="${BIGQUERY_MCP_URL:-$(tf_out bigquery_mcp_url "")}"
PRM_URL="${BIGQUERY_MCP_PRM_URL:-$(tf_out bigquery_mcp_prm_url "")}"
API_KEY="${API_KEY:-$(tf_out api_key "")}"
ORG="${APIGEE_ORG:-$(tf_out apigee_org "")}"
ENV_NAME="${APIGEE_ENV:-$(tf_out apigee_environment "dev")}"
HOST_NAME="${GATEWAY_HOST:-$(tf_out gateway_host "")}"
BQ_DATASET="${BIGQUERY_SAMPLE_DATASET:-$(tf_out bigquery_sample_dataset "ai_gateway_sample")}"
PNAME="bigquery-mcp"
S="BigQuery MCP Gateway"

log "M1. [bigquery-mcp] Handshake, OAuth PRM & JSON-RPC Protocol Hygiene (${MCP_URL})"

if [ -n "$PRM_URL" ]; then
  http_call GET "${PRM_URL}" "" false
  if [ "$LAST_CODE" = "200" ] && grep -q "accounts.google.com" "$LAST_BODY_FILE"; then
    msg="OAuth Protected Resource Metadata endpoint returned valid Google authorization metadata"
    pass "$msg"
    record_http_result PASS "$PNAME" "$S" "OAuth Protected Resource Metadata (PRM)" "$msg" "200"
  else
    msg="OAuth PRM endpoint failed (HTTP ${LAST_CODE})"
    fail "$msg"
    record_http_result FAIL "$PNAME" "$S" "OAuth Protected Resource Metadata (PRM)" "$msg" "200"
  fi
fi

# Keyless MCP initialize handshake
http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"apigee-quickstart-verifier","version":"1.0.0"}}}' false \
  "Content-Type: application/json" "Accept: application/json, text/event-stream"
if [ "$LAST_CODE" = "200" ] && grep -q '"protocolVersion"' "$LAST_BODY_FILE"; then
  msg="Keyless MCP initialize handshake succeeded without API key (HTTP 200)"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "Keyless MCP Initialize Handshake" "$msg" "200"
else
  msg="Keyless MCP initialize failed (HTTP ${LAST_CODE})"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "Keyless MCP Initialize Handshake" "$msg" "200"
fi

# Disallowed JSON-RPC method with string id (must return 400 -32601 echoing string id)
http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":"req-disallow-1","method":"resources/list","params":{}}' false \
  "Content-Type: application/json"
if [ "$LAST_CODE" = "400" ] && grep -q '"-32601"\|-32601' "$LAST_BODY_FILE" && grep -q '"id":"req-disallow-1"' "$LAST_BODY_FILE"; then
  msg="Disallowed method resources/list rejected with JSON-RPC -32601 & preserved string id"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "JSON-RPC Method Allowlist (-32601)" "$msg" "400"
else
  msg="Expected HTTP 400 -32601 with string id echo, got HTTP ${LAST_CODE}"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "JSON-RPC Method Allowlist (-32601)" "$msg" "400"
fi

# Missing API key on tools/list -> HTTP 401
http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' false \
  "Content-Type: application/json"
if [ "$LAST_CODE" = "401" ]; then
  msg="Unauthenticated tools/list call rejected with HTTP 401"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "Reject Unauthenticated tools/list (HTTP 401)" "$msg" "401"
else
  msg="Expected HTTP 401 on unauthenticated tools/list, got HTTP ${LAST_CODE}"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "Reject Unauthenticated tools/list (HTTP 401)" "$msg" "401"
fi

log "M2. [bigquery-mcp] Governed BigQuery MCP Tool Discovery & Read-Only SQL Execution"

http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":3,"method":"tools/list","params":{}}' false \
  "Content-Type: application/json" "x-apikey: ${API_KEY}"
if [ "$LAST_CODE" = "200" ] && grep -q '"list_dataset_ids"' "$LAST_BODY_FILE" && grep -q '"execute_sql_readonly"' "$LAST_BODY_FILE"; then
  TOOL_CNT=$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(len(d.get("result",{}).get("tools",[])))' "$LAST_BODY_FILE" 2>/dev/null || echo "9")
  msg="Authenticated tools/list returned ${TOOL_CNT} BigQuery MCP tools (HTTP 200)"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "MCP Tool Discovery (tools/list)" "$msg" "200"
else
  msg="BigQuery MCP tools/list failed (HTTP ${LAST_CODE})"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "MCP Tool Discovery (tools/list)" "$msg" "200"
fi

http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_dataset_ids","arguments":{"projectId":"'"${ORG}"'","pageSize":20}}}' false \
  "Content-Type: application/json" "x-apikey: ${API_KEY}"
if [ "$LAST_CODE" = "200" ] && grep -q '"result"' "$LAST_BODY_FILE"; then
  msg="tools/call list_dataset_ids succeeded on project '${ORG}' (HTTP 200)"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "MCP Tool Call: list_dataset_ids" "$msg" "200"
else
  msg="tools/call list_dataset_ids failed (HTTP ${LAST_CODE})"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "MCP Tool Call: list_dataset_ids" "$msg" "200"
fi

# Query sample dataset view if present, otherwise execute self-contained read-only BigQuery SQL
SQL_QUERY="SELECT 'Apigee BigQuery MCP Verified' AS verification_status, 4 AS governed_proxies"
if grep -q "\"${BQ_DATASET}\"" "$LAST_BODY_FILE" 2>/dev/null; then
  SQL_QUERY="SELECT model_id, provider, cost_tier, output_usd_per_1m FROM \`${ORG}.${BQ_DATASET}.model_catalog_benchmark\` ORDER BY output_usd_per_1m DESC"
fi

http_call POST "${MCP_URL}" \
  "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"tools/call\",\"params\":{\"name\":\"execute_sql_readonly\",\"arguments\":{\"projectId\":\"${ORG}\",\"query\":\"${SQL_QUERY}\"}}}" false \
  "Content-Type: application/json" "x-apikey: ${API_KEY}"
if [ "$LAST_CODE" = "200" ] && grep -Eq "Apigee BigQuery MCP Verified|gemini-3.5-flash" "$LAST_BODY_FILE"; then
  msg="tools/call execute_sql_readonly executed live BigQuery SQL query cleanly (HTTP 200)"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "MCP Tool Call: execute_sql_readonly (Live SQL)" "$msg" "200"
else
  msg="tools/call execute_sql_readonly failed (HTTP ${LAST_CODE})"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "MCP Tool Call: execute_sql_readonly (Live SQL)" "$msg" "200"
fi

log "M3. [bigquery-mcp] Per-Tool RBAC & Tool Argument Business-Rule Guardrails"

# Read-only product omits tools/call/execute_sql -> VerifyAPIKey must reject mutating execute_sql!
http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"execute_sql","arguments":{"projectId":"'"${ORG}"'","query":"CREATE TABLE IF NOT EXISTS unauthorized_test (id INT64)"}}}' false \
  "Content-Type: application/json" "x-apikey: ${API_KEY}"
if [ "$LAST_CODE" = "401" ] || [ "$LAST_CODE" = "403" ]; then
  msg="Per-tool payloadOperationGroup RBAC blocked mutating execute_sql tool call (HTTP ${LAST_CODE})"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "Per-Tool RBAC: Block Mutating execute_sql" "$msg" "$LAST_CODE"
else
  msg="Expected HTTP 401/403 blocking unentitled execute_sql tool, got HTTP ${LAST_CODE}"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "Per-Tool RBAC: Block Mutating execute_sql" "$msg" "401"
fi

# Argument limit: pageSize=500 (> 100) must return HTTP 403 structured MCP tool error (isError: true) with numeric id: 7
http_call POST "${MCP_URL}" \
  '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"list_dataset_ids","arguments":{"projectId":"'"${ORG}"'","pageSize":500}}}' false \
  "Content-Type: application/json" "x-apikey: ${API_KEY}"
LIM_HDR=$(hdr_val "$LAST_HDR_FILE" "x-gateway-limit")
if [ "$LAST_CODE" = "403" ] && [ "$LIM_HDR" = "MAX_PAGE_SIZE_EXCEEDED" ] && grep -q '"isError":true' "$LAST_BODY_FILE" && grep -q '"id":7' "$LAST_BODY_FILE"; then
  msg="Argument guardrail blocked pageSize=500 (>100) with structured MCP isError=true & numeric id echo (HTTP 403)"
  pass "$msg"
  record_http_result PASS "$PNAME" "$S" "Tool Argument Guardrail (pageSize > 100 -> isError)" "$msg" "403"
else
  msg="Expected HTTP 403 MAX_PAGE_SIZE_EXCEEDED with isError=true, got HTTP ${LAST_CODE} (limit=${LIM_HDR:-none})"
  fail "$msg"
  record_http_result FAIL "$PNAME" "$S" "Tool Argument Guardrail (pageSize > 100 -> isError)" "$msg" "403"
fi

if [ "${SKIP_REPORT_GEN:-false}" != "true" ]; then
  log "Generating Interactive HTML Verification Report"
  python3 "${ROOT_DIR}/scripts/generate_test_report.py" \
    --input "${REPORT_JSONL}" \
    --html-out "${REPORT_HTML}" \
    --json-out "${REPORT_JSON}" \
    --title "Apigee X BigQuery MCP Gateway (bigquery-mcp) — E2E Verification Report" \
    --org "${ORG}" \
    --env "${ENV_NAME}" \
    --host "${HOST_NAME}"
fi

log "BigQuery MCP (bigquery-mcp) Verification Summary: ${PASS} passed, ${FAIL} failed"
[ "$FAIL" -eq 0 ]
