// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WiringTopologyViewer } from "@/components/graph/WiringTopologyViewer";

describe("WiringTopologyViewer", () => {
  it("lists shared nodes and marks the fault path", () => {
    render(
      <WiringTopologyViewer
        nodes={[{ id: "node:dme_x60001" }, { id: "fuse:f12", cited: true }]}
        failing={["fuse:f12"]}
      />,
    );
    expect(screen.getByText("node:dme_x60001")).toBeTruthy();
    expect(screen.getByText("fuse:f12")).toBeTruthy();
    expect(screen.getAllByText("On fault path").length).toBeGreaterThan(0);
  });
});
