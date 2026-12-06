#!/usr/bin/env bash
# All packages, database files, passwords, listeners, and results belong to this disposable run.
set -euo pipefail
umask 077
src=$(cd "$(dirname "$0")" && pwd -P)
probe=$(mktemp -d "${TMPDIR:-/tmp}/dash-queue-probe.XXXXXXXX")
cd "$probe"
probe=$(pwd -P)
echo "Queue proof artifacts: $probe"
cp "$src/probe.mts" .
pkg=(pg-boss@12.40.0 pg@8.16.3)
if [[ -n "${PG_BINDIR:-}" ]]; then
  pgbin=$(cd "$PG_BINDIR" && pwd -P)
else
  platform=$(node -p "process.platform + '-' + process.arch")
  native="@embedded-postgres/$platform"
  pkg+=("$native@18.7.0-beta.19")
  pgbin="$probe/node_modules/$native/native/bin"
fi
npm install --save-exact --ignore-scripts --no-audit --no-fund --cache "$probe/cache" "${pkg[@]}"
if [[ -n "${native:-}" ]]; then
  node "$probe/node_modules/$native/scripts/hydrate-symlinks.js"
fi
[[ "$("$pgbin/postgres" --version)" == "postgres (PostgreSQL) 18.7" ]]
[[ "$(id -u)" != 0 ]] || { echo "Run as an unprivileged user."; exit 1; }
stop_owned() {
  for cluster in replica primary; do
    if [[ -f "$probe/$cluster/postmaster.pid" ]]; then
      "$pgbin/pg_ctl" -D "$probe/$cluster" -m immediate -w stop
    fi
  done
  if [[ ! -e "$probe/primary/postmaster.pid" && ! -e "$probe/replica/postmaster.pid" ]]; then
    rm -rf "$probe/node_modules" "$probe/cache" "$probe/primary" "$probe/replica"
    rm -f "$probe/password" "$probe/replica-pass"
  fi
}
trap stop_owned EXIT
port() { node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
export PGHOST=127.0.0.1 PGUSER=proof PGDATABASE=postgres PGSSLMODE=disable
PGPASSWORD=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
export PGPASSWORD
printf '%s' "$PGPASSWORD" > password
"$pgbin/initdb" -A scram-sha-256 -U proof --pwfile="$probe/password" -D "$probe/primary" > init.log
first=$(port)
replica=$(port)
while [[ "$first" = "$replica" ]]; do replica=$(port); done
# Disable Unix sockets; each process listens on its own random loopback TCP port.
start_pg() {
  local cluster=$1 portno=$2 flags=$3
  "$pgbin/pg_ctl" -D "$probe/$cluster" -l "$probe/$cluster.log" -o "-h 127.0.0.1 -p $portno -c unix_socket_directories='' $flags" -w start
}
start_pg primary "$first" ""
PGPORT="$first" node --experimental-strip-types probe.mts workers | tee worker-results.jsonl
"$pgbin/pg_ctl" -D "$probe/primary" -m fast -w stop
# A closed cluster supplies a consistent starting point for this disposable standby.
cp -R primary replica
touch replica/standby.signal
printf '127.0.0.1:%s:replication:proof:%s\n' "$first" "$PGPASSWORD" > replica-pass
printf "primary_conninfo = 'host=127.0.0.1 port=%s user=proof passfile=%s/replica-pass application_name=proof_standby sslmode=disable'\n" "$first" "$probe" >> replica/postgresql.auto.conf
start_pg primary "$first" "-c synchronous_standby_names=proof_standby -c synchronous_commit=remote_apply"
start_pg replica "$replica" ""
PGPORT="$first" node --experimental-strip-types probe.mts ha-seed | tee primary-result.json
"$pgbin/pg_ctl" -D "$probe/primary" -m immediate -w stop
"$pgbin/pg_ctl" -D "$probe/replica" -w promote
PGPORT="$replica" node --experimental-strip-types probe.mts ha-consume | tee standby-result.json
