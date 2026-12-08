# -----------------------------------------------------------------------------
# Environment KVMs for AI Gateway FinOps Rate Card & Optional External Providers
# -----------------------------------------------------------------------------
resource "google_apigee_environment_keyvaluemaps" "ai_gateway_config" {
  for_each = var.environments
  env_id   = google_apigee_environment.env[each.key].id
  name     = "ai-gateway-config"
}

resource "google_apigee_environment_keyvaluemaps_entries" "rate_card" {
  for_each           = var.environments
  env_keyvaluemap_id = google_apigee_environment_keyvaluemaps.ai_gateway_config[each.key].id
  name               = "rate-card"
  value              = file("${path.module}/../apigee/config/rate_card.json")
}

resource "google_apigee_environment_keyvaluemaps" "ai_gateway_provider_keys" {
  for_each = var.environments
  env_id   = google_apigee_environment.env[each.key].id
  name     = "ai-gateway-provider-keys"
}
