locals {
  proxies = {
    ai_gateway = {
      name      = "ai-gateway-v1"
      src_dir   = "${path.module}/../apigee/proxies/ai-gateway-v1/apiproxy"
      build_dir = "${path.module}/.build/ai-gateway-v1"
    }
    vertex_ai = {
      name      = "vertex-ai-v1"
      src_dir   = "${path.module}/../apigee/proxies/vertex-ai-v1/apiproxy"
      build_dir = "${path.module}/.build/vertex-ai-v1"
    }
    anthropic = {
      name      = "anthropic-v1"
      src_dir   = "${path.module}/../apigee/proxies/anthropic-v1/apiproxy"
      build_dir = "${path.module}/.build/anthropic-v1"
    }
    bigquery_mcp = {
      name      = "bigquery-mcp"
      src_dir   = "${path.module}/../apigee/proxies/bigquery-mcp/apiproxy"
      build_dir = "${path.module}/.build/bigquery-mcp"
    }
  }

  ai_gateway_proxy_files   = fileset(local.proxies.ai_gateway.src_dir, "**")
  vertex_proxy_files       = fileset(local.proxies.vertex_ai.src_dir, "**")
  anthropic_proxy_files    = fileset(local.proxies.anthropic.src_dir, "**")
  bigquery_mcp_proxy_files = fileset(local.proxies.bigquery_mcp.src_dir, "**")

  proxy_env_deployments = merge([
    for p_key, p in local.proxies : {
      for env_name, _ in var.environments : "${p.name}/${env_name}" => {
        proxy_key = p_key
        env_name  = env_name
      }
    }
  ]...)
}

resource "local_file" "ai_gateway_proxy_files" {
  for_each = local.ai_gateway_proxy_files
  filename = "${local.proxies.ai_gateway.build_dir}/apiproxy/${each.value}"
  content = replace(
    replace(
      replace(
        replace(
          replace(
            replace(file("${local.proxies.ai_gateway.src_dir}/${each.value}"), "__GCP_PROJECT_ID__", var.project_id),
            "__GCP_REGION__",
            var.region
          ),
          "__GEMINI_DEFAULT_MODEL__",
          var.gemini_model
        ),
        "__ROUTER_MODEL__",
        var.router_model
      ),
      "__ANTHROPIC_DEFAULT_MODEL__",
      var.anthropic_model
    ),
    "__EMBEDDING_MODEL__",
    var.embedding_model
  )
}

resource "local_file" "vertex_proxy_files" {
  for_each = local.vertex_proxy_files
  filename = "${local.proxies.vertex_ai.build_dir}/apiproxy/${each.value}"
  content = replace(
    replace(file("${local.proxies.vertex_ai.src_dir}/${each.value}"), "__GCP_PROJECT_ID__", var.project_id),
    "__GCP_REGION__",
    var.region
  )
}

resource "local_file" "anthropic_proxy_files" {
  for_each = local.anthropic_proxy_files
  filename = "${local.proxies.anthropic.build_dir}/apiproxy/${each.value}"
  content = replace(
    replace(
      replace(file("${local.proxies.anthropic.src_dir}/${each.value}"), "__GCP_PROJECT_ID__", var.project_id),
      "__GCP_REGION__",
      var.region
    ),
    "__ANTHROPIC_DEFAULT_MODEL__",
    var.anthropic_model
  )
}

resource "local_file" "bigquery_mcp_proxy_files" {
  for_each = local.bigquery_mcp_proxy_files
  filename = "${local.proxies.bigquery_mcp.build_dir}/apiproxy/${each.value}"
  content  = replace(file("${local.proxies.bigquery_mcp.src_dir}/${each.value}"), "__GCP_PROJECT_ID__", var.project_id)
}

data "archive_file" "proxy_bundles" {
  for_each    = local.proxies
  type        = "zip"
  source_dir  = each.value.build_dir
  output_path = "${path.module}/.build/${each.value.name}.zip"
  depends_on = [
    local_file.ai_gateway_proxy_files,
    local_file.vertex_proxy_files,
    local_file.anthropic_proxy_files,
    local_file.bigquery_mcp_proxy_files,
  ]
}

resource "google_apigee_api" "proxies" {
  for_each       = local.proxies
  org_id         = google_apigee_organization.org.name
  name           = each.value.name
  config_bundle  = data.archive_file.proxy_bundles[each.key].output_path
  detect_md5hash = data.archive_file.proxy_bundles[each.key].output_md5
}

resource "google_apigee_api_deployment" "proxies" {
  for_each        = local.proxy_env_deployments
  org_id          = google_apigee_organization.org.name
  environment     = google_apigee_environment.env[each.value.env_name].name
  proxy_id        = google_apigee_api.proxies[each.value.proxy_key].name
  revision        = google_apigee_api.proxies[each.value.proxy_key].latest_revision_id
  service_account = google_service_account.apigee_proxy.email

  depends_on = [
    google_apigee_instance_attachment.env,
    google_apigee_envgroup_attachment.env,
    google_apigee_environment_keyvaluemaps_entries.rate_card,
    google_apigee_environment_keyvaluemaps.ai_gateway_provider_keys,
    google_apigee_data_collector.model_name,
    google_apigee_data_collector.prompt_token_count,
    google_apigee_data_collector.candidates_token_count,
    google_apigee_data_collector.total_token_count,
    google_model_armor_template.sanitize_user_prompt,
    google_model_armor_template.sanitize_model_response,
    google_project_iam_member.apigee_proxy_roles,
    google_service_account_iam_member.apigee_agent_token_creator,
  ]
}
