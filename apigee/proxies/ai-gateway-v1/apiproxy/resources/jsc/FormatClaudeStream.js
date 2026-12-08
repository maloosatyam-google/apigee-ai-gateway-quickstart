// Anthropic :streamRawPredict SSE event processor inside <EventFlow>.
// Resets flow.stream_done = "false" on every chunk so trailing message_stop / ping events never
// trigger LTQ-TokenCountSSE or DC-ModelAnalytics twice. Converts to Gemini SSE when
// flow.convert_claude_to_gemini_resp === "true", or preserves native Anthropic SSE otherwise.
context.setVariable("flow.stream_done", "false");
context.setVariable("flow.currentChunkText", "");
function computeClaudeStreamCost(promptTokens, cachedTokens, outputTokens) {
  var rawCard = context.getVariable("flow.model_rates_json");
  if (!rawCard) { return; }
  try {
    var card = JSON.parse(String(rawCard));
    if (!card || typeof card !== "object") { return; }
    var rawModel = String(context.getVariable("flow.target_model") || context.getVariable("flow.model") || "");
    var baseModel = rawModel.replace(/^(google|anthropic)\//, "").replace(/^models\//, "").split("@")[0];
    var rate = (baseModel && card[baseModel]) || card["default"];
    if (!rate || typeof rate.input !== "number" || typeof rate.output !== "number") { return; }
    var p = promptTokens > 0 ? promptTokens : 0;
    var c = cachedTokens > 0 ? (cachedTokens > p ? p : cachedTokens) : 0;
    var out = outputTokens > 0 ? outputTokens : 0;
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
  var convert = context.getVariable("flow.convert_claude_to_gemini_resp") === "true";
  var convertOpenAI = context.getVariable("flow.convert_claude_to_openai_resp") === "true";
  var mediate = convert || convertOpenAI;
  if (raw) {
    var ev = JSON.parse(raw), t = ev.type || "";
    var model = context.getVariable("flow.claude_stream_model") || context.getVariable("flow.model") || "";
    var emitGemini = function (obj) {
      var s = JSON.stringify(obj);
      context.setVariable("response.event.current.data", s);
      context.setVariable("response.event.current.content", "data: " + s + "\n\n");
    };
    var emitOpenAI = function (obj, done) {
      var s = JSON.stringify(obj);
      context.setVariable("response.event.current.data", s);
      context.setVariable("response.event.current.content", "data: " + s + "\n\n" + (done ? "data: [DONE]\n\n" : ""));
    };
    var suppress = function () {
      context.setVariable("response.event.current.data", "");
      context.setVariable("response.event.current.content", "");
    };
    if (t === "message_start") {
      var m = ev.message || {}, mu = m.usage || {};
      if (m.model) {
        model = m.model;
        context.setVariable("flow.claude_stream_model", model);
        context.setVariable("flow.responseModelVersion", model);
      }
      var mCacheRead = mu.cache_read_input_tokens || 0;
      var mCacheCreate = mu.cache_creation_input_tokens || 0;
      var mTotalIn = (mu.input_tokens || 0) + mCacheRead + mCacheCreate;
      context.setVariable("flow.claude_input_tokens", String(mTotalIn));
      context.setVariable("flow.claude_cached_tokens", String(mCacheRead));
      context.setVariable("flow.promptTokenCount", String(mTotalIn));
      context.setVariable("flow.cachedTokenCount", String(mCacheRead));
      if (mediate) { suppress(); }
    } else if (t === "content_block_start") {
      var cb = ev.content_block || {};
      if (cb.type === "tool_use") {
        var nextIdx = parseInt(context.getVariable("flow.claude_tool_idx") || "-1", 10) + 1;
        context.setVariable("flow.claude_tool_idx", String(nextIdx));
        context.setVariable("flow.claude_tool_id", cb.id || ("call_" + nextIdx));
        context.setVariable("flow.claude_tool_name", cb.name || "");
        context.setVariable("flow.claude_tool_json", "");
        if (convertOpenAI) {
          emitOpenAI({
            id: "chatcmpl-claude",
            object: "chat.completion.chunk",
            model: model,
            choices: [{
              index: 0,
              delta: { tool_calls: [{ index: nextIdx, id: cb.id || ("call_" + nextIdx), type: "function", "function": { name: cb.name || "", arguments: "" } }] },
              finish_reason: null
            }]
          }, false);
        } else if (convert) { suppress(); }
      } else if (mediate) { suppress(); }
    } else if (t === "content_block_delta") {
      var d = ev.delta || {};
      if (d.type === "text_delta" && d.text) {
        context.setVariable("flow.currentChunkText", d.text);
        var prevTxt = context.getVariable("flow.responseText") || "";
        if (prevTxt.length < 4096) {
          var accTxt = (prevTxt + d.text).substring(0, 4096);
              context.setVariable("flow.responseText", accTxt);
              context.setVariable("flow.logResponse", accTxt);
        }
        if (convert) {
          emitGemini({ candidates: [{ content: { role: "model", parts: [{ text: d.text }] } }], modelVersion: model });
        } else if (convertOpenAI) {
          emitOpenAI({ id: "chatcmpl-claude", object: "chat.completion.chunk", model: model,
                       choices: [{ index: 0, delta: { content: d.text }, finish_reason: null }] }, false);
        }
      } else if (d.type === "input_json_delta") {
        var prev = context.getVariable("flow.claude_tool_json") || "";
        context.setVariable("flow.claude_tool_json", prev + (d.partial_json || ""));
        if (convertOpenAI && d.partial_json) {
          var curIdx = parseInt(context.getVariable("flow.claude_tool_idx") || "0", 10) || 0;
          emitOpenAI({
            id: "chatcmpl-claude",
            object: "chat.completion.chunk",
            model: model,
            choices: [{
              index: 0,
              delta: { tool_calls: [{ index: curIdx, "function": { arguments: d.partial_json } }] },
              finish_reason: null
            }]
          }, false);
        } else if (mediate) { suppress(); }
      } else if (mediate) { suppress(); }
    } else if (t === "content_block_stop") {
      var tname = context.getVariable("flow.claude_tool_name") || "";
      if (tname) {
        var tid = context.getVariable("flow.claude_tool_id") || "", args = {};
        try { args = JSON.parse(context.getVariable("flow.claude_tool_json") || "{}"); } catch (je) { args = {}; }
        context.setVariable("flow.claude_tool_name", "");
        context.setVariable("flow.claude_tool_id", "");
        context.setVariable("flow.claude_tool_json", "");
        if (convert) {
          emitGemini({ candidates: [{ content: { role: "model", parts: [{ functionCall: { id: tid, name: tname, args: args } }] } }], modelVersion: model });
        } else if (convertOpenAI) { suppress(); }
      } else if (mediate) { suppress(); }
    } else if (t === "message_delta") {
      var pin = parseInt(context.getVariable("flow.claude_input_tokens") || context.getVariable("flow.promptTokenCount") || "0", 10) || 0;
      var cachedIn = parseInt(context.getVariable("flow.claude_cached_tokens") || context.getVariable("flow.cachedTokenCount") || "0", 10) || 0;
      if (ev.usage && ev.usage.cache_read_input_tokens !== undefined) {
        cachedIn = ev.usage.cache_read_input_tokens || 0;
      }
      var pout = (ev.usage && ev.usage.output_tokens) || 0;
      var tot = pin + pout;
      context.setVariable("flow.promptTokenCount", String(pin));
      context.setVariable("flow.cachedTokenCount", String(cachedIn));
      context.setVariable("flow.candidatesTokenCount", String(pout));
      context.setVariable("flow.totalTokenCount", String(tot));
      context.setVariable("flow.stream_done", "true");
          context.setVariable("flow.responseContent", raw);
          if (!context.getVariable("flow.logResponse")) { context.setVariable("flow.logResponse", raw); }
      computeClaudeStreamCost(pin, cachedIn, pout);
      if (convert) {
        var sr = (ev.delta && ev.delta.stop_reason) || "end_turn";
        var fin = sr === "max_tokens" ? "MAX_TOKENS" : (sr === "refusal" ? "SAFETY" : "STOP");
        var uMeta = { promptTokenCount: pin, candidatesTokenCount: pout, totalTokenCount: tot };
        if (cachedIn > 0) { uMeta.cachedContentTokenCount = cachedIn; }
        emitGemini({
          candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: fin }],
          usageMetadata: uMeta,
          modelVersion: model
        });
      } else if (convertOpenAI) {
        var oSr = (ev.delta && ev.delta.stop_reason) || "end_turn";
        var oFin = oSr === "max_tokens" ? "length" : (oSr === "tool_use" ? "tool_calls" : "stop");
        emitOpenAI({
          id: "chatcmpl-claude",
          object: "chat.completion.chunk",
          model: model,
          choices: [{ index: 0, delta: {}, finish_reason: oFin }],
          usage: {
            prompt_tokens: pin,
            completion_tokens: pout,
            total_tokens: tot,
            prompt_tokens_details: { cached_tokens: cachedIn }
          }
        }, true);
      }
    } else if (mediate) {
      suppress();
    }
  }
} catch (e) {
  context.setVariable("flow.claude_stream_error", String(e));
}
