// Processes Anthropic SSE chunks (message_start, message_delta) inside TargetEndpoint EventFlow (ES5/Rhino)
context.setVariable("flow.stream_done", "false");

try {
  var rawContent = context.getVariable("response.event.current.data") || context.getVariable("response.event.current.content") || "";
  if (rawContent) {
    var lines = String(rawContent).split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf("data:") === 0) {
        line = line.substring(5).trim();
      }
      if (!line || line.charAt(0) !== "{") {
        continue;
      }

      var ev = null;
      try {
        ev = JSON.parse(line);
      } catch (e) {
        continue;
      }
      if (!ev || typeof ev !== "object") {
        continue;
      }

      var evType = String(ev.type || "");
      if (evType === "message_start" && ev.message && ev.message.usage) {
        var u = ev.message.usage;
        var inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        context.setVariable("flow.saved_stream_prompt_tokens", String(inTok));
        if (u.output_tokens !== undefined) {
          context.setVariable("flow.saved_stream_candidates_tokens", String(u.output_tokens));
        }
      } else if (evType === "message_delta") {
        if (ev.usage && ev.usage.output_tokens !== undefined) {
          context.setVariable("flow.saved_stream_candidates_tokens", String(ev.usage.output_tokens));
        }
        var pTok = parseInt(context.getVariable("flow.saved_stream_prompt_tokens") || "0", 10) || 0;
        var cTok = parseInt(context.getVariable("flow.saved_stream_candidates_tokens") || "0", 10) || 0;
        context.setVariable("flow.promptTokenCount", String(pTok));
        context.setVariable("flow.candidatesTokenCount", String(cTok));
        context.setVariable("flow.thoughtsTokenCount", "0");
        context.setVariable("flow.totalTokenCount", String(pTok + cTok));
        context.setVariable("flow.stream_done", "true");
      }
    }
  }
} catch (err) {
  // Never break SSE streaming on telemetry parsing errors
}
