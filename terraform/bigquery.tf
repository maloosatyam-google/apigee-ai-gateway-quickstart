# -----------------------------------------------------------------------------
# Sample BigQuery Dataset & View for BigQuery MCP Verification (bigquery-mcp)
# -----------------------------------------------------------------------------
resource "google_bigquery_dataset" "ai_gateway_sample" {
  dataset_id                 = var.bigquery_sample_dataset_id
  friendly_name              = "AI Gateway Sample Dataset"
  description                = "Sample BigQuery dataset and benchmark view exposed via the Apigee bigquery-mcp Tools Gateway."
  location                   = var.region
  delete_contents_on_destroy = true

  depends_on = [google_project_service.apis]
}

resource "google_bigquery_table" "model_catalog_benchmark" {
  dataset_id          = google_bigquery_dataset.ai_gateway_sample.dataset_id
  table_id            = "model_catalog_benchmark"
  deletion_protection = false

  view {
    use_legacy_sql = false
    query          = <<-SQL
      SELECT 'gemini-3.5-flash' AS model_id, 'google' AS provider, 'medium' AS cost_tier, 1.50 AS input_usd_per_1m, 9.00 AS output_usd_per_1m
      UNION ALL
      SELECT 'gemini-3.5-flash-lite', 'google', 'low', 0.30, 2.50
      UNION ALL
      SELECT 'claude-haiku-4-5', 'anthropic', 'medium', 1.00, 5.00
      UNION ALL
      SELECT 'text-embedding-005', 'google', 'low', 0.025, 0.00
    SQL
  }
}
