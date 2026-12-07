#!/usr/bin/env bash
# Prove the S3 API itself works: PUT, GET and DELETE one object through port 8333
# with the app's own credentials (SigV4), the way the cloud API talks to it.
# Listing buckets through `weed shell` only proves the filer is up, not that
# uploads succeed, and CI once passed the gate while every upload returned 503.
#
# Usage: scripts/s3-roundtrip.sh [timeout-seconds]   (default 60; retries until then)
set -uo pipefail

cd "$(dirname "$0")/.."
# Read only the S3 settings from .env (falling back to .env.example), never the whole file.
ENV_FILE=.env
[ -f "$ENV_FILE" ] || ENV_FILE=.env.example
setting() {
  local name="$1" default="$2" value="${!1:-}"
  if [ -z "$value" ] && [ -f "$ENV_FILE" ]; then
    value=$(grep -E "^${name}=" "$ENV_FILE" | tail -1 | cut -d= -f2- | tr -d '"'"'"'\r')
  fi
  printf '%s' "${value:-$default}"
}
ENDPOINT=$(setting S3_ENDPOINT_URL http://localhost:8333)
BUCKET=$(setting S3_BUCKET automotive-traces-au)
KEY_ID=$(setting S3_ACCESS_KEY_ID diagdev)
SECRET=$(setting S3_SECRET_ACCESS_KEY diagdevsecret)
REGION=$(setting AWS_REGION ap-southeast-2)
DEADLINE=$((SECONDS + ${1:-60}))

OBJECT="$ENDPOINT/$BUCKET/gate-probe/$(date +%s)-$$.txt"
BODY="gate probe $(date -u +%FT%TZ)"
s3() { curl -sS --max-time 10 --aws-sigv4 "aws:amz:$REGION:s3" --user "$KEY_ID:$SECRET" "$@"; }

last=""
while :; do
  if out=$(printf '%s' "$BODY" | s3 -f -X PUT --data-binary @- -H 'Content-Type: text/plain' "$OBJECT" 2>&1) \
    && got=$(s3 -f "$OBJECT" 2>&1) && [ "$got" = "$BODY" ] \
    && s3 -f -X DELETE "$OBJECT" >/dev/null 2>&1; then
    echo "S3 API round trip OK ($ENDPOINT, bucket $BUCKET)"
    exit 0
  fi
  last="${out:-}${got:+ / GET returned: ${got:0:200}}"
  [ "$SECONDS" -ge "$DEADLINE" ] && break
  sleep 3
done
echo "S3 API round trip FAILED at $ENDPOINT (bucket $BUCKET): $last" >&2
# Show what S3 itself said, with the failing request's full answer.
printf '%s' "$BODY" | s3 -i -X PUT --data-binary @- "$OBJECT" >&2 || true
exit 1
