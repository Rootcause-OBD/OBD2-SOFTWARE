"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ApiError, api, type Job } from "@/lib/api";
import { useAuth } from "@/context/auth";
import { useActiveJob } from "@/context/active-job";
import type { ModuleResult } from "@/lib/scan";

interface JobValue {
  job: Job | null;
  loading: boolean;
  error: ApiError | null;
  reload: () => Promise<void>;
  /** PATCH /jobs/{id}; returns the updated job and keeps it in context. */
  update: (fields: Record<string, unknown>) => Promise<Job>;
  setJob: (job: Job) => void;
  /** Latest scan in this browser session (module outcomes aren't stored server-side). */
  scan: { at: number; results: ModuleResult[] } | null;
  setScan: (s: { at: number; results: ModuleResult[] } | null) => void;
  /** A clear was confirmed by a rescan in this browser tab, and no code has come back since (pre-ticks the close-out). */
  cleared: boolean;
  setCleared: (v: boolean) => void;
}

/** Kept for this browser tab: a reload or a look at another job must not forget a confirmed clear. */
const clearedKey = (id: string) => `rootcause.cleared.${id}`;

const Ctx = createContext<JobValue | null>(null);

export function JobProvider({ id, children }: { id: string; children: React.ReactNode }) {
  const { token } = useAuth();
  const { setActive } = useActiveJob();
  const [job, setJobState] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [scan, setScan] = useState<JobValue["scan"]>(null);
  const [clearConfirmed, setClearConfirmed] = useState(false);

  useEffect(() => {
    try {
      setClearConfirmed(sessionStorage.getItem(clearedKey(id)) === "1");
    } catch {
      setClearConfirmed(false);
    }
  }, [id]);

  const setCleared = useCallback(
    (v: boolean) => {
      setClearConfirmed(v);
      try {
        if (v) sessionStorage.setItem(clearedKey(id), "1");
        else sessionStorage.removeItem(clearedKey(id));
      } catch {
        // No storage: it still holds until the job is left.
      }
    },
    [id],
  );
  const cleared = clearConfirmed && !!job && job.dtcs.every((d) => d.status === "cleared" || d.status === "history");

  const setJob = useCallback(
    (j: Job) => {
      setJobState(j);
      setActive(j);
    },
    [setActive],
  );

  const reload = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const j = await api<Job>(`/api/v1/jobs/${id}`, { token });
      setJob(j);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setLoading(false);
    }
  }, [id, token, setJob]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const update = useCallback(
    async (fields: Record<string, unknown>) => {
      const j = await api<Job>(`/api/v1/jobs/${id}`, { method: "PATCH", body: fields, token });
      setJob(j);
      return j;
    },
    [id, token, setJob],
  );

  const value = useMemo(
    () => ({ job, loading, error, reload, update, setJob, scan, setScan, cleared, setCleared }),
    [job, loading, error, reload, update, setJob, scan, cleared, setCleared],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useJob(): JobValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useJob outside JobProvider");
  return v;
}
