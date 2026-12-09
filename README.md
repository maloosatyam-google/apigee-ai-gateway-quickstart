# Apigee X AI Gateway Quickstart (Terraform)

A customer-shareable, end-to-end Terraform repository that provisions **Apigee X** (non-peered / Private Service Connect), a dedicated **Proxy Runtime Service Account**, **Model Armor** prompt & live-SSE response sanitization templates, **Environment KVMs** (FinOps model rate card + encrypted external provider keys), shared **Data Collectors**, a **Custom LLM Consumption Report**, **API Products** (with per-model `LLMTokenQuota`, micro-dollar spend caps, dynamic `/auto` routing, canary splits, and automatic failover), **Developer**, **Developer App**, and deploys **four production-ready AI & MCP Gateway proxies**:

1. **`ai-gateway-v1` (`/ai/v1`) — Flagship Universal Multi-Provider AI Gateway**
   - **Polyglot Wire Compatibility:** OpenAI `/v1/chat/completions` (buffered, SSE, and full bidirectional `tools`/`tool_calls` ↔ Claude `tool_use` mediation), OpenAI `/v1/responses`, OpenAI `/v1/embeddings`, Gemini native (`/models/{m}:generateContent` & `:streamGenerateContent?alt=sse`), Anthropic Messages (`/v1/messages` & `/messages` with automatic Vertex `anthropic-beta` filtering), `GET /v1/models`, and `GET /api/hello`.
   - **Multi-Provider Upstreams:** Keyless GCP IAM (`<GoogleAccessToken>`) to **Vertex AI Gemini**, **Anthropic Claude on Vertex**, and **Vertex Embeddings**, plus pluggable direct 1P targets for **OpenAI**, **Anthropic 1P**, **Mistral**, **DeepSeek**, and **Azure OpenAI** via encrypted KVM (`ai-gateway-provider-keys`).
   - **Smart Routing & Release Engineering:** Product-driven `/models/auto` & `"model": "auto"` intent classification, zero-hop tier aliases (`low`, `medium`, `high`), sticky weighted canary splits (`routing.canary.rules`), and full-`PostFlow` automatic `429`/`5xx` failover (including cross-provider Anthropic `/v1/messages` → Gemini failover).
   - **Enterprise FinOps & Guardrails:** Hot-reloadable KVM rate card (`apigee/config/rate_card.json`) pricing uncached input, context-cached input, and thinking/reasoning tokens; micro-dollar spend budgets (`429 budget.exceeded` + 80% warning headers); `LLMTokenQuota` + `PromptTokenLimit`; Model Armor buffered + SSE `<ContinuousScan>`; `TraceCapture` (Cloud Trace / OTel); and full audit `MessageLogging`.
2. **`vertex-ai-v1` (`/vertex/v1`) — Dedicated Vertex AI Gemini Gateway** (`:generateContent` and `:streamGenerateContent?alt=sse`)
3. **`anthropic-v1` (`/anthropic/v1`) — Dedicated Anthropic Claude on Vertex Gateway** (`/messages`, `/v1/messages`, `/models`, `:rawPredict`, `:streamRawPredict`, `:countTokens`)
4. **`bigquery-mcp` (`/bigquery/mcp`) — Enterprise BigQuery MCP Tools Gateway**
   - Connects AI agents (Gemini CLI, Antigravity, Claude Code/Desktop, ADK) to **Google Cloud's Managed BigQuery MCP Server (`https://bigquery.googleapis.com/mcp`)** using keyless `<GoogleAccessToken>` IAM (`roles/bigquery.jobUser` + `roles/bigquery.dataViewer`).
   - Enforces **JSON-RPC 2.0 MCP protocol hygiene** (`ParsePayload`, keyless `initialize`/`ping` handshake, `-32601` method allowlist), **per-tool RBAC** via `payloadOperationGroup` (allowing read-only discovery & `execute_sql_readonly` while blocking mutating `execute_sql` and `cancel_job` at the gateway), **per-tool quotas**, **argument guardrails** (`pageSize <= 100` returned as structured MCP `isError: true`), OAuth Protected Resource Metadata (`/.well-known/oauth-protected-resource/bigquery/mcp`), and structured Cloud Logging.

