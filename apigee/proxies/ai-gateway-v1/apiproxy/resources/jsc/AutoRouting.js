// Resolve classifier category -> model from API product attributes `routing.model.<category>`.
// Adapts dynamically to whatever categories are configured via `routing.categories` (API product) or policy properties.
// Supports BOTH Gemini-style (/models/auto:*) AND OpenAI-style (/v1/chat/completions with "model":"auto") callers:
//   - OpenAI callers routing to Gemini stay on target_provider="openai" (Vertex OpenAI endpoint).
//   - OpenAI callers routing to Claude switch to target_provider="anthropic" + convert_claude_to_openai_resp="true".
// flow.quota_model stays "auto" so LLMTokenQuota continues to key on the "auto" operation.
(function () {
  var rawCats = String(
    context.getVariable("flow.router_categories")
    || context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.categories")
    || (properties && properties.categories)
    || "coding,deep_reasoning,simple,general"
  );
  var parts = rawCats.split(","), cats = [];
  for (var i = 0; i < parts.length; i++) {
    var c = parts[i].trim();
    if (c && cats.indexOf(c) === -1) { cats.push(c); }
  }
  if (!cats.length) { cats = ["coding", "deep_reasoning", "simple", "general"]; }

  var fallback = String(
    context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.fallback_category")
    || (properties && properties.fallbackCategory)
    || (cats.indexOf("general") !== -1 ? "general" : cats[cats.length - 1])
  );
  var category = fallback, confidence = "";
  try {
    var r = JSON.parse(context.getVariable("routerResponse.content") || "{}");
    var t = r.candidates[0].content.parts[0].text;
    var parsed = JSON.parse(t);
    if (parsed && typeof parsed.category === "string" && cats.indexOf(parsed.category) !== -1) {
      category = parsed.category;
    }
    if (parsed && typeof parsed.confidence === "number" && !isNaN(parsed.confidence)) {
      confidence = parsed.confidence.toFixed(2);
    }
  } catch (e) { category = fallback; }

  var prefix = "verifyapikey.VA-VerifyAPIKey.apiproduct.routing.model.";
  var model = context.getVariable(prefix + category)
    || context.getVariable(prefix + fallback)
    || context.getVariable(prefix + "general")
    || (properties && properties.defaultModel) || "";

  context.setVariable("flow.auto_routed", "true");
  context.setVariable("flow.router_category", category);
  if (confidence) { context.setVariable("flow.router_confidence", confidence); }
  context.setVariable("flow.model", model);
  var isClaude = /^claude/.test(model);
  var isOpenAIClient = context.getVariable("flow.client_format") === "openai";
  if (isClaude) {
    context.setVariable("flow.target_provider", "anthropic");
    if (isOpenAIClient) {
      context.setVariable("flow.convert_claude_to_openai_resp", "true");
      context.setVariable("flow.convert_claude_to_gemini_resp", "false");
    }
  } else {
    context.setVariable("flow.target_provider", isOpenAIClient ? "openai" : "google");
  }
})();
