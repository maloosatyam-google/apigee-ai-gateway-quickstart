// Extract the user prompt (Gemini / Antigravity v1internal / Anthropic / OpenAI / Responses / Embeddings)
// into flow.userPrompt so SanitizeUserPrompt and PromptTokenLimit share one provider-agnostic source.
// Also detect SSE streaming (:streamGenerateContent / :streamRawPredict or body.stream === true).
var model = context.getVariable("flow.model") || "";
var suffix = String(context.getVariable("proxy.pathsuffix") || "");
var isStreaming = /:(streamGenerateContent|streamRawPredict)$/i.test(suffix);
var isCountTokens = /(:countTokens|\/count_tokens)$/i.test(suffix);
context.setVariable("flow.is_count_tokens", isCountTokens ? "true" : "false");
context.setVariable("flow.gemini_action", isCountTokens ? "countTokens" : "generateContent");
var body = context.getVariable("request.content") || "";
try {
  var p = JSON.parse(body), text = "";
  if (p && typeof p.request === "object" && p.request && p.request.contents) {
    if (!model && p.model) { model = String(p.model); }
    p = p.request;
    delete p.session_id;
    context.setVariable("request.content", JSON.stringify(p));
  }
  if (!model && p && typeof p.model === "string") {
    model = p.model;
  }
  if (p && p.stream === true && !isCountTokens) { isStreaming = true; }
  if (p && p.contents && p.contents.length) {
    var parts = p.contents[p.contents.length - 1].parts || [];
    text = parts.filter(function (x) { return x && x.text && !x.thought; }).map(function (x) { return x.text; }).join(" ");
  } else if (p && p.messages && p.messages.length) {
    var c = p.messages[p.messages.length - 1].content;
    text = typeof c === "string" ? c : (c || []).filter(function (x) { return x && x.text; }).map(function (x) { return x.text; }).join(" ");
  } else if (p && p.input !== undefined) {
    if (typeof p.input === "string") { text = p.input; }
    else if (Object.prototype.toString.call(p.input) === "[object Array]" && p.input.length) {
      var lastIn = p.input[p.input.length - 1];
      text = typeof lastIn === "string" ? lastIn : (typeof lastIn.content === "string" ? lastIn.content : JSON.stringify(lastIn));
    }
  } else if (p && p.prompt) {
    text = typeof p.prompt === "string" ? p.prompt : JSON.stringify(p.prompt);
  }
  if (text) { context.setVariable("flow.userPrompt", text); }
} catch (e) { /* non-JSON body: leave unset */ }
if (!model && /^(\/v1)?\/messages(\/count_tokens)?$/i.test(suffix)) {
  model = "__ANTHROPIC_DEFAULT_MODEL__";
}
if (!model && /^(\/v1)?\/embeddings$/i.test(suffix)) {
  model = "__EMBEDDING_MODEL__";
}
if (!model && (/^(\/v1)?\/(chat\/completions|responses)$/i.test(suffix))) {
  model = "__GEMINI_DEFAULT_MODEL__";
}
if (model) {
  context.setVariable("flow.raw_model", String(model));
  var cleanModel = String(model).replace(/^(google|anthropic)\//, "").replace(/^models\//, "");
  if (/^text-embedding-3-/.test(cleanModel)) {
    cleanModel = "__EMBEDDING_MODEL__";
  }
  context.setVariable("flow.model", cleanModel);
  context.setVariable("flow.target_model", cleanModel);
  context.setVariable("flow.quota_model", cleanModel.split("@")[0].replace(/-(\d{8})$/, ""));
}
context.setVariable("flow.is_streaming", isStreaming ? "true" : "false");
var clientFormat = "gemini";
if (/^(\/v1)?\/(chat\/completions|responses|embeddings)$/i.test(suffix) || /^\/openai\/deployments\/[^\/]+\/chat\/completions$/i.test(suffix)) {
  clientFormat = "openai";
} else if (/^(\/v1)?\/messages(\/count_tokens)?$/i.test(suffix)) {
  clientFormat = "anthropic";
}
context.setVariable("flow.client_format", clientFormat);
