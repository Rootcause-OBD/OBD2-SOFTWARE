---
titulo: J1850 Mode 09 VIN reassembly
tags: [vin, j1850, elm327, mode-09, isotp]
categoria: producto
resumen: ELM J1850 VIN is several 49 02 record lines; join them and wrap as ISO-TP FF+CF or parseVin never sees 17 chars.
creado: 2026-12-22
actualizado: 2026-12-22
autor: grok
estado: vigente
---

Mode 09 VIN on this VLink/J1850 VPW car answers, then the UI said "didn't report a valid VIN".

Cause: each ELM line is ~6 data bytes (`49 02 nn` + 4 ASCII). `wrap_obd_sf` queued one ISO-TP single frame per line; IsoTpLink took the first as the whole reply. `parseVin` then saw 4 characters.

Fix: `stn_elm` joins J1850/K-line OBD lines (drop repeated `49 02 <n>`), emits ISO-TP FF+CF when >7 bytes, and ignores tester Flow Control in ASCII mode. `parseVin` also accepts PCI prefixes and concatenated record frames. New job / key-programming read VIN via `readEngineVin` (`0x7DF`).

The VIN field still accepts a plate type-in.

Scan then said ENGINE no response: 20 Hz PID poller saturates the VLink; Mode 03 often NO DATA at default ATST 200 ms. Pause the poller during DiagCommand, ATST FF on ASCII init, keep reading 07/0A if 03 times out, accept headerless/bad-CRC J1850 lines.
