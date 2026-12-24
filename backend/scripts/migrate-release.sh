#!/usr/bin/env bash
# Applies the pending migrations of a release, before Operon switches to it (BMK-81). Run from the
# release folder, on the server. A failure leaves production on the release it was on.
#
# The database is dumped first, only when there is something to apply: MySQL cannot roll back an
# ALTER TABLE, and the fleet's backup is nightly. The last three dumps are kept.
set -Eeuo pipefail

DUMPS_DIR="${DUMPS_DIR:-/var/www/bkmk/db-backups}"
export NODE_ENV=production

STATUS=$(node src/db/migrate.js status)
echo "$STATUS"
if ! grep -q '^pending' <<<"$STATUS"; then
  echo "no pending migration"
  exit 0
fi

setting() {
  node -p 'require("./ecosystem.config.js").apps[0].env_production[process.argv[1]]' "$1"
}

mkdir -p "$DUMPS_DIR"
DUMP="$DUMPS_DIR/bkmkdump-pre-deploy-$(date +%Y%m%d-%H%M%S).sql"
# MYSQL_PWD keeps the password off the command line, with no escaping rules of its own.
MYSQL_PWD=$(setting DB_PASSWORD) mysqldump -h "$(setting HOST)" -u "$(setting DB_USER)" --single-transaction "$(setting DB)" >"$DUMP"
[ -s "$DUMP" ] || { echo "the dump is empty: refusing to migrate" >&2; exit 1; }
echo "dump: $DUMP"

node src/db/migrate.js up

find "$DUMPS_DIR" -maxdepth 1 -name 'bkmkdump-pre-deploy-*.sql' | sort -r | tail -n +4 | xargs -r rm -f --
