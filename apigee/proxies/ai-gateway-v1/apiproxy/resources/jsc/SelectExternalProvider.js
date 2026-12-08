// Route prefixed (openai/*, anthropic-1p/*, mistral/*, deepseek/*, azure/*) or bare known external models
// (gpt-*, o1*, o3*, o4*, mistral-*, deepseek-*) to dedicated non-Vertex TargetEndpoints.
(function () {
  var enabled = String((properties && properties.enabledProviders) || "").split(",");
  var has = function (p) { return enabled.indexOf(p) !== -1; };
  var raw = String(context.getVariable("flow.raw_model") || context.getVariable("flow.model") || "");
  if (!raw || raw === "auto") { return; }
  var provider = "", targetModel = raw;
  if (raw.indexOf("openai/") === 0 && has("openai")) { provider = "ext-openai"; targetModel = raw.substring(7); }
  else if (raw.indexOf("anthropic-1p/") === 0 && has("anthropic-1p")) { provider = "ext-anthropic"; targetModel = raw.substring(13); }
  else if (raw.indexOf("mistral/") === 0 && has("mistral")) { provider = "ext-mistral"; targetModel = raw.substring(8); }
  else if (raw.indexOf("deepseek/") === 0 && has("deepseek")) { provider = "ext-deepseek"; targetModel = raw.substring(9); }
  else if (raw.indexOf("azure/") === 0 && has("azure")) { provider = "ext-azure"; targetModel = raw.substring(6); }
  else if (/^(gpt-|o[134](-|$)|chatgpt-)/i.test(raw) && has("openai")) { provider = "ext-openai"; }
  else if (/^(mistral-|codestral|pixtral)/i.test(raw) && has("mistral")) { provider = "ext-mistral"; }
  else if (/^deepseek-/i.test(raw) && has("deepseek")) { provider = "ext-deepseek"; }
  if (provider) {
    context.setVariable("flow.target_provider", provider);
    context.setVariable("flow.target_model", targetModel);
    context.setVariable("flow.model", targetModel);
  }
})();
