import { NextResponse, type NextRequest } from "next/server";
import { CLOUD_API_URL, EDGE_WS_URL } from "@/lib/config";
import { contentSecurityPolicy } from "@/lib/security-headers";

/** Gives each page a fresh nonce; Next reads it from the request's policy for its own scripts. */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy({
    nonce,
    apiUrl: CLOUD_API_URL,
    edgeUrl: EDGE_WS_URL,
    dev: process.env.NODE_ENV === "development",
  });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

// Everything but build assets, which are not documents.
export const config = { matcher: "/((?!_next/static|_next/image).*)" };
