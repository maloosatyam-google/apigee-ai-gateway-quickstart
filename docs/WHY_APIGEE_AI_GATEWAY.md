# Apigee X for Enterprise AI & MCP Gateways
### Capability Overview & Comparison: Apigee X vs. LiteLLM, Bifrost, OpenRouter, and Portkey

This document outlines the architecture and capabilities of **Apigee X** (`ai-gateway-v1` and `bigquery-mcp`), details the platform features and proxy/API Product configurations used in this repository, and compares Apigee X with **LiteLLM**, **Bifrost**, **OpenRouter**, and **Portkey**.

---

## 1. Apigee X Platform Capabilities

### 1.1 Managed Autoscaling for Long-Running Model Calls (Up to `99.99%` SLA)
- **Workload profile:** Model and agent requests carry large context payloads and hold connections, TLS state, and streaming buffers open for **`30–300 seconds`** during extended thinking and Server-Sent Events (SSE) generation, often across concurrent subagents.
- **Managed scaling:** Apigee X scales runtime capacity automatically (with SLAs **up to `99.99%`** depending on topology/tier) for both throughput and concurrent long-lived streams, backed by distributed quota counters, cached encrypted KVMs, and zero-downtime revision rollbacks — without managing Kubernetes HPA rules, worker pools, PostgreSQL connection pools, or Redis clusters.

### 1.2 Private Cloud Perimeter & Keyless IAM
- **Private networking & edge security:** Northbound and southbound **Private Service Connect (PSC)**, **VPC Service Controls (VPC-SC)**, **CMEK**, and **Cloud Armor WAAP / DDoS** protection keep prompts and agent payloads inside your Google Cloud boundary without traversing third-party SaaS infrastructure.
- **Keyless `<GoogleAccessToken>` authentication:** Apigee mints short-lived IAM tokens from a dedicated service account (`apigee-ai-gateway-sa`) to authenticate directly to Vertex AI (Gemini, Anthropic Claude, Embeddings), Model Armor, and Google Cloud's Managed BigQuery MCP Server with zero standing JSON keys.
- **Trace-masked external keys:** Encrypted environment KVMs load third-party provider keys (OpenAI, Anthropic 1P, Mistral, DeepSeek, Azure) into `private.*` variables, which are automatically redacted from Debug/Trace sessions.

### 1.3 Built-In Streaming, Model Armor & MCP Policies
- **Chunked SSE `<EventFlow content-type="text/event-stream">`:** Processes Server-Sent Events incrementally without buffering full responses in memory.
- **Google Cloud Model Armor (`SanitizeUserPrompt` & `SanitizeModelResponse`):** Screens user prompts pre-inference and scans live SSE token streams incrementally via `<ContinuousScan>true</ContinuousScan>` (Prompt Injection, Jailbreak, RAI, Malicious URIs, and Cloud SDP PII).
- **Token & Semantic Policies:** Built-in `LLMTokenQuota` (buffered + SSE), `PromptTokenLimit`, and `SemanticCacheLookup` / `SemanticCachePopulate` (Vertex AI Vector Search).
- **MCP Protocol Parsing (`ParsePayload` + `payloadOperationGroup`):** Parses JSON-RPC 2.0 Model Context Protocol (`<Protocol>MCP</Protocol>`) requests natively and enforces per-tool authorization and quotas from Apigee API Products.

### 1.4 Unified Governance Across REST APIs, LLMs, and MCP Tools
- **Single API Product & App Model:** One Developer App credential governs REST paths (`operationGroup`), LLM models (`llmOperationGroup`), and individual MCP tools (`payloadOperationGroup`).
- **Monetization & Cataloging:** Built-in **Apigee Monetization** (rate plans, prepaid/postpaid billing, developer portal) and **Google Cloud API Hub** discovery (including **AI Performance** and **Tool Performance** dashboards).

