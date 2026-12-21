"use client";

import { Badge, EmptyState } from "@/components/ui";

export interface WiringNode {
  id: string;
  kind?: string;
  cited?: boolean;
}

const KIND: Record<string, string> = {
  ecu: "ECU",
  fuse: "Fuse",
  ground: "Ground",
  splice: "Splice",
  sensor: "Sensor",
  actuator: "Actuator",
  connector: "Connector",
};

function kindOf(id: string, kind?: string): string {
  const k = (kind ?? "").toLowerCase();
  if (k && KIND[k]) return KIND[k];
  const s = id.toLowerCase();
  if (s.includes("fuse")) return "Fuse";
  if (s.includes("gnd") || s.includes("ground")) return "Ground";
  if (s.includes("splice")) return "Splice";
  if (s.includes("sensor")) return "Sensor";
  if (s.includes("coil") || s.includes("injector") || s.includes("actuator")) return "Actuator";
  if (s.includes("dme") || s.includes("pcm") || s.includes("ecu") || s.includes("abs") || s.includes("tcm")) return "ECU";
  return "Node";
}

/**
 * Shared-circuit graph for a diagnosis. Nodes come from the copilot result
 * (cited wiring IDs). Layout is a simple wrap — enough to see what is shared
 * until Neo4j subgraph rendering is connected.
 */
export function WiringTopologyViewer({
  nodes,
  failing,
}: {
  nodes: WiringNode[];
  failing?: string[];
}) {
  if (!nodes.length) {
    return (
      <EmptyState title="No wiring graph for this job">
        Run AI Copilot after a scan. Shared fuses, grounds and modules from the diagnosis appear here.
      </EmptyState>
    );
  }
  const fail = new Set((failing ?? []).map((n) => n.toLowerCase()));
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Shared circuit nodes">
      {nodes.map((n) => {
        const hot = fail.has(n.id.toLowerCase()) || !!n.cited;
        return (
          <li
            key={n.id}
            className={`min-h-[44px] rounded-lg border px-3 py-2 ${hot ? "border-danger/60 bg-danger-soft" : "border-line bg-raised"}`}
          >
            <p className="font-mono text-xs font-semibold">{n.id}</p>
            <p className="text-[11px] text-muted">
              {kindOf(n.id, n.kind)}
              {hot ? <Badge tone="danger" className="ml-1">On fault path</Badge> : null}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
