import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "@/lib/security-headers";

const directives = (csp: string) =>
  Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));

const opts = { nonce: "abc", apiUrl: "https://api.example.com/base/path", edgeUrl: "ws://127.0.0.1:8765" };

describe("contentSecurityPolicy", () => {
  it("connects only to the app, the configured API and the daemon", () => {
    expect(directives(contentSecurityPolicy(opts))["connect-src"]).toEqual([
      "'self'",
      "https://api.example.com",
      "ws://127.0.0.1:8765",
    ]);
  });

  it("runs no inline or eval'd script without the nonce, and can't be framed", () => {
    const d = directives(contentSecurityPolicy(opts));
    expect(d["script-src"]).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
  });

  it("relaxes eval and WebSockets for next dev only", () => {
    const d = directives(contentSecurityPolicy({ ...opts, dev: true }));
    expect(d["script-src"]).toContain("'unsafe-eval'");
    expect(d["connect-src"]).toContain("ws:");
  });
});
