// Compute developer/team dollar budget utilization & soft-warning headers from QC-DeductBudget micro-dollar counters.
(function () {
  var usedMicros = parseInt(context.getVariable("ratelimit.QC-DeductBudget.used.count")
    || context.getVariable("ratelimit.QC-EnforceBudgetLimit.used.count") || "0", 10) || 0;
  var limitMicros = parseInt(context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.developer.budget.limit")
    || "100000000", 10) || 100000000;
  var warnPct = parseFloat(context.getVariable("verifyapikey.VA-VerifyAPIKey.apiproduct.developer.budget.warn_pct") || "80");
  if (isNaN(warnPct) || warnPct <= 0) { warnPct = 80; }
  var remMicros = Math.max(0, limitMicros - usedMicros);
  var pct = limitMicros > 0 ? (usedMicros / limitMicros) * 100 : 0;
  context.setVariable("flow.budget_used_usd", (usedMicros / 1000000).toFixed(6));
  context.setVariable("flow.budget_limit_usd", (limitMicros / 1000000).toFixed(2));
  context.setVariable("flow.budget_remaining_usd", (remMicros / 1000000).toFixed(6));
  context.setVariable("flow.budget_warning", pct >= warnPct ? "true" : "false");
})();