> **Evaluating Apigee X vs. LiteLLM, Bifrost, OpenRouter, or Portkey?** Read **[docs/WHY_APIGEE_AI_GATEWAY.md](docs/WHY_APIGEE_AI_GATEWAY.md)** for an architectural comparison of Apigee X's built-in platform capabilities, configurable gateway patterns, and API-first automation with Apigee Skills.

---

## Architecture

```mermaid
flowchart LR
    Client["Any Client / SDK / Agent<br/>OpenAI · Gemini · Anthropic · MCP<br/>(Bearer / x-apikey / x-api-key)"] -->|"HTTPS (PSC + Global LB)"| Apigee["Apigee X<br/>• ai-gateway-v1 (/ai/v1)<br/>• vertex-ai-v1 (/vertex/v1)<br/>• anthropic-v1 (/anthropic/v1)<br/>• bigquery-mcp (/bigquery/mcp)"]

    subgraph Policies["Unified Enterprise Governance Pipeline"]
        VA["1. VerifyAPIKey, SpikeArrest<br/>& PromptTokenLimit"] --> SUP["2. Model Armor<br/>SanitizeUserPrompt"]
        SUP --> FIN1["3. Micro-Dollar Budget Enforce<br/>+ KVM Rate Card Lookup"]
        FIN1 --> RT["4. /auto Classifier, Tier Alias,<br/>Sticky Canary & LTQ Enforce"]
        RT --> Target["5. Dedicated Buffered & SSE Targets<br/>+ 429/5xx Automatic Failover"]
        Target --> SMR["6. Model Armor SanitizeModelResponse<br/>(Buffered + SSE ContinuousScan)"]
        SMR --> FIN2["7. Exact Costing, Budget Deduct<br/>& LLMTokenQuota Count"]
        FIN2 --> OBS["8. Shared DataCapture, TraceCapture<br/>& Cloud Logging (Req/Resp/User/Cost)"]
    end

    Apigee --> Policies
    Policies --> Vertex["Vertex AI<br/>(Gemini, Claude & Embeddings)"]
    Policies --> BQMCP["Google Cloud BigQuery MCP<br/>(https://bigquery.googleapis.com/mcp)"]
    Policies --> Ext["Optional Direct 1P Upstreams<br/>(OpenAI, Anthropic, Mistral, DeepSeek, Azure)"]
    Policies --> Armor["Model Armor<br/>(Regional Templates)"]
    Policies --> Logs["Cloud Logging & Cloud Trace"]
    OBS --> Reports["Apigee Analytics &<br/>Unified Custom Report"]
```

---

## What Is Provisioned

| Component | Resource / Name | Purpose |
|---|---|---|
| **Apigee X** | Organization, Instance, `dev` Env, EnvGroup, Analytics Add-on | Non-peered Apigee X (`PAYG` or `SUBSCRIPTION`) with northbound PSC + Global External HTTPS Load Balancer (`timeout_sec = 300`) |
| **API Hub** | `apihub.googleapis.com` + Auto-provisioned Instance & Attachment | Enabled alongside Apigee X for proxy discovery & AI Performance analytics |
| **Service Account** | `apigee-ai-gateway-sa` | Dedicated proxy runtime SA with `roles/aiplatform.user`, `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`, `roles/modelarmor.user`, `roles/logging.logWriter`, `roles/cloudtrace.agent`, and `roles/iam.serviceAccountTokenCreator` for the Apigee service agent |
| **Model Armor** | `apigee-sanitize-user-prompt`, `apigee-sanitize-model-response` | Blocks prompt injection, jailbreaks, RAI violations, and malicious URIs on requests, and blocks RAI + SDP violations on buffered and SSE streaming responses (`<ContinuousScan>true</ContinuousScan>`) |
| **BigQuery Sample** | `ai_gateway_sample.model_catalog_benchmark` | Sample BigQuery dataset and benchmark view provisioned automatically for immediate `bigquery-mcp` SQL verification |
| **Environment KVMs** | `ai-gateway-config` (`rate-card`), `ai-gateway-provider-keys` | Seeds per-million-token USD pricing (`apigee/config/rate_card.json`) and prepares an encrypted store for optional 1P provider API keys |
| **Universal AI Proxy** | `ai-gateway-v1` (`/ai/v1`) | 17 dedicated buffered & SSE `TargetEndpoint`s across OpenAI, Gemini, Anthropic Claude, Embeddings, Responses, `/auto` routing, tiers, canary, failover, costing, budgets, and OTel |
| **Vertex AI Proxy** | `vertex-ai-v1` (`/vertex/v1`) | Lightweight provider-native buffered and SSE streaming gateway for Vertex AI Gemini |
| **Anthropic Proxy** | `anthropic-v1` (`/anthropic/v1`) | Provider-native Anthropic Messages API and Vertex `:rawPredict` / `:streamRawPredict` gateway |
| **BigQuery MCP Proxy** | `bigquery-mcp` (`/bigquery/mcp`) | Enterprise MCP Tools Gateway fronting `https://bigquery.googleapis.com/mcp` with `ParsePayload`, per-tool RBAC, `pageSize` guardrails, and OAuth PRM |
| **Shared Data Collectors** | `dc_model_name`, `dc_prompt_token_count`, `dc_candidates_token_count`, `dc_total_token_count` | Reused across the LLM proxies (`ai-gateway-v1`, `vertex-ai-v1`, `anthropic-v1`) for unified Analytics |
| **Custom Report** | `LLM Token Consumption Report` | Aggregates prompt, candidate, and total tokens across all models, products, and apps |
| **Products, Dev & App** | `ai-gateway-product`, `vertex-ai-product`, `anthropic-product`, `bigquery-mcp-product`, `ai-developer@example.com`, `ai-gateway-quickstart-app` | Configures LLM & per-tool MCP entitlements, `/auto` categories, tier aliases, canary split, fallback model, monthly micro-dollar spend cap (`$50` default), and quotas, subscribing **one unified developer app key** to all four products |

