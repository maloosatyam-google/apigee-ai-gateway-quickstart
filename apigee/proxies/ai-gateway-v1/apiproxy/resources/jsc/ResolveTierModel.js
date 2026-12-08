// Resolve abstract complexity tier aliases ("low", "medium", "high") from API Product attributes
// `routing.tier.low`, `routing.tier.medium`, `routing.tier.high` with zero classifier latency.
// Updates both flow.model and flow.quota_model so LLMTokenQuota bills against the resolved target model.
(function () {
  var m = String(context.getVariable("flow.model") || "").toLowerCase();
  if (m !== "low" && m !== "medium" && m !== "high") { return; }
  var prodAttr = context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.tier." + m);
  var fallback = m === "low" ? (properties && properties.lowModel)
    : (m === "high" ? (properties && properties.highModel) : (properties && properties.mediumModel));
  var resolved = String(prodAttr || fallback || "").trim();
  if (!resolved) { return; }
  var clean = resolved.replace(/^(google|anthropic)\//, "").replace(/^models\//, "");
  context.setVariable("flow.routing_tier", m);
  context.setVariable("flow.raw_model", resolved);
  context.setVariable("flow.model", clean);
  context.setVariable("flow.target_model", clean);
  context.setVariable("flow.quota_model", clean.split("@")[0].replace(/-(\d{8})$/, ""));
  // If Gemini caller invoked /models/low:generateContent and tier resolved to Claude, or OpenAI caller routed to Claude:
  if (/^claude/i.test(clean)) {
    context.setVariable("flow.target_provider", "anthropic");
  }
})();
