// Prepare Anthropic-on-Vertex request (:rawPredict / :streamRawPredict / :countTokens).
// Supports BOTH Gemini generateContent callers (one client contract) AND native Anthropic Messages callers
// (Claude Code / Claude Desktop / Anthropic SDK). Filters 1P-only anthropic-beta flags that Vertex AI rejects
// with HTTP 400 and normalizes -YYYYMMDD model suffixes to @YYYYMMDD without mutating flow.quota_model.
try {
  var rawModel = String(context.getVariable("flow.model") || "");
  var suffix = String(context.getVariable("proxy.pathsuffix") || "");
  var isCountTokens = /(:countTokens|\/count_tokens)$/i.test(suffix);
  var isStream = !isCountTokens && (context.getVariable("flow.is_streaming") === "true");
  var body = JSON.parse(context.getVariable("request.content") || "{}");
  if (!rawModel && body.model) { rawModel = String(body.model); }
  // Map Anthropic 1P date suffix (-20250514) to Vertex version separator (@20250514) for target.url.
  var targetModel = rawModel.replace(/-(\d{8})$/, "@$1");
  var defaultRevs = {"claude-opus-4-5":"claude-opus-4-5@20251101","claude-sonnet-4-5":"claude-sonnet-4-5@20250929","claude-haiku-4-5":"claude-haiku-4-5@20251001"};
  var countModel = (targetModel.indexOf("@") === -1 && defaultRevs[targetModel]) ? defaultRevs[targetModel] : targetModel;
  context.setVariable("flow.target_model", isCountTokens ? "count-tokens" : targetModel);
  context.setVariable("flow.claude_action", "rawPredict");

  // Filter request.header.anthropic-beta to flags supported by Vertex AI (prevents 1P flag HTTP 400 storms).
  var betaHdr = context.getVariable("request.header.anthropic-beta");
  if (betaHdr) {
    var isHaiku = /haiku/i.test(targetModel);
    var allowed = {
      "claude-code-20250219": true,
      "interleaved-thinking-2025-05-14": true,
      "context-management-2025-06-27": true,
      "thinking-token-count-2026-05-13": !isHaiku,
      "advanced-tool-use-2025-11-20": true,
      "effort-2025-11-24": true,
      "token-efficient-tools-2025-02-19": true,
      "computer-use-2025-01-24": true,
      "context-1m-2025-08-07": true
    };
    var flags = String(betaHdr).split(","), kept = [];
    for (var f = 0; f < flags.length; f++) {
      var fl = flags[f].trim();
      if (fl && allowed[fl]) { kept.push(fl); }
    }
    if (kept.length) {
      context.setVariable("request.header.anthropic-beta", kept.join(","));
    } else if (typeof context.removeVariable === "function") {
      context.removeVariable("request.header.anthropic-beta");
    } else {
      context.setVariable("request.header.anthropic-beta", "");
    }
  }

  var isArr = function (v) { return Object.prototype.toString.call(v) === "[object Array]"; };
  if (isArr(body.contents)) {
    var msgs = [], lastId = {}, seq = 0;
    for (var i = 0; i < body.contents.length; i++) {
      var item = body.contents[i] || {}, role = item.role === "model" ? "assistant" : "user";
      var blocks = [], results = [], parts = item.parts || [];
      for (var j = 0; j < parts.length; j++) {
        var pt = parts[j];
        if (!pt) { continue; }
        if (pt.text) { blocks.push({ type: "text", text: pt.text }); }
        else if (pt.functionCall) {
          var id = pt.functionCall.id || ("toolu_" + (++seq));
          lastId[pt.functionCall.name] = id;
          blocks.push({ type: "tool_use", id: id, name: pt.functionCall.name, input: pt.functionCall.args || {} });
        } else if (pt.functionResponse) {
          var fr = pt.functionResponse, r = fr.response;
          results.push({ type: "tool_result", tool_use_id: fr.id || lastId[fr.name] || ("toolu_" + fr.name),
                         content: typeof r === "string" ? r : JSON.stringify(r === undefined ? {} : r) });
        }
      }
      if (results.length) { msgs.push({ role: "user", content: results.concat(blocks) }); continue; }
      if (blocks.length) { msgs.push({ role: role, content: blocks }); }
    }
    // Anthropic requires alternating roles: merge neighbours with the same role.
    var merged = [];
    for (var k = 0; k < msgs.length; k++) {
      var prev = merged[merged.length - 1];
      if (prev && prev.role === msgs[k].role) { prev.content = prev.content.concat(msgs[k].content); }
      else { merged.push(msgs[k]); }
    }
    var out = { anthropic_version: "vertex-2023-10-16", messages: merged, max_tokens: 1024 };
    if (isStream) { out.stream = true; }
    if (body.systemInstruction && isArr(body.systemInstruction.parts)) {
      var sys = [];
      for (var s = 0; s < body.systemInstruction.parts.length; s++) {
        if (body.systemInstruction.parts[s] && body.systemInstruction.parts[s].text) { sys.push(body.systemInstruction.parts[s].text); }
      }
      if (sys.length) { out.system = sys.join("\n"); }
    }
    var gc = body.generationConfig || {};
    if (gc.temperature !== undefined) { out.temperature = gc.temperature; }
    if (gc.maxOutputTokens !== undefined) { out.max_tokens = gc.maxOutputTokens; }
    if (gc.topP !== undefined) { out.top_p = gc.topP; }
    if (gc.stopSequences !== undefined) { out.stop_sequences = gc.stopSequences; }
    if (isArr(body.tools)) {
      var tools = [];
      for (var t = 0; t < body.tools.length; t++) {
        var decls = (body.tools[t] || {}).functionDeclarations || [];
        for (var d = 0; d < decls.length; d++) {
          tools.push({ name: decls[d].name, description: decls[d].description || "",
                       input_schema: decls[d].parameters || { type: "object", properties: {} } });
        }
      }
      if (tools.length) { out.tools = tools; if (out.max_tokens < 2048) { out.max_tokens = 2048; } }
    }
    context.setVariable("request.content", JSON.stringify(out));
    context.setVariable("flow.convert_claude_to_gemini_resp", "true");
  } else if (isArr(body.messages)) {
    if (context.getVariable("flow.client_format") === "openai") {
      // Translate OpenAI Chat Completions (messages, system/developer, tools, tool_calls, tool_choice, role:"tool") -> Anthropic Messages.
      var sysMsgs = [], anthMsgs = [];
      for (var oi = 0; oi < body.messages.length; oi++) {
        var om = body.messages[oi] || {};
        var oText = typeof om.content === "string" ? om.content :
          (isArr(om.content) ? om.content.filter(function (x) { return x && x.text; }).map(function (x) { return x.text; }).join("\n") : "");
        if (om.role === "system" || om.role === "developer") {
          if (oText) { sysMsgs.push(oText); }
          continue;
        }
        var aRole = om.role === "assistant" ? "assistant" : "user";
        var aBlocks = [];
        if (om.role === "tool") {
          aBlocks.push({
            type: "tool_result",
            tool_use_id: om.tool_call_id || "toolu_unknown",
            content: oText || ""
          });
        } else {
          if (oText) { aBlocks.push({ type: "text", text: oText }); }
          if (om.role === "assistant" && isArr(om.tool_calls)) {
            for (var tcIdx = 0; tcIdx < om.tool_calls.length; tcIdx++) {
              var tc = om.tool_calls[tcIdx] || {}, fn = tc["function"] || {};
              var parsedArgs = {};
              if (typeof fn.arguments === "string") {
                try { parsedArgs = JSON.parse(fn.arguments || "{}"); } catch (ae) { parsedArgs = {}; }
              } else if (fn.arguments && typeof fn.arguments === "object") {
                parsedArgs = fn.arguments;
              }
              aBlocks.push({
                type: "tool_use",
                id: tc.id || ("toolu_" + (tcIdx + 1)),
                name: fn.name || "",
                input: parsedArgs
              });
            }
          }
        }
        if (!aBlocks.length) { continue; }
        var prevA = anthMsgs[anthMsgs.length - 1];
        if (prevA && prevA.role === aRole) { prevA.content = prevA.content.concat(aBlocks); }
        else { anthMsgs.push({ role: aRole, content: aBlocks }); }
      }
      var oOut = {
        anthropic_version: "vertex-2023-10-16",
        messages: anthMsgs,
        max_tokens: body.max_completion_tokens || body.max_tokens || 1024
      };
      if (sysMsgs.length) { oOut.system = sysMsgs.join("\n"); }
      if (body.temperature !== undefined) { oOut.temperature = body.temperature; }
      if (body.top_p !== undefined) { oOut.top_p = body.top_p; }
      if (isArr(body.tools) && body.tools.length) {
        var anthTools = [];
        for (var ot = 0; ot < body.tools.length; ot++) {
          var oTool = body.tools[ot] || {}, oFn = oTool["function"] || oTool;
          if (oFn && oFn.name) {
            anthTools.push({
              name: oFn.name,
              description: oFn.description || "",
              input_schema: oFn.parameters || { type: "object", properties: {} }
            });
          }
        }
        if (anthTools.length) {
          oOut.tools = anthTools;
          if (oOut.max_tokens < 2048) { oOut.max_tokens = 2048; }
        }
      }
      if (body.tool_choice !== undefined) {
        if (body.tool_choice === "auto") { oOut.tool_choice = { type: "auto" }; }
        else if (body.tool_choice === "required") { oOut.tool_choice = { type: "any" }; }
        else if (body.tool_choice && typeof body.tool_choice === "object" && body.tool_choice["function"] && body.tool_choice["function"].name) {
          oOut.tool_choice = { type: "tool", name: body.tool_choice["function"].name };
        }
      }
      if (isStream) { oOut.stream = true; }
      context.setVariable("request.content", JSON.stringify(oOut));
      context.setVariable("flow.convert_claude_to_openai_resp", "true");
      context.setVariable("flow.convert_claude_to_gemini_resp", "false");
    } else {
      // Already Anthropic-shaped: add Vertex fields (except countTokens where anthropic_version is omitted) and drop "model".
      if (isCountTokens) {
        delete body.anthropic_version;
        delete body.max_tokens;
        delete body.stream;
        body.model = countModel;
      } else {
        if (!body.anthropic_version) { body.anthropic_version = "vertex-2023-10-16"; }
        if (!body.max_tokens) { body.max_tokens = 1024; }
        if (isStream) { body.stream = true; }
        delete body.model;
      }
      context.setVariable("request.content", JSON.stringify(body));
    }
  }
} catch (e) {
  context.setVariable("flow.claude_prep_error", String(e));
}
