# Why Apigee X for Enterprise AI & MCP Gateways
### Architectural Comparison: Apigee X vs. LiteLLM, Bifrost, OpenRouter, and Portkey

As organizations scale from single-model prototypes to multi-provider AI platforms, coding assistants, and tool-using agents, platform teams typically evaluate **standalone LLM routers** (**LiteLLM**, **Bifrost**, **OpenRouter**, **Portkey**) alongside **enterprise API control planes** (**Apigee X**).

These tools solve different layers of the stack:
- **Standalone LLM routers** focus on quick developer onboarding with pre-packaged OpenAI SDK adapters and YAML/SaaS routing rules.
- **Apigee X** provides a **managed, planet-scale API, AI, and MCP control plane** where native Google Cloud security, streaming guardrails, token quotas, and MCP authorization combine with **composable, API-driven proxy configurations**.

This guide covers Apigee X's built-in platform capabilities, what you configure in Apigee, how it compares to standalone gateways, and how **Apigee's API-first model + Apigee X Skills (`apigee-skills`)** simplify building and operating those configurations.

---

## 1. Core Apigee X Platform Capabilities

### 1.1 Managed Autoscaling for Long-Running, Resource-Intensive Model Calls (`99.99%` SLA)
- **LLM & agent calls are far heavier than standard REST APIs:** A typical REST request finishes in tens of milliseconds with small JSON payloads. Model calls send megabyte-scale context windows and hold connections, TLS state, and streaming buffers open for **`30–300 seconds`** during extended thinking and SSE token generation — often multiplied across parallel subagents.
- **Self-hosted gateways require manual scaling across multiple tiers:** On **LiteLLM** or **Bifrost**, long-running I/O-bound streams quickly exhaust worker concurrency and memory while CPU-based Kubernetes HPA lags behind; scaling proxy pods out also multiplies connection pressure on **PostgreSQL** and **Redis**, and scaling down risks dropping active streams without custom drain logic.
- **Apigee X scales automatically (`99.99%` SLA):** Google automatically scales the multi-zone Apigee X runtime to absorb concurrent long-lived model streams and traffic bursts, backed by built-in distributed quota enforcement, cached encrypted KVMs, and zero-downtime revision rollbacks — **zero HPA/KEDA rules, node pools, Postgres connection pools, or Redis clusters to size or operate**.

### 1.2 Private Cloud Perimeter & Keyless IAM
- Multi-tenant SaaS routers (**OpenRouter**, **Portkey Cloud**) route prompts, source code, and agent payloads through a third-party cloud — often conflicting with VPC Service Controls (VPC-SC), HIPAA, PCI-DSS, or regional data-residency requirements.
- **Apigee X keeps AI traffic inside your cloud security boundary:**
  - **Private Service Connect (PSC)** (northbound and southbound), **VPC-SC**, **CMEK**, and **Cloud Armor WAAP / DDoS** at the global load balancer.
  - **Keyless `<GoogleAccessToken>` authentication:** Apigee mints short-lived IAM tokens from a dedicated service account (`apigee-ai-gateway-sa`) to call Vertex AI (Gemini, Anthropic Claude, Embeddings), Model Armor, and Google Cloud's Managed BigQuery MCP Server — **zero standing JSON keys**.
  - **Trace-masked secrets for external 1P providers:** Encrypted environment KVMs load third-party keys (OpenAI, Anthropic 1P, Mistral, DeepSeek, Azure) into `private.*` variables, which Apigee automatically redacts from Debug/Trace sessions.

### 1.3 Native Streaming, Model Armor & MCP Runtime Policies
Apigee X provides built-in runtime policies for performance-critical AI and agent enforcement:
- **Chunked SSE `<EventFlow content-type="text/event-stream">`:** Streams Server-Sent Events incrementally without buffering full responses in memory.
- **Google Cloud Model Armor (`SanitizeUserPrompt` & `SanitizeModelResponse`):** Screens prompts before calling the model and scans live SSE token streams mid-flight via `<ContinuousScan>true</ContinuousScan>` over Google-internal networking (Prompt Injection, Jailbreak, RAI, Malicious URIs, and Cloud SDP PII).
- **Token & Semantic Policies:** Built-in `LLMTokenQuota` (buffered + SSE), `PromptTokenLimit`, and `SemanticCacheLookup` / `SemanticCachePopulate` backed by Vertex AI Vector Search.
- **MCP Protocol Awareness (`ParsePayload` + `payloadOperationGroup`):** Parses JSON-RPC 2.0 Model Context Protocol (`<Protocol>MCP</Protocol>`) payloads natively and enforces **per-tool authorization and quotas** directly from Apigee API Products.

