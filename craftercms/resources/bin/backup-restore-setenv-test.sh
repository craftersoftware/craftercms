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

# Verifies that backup and restore can run on a fresh data directory, including
# delivery installs that do not yet have configuration encryption values.

set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
AUTHORING_SETENV="$ROOT/craftercms/resources/env/authoring/bin/crafter-setenv.sh"
DELIVERY_SETENV="$ROOT/craftercms/resources/env/delivery/bin/crafter-setenv.sh"
CRAFTER_SH="$ROOT/craftercms/resources/bin/crafter.sh"
DELIVERY_ENTRYPOINT="$ROOT/craftercms/resources/docker/images/delivery/tomcat/docker-entrypoint.sh"
AUTHORING_ENTRYPOINT="$ROOT/craftercms/resources/docker/images/authoring/tomcat/docker-entrypoint.sh"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

pass() {
  echo "PASS: $*"
}

make_fake_java() {
  local dest="$1"
  mkdir -p "$dest/bin"
  cat > "$dest/bin/java" <<'EOF'
#!/bin/bash
if [[ "$*" == *"-version"* ]]; then
  echo 'openjdk version "25.0.5.1"' >&2
  exit 0
fi
exit 0
EOF
  chmod +x "$dest/bin/java"
}

setup_bundle() {
  local home="$1"
  local setenv="$2"
  mkdir -p "$home/bin" "$home/data" "$home/backups" "$home/logs" "$home/temp"
  cp "$CRAFTER_SH" "$home/bin/crafter.sh"
  cp "$setenv" "$home/bin/crafter-setenv.sh"
  chmod +x "$home/bin/crafter.sh"
}

make_backup_with_security() {
  local archive="$1"
  local work
  work=$(mktemp -d)
  mkdir -p "$work/security" "$work/repos"
  printf 'CRAFTER_ENCRYPTION_KEY=%s\nCRAFTER_ENCRYPTION_SALT=%s\n' \
    'restored-delivery-key-0123456789abcdef01234567' \
    'restored-delivery-salt-012345' > "$work/security/configuration-encryption.env"
  printf 'ENGINE_MANAGEMENT_TOKEN=%s\nDEPLOYER_MANAGEMENT_TOKEN=%s\n' \
    'restored-engine-token-0123456789abcdef0123456789ab' \
    'restored-deployer-token-0123456789abcdef01234567' > "$work/security/management-tokens.env"
  tar cf "$work/security.tar" -C "$work/security" .
  tar cf "$work/repos.tar" -C "$work/repos" .
  tar czf "$archive" -C "$work" security.tar repos.tar
  rm -rf "$work"
}

make_backup_without_security() {
  local archive="$1"
  local work
  work=$(mktemp -d)
  mkdir -p "$work/repos"
  tar cf "$work/repos.tar" -C "$work/repos" .
  tar czf "$archive" -C "$work" repos.tar
  rm -rf "$work"
}

source_setenv() {
  local setenv="$1"
  local home="$2"
  shift 2
  env -u CRAFTER_ENCRYPTION_KEY -u CRAFTER_ENCRYPTION_SALT \
    -u ENGINE_MANAGEMENT_TOKEN -u DEPLOYER_MANAGEMENT_TOKEN \
    -u STUDIO_MANAGEMENT_TOKEN -u STUDIO_SITE_MANAGEMENT_TOKEN \
    -u STUDIO_TOKEN_SIGN_PASSWORD -u STUDIO_TOKEN_ENCRYPT_PASSWORD \
    -u CRAFTER_PREVIEW_TOKEN_KEY -u CRAFTER_PREVIEW_TOKEN_SALT \
    CRAFTER_HOME="$home" CRAFTER_BIN_DIR="$home/bin" CRAFTER_DATA_DIR="$home/data" \
    CRAFTER_BACKUPS_DIR="$home/backups" \
    "$@" \
    bash -c 'set +e; source "$1"; echo SOURCE_STATUS:$?; echo KEY:${CRAFTER_ENCRYPTION_KEY:-}' "$0" "$setenv" 2>&1
}

