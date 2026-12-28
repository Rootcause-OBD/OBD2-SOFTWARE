// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const connectAdapter = vi.fn(async () => {});
const disconnectAdapter = vi.fn(async () => {});
let link: Record<string, unknown> | null = null;
const adapter = (adapter_id: string) => ({ adapter_id, display_name: adapter_id, kind: "VIRTUAL", path: null });

vi.mock("@/context/auth", () => ({ useAuth: () => ({ me: null }) }));
vi.mock("@/lib/entitlements", () => ({ featureAccess: () => "available" }));
vi.mock("@/context/edge", () => ({
  useEdge: () => ({
    ready: true, adapters: [adapter("car-a"), adapter("car-b")], adaptersError: null, refreshAdapters: vi.fn(),
    link, linkError: null, connectAdapter, disconnectAdapter, lease: null,
  }),
}));
import { AdapterPicker } from "../src/components/edge/AdapterPicker";

const box = () => screen.getByRole("checkbox", { name: /Active mode/ }) as HTMLInputElement;
const connected = (safetyMode: string) => ({ adapterId: "car-a", state: "CONNECTED", safetyMode, batteryV: 12.6 });

describe("AdapterPicker safety mode", () => {
  beforeEach(() => {
    link = null;
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("shows the live connection's mode, locked until it is disconnected", () => {
    link = connected("ACTIVE_CONFIRMED");
    render(<AdapterPicker />);
    expect(box().checked).toBe(true);
    expect(box().disabled).toBe(true);
    cleanup();
    link = connected("SILENT");
    render(<AdapterPicker />);
    expect(box().checked).toBe(false);
  });

  it("connects in Active mode only when it was ticked for this connection", async () => {
    render(<AdapterPicker />);
    fireEvent.click(box());
    fireEvent.click(screen.getAllByRole("button", { name: "Connect" })[0]);
    await waitFor(() => expect(connectAdapter).toHaveBeenCalledWith("car-a", { protocol: "AUTO", safetyMode: "ACTIVE_CONFIRMED" }));
    // The next connection starts read-only again.
    await waitFor(() => expect(box().checked).toBe(false));
  });

  it("starts read-only when switching from an adapter in Active mode", async () => {
    link = connected("ACTIVE_CONFIRMED");
    render(<AdapterPicker />);
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(connectAdapter).toHaveBeenCalledWith("car-b", { protocol: "AUTO", safetyMode: "SILENT" }));
    expect(disconnectAdapter).toHaveBeenCalledOnce();
  });

  it("on Start a job, folds simulated cars away and shrinks to the connected one", () => {
    render(<AdapterPicker compact />);
    expect(screen.getByText("No adapters found")).toBeTruthy();
    expect(screen.getByText("Simulated cars for practice (2)").closest("details")?.open).toBe(false);
    cleanup();
    link = connected("SILENT");
    render(<AdapterPicker compact />);
    expect(screen.queryByText("car-b")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use a different adapter" }));
    expect(screen.getByRole("checkbox", { name: /Active mode/ })).toBeTruthy();
  });
});