### 1.4 Unified Governance Across REST APIs, LLMs, and MCP Tools
Production AI agents call **LLMs**, **MCP tool servers** (`bigquery-mcp`), and **REST/gRPC microservices** together. Instead of operating one gateway for models and a separate gateway for APIs, Apigee X governs all three on a single plane:
- **Unified API Products & Credentials:** One Developer App credential can authorize REST paths (`operationGroup`), LLM models (`llmOperationGroup`), and individual MCP tools (`payloadOperationGroup`).
- **Enterprise Monetization & Cataloging:** Built-in **Apigee Monetization** (rate plans, prepaid/postpaid billing, developer portal) and **Google Cloud API Hub** discovery (including **AI Performance** and **Tool Performance** dashboards).

### 1.5 Built-In Analytics (`19` Metrics × `68` Dimensions, `14-Month` Retention), `DataCapture` & Custom Reporting
Standalone OSS proxies typically require deploying and maintaining a separate observability store (Langfuse, Prometheus/Grafana, ClickHouse, or Postgres) — plus managing table partitioning and retention — just to answer basic traffic, latency, and team-usage questions. Apigee X includes a managed analytics engine with **14 months of data retention**:

- **`14-Month` Managed Retention (Subscription & PAYG):**
  - **Subscription orgs:** Apigee API Analytics is included out of the box with **14 months** of retention.
  - **Pay-as-you-go (`PAYG`) orgs:** Core infrastructure metrics flow to Cloud Monitoring across all tiers, while full Apigee API Analytics — with the same **14-month retention** — is enabled via the **API Analytics add-on** on `INTERMEDIATE` or `COMPREHENSIVE` environments (enabled automatically by [`terraform/apigee.tf`](../terraform/apigee.tf)).
- **Default Telemetry (`19` Built-In Metrics across `68` Dimensions — Zero Policy Config):** Every API, LLM, and MCP call automatically records **19 metrics** — traffic (`message_count`, `tps`), hop-by-hop latency (`total_response_time`, `target_response_time`, `request_processing_latency`, `response_processing_latency`), payload sizes (`request_size`, `response_size`), errors & cache (`is_error`, `policy_error`, `target_error`, `cache_hit`, `ax_cache_executed`, `ax_cache_l1_count`), and `5` monetization metrics — sliceable across **68 built-in dimensions** (`api_product`, `developer_app`, `developer_email`, `client_id`, `apiproxy`, `apiproxy_revision`, `target_host`, `response_status_code`, `target_response_code`, fault code/policy, geo country/city, user-agent/OS, and time buckets).
- **Custom AI & Business Attributes via `DataCapture`:** Extend built-in analytics with typed **Data Collectors** (`STRING` for custom dimensions like resolved model, tenant ID, cost center, or MCP tool; `INTEGER`/`FLOAT` for custom metrics like prompt, cached, candidate, thinking, and total tokens) captured in buffered flows and live SSE `<EventFlow>` ([`terraform/analytics.tf`](../terraform/analytics.tf)).
- **Custom Reports, One-Click Looker Studio (Data Studio) & Management API Dashboards:**
  - **Custom Reports:** Combine built-in dimensions (`api_product`, `developer_app`, `developer_email`) with `DataCapture` metrics (`sum(dc_total_token_count)`) in the Apigee UI or via the `/reports` REST API (provisioned automatically in [`terraform/analytics.tf`](../terraform/analytics.tf)).
  - **One-Click Looker Studio Integration:** Export any Custom Report directly into **Looker Studio (Data Studio)** with one click from the Apigee Console for executive FinOps and chargeback reporting — zero ETL required.
  - **Custom Dashboards via Management APIs:** Query aggregated stats and time-series directly over the **Apigee Stats API** (`GET /v1/organizations/{org}/environments/{env}/stats/{dimensions}`) to power internal developer portals, custom BI dashboards, or billing jobs, complemented by **`TraceCapture` (Cloud Trace / OpenTelemetry)** and **`PostClientFlow` `MessageLogging`**.

---

## 2. Architecture Breakdown: Built-In Capabilities vs. Apigee Configuration

Apigee X separates **native platform primitives** from **composable proxy and API Product configurations**. Knowing what works out of the box versus what you configure in your proxy bundle helps teams plan implementation cleanly:

