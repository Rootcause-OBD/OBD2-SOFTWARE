// Recovery for provider output exhaustion only; account limits are not lifted.
const outputStopped = response => response.stop_reason === 'max_tokens';
export const visibleText = response => response.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
const canShowPartial = response => response.content.every(block => ['text','thinking','redacted_thinking'].includes(block.type)) &&
  Boolean(visibleText(response).trim());

export async function recoverOutputBudget(initial, {payload, input, deadline, request, onLimit, onRetry, onError, now = Date.now}) {
  if (!outputStopped(initial)) return initial;
  await onLimit();
  const toolRequest = Boolean(input.tools?.length);
  const canReturnPartial = !toolRequest && input.allowPartialResponse === true;
  const nextBudget = Math.min(12000, Math.max(4096, payload.max_tokens * 2));
  const initialRemaining = deadline - now();
  let result = initial;
  if (input.workload !== 'background' && (input.retryOutputLimit === true || toolRequest) &&
      nextBudget > payload.max_tokens && initialRemaining >= 12000) {
    await onRetry();
    const remaining = deadline - now();
    if (remaining >= 12000) {
      let retried;
      try { retried = await request({...payload, max_tokens: nextBudget}, Math.min(90000, remaining)); }
      catch (e) {
        await onError(e);
        if (!canReturnPartial || !canShowPartial(initial)) throw e;
      }
      if (retried && !outputStopped(retried)) return retried;
      if (retried) {
        await onLimit();
        if (canReturnPartial && canShowPartial(retried) &&
           (!canShowPartial(initial) || visibleText(retried).length > visibleText(initial).length)) result = retried;
      }
    }
  }
  if (canReturnPartial && canShowPartial(result)) {
    const text = visibleText(result).trimEnd() + '\n\n[This reply reached the model’s output limit. Ask me to continue for the rest.]';
    return {type:'message', stop_reason:'max_tokens', content:[{type:'text', text}]};
  }
  // A truncated tool call or structured edit must never be returned to its executor.
  throw Object.assign(new Error('Kimi K2.7 Code reached the response length limit, not the daily usage limit. Ask for a smaller task or continue from your saved checkpoint.'),{status:503,code:'OUTPUT_LENGTH'});
}