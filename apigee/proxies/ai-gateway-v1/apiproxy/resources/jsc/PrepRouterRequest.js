// Builds the classifier request body for SC-ModelRouter with a dynamic category list & JSON responseSchema.
// Categories resolve in order: API product attribute `routing.categories` -> policy `properties.categories`
// -> default "coding,deep_reasoning,simple,general". Optional descriptions from `routing.category_descriptions` (JSON).
(function () {
  var defaultDescs = {
    coding: "writing, reviewing, or debugging code",
    deep_reasoning: "multi-step analysis, math, architecture, or planning",
    simple: "short factual Q&A, formatting, or chit-chat",
    general: "everything else"
  };
  var rawCats = String(
    context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.categories")
    || (properties && properties.categories)
    || "coding,deep_reasoning,simple,general"
  );
  var parts = rawCats.split(","), cats = [];
  for (var i = 0; i < parts.length; i++) {
    var c = parts[i].trim();
    if (c && cats.indexOf(c) === -1) { cats.push(c); }
  }
  if (!cats.length) { cats = ["coding", "deep_reasoning", "simple", "general"]; }
  context.setVariable("flow.router_categories", cats.join(","));

  var descs = {};
  var rawDesc = context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.routing.category_descriptions")
    || (properties && properties.categoryDescriptions) || "";
  if (rawDesc) {
    try { descs = JSON.parse(String(rawDesc)) || {}; } catch (e) { descs = {}; }
  }
  var catSpec = [];
  for (var j = 0; j < cats.length; j++) {
    var k = cats[j], d = descs[k] || defaultDescs[k] || "";
    catSpec.push(d ? (k + " (" + d + ")") : k);
  }
  var prompt = String(context.getVariable("flow.userPrompt") || "").substring(0, 4000);
  context.setVariable("flow.routerBody", JSON.stringify({
    contents: [{ role: "user", parts: [{ text:
      "Classify the user request into exactly one category from: " + catSpec.join(", ") +
      ". Return JSON with category and confidence (0.0 to 1.0).\n\nUser request:\n" + prompt }] }],
    generationConfig: {
      temperature: 0, maxOutputTokens: 40,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          category: { type: "STRING", "enum": cats },
          confidence: { type: "NUMBER" }
        },
        required: ["category"]
      }
    }
  }));
})();
