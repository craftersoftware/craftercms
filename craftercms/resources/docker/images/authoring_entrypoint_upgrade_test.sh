#!/bin/bash

# Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License version 3 as published by
# the Free Software Foundation.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <http://www.gnu.org/licenses/>.

# Verifies that the authoring Docker entrypoint exits with the exit code of
# "crafter.sh upgradedb_if_needed" and does not start Tomcat when the database
# upgrade fails, for both "run" and "debug", and that Tomcat starts when the
# upgrade succeeds. Runs the entrypoint both as the crafter user and as another
# user (which switches to crafter with su).

set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)
ENTRYPOINT="$ROOT/craftercms/resources/docker/images/authoring/tomcat/docker-entrypoint.sh"
SETENV="$ROOT/craftercms/resources/env/authoring/bin/crafter-setenv.sh"

WORKDIR=$(mktemp -d)
trap 'rm -rf "$WORKDIR"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

pass() {
  echo "PASS: $*"
}

HOME_DIR="$WORKDIR/crafter"
STUBS="$WORKDIR/stubs"
CALLS="$WORKDIR/calls.log"
mkdir -p "$HOME_DIR/bin/grapes" "$HOME_DIR/bin/apache-tomcat/bin" "$HOME_DIR/data" "$HOME_DIR/logs" "$HOME_DIR/temp" "$STUBS"
cp "$ENTRYPOINT" "$HOME_DIR/docker-entrypoint.sh"
cp "$SETENV" "$HOME_DIR/bin/crafter-setenv.sh"

cat > "$HOME_DIR/bin/crafter.sh" <<'EOF'
#!/bin/bash
echo "crafter.sh $*" >> "$CALLS"
exit "${UPGRADE_RC:-0}"
EOF

cat > "$HOME_DIR/bin/apache-tomcat/bin/catalina.sh" <<'EOF'
#!/bin/bash
echo "catalina.sh $*" >> "$CALLS"
exit 0
EOF

# Pretend the crafter user exists and owns the bundle, so the test does not need it
cat > "$STUBS/id" <<'EOF'
#!/bin/bash
if [ "${1:-}" = "-u" ]; then
  if [ "${2:-}" = "crafter" ] || [ "${AS_CRAFTER:-}" = "true" ]; then
    echo 1001
  else
    echo 0
  fi
  exit 0
fi
exec /usr/bin/id "$@"
EOF

cat > "$STUBS/stat" <<'EOF'
#!/bin/bash
if [ "${1:-}" = "-c" ] && [ "${2:-}" = "%U:%G" ]; then
  echo "crafter:crafter"
  exit 0
fi
exec /usr/bin/stat "$@"
EOF

# su crafter -c "<command>" runs the command, as a successful su would
cat > "$STUBS/su" <<'EOF'
#!/bin/bash
[ "${1:-}" = "crafter" ] && [ "${2:-}" = "-c" ] || exit 1
echo "su $*" >> "$CALLS"
exec bash -c "$3"
EOF

# Avoid looking up or scanning remote SSH host keys
cat > "$STUBS/ssh-keygen" <<'EOF'
#!/bin/bash
host=""
file=""
while [ "$#" -ge 2 ]; do
  case "$1" in
    -F) host="$2" ;;
    -f) file="$2" ;;
    *) exit 255 ;;
  esac
  shift 2
done
[ "$#" -eq 0 ] && [ -n "$host" ] && [ -n "$file" ] || exit 255
if [ ! -f "$file" ]; then
  echo "Cannot stat $file: No such file or directory" >&2
  exit 255
fi
awk -v host="$host" '$1 == host { print "# Host " host " found: line " NR; print; found=1 } END { exit !found }' "$file"
EOF

cat > "$STUBS/ssh-keyscan" <<'EOF'
#!/bin/bash
echo "$1 ssh-ed25519 AAAAtest"
EOF

chmod +x "$HOME_DIR/bin/crafter.sh" "$HOME_DIR/bin/apache-tomcat/bin/catalina.sh" "$STUBS"/*

# run_entrypoint <as_crafter> <action> <upgrade_rc>
run_entrypoint() {
  : > "$CALLS"
  AS_CRAFTER=$1 UPGRADE_RC=$3 CALLS="$CALLS" SSH_KEYSCAN_DOMAINS="example.invalid" \
    PATH="$STUBS:$PATH" bash "$HOME_DIR/docker-entrypoint.sh" "$2" > "$WORKDIR/out.log" 2>&1
}

for as_crafter in true false; do
  if [ "$as_crafter" = true ]; then
    mode="as crafter"
  else
    mode="via su crafter"
  fi
  for action in run debug; do
    run_entrypoint "$as_crafter" "$action" 12
    rc=$?
    [ "$rc" = 12 ] || fail "$action ($mode): expected exit 12 after a failed upgrade, got $rc: $(cat "$WORKDIR/out.log")"
    grep -q '^crafter.sh upgradedb_if_needed$' "$CALLS" || fail "$action ($mode): upgrade was not run: $(cat "$CALLS")"
    ! grep -q '^catalina.sh' "$CALLS" || fail "$action ($mode): Tomcat started after a failed upgrade: $(cat "$CALLS")"
    if [ "$as_crafter" = false ]; then
      grep -q '^su crafter -c .*upgradedb_if_needed' "$CALLS" || fail "$action ($mode): upgrade did not run through su: $(cat "$CALLS")"
    fi
    pass "$action ($mode): failed upgrade exits 12 and Tomcat is not started"

    run_entrypoint "$as_crafter" "$action" 0
    rc=$?
    grep -q '^Host keys for example.invalid already present' "$WORKDIR/out.log" || fail "$action ($mode): expected the existing SSH host key to be found: $(cat "$WORKDIR/out.log")"
    [ "$rc" = 0 ] || fail "$action ($mode): expected exit 0 after a successful upgrade, got $rc: $(cat "$WORKDIR/out.log")"
    if [ "$action" = run ]; then
      expected='catalina.sh run'
    else
      expected='catalina.sh jpda run'
    fi
    grep -qx "$expected" "$CALLS" || fail "$action ($mode): expected '$expected' after a successful upgrade: $(cat "$CALLS")"
    pass "$action ($mode): successful upgrade starts Tomcat"
  done
done

echo "All authoring Docker entrypoint upgrade tests passed"
