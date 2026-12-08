// Extract Claude buffered usage (incl. cache_read_input_tokens / cache_creation_input_tokens) into flow.*
// and (when flow.convert_claude_to_gemini_resp === "true") convert Anthropic Messages -> Gemini response. Rhino (ES5).
// Note: Anthropic usage.input_tokens excludes cache_read_input_tokens and cache_creation_input_tokens, so
// promptTokenCount = input_tokens + cache_read_input_tokens + cache_creation_input_tokens and
// cachedContentTokenCount = cache_read_input_tokens.
try {
  var c = JSON.parse(context.getVariable("response.content") || "{}");
  var u = c.usage || {};
  var rawIn = u.input_tokens || 0;
  var cacheRead = u.cache_read_input_tokens || 0;
  var cacheCreate = u.cache_creation_input_tokens || 0;
  var pin = rawIn + cacheRead + cacheCreate;
  var pout = u.output_tokens || 0;
  if (u.input_tokens !== undefined || u.output_tokens !== undefined || u.cache_read_input_tokens !== undefined) {
    context.setVariable("flow.promptTokenCount", String(pin));
    context.setVariable("flow.cachedTokenCount", String(cacheRead));
    context.setVariable("flow.candidatesTokenCount", String(pout));
    context.setVariable("flow.totalTokenCount", String(pin + pout));
  }
  if (Object.prototype.toString.call(c.content) === "[object Array]") {
    var parts = [], text = "", fullText = "", oaiToolCalls = [];
    for (var i = 0; i < c.content.length; i++) {
      var b = c.content[i] || {};
      if (b.type === "text" && b.text) { text += b.text; fullText += b.text; }
      else if (b.type === "tool_use") {
        if (text) { parts.push({ text: text }); text = ""; }
        parts.push({ functionCall: { id: b.id || "", name: b.name || "", args: b.input || {} } });
        oaiToolCalls.push({
          id: b.id || ("call_" + (oaiToolCalls.length + 1)),
          type: "function",
          "function": { name: b.name || "", arguments: JSON.stringify(b.input || {}) }
        });
      }
    }
    if (fullText) { context.setVariable("flow.responseText", fullText.substring(0, 4096)); }
    if (context.getVariable("flow.convert_claude_to_openai_resp") === "true") {
      var oaiFinish = c.stop_reason === "max_tokens" ? "length" : ((c.stop_reason === "tool_use" || oaiToolCalls.length) ? "tool_calls" : "stop");
      var oaiMsg = { role: "assistant", content: fullText || (oaiToolCalls.length ? null : "") };
      if (oaiToolCalls.length) { oaiMsg.tool_calls = oaiToolCalls; }
      context.setVariable("response.content", JSON.stringify({
        id: c.id || "chatcmpl-claude",
        object: "chat.completion",
        model: c.model || context.getVariable("flow.model") || "",
        choices: [{ index: 0, message: oaiMsg, finish_reason: oaiFinish }],
        usage: {
          prompt_tokens: pin,
          completion_tokens: pout,
          total_tokens: pin + pout,
          prompt_tokens_details: { cached_tokens: cacheRead }
        }
      }));
    } else if (context.getVariable("flow.convert_claude_to_gemini_resp") !== "false") {
      if (text) { parts.push({ text: text }); }
      if (!parts.length) { parts.push({ text: "" }); }
      var finish = c.stop_reason === "max_tokens" ? "MAX_TOKENS" : (c.stop_reason === "refusal" ? "SAFETY" : "STOP");
      var usageMeta = { promptTokenCount: pin, candidatesTokenCount: pout, totalTokenCount: pin + pout };
      if (cacheRead > 0) { usageMeta.cachedContentTokenCount = cacheRead; }
      context.setVariable("response.content", JSON.stringify({
        candidates: [{ content: { role: "model", parts: parts }, finishReason: finish }],
        usageMetadata: usageMeta,
        modelVersion: c.model || context.getVariable("flow.model")
      }));
    }
  }
} catch (e) {
  context.setVariable("flow.claude_format_error", String(e));
}
