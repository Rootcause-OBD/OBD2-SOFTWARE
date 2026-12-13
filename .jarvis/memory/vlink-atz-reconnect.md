---
titulo: VLink ATZ reconnect leftover prompt
tags: [vlink, elm327, atz, pty, serial]
categoria: terminales
resumen: Connect failed from leftover `>`, TIOCEXCL EBUSY on the PTY, or a dead TCP client holding the COM3 bridge.
creado: 2026-12-13
actualizado: 2026-12-13
autor: grok
estado: vigente
---

Windows Bluetooth VLink is COM3 at 38400, bridged TCP `:17865` → PTY `~/.local/share/obd2-edge/vlink` (`EDGE_EXTRA_SERIAL`).

Three failure modes:

1. `init()` returned on the first `>`, so a leftover prompt became "no ELM327 banner after ATZ". `atz_banner` now keeps reading past a bare `>` and falls back to `ATI`.
2. `serialport` exclusive (`TIOCEXCL`) on a PTY whose slave the bridge still holds. After a crash the next open is EBUSY. Extra serial on `/dev/pts/*` opens with `exclusive(false)`.
3. The PowerShell bridge stayed on a FIN-WAIT-2 client (`$client.Connected` stays true) and never accepted the new PTY. Poll for a half-closed socket.

Direct ATZ through the PTY should print `ELM327 v2.3`. Keep `vlink_bridge.ps1` and `vlink_pty.py` running; COM3 cannot be opened twice.

This VLink car is **J1850 VPW** (`ATSP2`, header `48 6B 10`). ATRV 11.1V. `ATSP0` auto-search returns UNABLE TO CONNECT; `ATSP6` is CAN ERROR. Sweep ATSP 1–9 with `0100`. Plain ELM uses OBD ASCII (`0100`) rather than ATCAF0 ISO-TP.

OBD ASCII mode limits (audited 2026-12-13): on CAN the header is set from each frame's id (`ATSH`); on J1850/K-line only functional `0x7DF` requests go out, and any physical id (UDS to `0x7E0`) is refused rather than broadcast. Only single-frame replies come back (no flow control), and lines failing their checksum are dropped. The PID stream tries multi-PID first and drops to one PID per request when a group isn't fully answered.
