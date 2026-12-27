import type { NextConfig } from "next";
import { STATIC_SECURITY_HEADERS } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Shared TypeScript helpers (packages/core) ship as source.
  transpilePackages: ["@obd2/core"],
  // The Content-Security-Policy needs a nonce per request: src/middleware.ts.
  async headers() {
    return [{ source: "/:path*", headers: STATIC_SECURITY_HEADERS }];
  },
  // Old demo URLs from before the app shell.
  async redirects() {
    return [
      { source: "/live", destination: "/jobs", permanent: false },
      { source: "/billing", destination: "/workshop/billing", permanent: false },
      { source: "/immo", destination: "/key-programming", permanent: false },
      { source: "/can-studio", destination: "/jobs", permanent: false },
      { source: "/copilot/:id", destination: "/jobs", permanent: false },
    ];
  },
};

export default nextConfig;
