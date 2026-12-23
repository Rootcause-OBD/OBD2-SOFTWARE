---
titulo: Phone LAN access to edge daemon (TLS :8766)
tags: [lan, phone, tls, pairing, qr, producto]
categoria: producto
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Opt-in TLS listener (default **8766**), off by default. CLI: `edge-daemon lan enable|disable|status`, `lan rotate-cert`. Self-signed cert pinned via QR / `rootcause://lan-pair` URI (secret until used). Single-use codes ~5 min. Device registry stores hashes; revoke closes sockets. Rate limits: 30/min/IP, lockout after failures. Origin allow-list; Host must be IP or `.local`. Threat model: `docs/design/lan-phone-access.md`.

Hello on network path accepts **cloud pairing JWT only** (not the local 6-digit code).

Related: [[protocolo-edge-ws]] · [[seguridad-edge-daemon]] · [[puertos-y-servicios]]
