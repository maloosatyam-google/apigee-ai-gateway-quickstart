# Apigee X AI Gateway Quickstart (Terraform)

A customer-shareable, end-to-end Terraform starter repository that provisions **Apigee X** (non-peered / Private Service Connect), a dedicated **Proxy Runtime Service Account**, **Model Armor** prompt & response sanitization templates, **Data Collectors**, a **Custom LLM Consumption Report**, **API Product** (with LLM Token Quota), **Developer**, **Developer App**, and deploys the **`ai-gateway-v1`** proxy targeting **Vertex AI Gemini** (buffered and SSE streaming).

## Architecture

```mermaid
flowchart LR
    Client["Client / App<br/>(x-apikey)"] -->|"HTTPS (PSC + Global LB)"| Apigee["Apigee X<br/>ai-gateway-v1"]

    subgraph Policies["Proxy Policy Pipeline"]
        VA["1. VerifyAPIKey &<br/>SpikeArrest"] --> SUP["2. Model Armor<br/>SanitizeUserPrompt"]
        SUP --> LTQ1["3. LLMTokenQuota<br/>(EnforceOnly)"]
        LTQ1 --> Target["4. Vertex AI Gemini<br/>(Buffered or SSE Stream Target)"]
        Target --> SMR["5. Model Armor<br/>SanitizeModelResponse<br/>(Buffered + SSE ContinuousScan)"]
        SMR --> LTQ2["6. LLMTokenQuota<br/>(CountOnly)"]
        LTQ2 --> DC["7. DataCapture<br/>(Model & Tokens)"]
        DC --> ML["8. MessageLogging<br/>(Metadata to Cloud Logging)"]
    end

    Apigee --> Policies
    Policies --> Vertex["Vertex AI<br/>(aiplatform.googleapis.com)"]
    Policies --> Armor["Model Armor<br/>(Regional Templates)"]
    Policies --> Logs["Cloud Logging<br/>(projects/ORG/logs/apigee)"]
    DC --> Reports["Apigee Analytics &<br/>Custom Report"]
```

## What Is Provisioned

| Component | Resource / Name | Purpose |
|---|---|---|
| **Apigee X** | Organization, Instance, `dev` Env, EnvGroup, Analytics Add-on | Non-peered Apigee X (`PAYG` or `SUBSCRIPTION`) with northbound PSC + Global External HTTPS Load Balancer (`timeout_sec = 300`) |
| **API Hub** | `apihub.googleapis.com` + Auto-provisioned Instance & Attachment | Enabled alongside Apigee X (which auto-creates the API Hub instance and runtime attachment for proxy discovery & AI Performance analytics) |
| **Service Account** | `apigee-ai-gateway-sa` | Dedicated proxy runtime SA with `roles/aiplatform.user`, `roles/modelarmor.user`, `roles/logging.logWriter`, and `roles/iam.serviceAccountTokenCreator` for the Apigee service agent |
| **Model Armor** | `apigee-sanitize-user-prompt`, `apigee-sanitize-model-response` | Blocks prompt injection, jailbreaks, RAI violations, and malicious URIs on requests (across all turns + `systemInstruction`), and blocks RAI + SDP violations on buffered and SSE streaming responses (`<ContinuousScan>true</ContinuousScan>`) |
| **AI Gateway Proxy** | `ai-gateway-v1` (`/ai/v1`) | Dedicated buffered (`gemini-vertex-target`) and SSE streaming (`gemini-vertex-stream-target`) endpoints for Vertex AI Gemini, plus `SpikeArrest` and `404` path validation |
| **Data Collectors** | `dc_model_name`, `dc_prompt_token_count`, `dc_candidates_token_count`, `dc_total_token_count` | Captures per-request model and token usage into Apigee Analytics |
| **Custom Report** | `LLM Token Consumption Report` | Aggregates prompt, candidate, and total tokens by `dc_model_name`, `api_product`, and `developer_app` |
| **Product, Dev & App** | `ai-gateway-product`, `ai-developer@example.com`, `ai-gateway-quickstart-app` | Configures `llmOperationGroup` with `llmTokenQuota` (default: 1,000 tokens / minute) and outputs an API key |

> **Privacy by Default:** `ML-CloudLogging` records request metadata, model name, token counts (`promptTokens`, `candidatesTokens`, `thoughtsTokens`, `totalTokens`), and fault codes to `projects/{org}/logs/apigee` without logging raw user prompts or model response text.

## Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) `>= 1.5`
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) authenticated (`gcloud auth application-default login` and `gcloud auth login`)
- A GCP Project with billing enabled and Owner / Editor + IAM Admin permissions
- `bash` (macOS/Linux default; Git Bash or WSL on Windows), `curl`, and `python3`

## Quickstart

1. **Configure your project variables:**

   ```bash
   cp terraform/terraform.tfvars.example terraform/terraform.tfvars
   ```

   Edit `terraform/terraform.tfvars` and set `project_id` (and optionally `region`, `billing_type`, `gemini_model`, `llm_token_quota_limit`).

2. **Deploy everything with a single command:**

   ```bash
   ./scripts/setup.sh
   ```

   > **Note:** Provisioning a brand-new Apigee X organization and instance takes ~30–45 minutes, and the Google-managed SSL certificate for the external HTTPS Load Balancer can take up to ~60 minutes to become `ACTIVE` after DNS/nip.io propagation.

3. **Run verification tests:**

   ```bash
   ./scripts/verify.sh
   ```

   This verifies:
   1. Missing API key returns `HTTP 401`
   2. Valid Gemini buffered request returns `HTTP 200` with `x-gateway-total-tokens`
   3. Valid Gemini SSE streaming request returns `HTTP 200` with `data:` frames
   4. Prompt injection is blocked by Model Armor
   5. Repeated requests trigger `HTTP 429` via `LLMTokenQuota`
   6. Custom report exists in Apigee and `MessageLogging` entries appear in Cloud Logging

## Sample Request

```bash
curl -sS -X POST \
  "$(terraform -chdir=terraform output -raw gateway_url)/models/gemini-3.5-flash:generateContent" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "Explain Apigee AI Gateway in one sentence."}]}
    ]
  }'
```

### Streaming (SSE)

```bash
curl -N -sS -X POST \
  "$(terraform -chdir=terraform output -raw gateway_url)/models/gemini-3.5-flash:streamGenerateContent?alt=sse" \
  -H "Content-Type: application/json" \
  -H "x-apikey: $(terraform -chdir=terraform output -raw api_key)" \
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "Count from 1 to 5."}]}
    ]
  }'
```

## Cleanup

```bash
./scripts/destroy.sh
```

## License

Apache License 2.0 — see [LICENSE](LICENSE).
