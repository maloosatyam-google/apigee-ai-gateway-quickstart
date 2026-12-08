// Translate OpenAI POST /v1/embeddings {model, input} -> Vertex AI {instances: [{content: ...}]}.
(function () {
  var b = JSON.parse(context.getVariable("request.content") || "{}");
  var m = String(b.model || (properties && properties.defaultEmbeddingModel) || "text-embedding-005").replace(/^google\//, "");
  if (/^text-embedding-3-/.test(m)) { m = (properties && properties.defaultEmbeddingModel) || "text-embedding-005"; }
  context.setVariable("flow.embedding_model", m);
  context.setVariable("flow.model", m);
  var inputs = Object.prototype.toString.call(b.input) === "[object Array]" ? b.input : [b.input || ""];
  var instances = [];
  for (var i = 0; i < inputs.length; i++) {
    instances.push({ content: String(inputs[i] || "") });
  }
  var payload = { instances: instances };
  if (b.dimensions) { payload.parameters = { outputDimensionality: Number(b.dimensions) }; }
  context.setVariable("request.content", JSON.stringify(payload));
})();
