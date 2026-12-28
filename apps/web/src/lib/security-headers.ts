// Browser security headers. The session token is in localStorage and pages drive
// the daemon's hold-to-confirm actions, so the policy has two jobs: injected
// script must not run (or phone home), and no other site may frame the app.

/** Headers that are the same on every response (next.config.ts). */
export const STATIC_SECURITY_HEADERS = [
  // Repeats frame-ancestors below for anything src/middleware.ts doesn't cover.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Job, invite and sign-in URLs stay out of other sites' logs.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

export interface CspOptions {
  nonce: string;
  /** Any URL on the cloud API; only its origin is allowed. Empty when it is this origin (the /api/v1 rewrite). */
  apiUrl: string;
  /** The daemon's WebSocket URL; only its origin is allowed. */
  edgeUrl: string;
  /** `next dev` evaluates modules with eval() and reloads over a WebSocket. */
  dev?: boolean;
}

/** The Content-Security-Policy for one page response. */
export function contentSecurityPolicy({ nonce, apiUrl, edgeUrl, dev = false }: CspOptions): string {
  const connect = ["'self'", ...(apiUrl ? [new URL(apiUrl).origin] : []), new URL(edgeUrl).origin, ...(dev ? ["ws:"] : [])];
  // No upgrade-insecure-requests: it would rewrite the daemon's ws:// to wss://.
  return [
    "default-src 'self'",
    // strict-dynamic: scripts loaded by a nonced script (Next's chunks) may run.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // React style={{}} props are inline style attributes, which can't take a nonce.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
