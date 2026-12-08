// When an Anthropic /v1/messages request failed over to Vertex Gemini, wrap the Gemini response into
// Anthropic Messages JSON while preserving Gemini token counts in flow.* for Cost, Budget, and Analytics!
(function () {
  if (context.getVariable("flow.convert_gemini_fallback_to_anthropic") !== "true") { return; }
  try {
    var g = JSON.parse(context.getVariable("response.content") || "{}");
    var u = g.usageMetadata || {};
    var pin = u.promptTokenCount || 0;
    var cached = u.cachedContentTokenCount || 0;
    var cand = u.candidatesTokenCount || 0;
    var th = u.thoughtsTokenCount || 0;
    var pout = cand + th;
    var tot = u.totalTokenCount || (pin + pout);
    var txt = "";
    if (g.candidates && g.candidates[0] && g.candidates[0].content && g.candidates[0].content.parts) {
      var pts = g.candidates[0].content.parts;
      for (var i = 0; i < pts.length; i++) {
        if (pts[i] && pts[i].text && !pts[i].thought) { txt += pts[i].text; }
      }
    }
    context.setVariable("flow.promptTokenCount", String(pin));
    context.setVariable("flow.cachedTokenCount", String(cached));
    context.setVariable("flow.candidatesTokenCount", String(pout));
    context.setVariable("flow.thoughtsTokenCount", String(th));
    context.setVariable("flow.totalTokenCount", String(tot));
    context.setVariable("flow.responseText", txt);
    context.setVariable("response.content", JSON.stringify({
      id: "msg_fallback_" + String(context.getVariable("messageid") || "1"),
      type: "message",
      role: "assistant",
      model: context.getVariable("flow.fallback_model") || "",
      content: [{ type: "text", text: txt }],
      stop_reason: "end_turn",
      usage: { input_tokens: pin, output_tokens: pout }
    }));
  } catch (e) {
    context.setVariable("flow.fallback_shape_error", String(e));
  }
})();