> **Audit Logging (`ML-CloudLogging`):** Logs `userEmail` (mapped from the Apigee developer email), `request`, `prompt`, `response`, `responseContent`, `model`, `targetProvider`, `clientFormat`, token counts (`promptTokens`, `cachedTokens`, `candidatesTokens`, `thoughtsTokens`, `totalTokens`), `costUsd`, `budgetRemainingUsd`, `autoRouted`, `routerCategory`, `canaryBucket`, `fallback`, latency timestamps, and fault details to `projects/{org}/logs/apigee`.

---

## Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) `>= 1.5`
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) authenticated (`gcloud auth application-default login` and `gcloud auth login`)
- A GCP Project with billing enabled and Owner / Editor + IAM Admin permissions
- *(For Anthropic Claude calls)* Enable the desired Claude model (e.g., Claude Haiku 4.5 / Sonnet) in **Cloud Console → Vertex AI → Model Garden**
- `bash` (macOS/Linux default; Git Bash or WSL on Windows), `curl`, and `python3`

---

## Quickstart

1. **Configure your project variables:**

   ```bash
   cp terraform/terraform.tfvars.example terraform/terraform.tfvars
   ```

   Edit `terraform/terraform.tfvars` and set `project_id` (and optionally `region`, `billing_type`, `gemini_model`, `router_model`, `anthropic_model`, `developer_budget_micros`).

2. **Deploy everything with a single command:**

   ```bash
   ./scripts/setup.sh
   ```

   > **Note:** Provisioning a brand-new Apigee X organization and instance takes ~30–45 minutes, and the Google-managed SSL certificate for the external HTTPS Load Balancer can take ~5–20 minutes to become `ACTIVE`.

3. **Run the full end-to-end verification suite (all 4 proxies) & generate the interactive HTML report:**

   ```bash
   ./scripts/verify.sh
   ```

   Or run the standalone `ai-gateway-v1` or `bigquery-mcp` E2E test suites directly:

   ```bash
   ./scripts/verify_ai_gateway.sh
   ./scripts/verify_bigquery_mcp.sh
   ```

   Both commands automatically record per-request latency, HTTP status, `x-gateway-*` governance headers, token counts, KVM FinOps USD cost, and payloads to `reports/test-results.json` and compile a self-contained **interactive HTML5 dashboard** at `reports/test-report.html` (with live search, suite/proxy/status filtering, interactive latency chart, light/dark mode, and a modal request/response/`curl` inspector via [`scripts/generate_test_report.py`](scripts/generate_test_report.py)).

---

## Sample Requests

### 1. Universal Multi-Provider AI Gateway (`ai-gateway-v1` — `/ai/v1`)