| Capability | Built-In Platform Primitive | What You Configure in Apigee (Included in This Quickstart) |
|---|---|---|
| **Managed Autoscaling, Networking & Edge Security** | Apigee X autoscaling runtime, PSC, VPC-SC, CMEK, Cloud Armor WAAP | Terraform infrastructure ([`terraform/apigee.tf`](../terraform/apigee.tf), [`terraform/routing.tf`](../terraform/routing.tf)) with `timeout_sec = 300` on the HTTPS Load Balancer for long-running reasoning streams. |
| **Client Authentication & Attribution** | `VerifyAPIKey`, `OAuthV2`, `VerifyJWT`, Developer/App identity | Multi-header extraction (`ExtractVariables` / JS) when accepting keys across different SDK conventions (`Authorization: Bearer`, `x-api-key`, `x-apikey`, `api-key`). |
| **Upstream Provider Authentication** | `<GoogleAccessToken>` for keyless GCP IAM; encrypted KVMs | `<Authentication>` block on GCP `TargetEndpoint`s; `KeyValueMapOperations` (`private.*`) + `AssignMessage` header injection for external 1P providers. |
| **Server-Sent Events (SSE) Streaming** | `<EventFlow content-type="text/event-stream">` runtime | Dedicated `-stream-target` `TargetEndpoint`s (`response.streaming.enabled=true`, `300s` timeouts) and `<= 4` streaming-compatible policies in `<EventFlow><Response>`. |
| **Prompt & Live-SSE Guardrails** | `SanitizeUserPrompt` & `SanitizeModelResponse` (`ContinuousScan`) | Regional Model Armor templates ([`terraform/model_armor.tf`](../terraform/model_armor.tf)) + request prompt extraction for non-Gemini wire formats. |
| **Token Rate Limiting** | `LLMTokenQuota` & `PromptTokenLimit` policies | Policy XML binding `Identifier` / `LLMModelSource` + per-model token limits in the API Product's `llmOperationGroup`. |
| **Multi-Provider Wire Mediation** *(OpenAI ↔ Claude ↔ Gemini, `tools`, `/v1/responses`, `/v1/embeddings`)* | Programmable `JavaScript`, `AssignMessage` & conditional `RouteRule` engine | Request/response mediation scripts and per-provider `TargetEndpoint`s ([`apigee/proxies/ai-gateway-v1`](../apigee/proxies/ai-gateway-v1)) — including OpenAI `tools`/`tool_calls` ↔ Claude `tool_use`, `-YYYYMMDD` → `@YYYYMMDD` normalization, and Vertex `anthropic-beta` header filtering. |
| **Smart Routing (`/auto`), Tiers (`low`/`medium`/`high`) & Canary Splits** | `ServiceCallout`, `JavaScript`, and API Product custom attributes | Classifier callout (`SC-ModelRouter`) and routing/canary scripts driven by API Product attributes (`routing.categories`, `routing.model.*`, `routing.canary.rules`) — so Day-2 routing updates require **no proxy redeployment**. |
| **Cross-Provider `429`/`5xx` Failover** | `TargetEndpoint` status/fault handling & `ServiceCallout` | Configured fallback sequence (`SC-FallbackModel` + response normalization) wired before `PostFlow` so recovered responses retain full costing, guardrails, and analytics. |
| **FinOps Token Costing & Spend Caps** | Encrypted `KVM`, distributed `Quota`, and `Apigee Monetization` | KVM rate card ([`apigee/config/rate_card.json`](../apigee/config/rate_card.json)) + `CalculateCost.js` (normalizing uncached, cached, and thinking tokens across Gemini/Claude/OpenAI) + micro-dollar `Quota` (`QC-EnforceBudgetLimit` / `QC-DeductBudget`). |
| **MCP Tool Governance (`bigquery-mcp`)** | `ParsePayload` (`<Protocol>MCP</Protocol>`), `payloadOperationGroup` per-tool RBAC & `Quota` | Conditional flows for keyless `initialize`/`ping` handshakes, `-32601` JSON-RPC method allowlists, and tool-argument business rules (`pageSize <= 100` returning MCP `isError: true`) in [`apigee/proxies/bigquery-mcp`](../apigee/proxies/bigquery-mcp). |
| **Analytics, Custom Reporting & Observability** | **19 built-in metrics × 68 dimensions** (**14-month retention**; included in Subscription, add-on on PAYG `INTERMEDIATE`/`COMPREHENSIVE`), Custom Reports UI/API, **one-click Looker Studio**, `/stats` Management API, `TraceCapture` & `MessageLogging` | Enable `analytics_enabled = true` on PAYG environments ([`terraform/apigee.tf`](../terraform/apigee.tf)); add typed `DataCollector` resources + `DataCapture` policy ([`terraform/analytics.tf`](../terraform/analytics.tf)) for custom LLM/business fields and custom report definitions. |

---

## 3. Capability Comparison Across Gateways