WORKDIR=$(mktemp -d)
trap 'rm -rf "$WORKDIR"' EXIT
FAKE_JAVA="$WORKDIR/jdk"
make_fake_java "$FAKE_JAVA"

echo "=== Fresh delivery start still requires encryption values ==="
DELIVERY_HOME="$WORKDIR/delivery-start"
setup_bundle "$DELIVERY_HOME" "$DELIVERY_SETENV"
out=$(source_setenv "$DELIVERY_SETENV" "$DELIVERY_HOME" || true)
echo "$out" | grep -q 'SOURCE_STATUS:1' || fail "fresh delivery start should return 1"
echo "$out" | grep -q 'fresh delivery installation' || fail "fresh delivery start should explain missing encryption values"
[ ! -f "$DELIVERY_HOME/data/security/configuration-encryption.env" ] || fail "fresh delivery start should not write encryption values"
pass "fresh delivery start still requires encryption values"

echo "=== Fresh delivery backup/restore defers encryption requirement ==="
DELIVERY_DEFER="$WORKDIR/delivery-defer"
setup_bundle "$DELIVERY_DEFER" "$DELIVERY_SETENV"
out=$(source_setenv "$DELIVERY_SETENV" "$DELIVERY_DEFER" CRAFTER_DEFER_SECRET_SETUP=true)
echo "$out" | grep -q 'SOURCE_STATUS:0' || fail "deferred delivery setup should succeed"
[ ! -f "$DELIVERY_DEFER/data/security/configuration-encryption.env" ] || fail "deferred delivery setup should not write encryption values"
[ ! -f "$DELIVERY_DEFER/data/security/management-tokens.env" ] || fail "deferred delivery setup should not generate management tokens"
pass "fresh delivery backup/restore defers encryption requirement"

echo "=== Fresh authoring restore does not generate encryption values first ==="
AUTHORING_DEFER="$WORKDIR/authoring-defer"
setup_bundle "$AUTHORING_DEFER" "$AUTHORING_SETENV"
out=$(source_setenv "$AUTHORING_SETENV" "$AUTHORING_DEFER" CRAFTER_DEFER_SECRET_SETUP=true)
echo "$out" | grep -q 'SOURCE_STATUS:0' || fail "deferred authoring setup should succeed"
[ ! -f "$AUTHORING_DEFER/data/security/configuration-encryption.env" ] || fail "deferred authoring setup should not generate encryption values"
pass "fresh authoring restore does not generate encryption values first"

echo "=== Authoring start still generates encryption values ==="
AUTHORING_START="$WORKDIR/authoring-start"
setup_bundle "$AUTHORING_START" "$AUTHORING_SETENV"
out=$(source_setenv "$AUTHORING_SETENV" "$AUTHORING_START")
echo "$out" | grep -q 'SOURCE_STATUS:0' || fail "authoring start should succeed"
[ -s "$AUTHORING_START/data/security/configuration-encryption.env" ] || fail "authoring start should generate encryption values"
pass "authoring start still generates encryption values"

echo "=== Stale lock directory is removed ==="
STALE_HOME="$WORKDIR/stale-lock"
setup_bundle "$STALE_HOME" "$AUTHORING_SETENV"
mkdir -p "$STALE_HOME/data/security"
: > "$STALE_HOME/data/security/configuration-encryption.env"
mkdir "$STALE_HOME/data/security/configuration-encryption.env.lock"
touch -d '10 seconds ago' "$STALE_HOME/data/security/configuration-encryption.env.lock"
out=$(source_setenv "$AUTHORING_SETENV" "$STALE_HOME")
echo "$out" | grep -q 'SOURCE_STATUS:0' || fail "stale lock should not block startup"
echo "$out" | grep -q 'Removing stale lock directory' || fail "stale lock removal should be logged"
[ -s "$STALE_HOME/data/security/configuration-encryption.env" ] || fail "empty encryption file should be replaced after stale lock removal"
[ ! -d "$STALE_HOME/data/security/configuration-encryption.env.lock" ] || fail "stale lock directory should be removed"
pass "stale lock directory is removed"