**OpenAI Chat Completions with Dynamic Auto-Routing (`"model": "auto"`):**
```bash
curl -i -sS -X POST \
  "$(terraform -chdir=terraform output -raw ai_gateway_url)/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "model": "auto",
    "messages": [
      {"role": "user", "content": "Write a Python binary search function with type hints."}
    ]
  }'
```

**OpenAI SDK Format → Anthropic Claude (Buffered or `"stream": true`, incl. `tools`):**
```bash
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw ai_gateway_url)/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "model": "claude-haiku-4-5",
    "max_tokens": 128,
    "messages": [
      {"role": "user", "content": "Explain Apigee AI Gateway in one sentence."}
    ]
  }'
```

**OpenAI Responses API (`/v1/responses`) & Embeddings API (`/v1/embeddings`):**
```bash
# Responses API
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw ai_gateway_url)/v1/responses" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $(terraform -chdir=terraform output -raw api_key)" \
  -d '{"model": "low", "instructions": "Be concise.", "input": "Name two benefits of Private Service Connect."}'

# Embeddings API (maps OpenAI embedding model names to Vertex text-embedding-005)
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw ai_gateway_url)/v1/embeddings" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $(terraform -chdir=terraform output -raw api_key)" \
  -d '{"model": "text-embedding-3-small", "input": ["Apigee AI Gateway", "Model Armor SSE guardrails"]}'
```

**Optional: Enable Direct External 1P Providers (OpenAI, Anthropic 1P, Mistral, DeepSeek, Azure)**
Seed API keys out-of-band into the encrypted `ai-gateway-provider-keys` KVM (never in Git) and call prefixed models (`openai/gpt-4o`, `mistral/mistral-large-latest`, `deepseek/deepseek-chat`, etc.):
```bash
ORG="$(terraform -chdir=terraform output -raw apigee_org)"
ENV="$(terraform -chdir=terraform output -raw apigee_environment)"
TOKEN="$(gcloud auth print-access-token)"

curl -sS -X POST \
  "https://apigee.googleapis.com/v1/organizations/${ORG}/environments/${ENV}/keyvaluemaps/ai-gateway-provider-keys/entries" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{\"name\": \"openai-api-key\", \"value\": \"${OPENAI_API_KEY}\"}"
```

---

### 2. Dedicated Vertex AI Gemini Gateway (`vertex-ai-v1` — `/vertex/v1`)

```bash
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw vertex_gateway_url)/models/gemini-3.5-flash:generateContent" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{"contents":[{"role":"user","parts":[{"text":"Explain Apigee AI Gateway in one sentence."}]}]}'
```

### 3. Dedicated Anthropic Claude Gateway (`anthropic-v1` — `/anthropic/v1`)

```bash
curl -N -sS -X POST \
  "$(terraform -chdir=terraform output -raw anthropic_gateway_url)/messages" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{"model":"claude-haiku-4-5","max_tokens":128,"stream":true,"messages":[{"role":"user","content":"Count from 1 to 5."}]}'
```

---

### 4. Enterprise BigQuery MCP Tools Gateway (`bigquery-mcp` — `/bigquery/mcp`)

**Connect Gemini CLI / Antigravity / Claude Code (`mcpServers` configuration):**
```json
{
  "mcpServers": {
    "bigquery": {
      "httpUrl": "https://<gateway-host>/bigquery/mcp",
      "headers": {
        "x-apikey": "<apigee-api-key>"
      }
    }
  }
}
```

**Discover Governed BigQuery Tools (`tools/list`) & Execute Read-Only SQL (`execute_sql_readonly`):**
```bash
# 1. Discover BigQuery MCP tools
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw bigquery_mcp_url)" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# 2. Execute governed read-only SQL against the provisioned sample dataset
PROJECT_ID="$(terraform -chdir=terraform output -raw apigee_org)"
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw bigquery_mcp_url)" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"execute_sql_readonly\",\"arguments\":{\"projectId\":\"${PROJECT_ID}\",\"query\":\"SELECT * FROM \`${PROJECT_ID}.ai_gateway_sample.model_catalog_benchmark\` ORDER BY output_usd_per_1m DESC\"}}}"
```

---

## Cleanup

```bash
./scripts/destroy.sh
```

## License

Apache License 2.0 — see [LICENSE](LICENSE).
