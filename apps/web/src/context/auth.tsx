"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type Me, type OidcGrant, type SessionGrant } from "@/lib/api";
import { SESSION_KEY, forgetWork, isCurrentSession, setCurrentSession } from "@/lib/browser-data";
import { SSO_FLAG, loadAuthConfig } from "@/lib/sso";

export { SESSION_KEY };

export type AuthStatus = "loading" | "signed_out" | "signed_in";

interface AuthValue {
  status: AuthStatus;
  token: string | null;
  me: Me | null;
  /** /auth/me couldn't be reached; the session is kept and retried. */
  offline: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { email: string; password: string; display_name: string; workshop_name: string; invite_token?: string }) => Promise<void>;
  /** Join a workshop from an invite link while signed in; switches to it. */
  acceptInvite: (inviteToken: string) => Promise<void>;
  /** Finish OIDC sign-in from the provider's callback; returns where to go next. */
  completeSso: (code: string, state: string) => Promise<OidcGrant>;
  /** Signs out here, and at the provider too when it was an SSO sign-in and a logout URL is set. */
  signOut: () => void;
  switchWorkspace: (tenantId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

/** The JWT payload, unverified: only for what this browser shows, never for access. */
function tokenClaims(token: string): { exp?: unknown; tenant_id?: unknown } {
  try {
    const part = token.split(".")[1];
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return (JSON.parse(json) as { exp?: unknown; tenant_id?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}

/** Expiry in seconds. */
export function tokenExpiry(token: string): number | null {
  const { exp } = tokenClaims(token);
  return typeof exp === "number" ? exp : null;
}

/** The workshop the session is for; known even while /auth/me can't be reached. */
export function tokenWorkshop(token: string): string | null {
  const { tenant_id: id } = tokenClaims(token);
  return typeof id === "string" ? id : null;
}

function readToken(): string | null {
  try {
    const t = window.localStorage.getItem(SESSION_KEY);
    if (!t) return null;
    const exp = tokenExpiry(t);
    if (exp !== null && exp * 1000 < Date.now() + 30_000) {
      window.localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return t;
  } catch {
    return null;
  }
}

function writeToken(token: string | null) {
  setCurrentSession(token);
  try {
    if (token) window.localStorage.setItem(SESSION_KEY, token);
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode: the session lasts for this tab only */
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Bumped by every load and sign-out: a slower, older /me reply (or its retry)
  // must not bring an account back after sign-out or a switch of workshop.
  const loadSeq = useRef(0);

  // Bumped by whatever settles which session this browser is on: sign-in, sign-out,
  // another tab, or a newer pick of workshop. A workshop grant still on its way
  // from before that is dropped.
  const moveSeq = useRef(0);

  const clear = useCallback(() => {
    loadSeq.current += 1;
    moveSeq.current += 1;
    if (retryRef.current) clearTimeout(retryRef.current);
    writeToken(null);
    forgetWork();
    setToken(null);
    setMe(null);
    setOffline(false);
    setStatus("signed_out");
  }, []);

  const load = useCallback(
    async (t: string) => {
      // A page still finishing a request can ask to refresh a session that has ended.
      if (!isCurrentSession(t)) return;
      if (retryRef.current) clearTimeout(retryRef.current);
      const seq = ++loadSeq.current;
      try {
        const data = await api<Me>("/api/v1/auth/me", { token: t });
        if (seq !== loadSeq.current) return;
        setMe(data);
        setOffline(false);
        setError(null);
        setStatus("signed_in");
      } catch (e) {
        if (seq !== loadSeq.current) return;
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          clear();
          setError("Your session has ended. Sign in again.");
          return;
        }
        // Offline or a server hiccup: keep the session, show it, retry.
        setOffline(true);
        setStatus("signed_in");
        setError(e instanceof Error ? e.message : "Couldn't load your account.");
        retryRef.current = setTimeout(() => void load(t), 15_000);
      }
    },
    [clear],
  );

  useEffect(() => {
    const t = readToken();
    if (t) {
      setCurrentSession(t);
      setToken(t);
      void load(t);
    } else setStatus("signed_out");
    // Also when starting signed out: a tab that signs in later must still hear
    // another tab signing out.
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== SESSION_KEY) return;
      const next = readToken();
      if (!next) clear();
      else {
        moveSeq.current += 1;
        setCurrentSession(next);
        setToken(next);
        void load(next);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      if (retryRef.current) clearTimeout(retryRef.current);
    };
  }, [load, clear]);

  // Sign out a little before the 12 h session token expires.
  useEffect(() => {
    if (!token) return;
    const exp = tokenExpiry(token);
    if (exp === null) return;
    const ms = exp * 1000 - Date.now() - 30_000;
    const timer = setTimeout(() => {
      clear();
      setError("Your session has ended. Sign in again.");
    }, Math.max(0, Math.min(ms, 2 ** 31 - 1)));
    return () => clearTimeout(timer);
  }, [token, clear]);

  const adopt = useCallback(
    async (grant: SessionGrant) => {
      writeToken(grant.access_token);
      setToken(grant.access_token);
      await load(grant.access_token);
    },
    [load],
  );

  /** A fresh sign-in always wins over a workshop grant still on its way. */
  const begin = useCallback(
    async (grant: SessionGrant) => {
      moveSeq.current += 1;
      await adopt(grant);
    },
    [adopt],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      const grant = await api<SessionGrant>("/api/v1/auth/login", { body: { email, password } });
      await begin(grant);
    },
    [begin],
  );

  const signUp = useCallback(
    async (input: { email: string; password: string; display_name: string; workshop_name: string; invite_token?: string }) => {
      const grant = await api<SessionGrant>("/api/v1/auth/signup", { body: input });
      await begin(grant);
    },
    [begin],
  );

  const switchWorkspace = useCallback(
    async (tenantId: string) => {
      const seq = ++moveSeq.current;
      const grant = await api<SessionGrant>("/api/v1/auth/switch-workspace", {
        body: { tenant_id: tenantId },
        token,
      });
      if (seq === moveSeq.current) await adopt(grant);
    },
    [adopt, token],
  );

  const acceptInvite = useCallback(
    async (inviteToken: string) => {
      const seq = ++moveSeq.current;
      const grant = await api<SessionGrant>("/api/v1/team/invites/accept", { body: { token: inviteToken }, token });
      if (seq === moveSeq.current) await adopt(grant);
    },
    [adopt, token],
  );

  const completeSso = useCallback(
    async (code: string, state: string) => {
      const grant = await api<OidcGrant>("/api/v1/auth/oidc/callback", { body: { code, state } });
      try {
        window.localStorage.setItem(SSO_FLAG, "1");
      } catch {
        /* private mode */
      }
      await begin(grant);
      return grant;
    },
    [begin],
  );

  const signOut = useCallback(() => {
    const current = token;
    let sso = false;
    try {
      sso = window.localStorage.getItem(SSO_FLAG) === "1";
      window.localStorage.removeItem(SSO_FLAG);
    } catch {
      /* private mode */
    }
    clear();
    // Best-effort server revoke so stolen copies of this JWT stop working.
    if (current) {
      void api("/api/v1/auth/logout", { method: "POST", token: current }).catch(() => undefined);
    }
    if (sso) {
      // Without this the provider's own session would sign the next person straight back in.
      void loadAuthConfig().then((c) => {
        if (c.oidc.logout_url) window.location.assign(c.oidc.logout_url);
      });
    }
  }, [clear, token]);

  const refresh = useCallback(async () => {
    if (token) await load(token);
  }, [load, token]);

  const value = useMemo<AuthValue>(
    () => ({ status, token, me, offline, error, signIn, signUp, acceptInvite, completeSso, signOut, switchWorkspace, refresh }),
    [status, token, me, offline, error, signIn, signUp, acceptInvite, completeSso, signOut, switchWorkspace, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
