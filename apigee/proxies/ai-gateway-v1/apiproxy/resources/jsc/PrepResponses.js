// Translate OpenAI Responses API (POST /v1/responses {model, instructions, input, max_output_tokens, tools})
// into Chat Completions shape so it runs through all existing targets, auto-routing, quotas, and cost calculation.
(function () {
  var b = JSON.parse(context.getVariable("request.content") || "{}");
  var m = String(b.model || context.getVariable("flow.model") || (properties && properties.defaultModel) || "");
  context.setVariable("flow.is_responses_api", "true");
  context.setVariable("flow.client_format", "openai");
  if (m) {
    context.setVariable("flow.model", m);
    context.setVariable("flow.quota_model", m.split("@")[0]);
  }
  var msgs = [];
  if (b.instructions) { msgs.push({ role: "system", content: String(b.instructions) }); }
  if (typeof b.input === "string") {
    msgs.push({ role: "user", content: b.input });
  } else if (Object.prototype.toString.call(b.input) === "[object Array]") {
    for (var i = 0; i < b.input.length; i++) {
      var item = b.input[i];
      if (typeof item === "string") { msgs.push({ role: "user", content: item }); }
      else if (item && item.role) {
        var c = typeof item.content === "string" ? item.content :
          (Object.prototype.toString.call(item.content) === "[object Array]"
            ? item.content.map(function (p) { return (p && p.text) || ""; }).join("") : "");
        msgs.push({ role: item.role, content: c });
      }
    }
  }
  var cc = { model: m, messages: msgs };
  if (b.max_output_tokens !== undefined) { cc.max_completion_tokens = b.max_output_tokens; }
  if (b.temperature !== undefined) { cc.temperature = b.temperature; }
  if (b.top_p !== undefined) { cc.top_p = b.top_p; }
  if (b.tools !== undefined) { cc.tools = b.tools; }
  if (b.stream === true) { cc.stream = true; }
  context.setVariable("request.content", JSON.stringify(cc));
})();
