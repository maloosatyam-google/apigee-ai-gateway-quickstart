// Prepare automatic fallback request on upstream 429 / 5xx inside buffered TargetEndpoint Response flow.
// Supports Gemini native, OpenAI Chat Completions / Responses, AND Anthropic Messages (/v1/messages) callers!
(function () {
  var fbModel = String(
    context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.fallback_model")
    || (properties && properties.fallbackModel) || ""
  ).replace(/^(google|anthropic)\//, "");
  if (!fbModel) { return; }
  var status = String(context.getVariable("response.status.code") || context.getVariable("error.status.code") || "5xx");
  var clientFmt = String(context.getVariable("flow.client_format") || "gemini");
  // Use flow.requestContent (original client payload captured in PreFlow) or current request.content
  var origRaw = context.getVariable("flow.requestContent") || context.getVariable("request.content") || "{}";
  var prompt = String(context.getVariable("flow.userPrompt") || "Hello");
  var fbBody = "{}";

  if (clientFmt === "openai") {
    try {
      var b = JSON.parse(context.getVariable("request.content") || origRaw);
      if (!b.messages) {
        b = { messages: [{ role: "user", content: prompt }] };
      }
      b.model = "google/" + fbModel;
      b.stream = false;
      delete b.anthropic_version;
      fbBody = JSON.stringify(b);
    } catch (e) {
      fbBody = JSON.stringify({ model: "google/" + fbModel, messages: [{ role: "user", content: prompt }] });
    }
    context.setVariable("flow.fallback_api_version", "v1beta1");
    context.setVariable("flow.fallback_endpoint_path", "endpoints/openapi/chat/completions");
  } else {
    // Both Gemini native and Anthropic /v1/messages fall back cleanly to Vertex Gemini :generateContent
    if (clientFmt === "anthropic") {
      fbBody = JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 1024 }
      });
      context.setVariable("flow.convert_gemini_fallback_to_anthropic", "true");
    } else {
      try {
        var gb = JSON.parse(origRaw);
        if (gb && gb.contents) {
          fbBody = JSON.stringify(gb);
        } else {
          fbBody = JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] });
        }
      } catch (ge) {
        fbBody = JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] });
      }
    }
    context.setVariable("flow.fallback_api_version", "v1");
    context.setVariable("flow.fallback_endpoint_path", "publishers/google/models/" + fbModel + ":generateContent");
  }
  context.setVariable("flow.fallback_used", "true");
  context.setVariable("flow.fallback_reason", "upstream_" + status);
  context.setVariable("flow.fallback_model", fbModel);
  context.setVariable("flow.model", fbModel);
  context.setVariable("flow.target_model", fbModel);
  context.setVariable("flow.target_provider", clientFmt === "openai" ? "openai" : "google");
  context.setVariable("flow.fallback_body", fbBody);
})();
