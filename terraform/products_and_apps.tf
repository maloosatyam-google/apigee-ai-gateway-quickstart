locals {
  anthropic_quota_model = lower(split("@", replace(var.anthropic_model, "/-(\\d{8})$/", "@$1"))[0])
}

# -----------------------------------------------------------------------------
# 1. Vertex AI Gemini API Product (vertex-ai-v1) with LLM Token Quota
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
# 2. Anthropic Claude API Product (anthropic-v1) with LLM Token Quota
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
# 3. Developer & Developer App (Subscribed to Both Products)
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
    var.vertex_api_product_name,
    var.anthropic_api_product_name,
  ]

  depends_on = [
    terraform_data.vertex_ai_product,
    terraform_data.anthropic_product,
  ]
}
