locals {
  anthropic_quota_model = lower(split("@", replace(var.anthropic_model, "/-(\\d{8})$/", "@$1"))[0])
  ai_gateway_entitled_models = distinct([
    var.gemini_model,
    var.router_model,
    local.anthropic_quota_model,
    var.embedding_model,
    "auto",
    "gpt-4o",
    "claude-sonnet-4-5",
    "mistral-large-latest",
    "deepseek-chat",
  ])
}

# -----------------------------------------------------------------------------
# 1. Universal Multi-Provider AI Gateway Product (ai-gateway-v1)
#    Includes dynamic /auto routing, complexity tiers, canary split, automatic
#    429/5xx fallback, micro-dollar spend cap, and per-model LLM Token Quota.
# -----------------------------------------------------------------------------
resource "terraform_data" "ai_gateway_product" {
  triggers_replace = [
    google_apigee_organization.org.name,
    var.ai_gateway_api_product_name,
    jsonencode(keys(var.environments)),
    jsonencode(local.ai_gateway_entitled_models),
    var.gemini_model,
    var.router_model,
    local.anthropic_quota_model,
    var.embedding_model,
    tostring(var.ai_gateway_token_quota_limit),
    tostring(var.llm_token_quota_interval),
    var.llm_token_quota_time_unit,
    tostring(var.developer_budget_micros),
  ]

  input = {
    org             = google_apigee_organization.org.name
    product_name    = var.ai_gateway_api_product_name
    environments    = jsonencode(keys(var.environments))
    entitled_models = jsonencode(local.ai_gateway_entitled_models)
    gemini_model    = var.gemini_model
    router_model    = var.router_model
    anthropic_model = local.anthropic_quota_model
    quota_limit     = tostring(var.ai_gateway_token_quota_limit)
    quota_int       = tostring(var.llm_token_quota_interval)
    quota_unit      = var.llm_token_quota_time_unit
    budget_micros   = tostring(var.developer_budget_micros)
  }

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      set -euo pipefail
      TMP_RESP="$(mktemp)"
      TMP_BODY="$(mktemp)"
      trap 'rm -f "$TMP_RESP" "$TMP_BODY"' EXIT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token)}"
      URL="https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts"
      python3 - "$TMP_BODY" "${self.input.product_name}" '${self.input.environments}' '${self.input.entitled_models}' "${self.input.gemini_model}" "${self.input.router_model}" "${self.input.quota_limit}" "${self.input.quota_int}" "${self.input.quota_unit}" "${self.input.budget_micros}" <<'PY'
import json, sys

