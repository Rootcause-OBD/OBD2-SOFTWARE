// The Kotlin SendGuard in the bt-classic native module is a hand copy of
// src/obd/sendGuard.ts (Kotlin can't import the JSON at that layer). PLAN Rule 3
// says safety_policy.json is the only list of gated services, so this test makes
// any drift between the copy, the policy and the JS guard fail CI.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import policy from "@obd2/schemas/safety_policy.json";
import { checkCommand } from "../src/obd/sendGuard";

const kotlin = readFileSync(
  join(
    __dirname,
    "../modules/bt-classic/android/src/main/java/au/com/rootcauseobd/btclassic/BtClassicModule.kt",
  ),
  "utf8",
);
const jsGuard = readFileSync(join(__dirname, "../src/obd/sendGuard.ts"), "utf8");

function kotlinGatedBytes(): number[] {
  const m = kotlin.match(/GATED_SERVICE_BYTES\s*=\s*setOf\(([^)]*)\)/);
  if (!m) throw new Error("GATED_SERVICE_BYTES not found in BtClassicModule.kt");
  return m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number.parseInt(s, 16))
    .sort((a, b) => a - b);
}

describe("native Bluetooth SendGuard matches the policy and the JS guard", () => {
  it("gates exactly the service bytes in safety_policy.json", () => {
    const fromPolicy = [...new Set(policy.gated.map((g) => Number.parseInt(g.service_id, 16)))].sort(
      (a, b) => a - b,
    );
    expect(kotlinGatedBytes()).toEqual(fromPolicy);
  });

  it("uses the same AT/ST allow-list as sendGuard.ts", () => {
    const kt = kotlin.match(/AT_ALLOWED\s*=\s*\n?\s*Regex\("([^"]+)"\)/);
    const js = jsGuard.match(/const AT_ALLOWED = \/(.+)\/;/);
    expect(kt?.[1]).toBeDefined();
    expect(js?.[1]).toBeDefined();
    expect(kt?.[1]).toBe(js?.[1]);
  });

  it("checks one whole command, closing CR included, before writing it", () => {
    const m = kotlin.match(/ONE_COMMAND = Regex\("([^"]+)"\)/);
    expect(m?.[1]).toBeDefined();
    const one = new RegExp(m![1].replace(/\\\\/g, "\\"));
    for (const ok of ["0100\r", "01 0C\r", "ATZ\r"]) expect(one.test(ok)).toBe(true);
    for (const bad of ["01\r04\r", "01\n04\r", "0100", "0100\r\r", "0100\r\n"]) {
      expect(one.test(bad)).toBe(false);
    }
    const check = kotlin.slice(kotlin.indexOf("fun check("), kotlin.indexOf("private fun obdShapeOk"));
    expect(check.indexOf("ONE_COMMAND.matches(raw)")).toBeGreaterThan(0);
    expect(check.indexOf("ONE_COMMAND.matches(raw)")).toBeLessThan(check.indexOf("val cmd"));
    expect(kotlin).toMatch(/SendGuard\.check\(text\)[\s\S]{0,250}outputStream\.write\(text\.toByteArray/);
  });

  it("allows the same OBD request shapes as sendGuard.ts", () => {
    // Mirror of obdShapeOk in the Kotlin file, checked against the JS guard on
    // every mode and a spread of lengths.
    const shape = kotlin.match(/private fun obdShapeOk[\s\S]*?\n {2}}\n/)?.[0] ?? "";
    expect(shape).toContain('"01" -> rest.length in 2..12 && rest.length % 2 == 0');
    expect(shape).toContain('"02" -> rest.length == 4');
    expect(shape).toContain('"03", "07", "0A" -> rest.isEmpty()');
    expect(shape).toContain('"09" -> rest == "00" || rest == "02" || rest == "0A"');
    expect(shape).toContain("else -> false");
    for (const ok of ["010C", "010C0D0E0F1011", "020C00", "03", "07", "0A", "0900", "0902", "090A"]) {
      expect(checkCommand(ok)).toEqual({ ok: true });
    }
    for (const bad of ["01", "010C0D0E0F101112", "020C", "0301", "0904", "05", "06"]) {
      expect(checkCommand(bad).ok).toBe(false);
    }
  });
});
