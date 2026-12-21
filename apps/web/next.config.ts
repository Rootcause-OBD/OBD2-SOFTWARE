import type { NextConfig } from "next";
import { CLOUD_API_URL, EDGE_WS_URL } from "./src/lib/config";

/** Scheme + host + port of an absolute URL; null for "" or a relative path. */
function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// Security headers (architecture audit #7). The session token lives in
// localStorage, so the CSP's main job is to limit where a script injected by an
// XSS bug could send it: the API, the loopback edge daemon and this origin only.
// Next.js hydration needs inline scripts (no nonce without per-request
// rendering), and dev mode needs eval for React Refresh.
const dev = process.env.NODE_ENV !== "production";
const connectSrc = ["'self'", originOf(CLOUD_API_URL), originOf(EDGE_WS_URL)].filter(Boolean).join(" ");
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${connectSrc}`,
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=(), serial=(), bluetooth=()" },
];

/** Local cloud-api. Browser calls stay same-origin via rewrite to avoid CORS/PNA issues. */
const cloudApi =
  (process.env.CLOUD_API_PROXY_TARGET ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  devIndicators: false,
  // Shared TypeScript helpers (packages/core) ship as source.
  transpilePackages: ["@obd2/core"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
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
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${cloudApi}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