out_path, name, envs_json, models_json, gem, rtr, qlim, qint, qunit, budget = sys.argv[1:11]
envs = json.loads(envs_json)
models = json.loads(models_json)
cat_descs = {
    "coding": "writing, reviewing, or debugging code",
    "deep_reasoning": "multi-step analysis, math, architecture, or planning",
    "simple": "short factual Q&A, formatting, or chit-chat",
    "general": "everything else",
}
canary_rules = {
    gem: [
        {"model": gem, "weight": 90},
        {"model": rtr, "weight": 10},
    ]
}
product = {
    "name": name,
    "displayName": "Universal Multi-Provider AI Gateway Product",
    "description": f"Multi-provider AI Gateway product (OpenAI, Gemini, Claude, Embeddings, Responses, Auto-Routing, Canary, Fallback, Budget & Token Quota: {qlim} tokens / {qint} {qunit}).",
    "approvalType": "auto",
    "environments": envs,
    "attributes": [
        {"name": "access", "value": "private"},
        {"name": "routing.categories", "value": "coding,deep_reasoning,simple,general"},
        {"name": "routing.category_descriptions", "value": json.dumps(cat_descs)},
        {"name": "routing.fallback_category", "value": "general"},
        {"name": "routing.model.coding", "value": gem},
        {"name": "routing.model.deep_reasoning", "value": gem},
        {"name": "routing.model.simple", "value": rtr},
        {"name": "routing.model.general", "value": gem},
        {"name": "routing.tier.low", "value": rtr},
        {"name": "routing.tier.medium", "value": gem},
        {"name": "routing.tier.high", "value": gem},
        {"name": "routing.fallback_model", "value": rtr},
        {"name": "routing.canary.rules", "value": json.dumps(canary_rules)},
        {"name": "resilience.allow_fault_injection", "value": "true"},
        {"name": "developer.budget.limit", "value": budget},
        {"name": "developer.budget.interval", "value": "1"},
        {"name": "developer.budget.timeunit", "value": "month"},
        {"name": "developer.budget.warn_pct", "value": "80"},
    ],
    "operationGroup": {
        "operationConfigType": "proxy",
        "operationConfigs": [
            {
                "apiSource": "ai-gateway-v1",
                "operations": [{"resource": "/**", "methods": ["GET", "POST", "HEAD", "OPTIONS"]}],
            }
        ],
    },
    "llmOperationGroup": {
        "operationConfigs": [
            {
                "apiSource": "ai-gateway-v1",
                "llmOperations": [{"resource": "/**", "methods": ["POST"], "model": m}],
                "llmTokenQuota": {"limit": qlim, "interval": qint, "timeUnit": qunit},
            }
            for m in models
        ]
    },
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(product, f)
PY
      CODE=$(curl -4 -s --retry 3 --retry-delay 5 -o "$TMP_RESP" -w "%%{http_code}" -H "Authorization: Bearer $TOKEN" "$URL/${self.input.product_name}")
      if [ "$CODE" = "200" ]; then
        curl -4 -sf --retry 3 --retry-delay 5 -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL/${self.input.product_name}" >/dev/null
      else
        curl -4 -sf --retry 3 --retry-delay 5 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL" >/dev/null
      fi
    EOT
  }

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token 2>/dev/null || true)}"
      if [ -n "$TOKEN" ]; then
        curl -4 -s -X DELETE -H "Authorization: Bearer $TOKEN" \
          "https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts/${self.input.product_name}" >/dev/null || true
      fi
    EOT
  }

  depends_on = [google_apigee_api_deployment.proxies]
}

# -----------------------------------------------------------------------------
# 2. Vertex AI Gemini API Product (vertex-ai-v1) with LLM Token Quota
# -----------------------------------------------------------------------------
resource "terraform_data" "vertex_ai_product" {
  triggers_replace = [
    google_apigee_organization.org.name,
    var.vertex_api_product_name,
    jsonencode(keys(var.environments)),
    var.gemini_model,
    tostring(var.llm_token_quota_limit),
    tostring(var.llm_token_quota_interval),
    var.llm_token_quota_time_unit,
  ]

  input = {
    org          = google_apigee_organization.org.name
    product_name = var.vertex_api_product_name
    environments = jsonencode(keys(var.environments))
    gemini_model = var.gemini_model
    quota_limit  = tostring(var.llm_token_quota_limit)
    quota_int    = tostring(var.llm_token_quota_interval)
    quota_unit   = var.llm_token_quota_time_unit
  }

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      set -euo pipefail
      TMP_RESP="$(mktemp)"
      TMP_BODY="$(mktemp)"
      trap 'rm -f "$TMP_RESP" "$TMP_BODY"' EXIT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token)}"
      URL="https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts"
      python3 -c 'import json,sys; json.dump({"name":sys.argv[2],"displayName":f"Vertex AI Gemini Product ({sys.argv[3]})","description":f"API Product for vertex-ai-v1 with LLM Token Quota ({sys.argv[5]} tokens / {sys.argv[6]} {sys.argv[7]}).","approvalType":"auto","attributes":[{"name":"access","value":"private"}],"environments":json.loads(sys.argv[4]),"llmOperationGroup":{"operationConfigs":[{"apiSource":"vertex-ai-v1","llmOperations":[{"resource":f"/models/{sys.argv[3]}:*","methods":["POST"],"model":sys.argv[3]}],"llmTokenQuota":{"limit":sys.argv[5],"interval":sys.argv[6],"timeUnit":sys.argv[7]}}]}}, open(sys.argv[1],"w"))' "$TMP_BODY" "${self.input.product_name}" "${self.input.gemini_model}" '${self.input.environments}' "${self.input.quota_limit}" "${self.input.quota_int}" "${self.input.quota_unit}"
      CODE=$(curl -4 -s --retry 3 --retry-delay 5 -o "$TMP_RESP" -w "%%{http_code}" -H "Authorization: Bearer $TOKEN" "$URL/${self.input.product_name}")
      if [ "$CODE" = "200" ]; then
        curl -4 -sf --retry 3 --retry-delay 5 -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL/${self.input.product_name}" >/dev/null
      else
        curl -4 -sf --retry 3 --retry-delay 5 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL" >/dev/null
      fi
    EOT
  }

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token 2>/dev/null || true)}"
      if [ -n "$TOKEN" ]; then
        curl -4 -s -X DELETE -H "Authorization: Bearer $TOKEN" \
          "https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts/${self.input.product_name}" >/dev/null || true
      fi
    EOT
  }

  depends_on = [google_apigee_api_deployment.proxies]
}

