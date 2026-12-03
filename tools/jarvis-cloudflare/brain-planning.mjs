// Generic planning helper; no workspace identifiers, credentials, or persistence.
export const OUTPUT_CONTRACT = 'Return only complete JSON: summary (max 300 characters), tasks (0-2 objects: title max 100 characters, priority normal|high, reason max 200 characters), proposals (0-1 object: title max 100 characters, content max 500 characters). Prefer fewer useful items to incomplete JSON. Never output commentary or markdown.';
const LIMIT_MESSAGE = 'Kimi K2.7 Code reached the response length limit, not the daily usage limit.';
export async function requestPlan(runModel, env, {prompt, compactPrompt, workload}) {
  const invoke = (system, max_tokens, instruction) => runModel(env, {
    messages: [{role:'system',content:system+'\n'+OUTPUT_CONTRACT},{role:'user',content:instruction}],
    max_tokens, workload,
  });
  try {
    return await invoke(prompt,4096,'Review the supplied evidence and produce a concise complete JSON plan.');
  } catch (error) {
    // Only a known output limit triggers a single retry. Other errors propagate.
    if (error?.status !== 503 || !String(error.message).startsWith(LIMIT_MESSAGE)) throw error;
    return invoke(compactPrompt,6144,'Return the smallest useful complete JSON plan: one task at most, no proposal unless essential.');
  }
}