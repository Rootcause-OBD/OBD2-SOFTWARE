---
titulo: WSL sin compilador C — Rust no compila sin uno
tags: [rust, cargo, toolchain, wsl, entorno, docker]
categoria: entorno
resumen: No hay cc/gcc en este WSL; cargo falla al linkear. Usar zig de usuario como cc; target fuera de /tmp
creado: 2026-12-11
actualizado: 2026-12-11
autor: admin
estado: vigente
---

`cargo build/test` fails with "linker `cc` not found": this WSL has no gcc/clang and sudo needs a password.
The real fix is `sudo apt install build-essential` (owner).

User-level workaround (not committed): `~/.local/zigcc/bin/{cc,c++}` wrap `python -m ziglang cc -target x86_64-linux-gnu`
(venv at `~/.local/zigcc/.venv`, `pip install ziglang`; the wrapper drops `--target=*`). Then:

    PATH=~/.local/zigcc/bin:$PATH CARGO_TARGET_DIR=$HOME/.cache/rc-target cargo test --workspace --locked

Keep target/logs out of `/tmp`: a WSL restart wipes it ([[gotcha-wsl-mata-procesos-detached]]).
After a restart Docker Desktop's WSL integration can break (`ubuntu.sock` missing): restart Docker Desktop on Windows; DB tests skip until then.
