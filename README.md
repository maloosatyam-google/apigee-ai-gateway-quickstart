# Apigee X AI Gateway Quickstart (Terraform)

A customer-shareable, end-to-end Terraform starter repository that provisions **Apigee X** (non-peered / Private Service Connect), a dedicated **Proxy Runtime Service Account**, **Model Armor** prompt & response sanitization templates, shared **Data Collectors**, a **Custom LLM Consumption Report**, **API Products** (with LLM Token Quota), **Developer**, **Developer App**, and deploys two provider-specific AI Gateway proxies:

- **`vertex-ai-v1`** (`/vertex/v1`) — Governs **Vertex AI Gemini** (`:generateContent` and `:streamGenerateContent?alt=sse`)
- **`anthropic-v1`** (`/anthropic/v1`) — Governs **Anthropic Claude on Vertex AI** (both Anthropic Messages API `/messages`, `/v1/messages` and Vertex `:rawPredict` / `:streamRawPredict`, buffered and SSE)

*(Note: The `ai-gateway-v1` name is intentionally reserved for a generic cross-provider routing gateway.)*

## Architecture

```mermaid
flowchart LR
    Client["Client / SDK<br/>(x-apikey / x-api-key)"] -->|"HTTPS (PSC + Global LB)"| Apigee["Apigee X<br/>vertex-ai-v1 (/vertex/v1)<br/>anthropic-v1 (/anthropic/v1)"]

    subgraph Policies["Shared Governance Pipeline"]
        VA["1. VerifyAPIKey &<br/>SpikeArrest"] --> SUP["2. Model Armor<br/>SanitizeUserPrompt"]
        SUP --> LTQ1["3. LLMTokenQuota<br/>(EnforceOnly)"]
        LTQ1 --> Target["4. Vertex AI Target<br/>(Buffered or SSE Stream)"]
        Target --> SMR["5. Model Armor<br/>SanitizeModelResponse<br/>(Buffered + SSE ContinuousScan)"]
        SMR --> LTQ2["6. LLMTokenQuota<br/>(CountOnly)"]
        LTQ2 --> DC["7. Shared DataCapture<br/>(dc_model_name & Token Counts)"]
        DC --> ML["8. MessageLogging<br/>(Request, Response & User to Cloud Logging)"]
    end

    Apigee --> Policies
    Policies --> Vertex["Vertex AI<br/>(Gemini & Anthropic Publishers)"]
    Policies --> Armor["Model Armor<br/>(Regional Templates)"]
    Policies --> Logs["Cloud Logging<br/>(projects/ORG/logs/apigee)"]
    DC --> Reports["Apigee Analytics &<br/>Unified Custom Report"]
```

## What Is Provisioned

| Component | Resource / Name | Purpose |
|---|---|---|
| **Apigee X** | Organization, Instance, `dev` Env, EnvGroup, Analytics Add-on | Non-peered Apigee X (`PAYG` or `SUBSCRIPTION`) with northbound PSC + Global External HTTPS Load Balancer (`timeout_sec = 300`) |
| **API Hub** | `apihub.googleapis.com` + Auto-provisioned Instance & Attachment | Enabled alongside Apigee X (which auto-creates the API Hub instance and runtime attachment for proxy discovery & AI Performance analytics) |
| **Service Account** | `apigee-ai-gateway-sa` | Dedicated proxy runtime SA with `roles/aiplatform.user`, `roles/modelarmor.user`, `roles/logging.logWriter`, and `roles/iam.serviceAccountTokenCreator` for the Apigee service agent |
| **Model Armor** | `apigee-sanitize-user-prompt`, `apigee-sanitize-model-response` | Blocks prompt injection, jailbreaks, RAI violations, and malicious URIs on requests, and blocks RAI + SDP violations on buffered and SSE streaming responses (`<ContinuousScan>true</ContinuousScan>`) |
| **Vertex AI Proxy** | `vertex-ai-v1` (`/vertex/v1`) | Dedicated buffered (`gemini-vertex-target`) and SSE streaming (`gemini-vertex-stream-target`) endpoints for Vertex AI Gemini |
| **Anthropic Proxy** | `anthropic-v1` (`/anthropic/v1`) | Supports Anthropic Messages API (`/messages`, `/v1/messages`, `/models`) and Vertex `:rawPredict` / `:streamRawPredict` over dedicated buffered (`claude-vertex-target`) and SSE (`claude-vertex-stream-target`) endpoints |
| **Shared Data Collectors** | `dc_model_name`, `dc_prompt_token_count`, `dc_candidates_token_count`, `dc_total_token_count` | Reused across both `vertex-ai-v1` and `anthropic-v1` to record unified model and token usage in Apigee Analytics |
| **Custom Report** | `LLM Token Consumption Report` | Aggregates prompt, candidate, and total tokens across Gemini and Claude by `dc_model_name`, `api_product`, and `developer_app` (filtering out `(not set)`) |
| **Products, Dev & App** | `vertex-ai-product`, `anthropic-product`, `ai-developer@example.com`, `ai-gateway-quickstart-app` | Configures per-product `llmOperationGroup` with `llmTokenQuota` (default: 1,000 tokens / minute) and subscribes a single developer app key to both |