| Dimension | Apigee X (`ai-gateway-v1` + `bigquery-mcp`) | LiteLLM (Self-Hosted OSS) | Bifrost (Self-Hosted OSS) | OpenRouter (SaaS) | Portkey (SaaS / Hybrid) |
|---|---|---|---|---|---|
| **Runtime & Autoscaling** | **Google-managed autoscaling (`99.99%` SLA)** — zero HPA tuning, VMs, or DBs | Customer-tuned K8s HPA + **Postgres/Redis** connection scaling & SSE drain management | Customer-tuned K8s HPA + Go containers & backing store | SaaS-managed multi-tenant scaling | SaaS-managed (or customer K8s HPA in hybrid) |
| **Data Perimeter & Networking** | **Built-in PSC, VPC-SC, CMEK & Cloud Armor WAAP** | Customer-managed VPC, LB, WAF & DB security | Customer-managed VPC, LB & WAF | Prompts traverse 3P SaaS | Prompts traverse SaaS unless self-hosted |
| **GCP Upstream Auth** | **Built-in `<GoogleAccessToken>`** (keyless IAM) + `private.*` KVM | Container Workload Identity / SA config | IAM / keys in config | Static keys or OpenRouter credits | Keys stored in Portkey vault |
| **Multi-Provider SDK Translation** | **Configured via Proxy Mediation** (ready-made in this repo & generated via `apigee-skills`) | **Built-in** Python adapters (100+ providers) | **Built-in** Go adapters | **Built-in** across hosted marketplace | **Built-in** provider adapters |
| **Routing, Canary & Failover** | **Configured Pattern** driven dynamically by **API Product attributes** | **Built-in** YAML router, retries & fallbacks | **Built-in** weighted & fallback routing | **Built-in** provider ordering & `/auto` | **Built-in** conditional/canary/fallback rules |
| **Prompt & Live-SSE Guardrails** | **Built-in Model Armor** (`SanitizeUserPrompt` + SSE `<ContinuousScan>`) | 3P guardrail plugins (SSE buffered or post-stream) | Middleware plugins | Moderation flags | External guardrail webhooks |
| **Token Quotas & Spend Controls** | **Built-in `LLMTokenQuota` / `PromptTokenLimit`** + **Configured** KVM rate card & micro-dollar `Quota` | Redis TPM/RPM + Postgres virtual-key budgets | Rate-limit & budget plugins | Per-key credit limits | Virtual-key rate & budget limits |
| **External API Monetization** | **Built-in Apigee Monetization** (rate plans, billing, portal) | Internal cost tracking only | Internal tracking | Consumer credit billing | Internal chargeback |
| **Analytics, Reporting & Dashboards** | **Built-in (`19` metrics × `68` dimensions, `14-month` retention)** + `DataCapture` + Custom Reports + **1-click Looker Studio** + `/stats` Management API + Cloud Trace/Logging | Callback exporters (Langfuse, Prometheus, OTel) + self-managed DB retention | Prometheus / OTel exporters (bring your own TSDB) | Activity & spend logs in SaaS UI | SaaS analytics UI + log/OTel export |
| **REST + LLM + MCP Unification** | **Single Control Plane** (`operationGroup` + `llmOperationGroup` + `payloadOperationGroup` + API Hub) | LLM-focused (beta MCP pass-through) | LLM-focused (basic MCP) | LLM-only | AI/MCP-focused |

---

## 4. Accelerating Configuration: API-First Control Plane + Apigee X Skills

Because Apigee X is a general-purpose policy engine, rich behaviors like cross-wire mediation, canary routing, and token-cache FinOps involve multiple XML policies and scripts. What makes this practical — and highly maintainable at scale — is that **everything in Apigee X is declarative and API-driven**:

- **Git-Native Bundles:** Every proxy is plain XML and JavaScript files — reviewable in pull requests, lintable offline, and deployed as immutable, rollback-ready revisions.
- **100% REST API Control Plane:** API Products, model/tool entitlements, quotas, routing attributes, encrypted KVMs, Developers, Apps, and Debug/Trace sessions are all standard Google Cloud REST APIs (`apigee.googleapis.com/v1/...`) and Terraform resources.

