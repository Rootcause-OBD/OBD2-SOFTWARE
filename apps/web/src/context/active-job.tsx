"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/context/auth";
import type { Job } from "@/lib/api";
import { ACTIVE_JOB_KEY as KEY } from "@/lib/browser-data";

export interface ActiveJobSummary {
  id: string;
  vehicle_label: string | null;
  vin_redacted: string | null;
  status: Job["status"];
}

/** Kept with the workshop it belongs to, so switching workshop doesn't show another one's vehicle. */
type Saved = ActiveJobSummary & { workshop: string | null };

interface ActiveJobValue {
  active: ActiveJobSummary | null;
  setActive: (job: Job | ActiveJobSummary | null) => void;
}

const Ctx = createContext<ActiveJobValue | null>(null);

export function ActiveJobProvider({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const workshop = me?.workspace.tenant_id ?? null;
  const [saved, setState] = useState<Saved | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) setState(JSON.parse(raw) as Saved);
    } catch {
      /* ignore */
    }
  }, []);

  const setActive = useCallback((job: Job | ActiveJobSummary | null) => {
    const next = job
      ? { id: job.id, vehicle_label: job.vehicle_label, vin_redacted: job.vin_redacted, status: job.status, workshop }
      : null;
    setState(next);
    try {
      if (next) window.localStorage.setItem(KEY, JSON.stringify(next));
      else window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  }, [workshop]);

  const active = saved && saved.workshop === workshop ? saved : null;
  const value = useMemo(() => ({ active, setActive }), [active, setActive]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActiveJob(): ActiveJobValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useActiveJob outside ActiveJobProvider");
  return v;
}