# -----------------------------------------------------------------------------
# 3. Anthropic Claude API Product (anthropic-v1) with LLM Token Quota
# -----------------------------------------------------------------------------
resource "terraform_data" "anthropic_product" {
  triggers_replace = [
    google_apigee_organization.org.name,
    var.anthropic_api_product_name,
    jsonencode(keys(var.environments)),
    local.anthropic_quota_model,
    tostring(var.llm_token_quota_limit),
    tostring(var.llm_token_quota_interval),
    var.llm_token_quota_time_unit,
  ]

  input = {
    org             = google_apigee_organization.org.name
    product_name    = var.anthropic_api_product_name
    environments    = jsonencode(keys(var.environments))
    anthropic_model = local.anthropic_quota_model
    quota_limit     = tostring(var.llm_token_quota_limit)
    quota_int       = tostring(var.llm_token_quota_interval)
    quota_unit      = var.llm_token_quota_time_unit
  }

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      set -euo pipefail
      TMP_RESP="$(mktemp)"
      TMP_BODY="$(mktemp)"
      trap 'rm -f "$TMP_RESP" "$TMP_BODY"' EXIT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token)}"
      URL="https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts"
      python3 -c 'import json,sys; json.dump({"name":sys.argv[2],"displayName":f"Anthropic Claude Product ({sys.argv[3]})","description":f"API Product for anthropic-v1 with LLM Token Quota ({sys.argv[5]} tokens / {sys.argv[6]} {sys.argv[7]}).","approvalType":"auto","attributes":[{"name":"access","value":"private"}],"environments":json.loads(sys.argv[4]),"operationGroup":{"operationConfigs":[{"apiSource":"anthropic-v1","operations":[{"resource":"/**","methods":["GET","POST"]}]}],"operationConfigType":"proxy"},"llmOperationGroup":{"operationConfigs":[{"apiSource":"anthropic-v1","llmOperations":[{"resource":"/**","methods":["POST"],"model":sys.argv[3]}],"llmTokenQuota":{"limit":sys.argv[5],"interval":sys.argv[6],"timeUnit":sys.argv[7]}}]}}, open(sys.argv[1],"w"))' "$TMP_BODY" "${self.input.product_name}" "${self.input.anthropic_model}" '${self.input.environments}' "${self.input.quota_limit}" "${self.input.quota_int}" "${self.input.quota_unit}"
      CODE=$(curl -4 -s --retry 3 --retry-delay 5 -o "$TMP_RESP" -w "%%{http_code}" -H "Authorization: Bearer $TOKEN" "$URL/${self.input.product_name}")
      if [ "$CODE" = "200" ]; then
        curl -4 -sf --retry 3 --retry-delay 5 -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL/${self.input.product_name}" >/dev/null
      else
        curl -4 -sf --retry 3 --retry-delay 5 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL" >/dev/null
      fi
    EOT
  }

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token 2>/dev/null || true)}"
      if [ -n "$TOKEN" ]; then
        curl -4 -s -X DELETE -H "Authorization: Bearer $TOKEN" \
          "https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts/${self.input.product_name}" >/dev/null || true
      fi
    EOT
  }

  depends_on = [google_apigee_api_deployment.proxies]
}