echo "=== Recent leftover lock is cleared on the first start ==="
RECENT_LOCK_HOME="$WORKDIR/recent-lock"
setup_bundle "$RECENT_LOCK_HOME" "$AUTHORING_SETENV"
mkdir -p "$RECENT_LOCK_HOME/data/security"
: > "$RECENT_LOCK_HOME/data/security/configuration-encryption.env"
mkdir "$RECENT_LOCK_HOME/data/security/configuration-encryption.env.lock"
out=$(source_setenv "$AUTHORING_SETENV" "$RECENT_LOCK_HOME")
echo "$out" | grep -q 'SOURCE_STATUS:0' || fail "recent leftover lock should be cleared on the first start: $out"
echo "$out" | grep -q 'Removing stale lock directory' || fail "recent leftover lock should become stale during the wait: $out"
[ -s "$RECENT_LOCK_HOME/data/security/configuration-encryption.env" ] || fail "empty encryption file should be replaced after waiting out a leftover lock"
[ ! -d "$RECENT_LOCK_HOME/data/security/configuration-encryption.env.lock" ] || fail "recent leftover lock directory should be removed"
pass "recent leftover lock is cleared on the first start"

echo "=== crafter.sh restore on fresh delivery restores security.tar ==="
RESTORE_HOME="$WORKDIR/delivery-restore"
setup_bundle "$RESTORE_HOME" "$DELIVERY_SETENV"
ARCHIVE="$WORKDIR/delivery-backup.tar.gz"
make_backup_with_security "$ARCHIVE"
restore_out=$(
  PATH="$FAKE_JAVA/bin:$PATH" JAVA_HOME="$FAKE_JAVA" \
  CRAFTER_HOME="$RESTORE_HOME" CRAFTER_BIN_DIR="$RESTORE_HOME/bin" \
  CRAFTER_DATA_DIR="$RESTORE_HOME/data" CRAFTER_BACKUPS_DIR="$RESTORE_HOME/backups" \
  bash "$RESTORE_HOME/bin/crafter.sh" restore "$ARCHIVE" <<<'yes' 2>&1
) || fail "fresh delivery restore failed: $restore_out"
echo "$restore_out" | grep -q 'fresh delivery installation' && fail "restore should not stop on the fresh delivery encryption check"
echo "$restore_out" | grep -q 'Restore complete' || fail "restore should complete: $restore_out"
grep -q 'restored-delivery-key-0123456789abcdef01234567' "$RESTORE_HOME/data/security/configuration-encryption.env" \
  || fail "restore should extract configuration-encryption.env from security.tar"
pass "crafter.sh restore on fresh delivery restores security.tar"

echo "=== Restored delivery data can start ==="
out=$(source_setenv "$DELIVERY_SETENV" "$RESTORE_HOME")
echo "$out" | grep -q 'SOURCE_STATUS:0' || fail "delivery start after restore should succeed"
echo "$out" | grep -q 'KEY:restored-delivery-key-0123456789abcdef01234567' || fail "start after restore should load restored encryption key"
pass "restored delivery data can start"

echo "=== crafter.sh backup on fresh delivery proceeds ==="
BACKUP_HOME="$WORKDIR/delivery-backup"
setup_bundle "$BACKUP_HOME" "$DELIVERY_SETENV"
backup_out=$(
  PATH="$FAKE_JAVA/bin:$PATH" JAVA_HOME="$FAKE_JAVA" \
  CRAFTER_HOME="$BACKUP_HOME" CRAFTER_BIN_DIR="$BACKUP_HOME/bin" \
  CRAFTER_DATA_DIR="$BACKUP_HOME/data" CRAFTER_BACKUPS_DIR="$BACKUP_HOME/backups" \
  bash "$BACKUP_HOME/bin/crafter.sh" backup 2>&1
) || fail "fresh delivery backup failed: $backup_out"
echo "$backup_out" | grep -q 'fresh delivery installation' && fail "backup should not stop on the fresh delivery encryption check"
echo "$backup_out" | grep -q 'Backup completed' || fail "backup should complete: $backup_out"
pass "crafter.sh backup on fresh delivery proceeds"

