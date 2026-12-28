#!/usr/bin/env bash
set -euo pipefail

printf '%s\n' 'graph-node-entrypoint: start'

if [[ -z "${DATABASE_URL:-}" ]]; then
  printf '%s\n' 'DATABASE_URL is required' >&2
  exit 1
fi
case "$DATABASE_URL" in
  postgres://*|postgresql://*) ;;
  *) printf '%s\n' 'DATABASE_URL must use the postgres URL scheme' >&2; exit 1 ;;
esac
if [[ "$DATABASE_URL" == *$'\n'* || "$DATABASE_URL" == *$'\r'* || "$DATABASE_URL" == *$'\t'* || "$DATABASE_URL" == *' '* || "$DATABASE_URL" == *'"'* || "$DATABASE_URL" == *\\* ]]; then
  printf '%s\n' 'DATABASE_URL contains unsupported characters' >&2
  exit 1
fi

postgres_host="${postgres_host:-}"
postgres_port="${postgres_port:-5432}"
if [[ -z "$postgres_host" || ! "$postgres_host" =~ ^[A-Za-z0-9._:-]+$ ]]; then
  printf '%s\n' 'postgres_host is required and must be a hostname or address' >&2
  exit 1
fi
if [[ ! "$postgres_port" =~ ^[0-9]+$ || "$postgres_port" -lt 1 || "$postgres_port" -gt 65535 ]]; then
  printf '%s\n' 'postgres_port must be between 1 and 65535' >&2
  exit 1
fi
ready_timeout="${POSTGRES_READY_TIMEOUT_SECONDS:-90}"
if [[ ! "$ready_timeout" =~ ^[1-9][0-9]*$ || "$ready_timeout" -gt 300 ]]; then
  printf '%s\n' 'POSTGRES_READY_TIMEOUT_SECONDS must be between 1 and 300' >&2
  exit 1
fi
migrate_timeout="${GRAPHMAN_MIGRATE_TIMEOUT_SECONDS:-60}"
if [[ ! "$migrate_timeout" =~ ^[1-9][0-9]*$ || "$migrate_timeout" -gt 300 ]]; then
  printf '%s\n' 'GRAPHMAN_MIGRATE_TIMEOUT_SECONDS must be between 1 and 300' >&2
  exit 1
fi

printf '%s\n' "graph-node-entrypoint: waiting for postgres ${postgres_host}:${postgres_port}"
if command -v wait_for >/dev/null 2>&1; then
  wait_for "${postgres_host}:${postgres_port}" -t "$ready_timeout"
else
  ready_deadline=$((SECONDS + ready_timeout))
  while ! (builtin exec 3<>"/dev/tcp/$postgres_host/$postgres_port" && builtin exec 3>&-) 2>/dev/null; do
    if (( SECONDS >= ready_deadline )); then
      printf '%s\n' 'Postgres did not become ready before the deadline' >&2
      exit 1
    fi
    sleep 1
  done
fi

template_file="${GRAPH_NODE_CONFIG_TEMPLATE:-/etc/graph-node/railway.toml.template}"
config_file=""
migrate_log=""
cleanup() {
  if [[ -n "$config_file" ]]; then rm -f "$config_file"; fi
  if [[ -n "$migrate_log" ]]; then rm -f "$migrate_log"; fi
  unset DATABASE_URL GRAPH_NODE_CONFIG
}
trap cleanup EXIT

# Restrict envsubst to DATABASE_URL. It substitutes text only; the URL is never
# evaluated as shell code.
umask 077
config_file="$(mktemp "${TMPDIR:-/tmp}/graph-node-config.XXXXXX")"
chmod 0600 "$config_file"
printf '%s\n' 'graph-node-entrypoint: postgres is reachable; writing store config'
envsubst '${DATABASE_URL}' < "$template_file" > "$config_file"
config_bytes="$(wc -c < "$config_file" | tr -d ' ')"
printf '%s\n' "graph-node-entrypoint: store config bytes=${config_bytes}"
unset DATABASE_URL
unset GRAPH_NODE_CONFIG
export GRAPHMAN_LOG="${GRAPHMAN_LOG:-info}"

# TCP port 5432 opens before Postgres finishes crash recovery after an unclean
# reboot ("the database system is starting up"). Retry transient startup errors
# within the readiness window so graph-node never gets wedged without binding :8000.
migrate_log="$(mktemp "${TMPDIR:-/tmp}/graphman-migrate.XXXXXX")"
chmod 0600 "$migrate_log"
migrate_deadline=$((SECONDS + ready_timeout))
attempt=0
while true; do
  attempt=$((attempt + 1))
  : > "$migrate_log"
  printf '%s\n' "graph-node-entrypoint: running graphman database migrate (attempt ${attempt})"
  if command -v timeout >/dev/null 2>&1; then
    if timeout "$migrate_timeout" graphman --config "$config_file" database migrate >"$migrate_log" 2>&1; then
      rc=0
    else
      rc=$?
    fi
  else
    if graphman --config "$config_file" database migrate >"$migrate_log" 2>&1; then
      rc=0
    else
      rc=$?
    fi
  fi
  cat "$migrate_log"
  if (( rc == 0 )); then
    break
  fi
  if (( SECONDS < migrate_deadline )) && { (( rc == 124 )) || grep -Eiq 'the database system is starting up|database unavailable|not yet accepting connections|connection refused|terminating connection due to administrator command|server closed the connection unexpectedly' "$migrate_log"; }; then
    printf '%s\n' "graph-node-entrypoint: postgres still recovering (exit ${rc}); retrying in 2s" >&2
    sleep 2
    continue
  fi
  exit "$rc"
done

printf '%s\n' 'graph-node-entrypoint: migrate complete'
rm -f "$config_file" "$migrate_log"
config_file=""
migrate_log=""
trap - EXIT
unset DATABASE_URL GRAPH_NODE_CONFIG
printf '%s\n' 'graph-node-entrypoint: starting graph-node'
exec /usr/local/bin/start "$@"