### 1.5 Analytics (`19` Metrics × `68` Dimensions, `14-Month` Retention), `DataCapture` & Reporting
- **`14-Month` Managed Retention:**
  - **Subscription organizations:** Apigee API Analytics is included by default with **14 months** of retention.
  - **Pay-as-you-go (`PAYG`) organizations:** Core infrastructure metrics are emitted to Cloud Monitoring across all tiers (`BASE`, `INTERMEDIATE`, `COMPREHENSIVE`), while full Apigee API Analytics with **14 months** of retention is available via the **API Analytics add-on** on `INTERMEDIATE` and `COMPREHENSIVE` environments (enabled in [`terraform/apigee.tf`](../terraform/apigee.tf)).
- **Default Telemetry (`19` Metrics across `68` Dimensions):** Automatically records **19 metrics** — traffic (`message_count`, `tps`), hop-by-hop latency (`total_response_time`, `target_response_time`, `request_processing_latency`, `response_processing_latency`), payload sizes (`request_size`, `response_size`), errors and cache (`is_error`, `policy_error`, `target_error`, `cache_hit`, `ax_cache_executed`, `ax_cache_l1_count`), and `5` monetization metrics — across **68 dimensions** (`api_product`, `developer_app`, `developer_email`, `client_id`, `apiproxy`, `apiproxy_revision`, `target_host`, `response_status_code`, `target_response_code`, fault code/policy, geo country/city, user-agent/OS, and time intervals) with zero policy configuration.
- **Custom Data via `DataCapture`:** Typed **Data Collectors** (`STRING` for custom dimensions such as model name, tenant ID, or MCP tool; `INTEGER`/`FLOAT` for custom metrics such as prompt, cached, candidate, thinking, and total tokens) capture domain-specific fields across buffered flows and live SSE `<EventFlow>` ([`terraform/analytics.tf`](../terraform/analytics.tf)).
- **Custom Reports, Looker Studio & Management APIs:**
  - **Custom Reports:** Combine built-in and `DataCapture` dimensions/metrics in the Apigee UI or `/reports` REST API ([`terraform/analytics.tf`](../terraform/analytics.tf)).
  - **One-Click Looker Studio Integration:** Open any Custom Report directly in **Looker Studio (Data Studio)** from the Apigee Console.
  - **Custom Dashboards via Management APIs:** Query aggregated metrics programmatically via the **Apigee Stats API** (`GET /v1/organizations/{org}/environments/{env}/stats/{dimensions}`), alongside **`TraceCapture` (Cloud Trace / OpenTelemetry)**.
- **Structured Audit Logging (`MessageLogging`) & Configurable PII Masking:** `PostClientFlow` `MessageLogging` streams structured request/response audit logs asynchronously after the client response completes, and can be configured to mask or de-identify PII before storage (via proxy JavaScript/policy variable redaction, Model Armor + Cloud Sensitive Data Protection de-identification templates, or Cloud Logging SDP rules) — alongside Apigee's built-in `debugmask` (JSONPath, XPath, and `private.*` redaction) for Debug/Trace sessions.

---

## 2. Implementation Architecture on Apigee X

