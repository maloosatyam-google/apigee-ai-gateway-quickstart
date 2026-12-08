// Normalize OpenAI / Azure OpenAI Chat Completions payload for Vertex AI's OpenAI-compatible endpoint:
//   1. Honor flow.model resolved by JS-ResolveTierModel, JS-CanarySplit, or JS-AutoRouting before raw b.model.
//   2. Prefix model with "google/" (required by /endpoints/openapi/chat/completions).
//   3. Inject stream_options: {include_usage: true} on SSE streams so Vertex emits final token usage before [DONE].
try {
  var b = JSON.parse(context.getVariable("request.content") || "{}");
  var fm = context.getVariable("flow.model");
  var m = (fm && fm !== "auto" ? fm : "") || (b.model && b.model !== "auto" ? b.model : "") || properties.defaultModel;
  m = String(m).replace(/^google\//, "");
  context.setVariable("flow.model", m);
  context.setVariable("flow.target_model", m);
  if (!context.getVariable("flow.quota_model")) {
    context.setVariable("flow.quota_model", m.split("@")[0]);
  }
  b.model = "google/" + m;
  if (context.getVariable("flow.is_streaming") === "true" || b.stream === true) {
    b.stream = true;
    b.stream_options = b.stream_options || {};
    b.stream_options.include_usage = true;
  }
  context.setVariable("request.content", JSON.stringify(b));
} catch (e) {
  context.setVariable("flow.openai_prep_error", String(e));
}