echo "=== Restore without security.tar warns ==="
WARN_HOME="$WORKDIR/authoring-old-backup"
setup_bundle "$WARN_HOME" "$AUTHORING_SETENV"
OLD_ARCHIVE="$WORKDIR/old-backup.tar.gz"
make_backup_without_security "$OLD_ARCHIVE"
warn_out=$(
  PATH="$FAKE_JAVA/bin:$PATH" JAVA_HOME="$FAKE_JAVA" \
  CRAFTER_HOME="$WARN_HOME" CRAFTER_BIN_DIR="$WARN_HOME/bin" \
  CRAFTER_DATA_DIR="$WARN_HOME/data" CRAFTER_BACKUPS_DIR="$WARN_HOME/backups" \
  bash "$WARN_HOME/bin/crafter.sh" restore "$OLD_ARCHIVE" <<<'yes' 2>&1
) || fail "authoring restore of archive without security.tar failed: $warn_out"
echo "$warn_out" | grep -q 'does not contain security.tar' || fail "restore should warn when security.tar is missing: $warn_out"
[ ! -f "$WARN_HOME/data/security/configuration-encryption.env" ] || fail "restore without security.tar should not leave a newly generated encryption file"
pass "restore without security.tar warns"

echo "=== Delivery Docker entrypoint restore proceeds on a fresh data directory ==="
ENTRY_HOME="$WORKDIR/delivery-entry"
setup_bundle "$ENTRY_HOME" "$DELIVERY_SETENV"
cp "$DELIVERY_ENTRYPOINT" "$ENTRY_HOME/docker-entrypoint.sh"
mkdir -p "$ENTRY_HOME/bin/grapes" "$ENTRY_HOME/logs" "$ENTRY_HOME/temp" "$ENTRY_HOME/data"
entry_out=$(
  PATH="$FAKE_JAVA/bin:$PATH" JAVA_HOME="$FAKE_JAVA" \
  bash "$ENTRY_HOME/docker-entrypoint.sh" restore "$ARCHIVE" <<<'yes' 2>&1 || true
)
echo "$entry_out" | grep -q 'fresh delivery installation' && fail "delivery entrypoint restore should not stop on the fresh delivery encryption check: $entry_out"
echo "$entry_out" | grep -q 'continuing because backup and restore do not require them' \
  || fail "delivery entrypoint restore should defer encryption setup: $entry_out"
pass "delivery Docker entrypoint restore proceeds on a fresh data directory"

echo "=== Authoring Docker entrypoint restore does not generate encryption values first ==="
AUTH_ENTRY="$WORKDIR/authoring-entry"
setup_bundle "$AUTH_ENTRY" "$AUTHORING_SETENV"
cp "$AUTHORING_ENTRYPOINT" "$AUTH_ENTRY/docker-entrypoint.sh"
mkdir -p "$AUTH_ENTRY/bin/grapes" "$AUTH_ENTRY/logs" "$AUTH_ENTRY/temp" "$AUTH_ENTRY/data"
auth_entry_out=$(
  PATH="$FAKE_JAVA/bin:$PATH" JAVA_HOME="$FAKE_JAVA" \
  bash "$AUTH_ENTRY/docker-entrypoint.sh" restore "$ARCHIVE" <<<'yes' 2>&1 || true
)
echo "$auth_entry_out" | grep -q 'must be non-empty' && fail "authoring entrypoint restore should proceed: $auth_entry_out"
echo "$auth_entry_out" | grep -q 'continuing because backup and restore do not require them' \
  || fail "authoring entrypoint restore should defer secret setup: $auth_entry_out"
[ ! -f "$AUTH_ENTRY/data/security/configuration-encryption.env" ] \
  || fail "authoring entrypoint restore should not generate encryption values before restore"
pass "authoring Docker entrypoint restore does not generate encryption values first"

echo "All backup/restore setenv tests passed"
