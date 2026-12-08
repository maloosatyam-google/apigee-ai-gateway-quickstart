// Weighted canary / A-B model splitting driven by API product attribute `routing.canary.rules` (JSON):
//   {"gemini-3.5-flash": [{"model": "gemini-3.5-flash", "weight": 80}, {"model": "gemini-3.5-flash-lite", "weight": 20}]}
// Sticky bucketing uses x-canary-key -> flow.userEmail -> messageid with FNV-1a + avalanche mixing; keeps flow.quota_model unchanged.
(function () {
  var rawRules = context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.canary.rules");
  var model = String(context.getVariable("flow.model") || "");
  if (!rawRules || !model) { return; }
  var rules;
  try { rules = JSON.parse(String(rawRules)); } catch (e) { return; }
  var variants = rules && rules[model];
  if (!variants || Object.prototype.toString.call(variants) !== "[object Array]" || !variants.length) { return; }
  var totalWeight = 0;
  for (var i = 0; i < variants.length; i++) { totalWeight += Number(variants[i].weight) || 0; }
  if (totalWeight <= 0) { return; }
  var seed = String(context.getVariable("request.header.x-canary-key")
    || context.getVariable("flow.userEmail") || context.getVariable("messageid") || "");
  var h = 2166136261;
  for (var idx = 0; idx < seed.length; idx++) {
    h ^= seed.charCodeAt(idx);
    h = ((h * 16777619) >>> 0);
  }
  h ^= (h >>> 16);
  h = (((h & 0xffff) * 0x85ebca6b + ((((h >>> 16) * 0x85ebca6b) & 0xffff) << 16)) >>> 0);
  h ^= (h >>> 13);
  var roll = (h % 10000) / 10000 * totalWeight;
  var acc = 0, chosen = variants[0].model;
  for (var j = 0; j < variants.length; j++) {
    acc += Number(variants[j].weight) || 0;
    if (roll < acc) { chosen = variants[j].model; break; }
  }
  if (chosen) {
    context.setVariable("flow.model", chosen);
    context.setVariable("flow.target_model", chosen);
    context.setVariable("flow.canary_bucket", chosen === model ? "control" : ("canary:" + chosen));
  }
})();
