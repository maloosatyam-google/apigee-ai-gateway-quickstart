// Normalize request body for direct non-Vertex upstreams (OpenAI, Mistral, DeepSeek, Azure, Anthropic 1P).
try {
  var b = JSON.parse(context.getVariable("request.content") || "{}");
  var provider = String(context.getVariable("flow.target_provider") || "");
  var targetModel = String(context.getVariable("flow.target_model") || context.getVariable("flow.model") || "");
  var isStream = context.getVariable("flow.is_streaming") === "true" || b.stream === true;
  if (provider === "ext-anthropic") {
    // Direct Anthropic 1P /v1/messages requires "model" and max_tokens, no vertex anthropic_version.
    if (context.getVariable("flow.client_format") === "openai" && Object.prototype.toString.call(b.messages) === "[object Array]") {
      var sys = [], msgs = [];
      for (var i = 0; i < b.messages.length; i++) {
        var m = b.messages[i] || {};
        if (m.role === "system" || m.role === "developer") { if (m.content) { sys.push(String(m.content)); } }
        else { msgs.push({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }); }
      }
      b = { model: targetModel, messages: msgs, max_tokens: b.max_completion_tokens || b.max_tokens || 1024 };
      if (sys.length) { b.system = sys.join("\n"); }
      context.setVariable("flow.convert_claude_to_openai_resp", "true");
      context.setVariable("flow.convert_claude_to_gemini_resp", "false");
    } else {
      b.model = targetModel;
      if (!b.max_tokens) { b.max_tokens = 1024; }
      delete b.anthropic_version;
    }
    if (isStream) { b.stream = true; }
  } else {
    if (targetModel) { b.model = targetModel; }
    if (isStream) {
      b.stream = true;
      b.stream_options = b.stream_options || {};
      b.stream_options.include_usage = true;
    }
  }
  context.setVariable("request.content", JSON.stringify(b));
} catch (e) {
  context.setVariable("flow.ext_prep_error", String(e));
}