```mermaid
flowchart LR
    Intent["Requirements, Terraform<br/>& GitOps Pipelines"] --> Skills["Apigee X Skills (apigee-skills)<br/>• apigee-x-provisioning<br/>• apigee-ai-gateway<br/>• apigee-mcp-gateway<br/>• apigee-proxy-builder<br/>• apigee-proxy-lifecycle"]

    Skills -->|"Scaffold & Strict Lint<br/>(0 errors, 0 warnings)"| Bundle["Declarative Proxy Bundles<br/>XML Policies · JS Mediators · Targets<br/>(ai-gateway-v1, bigquery-mcp)"]
    Skills -->|"Apigee Management API<br/>& Terraform"| Control["API-Driven Control Plane<br/>API Products · Encrypted KVMs<br/>Model Armor · Developers & Apps"]

    Bundle --> Runtime["Apigee X Runtime (99.99% SLA)<br/>Zero-Redeploy Day-2 Governance"]
    Control -->|"Hot-Updated via API"| Runtime
```

### Building & Operating Faster with `apigee-skills`
Teams can deploy this repository directly via Terraform (`./scripts/setup.sh`) or pair an AI coding assistant (Google Antigravity, Gemini CLI, Claude Code) with the **Apigee X Skills (`apigee-skills`)** to generate, customize, and operate configurations automatically:

1. **`apigee-x-provisioning`** — Provisions Apigee X, PSC networking, HTTPS Load Balancer (`timeout_sec = 300`), IAM, Model Armor templates, and API Hub with Terraform.
2. **`apigee-ai-gateway` (`scaffold_ai_gateway.py`)** — Scaffolds multi-provider AI Gateway bundles, dedicated `-stream-target` SSE endpoints, OpenAI/Claude/Gemini mediation scripts, KVM `rate_card.json`, and matching `llmOperationGroup` API Products from declarative flags (`--claude --openai --auto-route --canary --fallback-model --cost --budget --armor-region`).
3. **`apigee-mcp-gateway` (`scaffold_mcp_proxy.py`)** — Scaffolds MCP proxies (such as [`bigquery-mcp`](../apigee/proxies/bigquery-mcp)) with `ParsePayload`, keyless handshakes, method allowlists, argument guardrails, and per-persona `payloadOperationGroup` API Products.
4. **`apigee-proxy-builder` (`recommend_policies.py`, `validate_bundle.py --strict`)** — Recommends protections in plain English and validates every policy, condition, and `<EventFlow>` constraint offline before deployment.
5. **`apigee-proxy-lifecycle` (`apigee_ctl.py`, `bundle_edit.py`)** — Automates Day-2 updates over the Apigee Management API **without redeploying proxies**:
   - Refresh model pricing live in KVM (`kvm-put ai-gateway-config rate-card`).
   - Adjust model allowlists, `/auto` targets, quotas, or canary weights (`product-apply`).
   - Diff live revisions, capture trace sessions, and roll back revisions in seconds.

---

## 5. Choosing the Right Fit

| Use Case | Recommended Architecture |
|---|---|
| Rapid prototyping or individual developers wanting instant access to 100+ hosted models with a single credit card | **OpenRouter** |
| Small teams without an Apigee footprint needing a lightweight self-hosted container to normalize OpenAI SDK calls across multiple providers | **LiteLLM** or **Bifrost** |
| Teams looking for a turnkey SaaS prompt-observability & routing dashboard and comfortable routing requests through a third-party cloud | **Portkey** |
| **Enterprise AI & Agent platforms, regulated workloads (FSI, Healthcare, Public Sector, Telco, Retail), Vertex AI + multi-cloud standardization, external API monetization, or unified governance across REST APIs, LLMs, and MCP servers** | **Apigee X (`ai-gateway-v1` + `bigquery-mcp`)** |

---

## 6. SDK & Agent Quick Migration

Once deployed via `./scripts/setup.sh`, point existing SDKs and coding agents at your Apigee X endpoints with a single Developer App API key:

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

# 2. Call Anthropic Claude on Vertex through the OpenAI SDK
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

## 7. Analytics API & BigQuery FinOps Recipes

### Query Aggregated LLM Metrics Directly via the Apigee Stats Management API
Build custom internal dashboards or chargeback scripts without standing up an external analytics database by querying built-in and `DataCapture` dimensions/metrics directly:

```bash
curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  "https://apigee.googleapis.com/v1/organizations/${PROJECT_ID}/environments/dev/stats/dc_model_name,api_product,developer_app?select=sum(message_count),avg(total_response_time),sum(dc_prompt_token_count),sum(dc_candidates_token_count),sum(dc_total_token_count)&timeRange=01/01/2026%2000:00~12/31/2026%2023:59"
```

### Stream Full Audit Logs (`ML-CloudLogging`) to BigQuery
Because `ML-CloudLogging` (`PostClientFlow`) writes structured JSON telemetry for every buffered, SSE streaming, and fault transaction to `projects/<PROJECT_ID>/logs/apigee`, a single Cloud Logging sink streams per-request FinOps and TTFT latency metrics directly into BigQuery:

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
