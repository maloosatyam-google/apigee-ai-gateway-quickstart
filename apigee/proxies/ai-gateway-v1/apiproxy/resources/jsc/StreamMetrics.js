// Process each SSE chunk inside <EventFlow> for Gemini (:streamGenerateContent?alt=sse) and OpenAI SSE.
// Always reset flow.stream_done to "false" on line 1 so trailing events like "data: [DONE]" never double-count.
context.setVariable("flow.stream_done", "false");
context.setVariable("flow.currentChunkText", "");
function computeStreamCost(promptTokens, cachedTokens, effectiveOutputTokens) {
  var rawCard = context.getVariable("flow.model_rates_json");
  if (!rawCard) { return; }
  try {
    var card = JSON.parse(String(rawCard));
    if (!card || typeof card !== "object") { return; }
    var rawModel = String(context.getVariable("flow.model") || context.getVariable("flow.target_model") || "");
    var baseModel = rawModel.replace(/^(google|anthropic|openai|mistral|deepseek|azure)\//, "").replace(/^models\//, "").split("@")[0].replace(/-(\d{8})$/, "");
    var rate = (baseModel && card[baseModel]) || card["default"];
    if (!rate || typeof rate.input !== "number" || typeof rate.output !== "number") { return; }
    var p = promptTokens > 0 ? promptTokens : 0;
    var c = cachedTokens > 0 ? (cachedTokens > p ? p : cachedTokens) : 0;
    var out = effectiveOutputTokens > 0 ? effectiveOutputTokens : 0;
    var cachedRate = (typeof rate.cachedInput === "number" && rate.cachedInput >= 0) ? rate.cachedInput : rate.input;
    var costUsd = (((p - c) * rate.input) + (c * cachedRate) + (out * rate.output)) / 1000000;
    var costMicros = costUsd > 0 ? Math.max(1, Math.round(costUsd * 1000000)) : 0;
    context.setVariable("flow.cost_source", "kvm");
    if (rate.tier) { context.setVariable("flow.costTier", String(rate.tier)); }
    context.setVariable("flow.cachedTokenCount", String(c));
    context.setVariable("flow.tx_cost_usd", costUsd.toFixed(6));
    context.setVariable("flow.tx_cost_micros", String(costMicros));
  } catch (ce) {
    context.setVariable("flow.cost_source", "unavailable: malformed rate card");
  }
}
try {
  var raw = context.getVariable("response.event.current.data") || "";
  if (raw) {
    var lines = String(raw).split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) { continue; }
      if (line.indexOf("data:") === 0) { line = line.substring(5).trim(); }
      if (!line || line === "[DONE]" || line.charAt(0) !== "{") { continue; }
      var ev = JSON.parse(line), deltaText = "";
      if (ev.modelVersion) { context.setVariable("flow.responseModelVersion", String(ev.modelVersion)); }
      else if (ev.model) { context.setVariable("flow.responseModelVersion", String(ev.model)); }

      if (ev.candidates && ev.candidates.length && ev.candidates[0].content && ev.candidates[0].content.parts) {
        var parts = ev.candidates[0].content.parts;
        for (var p = 0; p < parts.length; p++) {
          if (parts[p] && typeof parts[p].text === "string" && !parts[p].thought) {
            deltaText += parts[p].text;
          }
        }
      } else if (ev.choices && ev.choices.length && ev.choices[0].delta && typeof ev.choices[0].delta.content === "string") {
        deltaText = ev.choices[0].delta.content;
      }
      if (deltaText) {
        context.setVariable("flow.currentChunkText", deltaText);
        var prev = context.getVariable("flow.responseText") || "";
        if (prev.length < 4096) {
          var acc = (prev + deltaText).substring(0, 4096);
          context.setVariable("flow.responseText", acc);
          context.setVariable("flow.logResponse", acc);
        }
      }

      var u = ev.usageMetadata;
      if (u) {
        var gp = u.promptTokenCount || 0, gc = u.cachedContentTokenCount || 0;
        var gcand = u.candidatesTokenCount || 0, gth = u.thoughtsTokenCount || 0;
        var gtot = u.totalTokenCount || (gp + gcand + gth);
        context.setVariable("flow.promptTokenCount", String(gp));
        context.setVariable("flow.cachedTokenCount", String(gc));
        context.setVariable("flow.candidatesTokenCount", String(gcand + gth));
        context.setVariable("flow.thoughtsTokenCount", String(gth));
        context.setVariable("flow.totalTokenCount", String(gtot));
        if (ev.candidates && ev.candidates[0] && ev.candidates[0].finishReason) {
          context.setVariable("flow.stream_done", "true");
          context.setVariable("flow.responseContent", line);
          if (!context.getVariable("flow.logResponse")) { context.setVariable("flow.logResponse", line); }
          computeStreamCost(gp, gc, gcand + gth);
        }
      } else if (ev.usage && (ev.usage.total_tokens !== undefined || ev.usage.prompt_tokens !== undefined)) {
        var oaiP = ev.usage.prompt_tokens || 0, oaiC = ev.usage.completion_tokens || 0;
        var oaiCached = (ev.usage.prompt_tokens_details && ev.usage.prompt_tokens_details.cached_tokens) || 0;
        var oaiReason = (ev.usage.completion_tokens_details && ev.usage.completion_tokens_details.reasoning_tokens) || 0;
        var oaiRawTot = ev.usage.total_tokens !== undefined ? ev.usage.total_tokens : (oaiP + oaiC);
        var oaiAddReason = (oaiReason > 0 && oaiRawTot >= (oaiP + oaiC + oaiReason)) ? oaiReason : 0;
        var oaiOut = oaiC + oaiAddReason;
        var oaiT = oaiRawTot > (oaiP + oaiOut) ? oaiRawTot : (oaiP + oaiOut);
        context.setVariable("flow.promptTokenCount", String(oaiP));
        context.setVariable("flow.cachedTokenCount", String(oaiCached));
        context.setVariable("flow.candidatesTokenCount", String(oaiOut));
        context.setVariable("flow.thoughtsTokenCount", String(oaiReason));
        context.setVariable("flow.totalTokenCount", String(oaiT));
        context.setVariable("flow.stream_done", "true");
        context.setVariable("flow.responseContent", line);
        if (!context.getVariable("flow.logResponse")) { context.setVariable("flow.logResponse", line); }
        computeStreamCost(oaiP, oaiCached, oaiOut);
      }
    }
  }
} catch (e) { /* non-JSON SSE event: ignore */ }
