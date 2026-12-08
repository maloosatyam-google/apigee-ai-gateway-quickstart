// Translate Vertex AI :predict embeddings response -> OpenAI /v1/embeddings {object:"list", data:[...], usage}.
try {
  var r = JSON.parse(context.getVariable("response.content") || "{}");
  var preds = r.predictions || [], data = [], totalTokens = 0;
  for (var i = 0; i < preds.length; i++) {
    var emb = (preds[i] && preds[i].embeddings) || {};
    data.push({ object: "embedding", index: i, embedding: emb.values || [] });
    if (emb.statistics && emb.statistics.token_count) { totalTokens += Number(emb.statistics.token_count) || 0; }
  }
  context.setVariable("flow.promptTokenCount", String(totalTokens));
  context.setVariable("flow.totalTokenCount", String(totalTokens));
  context.setVariable("response.content", JSON.stringify({
    object: "list",
    data: data,
    model: context.getVariable("flow.embedding_model") || context.getVariable("flow.model") || "",
    usage: { prompt_tokens: totalTokens, total_tokens: totalTokens }
  }));
} catch (e) {
  context.setVariable("flow.embeddings_format_error", String(e));
}
