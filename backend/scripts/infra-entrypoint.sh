#!/bin/sh
set -eu

valid_label() {
  [ -n "$1" ] || return 1
  case "$1" in
    -*|*-|*[!a-z0-9-]*) return 1 ;;
    *) return 0 ;;
  esac
}

if { [ -z "${PUBLIC_APP_URL:-}" ] || [ -z "${CORS_ORIGINS:-}" ]; } &&
   [ -n "${APP_NAME:-}" ] && [ -n "${APP_ENV:-}" ] && [ -n "${INFRA_DOMAIN:-}" ]; then
  valid_label "$APP_NAME" || { echo "Invalid APP_NAME for public URL derivation" >&2; exit 1; }
  valid_label "$APP_ENV" || { echo "Invalid APP_ENV for public URL derivation" >&2; exit 1; }
  case "$INFRA_DOMAIN" in
    ''|.*|*.|*..*|*[!a-z0-9.-]*)
      echo "Invalid INFRA_DOMAIN for public URL derivation" >&2
      exit 1
      ;;
  esac

  app_host=$APP_NAME
  if [ "$APP_ENV" != prod ]; then
    app_host="${APP_NAME}-${APP_ENV}"
  fi
  app_url="https://${app_host}.${INFRA_DOMAIN}"
  export PUBLIC_APP_URL="${PUBLIC_APP_URL:-$app_url}"
  export CORS_ORIGINS="${CORS_ORIGINS:-$app_url}"
fi

# Prisma reads a direct (un-pooled) connection for migrations from DIRECT_URL. The platform's own Postgres has no pooler in
# front of it, so the direct URL is simply DATABASE_URL. An explicit DIRECT_URL (for example a managed database behind a
# pooler) still wins.
if [ -z "${DIRECT_URL:-}" ] && [ -n "${DATABASE_URL:-}" ]; then
  export DIRECT_URL="$DATABASE_URL"
fi

# Shiplet caps how many connections each database accepts outside production (previews 5, develop 10, staging 20). Prisma's
# own pool is 2 x CPUs + 1 per client (13 on a 6-core server), so under load it asks for more than the cap and the
# database refuses ("too many connections"), which reached people as "We could not complete that safely".
# DB_POOL_SIZE (set per environment in .infradeploy/env/) sizes both clients' pools to fit. DIRECT_URL, used for the
# migrations, keeps the plain URL.
with_pool() {
  case $1 in
    *connection_limit=*) printf '%s' "$1" ;;
    *\?*) printf '%s&connection_limit=%s' "$1" "$2" ;;
    *) printf '%s?connection_limit=%s' "$1" "$2" ;;
  esac
}
if [ -n "${DB_POOL_SIZE:-}" ]; then
  case $DB_POOL_SIZE in
    *[!0-9]*) echo "DB_POOL_SIZE must be a whole number" >&2; exit 1 ;;
  esac
  if [ -n "${DATABASE_URL:-}" ]; then DATABASE_URL=$(with_pool "$DATABASE_URL" "$DB_POOL_SIZE"); export DATABASE_URL; fi
  if [ -n "${ANALYTICS_DATABASE_URL:-}" ]; then
    ANALYTICS_DATABASE_URL=$(with_pool "$ANALYTICS_DATABASE_URL" "$DB_POOL_SIZE"); export ANALYTICS_DATABASE_URL
  fi
fi

exec "$@"
