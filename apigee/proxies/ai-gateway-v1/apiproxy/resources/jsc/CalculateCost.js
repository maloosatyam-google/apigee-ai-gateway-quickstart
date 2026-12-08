// Calculate per-request LLM cost from the environment KVM rate card (flow.model_rates_json)
// using uncached input tokens, context-cached input tokens, and output + thinking/reasoning tokens.
(function () {
  function toInt(v) {
    var n = parseInt(v, 10);
    return (isNaN(n) || n < 0) ? 0 : n;
  }

  var rawCard = context.getVariable("flow.model_rates_json");
  if (!rawCard) {
    context.setVariable("flow.cost_source", "unavailable: missing rate card");
    return;
  }
  var card;
  try {
    card = JSON.parse(String(rawCard));
  } catch (e) {
    context.setVariable("flow.cost_source", "unavailable: malformed rate card");
    return;
  }
  if (!card || typeof card !== "object") {
    context.setVariable("flow.cost_source", "unavailable: malformed rate card");
    return;
  }

  var rawModel = String(context.getVariable("flow.model") || context.getVariable("flow.target_model") || "");
  var baseModel = rawModel.replace(/^(google|anthropic|openai|mistral|deepseek|azure)\//, "").replace(/^models\//, "").split("@")[0].replace(/-(\d{8})$/, "");
  var rate = (baseModel && card[baseModel]) || card["default"];
  if (!rate || typeof rate.input !== "number" || typeof rate.output !== "number") {
    context.setVariable("flow.cost_source", "unavailable: unpriced model " + (baseModel || "unknown"));
    return;
  }

  context.setVariable("flow.cost_source", "kvm");
  if (rate.tier) {
    context.setVariable("flow.costTier", String(rate.tier));
  }

  var isSemanticCacheHit = String(context.getVariable("flow.cached") || "") === "true";
  if (isSemanticCacheHit) {
    context.setVariable("flow.tx_cost_usd", "0.000000");
    context.setVariable("flow.tx_cost_micros", "0");
    return;
  }

  var promptTokens = toInt(context.getVariable("flow.promptTokenCount"));
  var rawCached = toInt(context.getVariable("flow.cachedTokenCount"));
  var cachedTokens = rawCached > promptTokens ? promptTokens : rawCached;
  var uncachedInputTokens = promptTokens - cachedTokens;
  var candidatesTokens = toInt(context.getVariable("flow.candidatesTokenCount"));
  var thoughtsTokens = toInt(context.getVariable("flow.thoughtsTokenCount"));
  var existingTotal = toInt(context.getVariable("flow.totalTokenCount"));

  // Vertex Gemini & Vertex OpenAI report thoughts/reasoning tokens separately from candidates/completion_tokens
  // (existingTotal >= prompt + candidates + thoughts), whereas OpenAI 1P already includes reasoning_tokens inside completion_tokens.
  var addThoughts = (thoughtsTokens > 0 && (existingTotal === 0 || existingTotal >= (promptTokens + candidatesTokens + thoughtsTokens)))
    ? thoughtsTokens : 0;
  var effectiveOutputTokens = candidatesTokens + addThoughts;
  var computedTotal = promptTokens + effectiveOutputTokens;
  var totalTokens = existingTotal > computedTotal ? existingTotal : computedTotal;

  context.setVariable("flow.cachedTokenCount", String(cachedTokens));
  context.setVariable("flow.candidatesTokenCount", String(effectiveOutputTokens));
  context.setVariable("flow.thoughtsTokenCount", String(thoughtsTokens));
  context.setVariable("flow.totalTokenCount", String(totalTokens));

  var cachedRate = (typeof rate.cachedInput === "number" && rate.cachedInput >= 0) ? rate.cachedInput : rate.input;
  var costUsd = ((uncachedInputTokens * rate.input) + (cachedTokens * cachedRate) + (effectiveOutputTokens * rate.output)) / 1000000;
  var costMicros = costUsd > 0 ? Math.max(1, Math.round(costUsd * 1000000)) : 0;

  context.setVariable("flow.tx_cost_usd", costUsd.toFixed(6));
  context.setVariable("flow.tx_cost_micros", String(costMicros));
})();
