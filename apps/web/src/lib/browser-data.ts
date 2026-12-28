// What the app keeps in this browser about the person's work. It goes when they
// sign out, because workshop computers are shared.

export const ACTIVE_JOB_KEY = "rootcause.activeJob";
const COPILOT_PREFIX = "rootcause.copilot.";

export const copilotThreadKey = (jobId: string) => `${COPILOT_PREFIX}${jobId}`;

/** Forgets the last vehicle and this tab's Copilot questions. Settings stay. */
export function forgetWork(): void {
  try {
    window.localStorage.removeItem(ACTIVE_JOB_KEY);
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(COPILOT_PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {
    /* storage blocked: nothing was kept */
  }
}
