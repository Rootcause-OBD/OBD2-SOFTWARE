#!/usr/bin/env bash
# Run every browser script in tools/e2e-real-daemon against a real local stack:
# cloud API (:8000), production web build (:3000) and the debug edge daemon
# (:8765) with its virtual vehicles.
#
# Postgres and S3 run in a Compose project of their own, deleted at the end, so
# a developer's `just infra-up` data is never touched and no .env is used for
# the database. Build the web app and daemon first: `just e2e-real` does it all.
#
# Usage: scripts/e2e-real-daemon.sh
#   E2E_OUT     where logs and screenshots go (default: a new temporary directory)
#   E2E_CHROME  a Chromium to use instead of the one Playwright installed
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT=$PWD
OUT=${E2E_OUT:-$(mktemp -d)}
mkdir -p "$OUT/shots"
OUT=$(cd "$OUT" && pwd)
STATE=$(mktemp -d)
COMPOSE=(docker compose -p rootcause-e2e -f infra/docker-compose.yml --env-file .env.example)
API_PID="" DAEMON_PID="" WEB_PID="" INFRA_STARTED=""
die() { echo "E2E FAIL: $*" >&2; exit 1; }

stop() { # stop PID...: only processes this script started
  local pid
  for pid in "$@"; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
}
cleanup() {
  local status=$?
  stop $API_PID $DAEMON_PID $WEB_PID
  [ -z "$INFRA_STARTED" ] || "${COMPOSE[@]}" down -v >/dev/null 2>&1 || true
  rm -rf "$STATE"
  echo "Logs and screenshots: $OUT"
  exit "$status"
}
trap cleanup EXIT

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_port() { # wait_port PORT PID NAME: fails at once if the process dies
  local i
  for i in $(seq 60); do
    kill -0 "$2" 2>/dev/null || { tail -n 40 "$OUT/$3.log" >&2; die "$3 exited while starting"; }
    port_open "$1" && return 0
    sleep 0.5
  done
  tail -n 40 "$OUT/$3.log" >&2
  die "$3 did not open port $1"
}

[ -x target/debug/edge-daemon ] || die "no debug daemon; run: cargo build -p edge-daemon --locked"
[ -f apps/web/.next/BUILD_ID ] || die "no web build; run: cd apps/web && pnpm build"
[ -d tools/e2e-real-daemon/node_modules ] || die "run: cd tools/e2e-real-daemon && npm install"
# A leftover server would be tested instead of this checkout, so refuse.
for port in 3000 8000 8765 5432 8333; do
  ! port_open "$port" || die "port $port is in use; stop 'just dev' and 'just infra-down' first"
done

echo "== Postgres and S3 (throwaway)"
INFRA_STARTED=1
export POSTGRES_USER=diag POSTGRES_PASSWORD=diag POSTGRES_DB=diag POSTGRES_PORT=5432
export S3_BUCKET=automotive-traces-au S3_ENDPOINT_URL=http://localhost:8333
export S3_ACCESS_KEY_ID=diagdev S3_SECRET_ACCESS_KEY=diagdevsecret
"${COMPOSE[@]}" up -d --wait --wait-timeout 180 postgres s3
"${COMPOSE[@]}" up --exit-code-from s3-init s3-init
scripts/s3-roundtrip.sh 60

# Real environment variables win over .env, so a developer's Stripe, email, AI
# and sign-in settings can't reach these runs.
export DATABASE_URL=postgresql+psycopg://diag_app:diag_app@localhost:5432/diag
export MIGRATION_DATABASE_URL=postgresql+psycopg://diag:diag@localhost:5432/diag
export APP_DB_PASSWORD=diag_app
export AWS_REGION=ap-southeast-2 AUTH_ALLOW_DEV_LOGIN=true AUTH_PASSWORD_ENABLED=true
export STRIPE_SECRET_KEY="" STRIPE_WEBHOOK_SECRET=whsec_e2e EMAIL_PROVIDER=none LLM_PROVIDER=none
export OIDC_ISSUER="" GOOGLE_CLIENT_ID="" EMBEDDING_BACKEND_URL="" S3_SERVER_SIDE_ENCRYPTION=""
export PUBLIC_APP_URL=http://localhost:3000
export VIN_HMAC_KEY_REF=env://VIN_HMAC_KEY VIN_HMAC_KEY=e2e-only-vin-hmac-key-0123456789
CLOUD_SIGNING_PRIVATE_KEY_HEX=$(python3 -c "import os; print(os.urandom(32).hex())")
export CLOUD_SIGNING_PRIVATE_KEY_HEX
(cd services/cloud-api && uv run --frozen alembic upgrade head) >"$OUT/migrate.log" 2>&1 \
  || { tail -n 40 "$OUT/migrate.log" >&2; die "migrations failed"; }

start_backend() { # start_backend true|false: the key-programming flag
  stop $API_PID $DAEMON_PID
  API_PID="" DAEMON_PID=""
  (cd services/cloud-api && IMMO_FEATURE_ENABLED=$1 AASRA_DEV_AUTO_APPROVE=$1 \
    exec .venv/bin/python -m uvicorn app.main:app --port 8000) >>"$OUT/api.log" 2>&1 &
  API_PID=$!
  wait_port 8000 "$API_PID" api
  local keys
  keys=$(curl -fsS --noproxy '*' http://127.0.0.1:8000/api/v1/auth/jwks | python3 scripts/dev_cloud_keys.py)
  env "$keys" EDGE_DATA_DIR="$STATE" \
    EDGE_ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000 \
    "$ROOT/target/debug/edge-daemon" >>"$OUT/daemon.log" 2>&1 &
  DAEMON_PID=$!
  wait_port 8765 "$DAEMON_PID" daemon
}

(cd apps/web && exec node_modules/.bin/next start -p 3000) >"$OUT/web.log" 2>&1 &
WEB_PID=$!
wait_port 3000 "$WEB_PID" web

# One daemon holds one vehicle connection, so the scripts run one at a time.
FAILED=()
run() {
  echo "== $1"
  (cd tools/e2e-real-daemon && E2E_WEB=http://127.0.0.1:3000 E2E_API=http://127.0.0.1:8000 \
    E2E_SHOTS="$OUT/shots" node "$1.mjs") || FAILED+=("$1")
}
start_backend false
for script in p0-community p1-workshop p2-files p2-team a11y; do run "$script"; done
start_backend true
run p1-immo

if [ ${#FAILED[@]} -gt 0 ]; then
  echo "== API errors"
  grep -E '" 500 |^[A-Za-z.]*(Error|Exception):' "$OUT/api.log" | tail -n 20 || true
  die "${FAILED[*]}"
fi
echo "E2E PASS: 6 scripts"
