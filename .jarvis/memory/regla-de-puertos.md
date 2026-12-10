---
titulo: Regla de puertos: el 3000 es de Jarvis — chequeá antes de servir
tags: [puertos, dev-server, entorno]
categoria: entorno
resumen: Puerto 3000 reservado a Jarvis; just dev usa WEB_PORT (default 3000) — override bajo Jarvis
creado: 2026-12-10
actualizado: 2026-12-10
autor: Cursor #2
estado: vigente
origen: semilla-global
---

El puerto **3000 está PROHIBIDO para agentes bajo Jarvis**: ahí corre Jarvis Workspace. Antes de levantar CUALQUIER server (dev, api, http.server): listá los puertos ocupados (`ss -tlnp` o `lsof -iTCP -sTCP:LISTEN -P -n`), elegí uno LIBRE (rango 5000-5999 u 8081-8999) y pasalo EXPLÍCITO (`--port`/`-p`/`PORT=`/`WEB_PORT=`) — no confíes en el default de la herramienta. NUNCA mates un proceso de un puerto que no levantaste vos.

**Este repo:** `just dev` levanta la web con `WEB_PORT` (default `3000`) y la API en `8000`. Fuera de Jarvis ese default es el origen de desarrollo esperado (`EDGE_ALLOWED_ORIGINS`, pairing). **Con Jarvis**, no uses el default: `WEB_PORT=5080 just dev` (u otro libre) y, si hace falta edge/OIDC local, ampliá `.env` con `http://localhost:$WEB_PORT` / `http://127.0.0.1:$WEB_PORT` en `EDGE_ALLOWED_ORIGINS` y alineá `PUBLIC_APP_URL` / redirect URIs.

**WSL no reenvía puertos nuevos:** en WSL2 un server en un puerto recién abierto escucha DENTRO de WSL (`curl` 200) pero el `localhostForwarding` a menudo NO lo reenvía al browser de Windows. Para mostrarle algo al usuario, servilo por un puerto que ya estaba vivo al boot o usá la IP de WSL (`hostname -I` → `http://<ip>:PUERTO`).
