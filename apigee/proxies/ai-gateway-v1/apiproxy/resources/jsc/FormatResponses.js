// Wrap buffered OpenAI chat.completion JSON -> OpenAI Responses API object:"response".
try {
  var c = JSON.parse(context.getVariable("response.content") || "{}");
  var msg = (c.choices && c.choices[0] && c.choices[0].message) || {};
  var u = c.usage || {};
  var pin = u.prompt_tokens || 0, pout = u.completion_tokens || 0;
  var cached = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0;
  var outItems = [];
  if (msg.content) {
    outItems.push({
      id: "msg_" + (c.id || "1"),
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: msg.content }]
    });
  }
  if (Object.prototype.toString.call(msg.tool_calls) === "[object Array]") {
    for (var i = 0; i < msg.tool_calls.length; i++) {
      var tc = msg.tool_calls[i] || {}, fn = tc["function"] || {};
      outItems.push({
        type: "function_call",
        call_id: tc.id || ("call_" + i),
        name: fn.name || "",
        arguments: fn.arguments || "{}"
      });
    }
  }
  context.setVariable("response.content", JSON.stringify({
    id: "resp_" + String(c.id || "gateway").replace(/^chatcmpl-/, ""),
    object: "response",
    status: "completed",
    model: c.model || context.getVariable("flow.model") || "",
    output: outItems,
    usage: {
      input_tokens: pin,
      output_tokens: pout,
      total_tokens: u.total_tokens || (pin + pout),
      input_tokens_details: { cached_tokens: cached }
    }
  }));
} catch (e) {
  context.setVariable("flow.responses_format_error", String(e));
}