| Capability | Apigee X Platform Feature | Proxy, KVM & API Product Configuration |
|---|---|---|
| **Autoscaling, Networking & Edge Security** | Managed autoscaling runtime, PSC, VPC-SC, CMEK, Cloud Armor WAAP | Terraform infrastructure ([`terraform/apigee.tf`](../terraform/apigee.tf), [`terraform/routing.tf`](../terraform/routing.tf)) with `timeout_sec = 300` on the HTTPS Load Balancer. |
| **Client Authentication & Attribution** | `VerifyAPIKey`, `OAuthV2`, `VerifyJWT`, Developer/App identity | `ExtractVariables` / JavaScript header extraction (`Authorization: Bearer`, `x-api-key`, `x-apikey`, `api-key`). |
| **Upstream Authentication** | `<GoogleAccessToken>` IAM; encrypted KVMs (`private.*`) | `<Authentication>` block on GCP `TargetEndpoint`s; `KeyValueMapOperations` + `AssignMessage` for external 1P APIs. |
| **SSE Streaming** | `<EventFlow content-type="text/event-stream">` | Dedicated `-stream-target` `TargetEndpoint`s (`response.streaming.enabled=true`, `300s` timeouts) and `<= 4` policies in `<EventFlow><Response>`. |
| **Prompt & Live-SSE Guardrails** | `SanitizeUserPrompt` & `SanitizeModelResponse` (`ContinuousScan`) | Regional Model Armor templates ([`terraform/model_armor.tf`](../terraform/model_armor.tf)) + request prompt extraction for non-Gemini formats. |
| **Token Rate Limiting** | `LLMTokenQuota` & `PromptTokenLimit` | Policy XML (`Identifier` / `LLMModelSource`) + per-model limits in the API Product's `llmOperationGroup`. |
| **Multi-Provider Wire Mediation** *(OpenAI ↔ Claude ↔ Gemini, `tools`, `/v1/responses`, `/v1/embeddings`)* | `JavaScript`, `AssignMessage` & conditional `RouteRule` engine | Mediation scripts and per-provider `TargetEndpoint`s ([`apigee/proxies/ai-gateway-v1`](../apigee/proxies/ai-gateway-v1)), including OpenAI `tools`/`tool_calls` ↔ Claude `tool_use`, `-YYYYMMDD` → `@YYYYMMDD` normalization, and Vertex `anthropic-beta` filtering. |
| **Auto-Routing (`/auto`), Tiers (`low`/`medium`/`high`) & Canary Splits** | `ServiceCallout`, `JavaScript` & API Product custom attributes | Classifier callout (`SC-ModelRouter`) and routing/canary scripts driven by API Product attributes (`routing.categories`, `routing.model.*`, `routing.canary.rules`). |
| **Cross-Provider `429`/`5xx` Failover** | `TargetEndpoint` status/fault handling & `ServiceCallout` | Fallback callout (`SC-FallbackModel`) and response normalization executed prior to `PostFlow` costing, guardrails, and analytics. |
| **FinOps Token Costing & Spend Caps** | Encrypted `KVM`, distributed `Quota` & `Apigee Monetization` | KVM rate card ([`apigee/config/rate_card.json`](../apigee/config/rate_card.json)) + `CalculateCost.js` (uncached, cached, and thinking token normalization) + micro-dollar `Quota` (`QC-EnforceBudgetLimit` / `QC-DeductBudget`). |
| **MCP Tool Governance (`bigquery-mcp`)** | `ParsePayload` (`<Protocol>MCP</Protocol>`), `payloadOperationGroup` & `Quota` | Conditional flows for keyless `initialize`/`ping` handshakes, `-32601` method allowlists, and `pageSize <= 100` MCP `isError: true` checks ([`apigee/proxies/bigquery-mcp`](../apigee/proxies/bigquery-mcp)). |
| **Analytics & Custom Reporting** | `19` metrics × `68` dimensions (`14-month` retention), Custom Reports, Looker Studio, `/stats` API, `TraceCapture` | `analytics_enabled = true` on PAYG environments ([`terraform/apigee.tf`](../terraform/apigee.tf)); `DataCollector` resources + `DataCapture` policy + custom report definitions ([`terraform/analytics.tf`](../terraform/analytics.tf)). |
| **Audit Logging (`MessageLogging`) & PII Masking** | `PostClientFlow` `MessageLogging`, built-in `debugmask` (Debug/Trace JSONPath/XPath/`private.*` masking), Cloud SDP & Cloud Logging | `ML-CloudLogging` payload configuration; optional PII masking configured via proxy JS/policy variable sanitization, Model Armor / Cloud SDP de-identification templates, or Cloud Logging router rules. |

---

## 3. Gateway Capability Matrix

