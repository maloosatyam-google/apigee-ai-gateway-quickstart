// Extract prompt, normalize Claude model ID for Vertex AI, and prepare payload (ES5/Rhino)
var pathSuffix = String(context.getVariable("proxy.pathsuffix") || "");
var rawAction = String(context.getVariable("flow.action") || "");
var isCountTokens =
  (pathSuffix.indexOf("count_tokens") !== -1) ||
  (rawAction === "countTokens") ||
  (String(context.getVariable("flow.model") || "") === "count-tokens");

context.setVariable("flow.is_count_tokens", isCountTokens ? "true" : "false");

var reqContent = context.getVariable("request.content") || "";
if (reqContent && !context.getVariable("flow.requestContent")) {
  context.setVariable("flow.requestContent", String(reqContent));
}
var payload = null;
if (reqContent) {
  try {
    payload = JSON.parse(String(reqContent));
  } catch (e) {
    payload = null;
  }
}

if (payload && typeof payload === "object") {
  var promptChunks = [];

  if (payload.system) {
    if (typeof payload.system === "string") {
      promptChunks.push(payload.system);
    } else if (Array.isArray(payload.system)) {
      for (var s = 0; s < payload.system.length; s++) {
        if (payload.system[s] && payload.system[s].text) {
          promptChunks.push(payload.system[s].text);
        }
      }
    }
  }

  if (payload.messages && Array.isArray(payload.messages)) {
    for (var i = 0; i < payload.messages.length; i++) {
      var msg = payload.messages[i];
      if (!msg || msg.role !== "user") {
        continue;
      }
      if (typeof msg.content === "string") {
        promptChunks.push(msg.content);
      } else if (Array.isArray(msg.content)) {
        for (var m = 0; m < msg.content.length; m++) {
          if (msg.content[m] && msg.content[m].text) {
            promptChunks.push(msg.content[m].text);
          }
        }
      }
    }
  }

  var prompt = promptChunks.join("\n").trim();
  if (prompt) {
    context.setVariable("flow.userPrompt", prompt.substring(0, 4096));
  }

  if (payload.model && !context.getVariable("flow.model")) {
    context.setVariable("flow.model", String(payload.model));
  }
}

// Normalize Anthropic model ID to Vertex AI publisher model ID while preserving base quota_model
var rawModel = String(context.getVariable("flow.model") || "__ANTHROPIC_DEFAULT_MODEL__").split(":")[0];
context.setVariable("flow.requested_model", rawModel);
context.setVariable("flow.target_provider", "anthropic");
var normModel = rawModel.toLowerCase().replace(/-(\d{8})$/, "@$1");
var bareModel = normModel.split("@")[0];

var defaultRevisions = {
  "claude-opus-4-5": "claude-opus-4-5@20251101",
  "claude-sonnet-4-5": "claude-sonnet-4-5@20250929",
  "claude-haiku-4-5": "claude-haiku-4-5@20251001"
};
var vertexModel = (normModel.indexOf("@") === -1 && defaultRevisions[bareModel])
  ? defaultRevisions[bareModel]
  : normModel;

var isStreaming = (!isCountTokens) && (
  rawAction === "streamRawPredict" ||
  /:streamRawPredict$/i.test(pathSuffix) ||
  (payload && payload.stream === true)
);

context.setVariable("flow.is_streaming", isStreaming ? "true" : "false");
context.setVariable("flow.claude_method", isCountTokens ? "rawPredict" : (isStreaming ? "streamRawPredict" : "rawPredict"));
context.setVariable("flow.vertex_resource", isCountTokens ? "count-tokens" : vertexModel);
context.setVariable("flow.target_model", bareModel);
context.setVariable("flow.quota_model", bareModel);

if (payload && typeof payload === "object") {
  if (isCountTokens) {
    delete payload.anthropic_version;
    delete payload.stream;
    payload.model = vertexModel;
  } else {
    delete payload.model;
    payload.anthropic_version = "vertex-2023-10-16";
    if (isStreaming) {
      payload.stream = true;
    } else {
      delete payload.stream;
    }
  }
  context.setVariable("request.content", JSON.stringify(payload));
}

// Strip 1P-only anthropic-beta flags not supported by Vertex AI
var betaHeader = context.getVariable("request.header.anthropic-beta");
if (betaHeader) {
  var unsupportedBetaPrefixes = [
    "advisor-tool",
    "per-turn-control",
    "mid-conversation-tool-changes",
    "inline-tools",
    "structured-outputs"
  ];
  var rawBetas = String(betaHeader).split(",");
  var filteredBetas = [];
  for (var b = 0; b < rawBetas.length; b++) {
    var flag = rawBetas[b].trim();
    if (!flag) continue;
    var unsupported = false;
    for (var u = 0; u < unsupportedBetaPrefixes.length; u++) {
      if (flag.indexOf(unsupportedBetaPrefixes[u]) === 0) {
        unsupported = true;
        break;
      }
    }
    if (!unsupported) {
      filteredBetas.push(flag);
    }
  }
  if (filteredBetas.length > 0) {
    context.setVariable("request.header.anthropic-beta", filteredBetas.join(","));
  } else {
    context.removeVariable("request.header.anthropic-beta");
  }
}
