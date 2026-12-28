import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { AuthProvider } from "@/context/auth";
import { THEME_BOOT_SCRIPT } from "@/components/shell/theme";
import { APP_NAME } from "@/lib/config";

// DESIGN.md asks for Inter + JetBrains Mono; they're used when installed and
// fall back to the system stack (no build-time font download).

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Workshop diagnostics: scan, live data, AI root cause and customer reports.",
};

export const viewport: Viewport = {
  themeColor: "#0c0f14",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading the request also keeps pages out of the static build, where a
  // per-request nonce (src/middleware.ts) could not reach their scripts.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en-AU" suppressHydrationWarning>
      {/* No <head> element here: if React pauses inside one while hydrating, it can resume
          <body> at the wrong node and redraw the page (error #418). First in <body>, the
          theme script still runs before anything is painted. */}
      <body className="antialiased">
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