> **Audit Logging (`ML-CloudLogging`):** Logs `userEmail` (mapped from the Apigee developer email), `request`, `prompt`, `response`, `responseContent`, model name, token counts (`promptTokens`, `candidatesTokens`, `thoughtsTokens`, `totalTokens`), latency timestamps, and fault details to `projects/{org}/logs/apigee` across buffered, SSE streaming, and fault flows.

## Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) `>= 1.5`
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) authenticated (`gcloud auth application-default login` and `gcloud auth login`)
- A GCP Project with billing enabled and Owner / Editor + IAM Admin permissions
- *(For Anthropic Claude calls)* Enable the desired Claude model (e.g., Claude 4.5 Haiku / Sonnet) in **Cloud Console → Vertex AI → Model Garden**
- `bash` (macOS/Linux default; Git Bash or WSL on Windows), `curl`, and `python3`

## Quickstart

1. **Configure your project variables:**

   ```bash
   cp terraform/terraform.tfvars.example terraform/terraform.tfvars
   ```

   Edit `terraform/terraform.tfvars` and set `project_id` (and optionally `region`, `billing_type`, `gemini_model`, `anthropic_model`, `llm_token_quota_limit`).

2. **Deploy everything with a single command:**

   ```bash
   ./scripts/setup.sh
   ```

   > **Note:** Provisioning a brand-new Apigee X organization and instance takes ~30–45 minutes, and the Google-managed SSL certificate for the external HTTPS Load Balancer can take ~5–20 minutes to become `ACTIVE` after the forwarding rule is created.

3. **Run verification tests:**

   ```bash
   ./scripts/verify.sh
   ```

## Sample Requests

### 1. Vertex AI Gemini (`vertex-ai-v1`)

**Buffered (`:generateContent`):**
```bash
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw vertex_gateway_url)/models/gemini-3.5-flash:generateContent" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "Explain Apigee AI Gateway in one sentence."}]}
    ]
  }'
```

**Streaming SSE (`:streamGenerateContent?alt=sse`):**
```bash
curl -N -sS -X POST \
  "$(terraform -chdir=terraform output -raw vertex_gateway_url)/models/gemini-3.5-flash:streamGenerateContent?alt=sse" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "Count from 1 to 5."}]}
    ]
  }'
```

### 2. Anthropic Claude on Vertex AI (`anthropic-v1`)

**Buffered (`/messages`):**
```bash
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw anthropic_gateway_url)/messages" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "model": "claude-haiku-4-5",
    "max_tokens": 128,
    "messages": [
      {"role": "user", "content": "Explain Apigee AI Gateway in one sentence."}
    ]
  }'
```

**Streaming SSE (`/messages` with `"stream": true`):**
```bash
curl -N -sS -X POST \
  "$(terraform -chdir=terraform output -raw anthropic_gateway_url)/messages" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "model": "claude-haiku-4-5",
    "max_tokens": 128,
    "stream": true,
    "messages": [
      {"role": "user", "content": "Count from 1 to 5."}
    ]
  }'
```

## Cleanup

```bash
./scripts/destroy.sh
```

## License

Apache License 2.0 — see [LICENSE](LICENSE).
