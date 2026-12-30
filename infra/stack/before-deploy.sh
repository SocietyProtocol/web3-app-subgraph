#!/bin/bash
# Runs on the server in the folder of the new release, before its services start.
set -euo pipefail
cd "$(dirname "$0")"
data=${STACK_ROOT:?}/data # a disk of its own
install --directory --mode 700 --owner 999 --group 999 "$data/postgres"
install --directory --mode 700 --owner 1000 --group 100 "$data/kubo"
install --directory --mode 755 "$data/usage"

# The database learns its password only at its first start. This is for a new password in the settings.
if [[ -n $(docker compose ps --quiet --status running postgres) ]]; then
  password=$(sed -n 's/^POSTGRES_PASSWORD=//p' env/postgres.env)
  docker compose exec --no-TTY postgres psql --quiet --set ON_ERROR_STOP=1 <<< "alter role graph password '${password//\'/}'"
fi