# -----------------------------------------------------------------------------
# 4. BigQuery MCP Tools Product (bigquery-mcp) — Read-Only Tool Set & Quotas
#    Grants read-only BigQuery MCP tools (omitting execute_sql & cancel_job)
#    via payloadOperationGroup so mutating SQL/jobs are blocked at the gateway.
# -----------------------------------------------------------------------------
resource "terraform_data" "bigquery_mcp_product" {
  triggers_replace = [
    google_apigee_organization.org.name,
    var.bigquery_mcp_api_product_name,
    jsonencode(keys(var.environments)),
  ]

  input = {
    org          = google_apigee_organization.org.name
    product_name = var.bigquery_mcp_api_product_name
    environments = jsonencode(keys(var.environments))
  }

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      set -euo pipefail
      TMP_RESP="$(mktemp)"
      TMP_BODY="$(mktemp)"
      trap 'rm -f "$TMP_RESP" "$TMP_BODY"' EXIT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token)}"
      URL="https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts"
      python3 - "$TMP_BODY" "${self.input.product_name}" '${self.input.environments}' <<'PY'
import json, sys

out_path, name, envs_json = sys.argv[1:4]
envs = json.loads(envs_json)
readonly_ops = [
    ("tools/list", "30"),
    ("tools/call/list_dataset_ids", "20"),
    ("tools/call/get_dataset_info", "20"),
    ("tools/call/list_table_ids", "20"),
    ("tools/call/get_table_info", "20"),
    ("tools/call/execute_sql_readonly", "10"),
    ("tools/call/get_query_results", "20"),
    ("tools/call/get_job", "20"),
]
product = {
    "name": name,
    "displayName": "BigQuery MCP Tools Product (Read-Only)",
    "description": "Per-tool MCP governance for Google Cloud BigQuery MCP server (allows read-only discovery & execute_sql_readonly; blocks mutating execute_sql and cancel_job).",
    "approvalType": "auto",
    "environments": envs,
    "attributes": [
        {"name": "access", "value": "private"},
        {"name": "persona", "value": "AnalyticsReadOnly"},
    ],
    "payloadOperationGroup": {
        "operationConfigs": [
            {
                "apiSource": "bigquery-mcp",
                "operations": [{"operation": op}],
                "quota": {"limit": lim, "interval": "1", "timeUnit": "minute"},
            }
            for op, lim in readonly_ops
        ]
    },
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(product, f)
PY
      CODE=$(curl -4 -s --retry 3 --retry-delay 5 -o "$TMP_RESP" -w "%%{http_code}" -H "Authorization: Bearer $TOKEN" "$URL/${self.input.product_name}")
      if [ "$CODE" = "200" ]; then
        curl -4 -sf --retry 3 --retry-delay 5 -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL/${self.input.product_name}" >/dev/null
      else
        curl -4 -sf --retry 3 --retry-delay 5 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TMP_BODY" "$URL" >/dev/null
      fi
    EOT
  }

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["bash", "-c"]
    command     = <<-EOT
      TOKEN="$${GOOGLE_OAUTH_ACCESS_TOKEN:-$(gcloud auth print-access-token 2>/dev/null || gcloud auth application-default print-access-token 2>/dev/null || true)}"
      if [ -n "$TOKEN" ]; then
        curl -4 -s -X DELETE -H "Authorization: Bearer $TOKEN" \
          "https://apigee.googleapis.com/v1/organizations/${self.input.org}/apiproducts/${self.input.product_name}" >/dev/null || true
      fi
    EOT
  }

  depends_on = [google_apigee_api_deployment.proxies]
}

# -----------------------------------------------------------------------------
# 5. Developer & Developer App (Subscribed to All AI & MCP Gateway Products)
# -----------------------------------------------------------------------------
resource "google_apigee_developer" "ai_dev" {
  org_id     = google_apigee_organization.org.id
  email      = var.developer_email
  first_name = var.developer_first_name
  last_name  = var.developer_last_name
  user_name  = split("@", var.developer_email)[0]

  depends_on = [google_apigee_instance_attachment.env]
}

resource "google_apigee_developer_app" "ai_app" {
  org_id          = google_apigee_organization.org.id
  developer_email = google_apigee_developer.ai_dev.email
  name            = var.developer_app_name
  callback_url    = "https://example.com/callback"
  api_products = [
    var.ai_gateway_api_product_name,
    var.vertex_api_product_name,
    var.anthropic_api_product_name,
    var.bigquery_mcp_api_product_name,
  ]

  depends_on = [
    terraform_data.ai_gateway_product,
    terraform_data.vertex_ai_product,
    terraform_data.anthropic_product,
    terraform_data.bigquery_mcp_product,
  ]
}
