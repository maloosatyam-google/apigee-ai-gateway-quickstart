output "apigee_org" {
  description = "Apigee organization name."
  value       = google_apigee_organization.org.name
}

output "apigee_environment" {
  description = "Primary Apigee environment name."
  value       = local.primary_env
}

output "apigee_sa_email" {
  description = "Dedicated Service Account used by ai-gateway-v1, vertex-ai-v1, and anthropic-v1."
  value       = google_service_account.apigee_proxy.email
}

output "model_armor_prompt_template" {
  description = "Model Armor template resource name for user prompt sanitization."
  value       = google_model_armor_template.sanitize_user_prompt.name
}

output "model_armor_response_template" {
  description = "Model Armor template resource name for model response sanitization."
  value       = google_model_armor_template.sanitize_model_response.name
}

output "gemini_model" {
  description = "Configured Vertex AI Gemini model ID."
  value       = var.gemini_model
}

output "router_model" {
  description = "Configured fast Vertex AI Gemini router/fallback model ID."
  value       = var.router_model
}

output "anthropic_model" {
  description = "Configured Anthropic Claude model ID on Vertex AI."
  value       = var.anthropic_model
}

output "embedding_model" {
  description = "Configured Vertex AI text embedding model ID."
  value       = var.embedding_model
}

output "gateway_host" {
  description = "Hostname for the primary Apigee environment group."
  value       = local.hostnames[local.env_group_of[local.primary_env]][0]
}

output "ai_gateway_url" {
  description = "Base URL for the universal multi-provider ai-gateway-v1 proxy."
  value       = "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/ai/v1"
}

output "vertex_gateway_url" {
  description = "Base URL for the deployed vertex-ai-v1 proxy."
  value       = "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/vertex/v1"
}

output "anthropic_gateway_url" {
  description = "Base URL for the deployed anthropic-v1 proxy."
  value       = "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/anthropic/v1"
}

output "bigquery_mcp_url" {
  description = "Endpoint URL for the deployed bigquery-mcp Enterprise MCP Tools Gateway."
  value       = "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/bigquery/mcp"
}

output "bigquery_mcp_prm_url" {
  description = "OAuth Protected Resource Metadata URL for bigquery-mcp."
  value       = "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/.well-known/oauth-protected-resource/bigquery/mcp"
}

output "bigquery_sample_dataset" {
  description = "Sample BigQuery dataset ID provisioned for MCP verification."
  value       = google_bigquery_dataset.ai_gateway_sample.dataset_id
}

output "ingress_ip" {
  description = "External Load Balancer IP (routing=external) or internal PSC IP (routing=internal)."
  value       = local.lb_ip
}

output "api_key" {
  description = "Consumer key for the sample developer app (entitled to ai-gateway-product, vertex-ai-product, and anthropic-product)."
  value       = google_apigee_developer_app.ai_app.credentials[0].consumer_key
  sensitive   = true
}

output "custom_report_name" {
  description = "Configured identifier/slug of the Apigee custom report for LLM token consumption."
  value       = var.custom_report_name
}

output "custom_report_display_name" {
  description = "Display name of the Apigee custom report for LLM token consumption."
  value       = "LLM Token Consumption Report"
}

output "smoke_test_ai_gateway_openai_command" {
  description = "Sample OpenAI-compatible curl command against the universal ai-gateway-v1 proxy."
  value       = <<-EOT
    curl -sS -X POST \
      "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/ai/v1/v1/chat/completions" \
      -H "Content-Type: application/json" \
      -H "Authorization: Bearer $(terraform -chdir=terraform output -raw api_key)" \
      -d '{"model":"auto","messages":[{"role":"user","content":"Explain Apigee AI Gateway in one sentence."}]}'
  EOT
}

output "smoke_test_vertex_command" {
  description = "Sample curl command to test the Vertex AI Gemini gateway (vertex-ai-v1)."
  value       = <<-EOT
    curl -sS -X POST \
      "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/vertex/v1/models/${var.gemini_model}:generateContent" \
      -H "Content-Type: application/json" \
      -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
      -d '{"contents":[{"role":"user","parts":[{"text":"Explain Apigee AI Gateway in one sentence."}]}]}'
  EOT
}

output "smoke_test_anthropic_command" {
  description = "Sample curl command to test the Anthropic Claude gateway (anthropic-v1)."
  value       = <<-EOT
    curl -sS -X POST \
      "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/anthropic/v1/messages" \
      -H "Content-Type: application/json" \
      -H "x-api-key: $(terraform -chdir=terraform output -raw api_key)" \
      -d '{"model":"${var.anthropic_model}","max_tokens":128,"messages":[{"role":"user","content":"Explain Apigee AI Gateway in one sentence."}]}'
  EOT
}

output "smoke_test_bigquery_mcp_command" {
  description = "Sample JSON-RPC curl command to test the BigQuery MCP Gateway (bigquery-mcp)."
  value       = <<-EOT
    curl -sS -X POST \
      "https://${local.hostnames[local.env_group_of[local.primary_env]][0]}/bigquery/mcp" \
      -H "Content-Type: application/json" \
      -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"execute_sql_readonly","arguments":{"projectId":"${var.project_id}","query":"SELECT * FROM `${var.project_id}.${var.bigquery_sample_dataset_id}.model_catalog_benchmark` ORDER BY output_usd_per_1m DESC"}}}'
  EOT
}
