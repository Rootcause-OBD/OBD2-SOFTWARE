// What the app keeps in this browser about the person's work. It goes when they
// sign out, because workshop computers are shared.

export const SESSION_KEY = "rootcause.session";
export const ACTIVE_JOB_KEY = "rootcause.activeJob";
const COPILOT_PREFIX = "rootcause.copilot.";

export const copilotThreadKey = (jobId: string) => `${COPILOT_PREFIX}${jobId}`;

// In memory, not read back from storage: a session still works when it can't be stored.
let current: string | null = null;

/** Called by the auth provider whenever the signed-in session changes. */
export function setCurrentSession(token: string | null): void {
  current = token;
}

/**
 * Whether `token` is still the one signed in here. A reply that lands after
 * sign-out must not put back what sign-out removed.
 */
export function isCurrentSession(token: string | null): boolean {
  return token === current;
}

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
