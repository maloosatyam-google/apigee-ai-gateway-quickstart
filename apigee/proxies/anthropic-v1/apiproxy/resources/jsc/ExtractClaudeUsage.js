// Normalize Anthropic Claude usage (input + cache_creation + cache_read, output) into shared token variables (ES5/Rhino)
var inputTok = parseInt(context.getVariable("flow.claudeInputTokens") || "0", 10) || 0;
var cacheCreateTok = parseInt(context.getVariable("flow.claudeCacheCreateTokens") || "0", 10) || 0;
var cacheReadTok = parseInt(context.getVariable("flow.claudeCacheReadTokens") || "0", 10) || 0;
var outputTok = parseInt(context.getVariable("flow.claudeOutputTokens") || "0", 10) || 0;

var promptTotal = inputTok + cacheCreateTok + cacheReadTok;
var total = promptTotal + outputTok;

context.setVariable("flow.promptTokenCount", String(promptTotal));
context.setVariable("flow.candidatesTokenCount", String(outputTok));
context.setVariable("flow.thoughtsTokenCount", "0");
context.setVariable("flow.totalTokenCount", String(total));
