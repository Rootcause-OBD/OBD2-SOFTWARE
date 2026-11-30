// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ServicePage from "../src/app/(app)/jobs/[id]/service/page";

const mocks = vi.hoisted(() => ({ diag: vi.fn(), api: vi.fn(), run: vi.fn(), record: vi.fn() }));

vi.mock("@/context/job", () => ({ useJob: () => ({ job: { id: "j1", status: "OPEN", adapter_id: "virtual-generic-uds" } }) }));
vi.mock("@/context/auth", () => ({ useAuth: () => ({ token: "test-token", me: { entitlements: { features: ["UDS_ACTIVE"] } } }) }));
vi.mock("@/context/edge", () => ({ useEdge: () => ({ ready: true, link: { state: "CONNECTED", adapterId: "virtual-generic-uds", safetyMode: "ACTIVE_CONFIRMED" }, lease: { features: ["UDS_ACTIVE"] }, diag: mocks.diag }) }));
vi.mock("@/components/safety/useGated", () => ({ tierFor: () => "A", useLiveReadings: () => ({}), useGatedRunner: () => ({ run: mocks.run, record: mocks.record }) }));
vi.mock("@/components/safety/SafetyConfirmModal", () => ({ SafetyConfirmModal: ({ onConfirm }: { onConfirm: () => void }) => <button onClick={onConfirm}>Confirm test action</button> }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), api: mocks.api }));

const service = (stop: boolean) => ({
  id: "test-routine", name: "Test routine", notes: "Test procedure", uds_service: "UDS 0x31",
  availability: "simulated", checklist: [], conditions: "stationary",
  procedure: { module: "ECU", tx_id: 0x7e0, rx_id: 0x7e8, service: "UDS 0x31", identifier: "0100",
    enter_session_hex: "1003", start_hex: "31010100", stop_hex: stop ? "1001" : null,
    exit_session_hex: "1001", expected_seconds: 10 },
});

async function start() {
  render(<ServicePage />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm test action" }));
}

describe("service function completion state", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.api.mockResolvedValue({ source: "simulator", functions: [service(false)] });
    mocks.run.mockResolvedValue([{ ok: true }]);
    mocks.record.mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it("shows a warning when start succeeds but return to the default session is refused", async () => {
    mocks.diag.mockResolvedValueOnce({ positive: true }).mockResolvedValueOnce({ positive: false, nrc: { code: 0x22 } });
    await start();
    expect(await screen.findByText("Finished with a problem")).toBeTruthy();
    expect(screen.getByText(/Return to default session was refused/)).toBeTruthy();
    expect(screen.queryByText("Done", { exact: true })).toBeNull();
  });

  it("records an unconfirmed stop after connection loss instead of claiming default state", async () => {
    mocks.api.mockResolvedValue({ source: "simulator", functions: [service(true)] });
    mocks.diag.mockResolvedValueOnce({ positive: true }).mockRejectedValueOnce(new Error("Connection lost"));
    await start();
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Finished with a problem")).toBeTruthy();
    await waitFor(() => expect(mocks.record).toHaveBeenCalledWith([
      expect.objectContaining({ outcome: "logged", detail: expect.stringContaining("not confirmed") }),
    ]));
    expect(screen.queryByText("Done", { exact: true })).toBeNull();
  });

  it("shows Done after start and default-session acknowledgements", async () => {
    mocks.diag.mockResolvedValue({ positive: true });
    await start();
    expect(await screen.findByText("Done", { exact: true })).toBeTruthy();
    expect(screen.getByText(/The module confirmed its default session/)).toBeTruthy();
  });
});
