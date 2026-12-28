// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DetailsCard } from "@/components/job/DetailsCard";
import type { Job } from "@/lib/api";

const state = vi.hoisted(() => ({ job: null as unknown, update: vi.fn() }));
vi.mock("@/context/job", () => ({ useJob: () => state }));

const job = (over: Partial<Job> = {}) =>
  ({ id: "j1", status: "OPEN", can_edit: true, vehicle_label: "Falcon", odometer_km: null, customer_ref: null, complaint: null, dtcs: [], ...over }) as unknown as Job;

afterEach(cleanup);

it("keeps what's being typed when a scan saves codes to the job", () => {
  state.job = job();
  const { rerender } = render(<DetailsCard />);
  fireEvent.change(screen.getByLabelText("Odometer (km)"), { target: { value: "123456" } });

  state.job = job({ vehicle_make: "Ford" });
  rerender(<DetailsCard />);

  expect(screen.getByLabelText<HTMLInputElement>("Odometer (km)").value).toBe("123456");
  expect(screen.getByLabelText<HTMLInputElement>("Make").value).toBe("Ford");
});

it("shows the stored values after saving", async () => {
  state.job = job();
  state.update.mockImplementation(async () => (state.job = job({ customer_ref: "RO-1" })));
  render(<DetailsCard />);
  fireEvent.change(screen.getByLabelText("Customer / job reference"), { target: { value: "RO-1 " } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
  });

  expect(screen.getByLabelText<HTMLInputElement>("Customer / job reference").value).toBe("RO-1");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save details" }).disabled).toBe(true);
});