| Dimension | Apigee X (`ai-gateway-v1` + `bigquery-mcp`) | LiteLLM (Self-Hosted OSS) | Bifrost (Self-Hosted OSS) | OpenRouter (SaaS) | Portkey (SaaS / Hybrid) |
|---|---|---|---|---|---|
| **Runtime & Autoscaling** | Google-managed autoscaling (up to `99.99%` SLA); zero VMs or DBs | Self-managed K8s HPA + Postgres/Redis scaling & SSE drain config | Self-managed K8s HPA + Go containers & backing store | Multi-tenant SaaS scaling | Managed SaaS (or self-managed K8s in hybrid) |
| **Data Perimeter & Networking** | PSC, VPC-SC, CMEK & Cloud Armor WAAP | Self-managed VPC, LB, WAF & DB security | Self-managed VPC, LB & WAF | 3P SaaS data path | 3P SaaS data path unless self-hosted |
| **GCP Upstream Auth** | `<GoogleAccessToken>` keyless IAM + `private.*` KVM | Container Workload Identity / SA config | IAM / keys in config | Static keys or OpenRouter credits | Keys stored in Portkey vault |
| **Multi-Provider SDK Translation** | Configured via proxy mediation policies & JS ([`apigee-skills`](https://github.com/maloosatyam-google/apigee-skills) / quickstart) | Built-in Python adapters (100+ providers) | Built-in Go adapters | Built-in across hosted catalog | Built-in provider adapters |
| **Routing, Canary & Failover** | Configured via `ServiceCallout` + JS driven by API Product attributes | Built-in YAML router, retries & fallbacks | Built-in weighted & fallback routing | Built-in provider ordering & `/auto` | Built-in conditional, canary & fallback rules |
| **Prompt & Live-SSE Guardrails** | Built-in Model Armor (`SanitizeUserPrompt` + SSE `<ContinuousScan>`) | 3P guardrail plugins (SSE buffered or post-stream) | Middleware plugins | Moderation flags | External guardrail webhooks |
| **Token Quotas & Spend Controls** | Built-in `LLMTokenQuota` / `PromptTokenLimit` + configured KVM rate card & micro-dollar `Quota` | Redis TPM/RPM + Postgres virtual-key budgets | Rate-limit & budget plugins | Per-key credit limits | Virtual-key rate & budget limits |
| **External API Monetization** | Built-in Apigee Monetization (rate plans, billing, portal) | Internal cost tracking | Internal cost tracking | Consumer credit billing | Internal chargeback |
| **Analytics, Reporting & Dashboards** | Built-in (`19` metrics × `68` dimensions, `14-month` retention) + `DataCapture` + Custom Reports + 1-click Looker Studio + `/stats` API + `TraceCapture` | Callback exporters (Langfuse, Prometheus, OTel) + self-managed DB retention | Prometheus / OTel exporters | Activity & spend logs in SaaS UI | SaaS analytics UI + log/OTel export |
| **Audit Logging & PII Data Masking** | `PostClientFlow` `MessageLogging` + built-in `debugmask` (Trace) + configurable PII masking (proxy JS/policies, Model Armor / Cloud SDP de-identify, Cloud Logging SDP) | Presidio / custom Python callback masking before DB/log export | Custom Go middleware masking | Prompt-logging opt-out; no custom PII redaction rules | PII redaction guardrails & enterprise log filters |
| **REST + LLM + MCP Unification** | Single control plane (`operationGroup` + `llmOperationGroup` + `payloadOperationGroup` + API Hub) | LLM-focused (beta MCP pass-through) | LLM-focused (basic MCP) | LLM-only | AI/MCP-focused |

---

## 4. API-Driven Control Plane & Apigee X Skills ([`apigee-skills`](https://github.com/maloosatyam-google/apigee-skills))

Every layer of Apigee X is declarative and API-addressable:
- **Declarative Proxy Bundles:** Proxy policies (XML) and mediation scripts (JavaScript) live in Git, validate offline, and deploy as immutable, versioned revisions.
- **REST API Control Plane:** API Products, model/tool entitlements, quotas, routing attributes, encrypted KVMs, Developers, Apps, and Debug/Trace sessions are managed via Google Cloud REST APIs (`apigee.googleapis.com/v1/...`) and Terraform.

```mermaid
flowchart LR
    Intent["Terraform & GitOps<br/>or AI Coding Assistant"] --> Skills["Apigee X Skills (apigee-skills)<br/>• apigee-x-provisioning<br/>• apigee-ai-gateway<br/>• apigee-mcp-gateway<br/>• apigee-proxy-builder<br/>• apigee-proxy-lifecycle"]

    Skills -->|"Scaffold & Validate<br/>(0 errors, 0 warnings)"| Bundle["Declarative Proxy Bundles<br/>XML Policies · JS Mediators · Targets<br/>(ai-gateway-v1, bigquery-mcp)"]
    Skills -->|"Apigee Management API<br/>& Terraform"| Control["API-Driven Control Plane<br/>API Products · Encrypted KVMs<br/>Model Armor · Developers & Apps"]

    Bundle --> Runtime["Apigee X Runtime (Up to 99.99% SLA)<br/>Managed Autoscaling"]
    Control -->|"Hot-Updated via API"| Runtime
```

### Automating Build & Day-2 Operations with [`apigee-skills`](https://github.com/maloosatyam-google/apigee-skills)
Deploy this repository directly with `./scripts/setup.sh`, or install **[`apigee-skills`](https://github.com/maloosatyam-google/apigee-skills)** in an AI coding assistant (Google Antigravity, Gemini CLI, Claude Code, GitHub Copilot, Cursor) to generate and manage configurations over the Apigee Management API:

1. **[`apigee-x-provisioning`](https://github.com/maloosatyam-google/apigee-skills/tree/main/skills/apigee-x-provisioning)** — Provisions Apigee X, PSC networking, HTTPS Load Balancer (`timeout_sec = 300`), IAM, Model Armor templates, and API Hub via Terraform.
2. **[`apigee-ai-gateway`](https://github.com/maloosatyam-google/apigee-skills/tree/main/skills/apigee-ai-gateway) (`scaffold_ai_gateway.py`)** — Generates multi-provider AI Gateway bundles, `-stream-target` SSE endpoints, OpenAI/Claude/Gemini mediation scripts, KVM `rate_card.json`, and `llmOperationGroup` API Products (`--claude --openai --auto-route --canary --fallback-model --cost --budget --armor-region`).
3. **[`apigee-mcp-gateway`](https://github.com/maloosatyam-google/apigee-skills/tree/main/skills/apigee-mcp-gateway) (`scaffold_mcp_proxy.py`)** — Generates MCP proxies (such as [`bigquery-mcp`](../apigee/proxies/bigquery-mcp)) with `ParsePayload`, keyless handshakes, method allowlists, argument guardrails, and per-persona `payloadOperationGroup` API Products.
4. **[`apigee-proxy-builder`](https://github.com/maloosatyam-google/apigee-skills/tree/main/skills/apigee-proxy-builder) (`recommend_policies.py`, `validate_bundle.py --strict`)** — Maps requirements to Apigee policies and statically validates XML references, `<Condition>` expressions, and `<EventFlow>` constraints offline.
5. **[`apigee-proxy-lifecycle`](https://github.com/maloosatyam-google/apigee-skills/tree/main/skills/apigee-proxy-lifecycle) (`apigee_ctl.py`, `bundle_edit.py`)** — Executes Day-2 changes via the Apigee Management API without proxy redeployment:
   - Update KVM rate cards (`kvm-put ai-gateway-config rate-card`).
   - Update model entitlements, `/auto` targets, quotas, or canary weights (`product-apply`).
   - Diff deployed revisions, run Debug/Trace sessions, and roll back revisions.

---

## 5. SDK & Agent Quickstart

### OpenAI Python SDK (Chat, Auto-Routing, Claude Mediation, Responses & Embeddings)
```python
from openai import OpenAI

client = OpenAI(
    base_url="https://<gateway-host>/ai/v1/v1",
    api_key="<apigee-api-key>",
)

# 1. Dynamic intent auto-routing ("auto" resolved per API Product attributes)
chat = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Write a thread-safe LRU cache in Go."}],
)

# 2. Anthropic Claude on Vertex via the OpenAI SDK
claude_chat = client.chat.completions.create(
    model="claude-haiku-4-5",
    messages=[{"role": "user", "content": "Summarize zero-trust networking in 2 bullets."}],
)

# 3. OpenAI Responses API & Embeddings API
resp = client.responses.create(
    model="low",
    instructions="Be concise.",
    input="Explain Private Service Connect in one sentence.",
)
emb = client.embeddings.create(
    model="text-embedding-3-small",
    input=["Apigee X AI Gateway", "Model Armor SSE guardrails"],
)
```

### Anthropic Python SDK / Claude Code
```python
from anthropic import Anthropic

client = Anthropic(
    base_url="https://<gateway-host>/ai/v1",
    api_key="<apigee-api-key>",
)

msg = client.messages.create(
    model="claude-haiku-4-5",
    max_tokens=256,
    messages=[{"role": "user", "content": "Explain Apigee API Products in 2 sentences."}],
)
```

### Google GenAI SDK (Gemini Native & `/models/auto`)
```python
from google import genai
from google.genai import types

client = genai.Client(
    api_key="<apigee-api-key>",
    http_options=types.HttpOptions(
        base_url="https://<gateway-host>/ai/v1",
        api_version="v1",
    ),
)

resp = client.models.generate_content(
    model="auto",
    contents="Compare optimistic vs. pessimistic concurrency control.",
)
```

### MCP Agents (`bigquery-mcp` — Gemini CLI, Antigravity, Claude Code)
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

---

## 6. Analytics API & BigQuery FinOps Queries

### Query Aggregated Metrics via the Apigee Stats Management API
```bash
curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  "https://apigee.googleapis.com/v1/organizations/${PROJECT_ID}/environments/dev/stats/dc_model_name,api_product,developer_app?select=sum(message_count),avg(total_response_time),sum(dc_prompt_token_count),sum(dc_candidates_token_count),sum(dc_total_token_count)&timeRange=01/01/2026%2000:00~12/31/2026%2023:59"
```

### Export Structured Audit Logs (`ML-CloudLogging`) to BigQuery
```bash
gcloud logging sinks create apigee-ai-gateway-bq \
  "bigquery.googleapis.com/projects/${PROJECT_ID}/datasets/apigee_ai_telemetry" \
  --log-filter="logName=\"projects/${PROJECT_ID}/logs/apigee\""
```

```sql
SELECT
  jsonPayload.apiProxyName AS proxy_name,
  jsonPayload.apiProduct AS api_product,
  jsonPayload.userEmail AS developer_email,
  COALESCE(jsonPayload.model, jsonPayload.mcpOperation) AS model_or_mcp_tool,
  jsonPayload.targetProvider AS provider,
  COUNT(*) AS requests,
  SUM(SAFE_CAST(jsonPayload.promptTokens AS INT64)) AS prompt_tokens,
  SUM(SAFE_CAST(jsonPayload.cachedTokens AS INT64)) AS cached_tokens,
  SUM(SAFE_CAST(jsonPayload.totalTokens AS INT64)) AS total_tokens,
  ROUND(SUM(SAFE_CAST(jsonPayload.costUsd AS FLOAT64)), 4) AS total_cost_usd,
  COUNTIF(jsonPayload.fallback = 'true') AS fallback_count,
  APPROX_QUANTILES(
    SAFE_CAST(jsonPayload.targetReceivedStartTimeEpoch AS INT64)
    - SAFE_CAST(jsonPayload.targetSentStartTimeEpoch AS INT64), 100
  )[OFFSET(95)] AS p95_ttft_ms
FROM `apigee_ai_telemetry.apigee_*`
GROUP BY 1, 2, 3, 4, 5
ORDER BY total_cost_usd DESC, requests DESC;
```
