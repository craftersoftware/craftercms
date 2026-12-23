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

# -------------------- Locations variables --------------------
export CRAFTER_LOGS_DIR=${CRAFTER_LOGS_DIR:="$CRAFTER_HOME/logs"}
export CRAFTER_DATA_DIR=${CRAFTER_DATA_DIR:="$CRAFTER_HOME/data"}
export CRAFTER_TEMP_DIR=${CRAFTER_TEMP_DIR:="$CRAFTER_HOME/temp"}
export CRAFTER_BACKUPS_DIR=${CRAFTER_BACKUPS_DIR:="$CRAFTER_HOME/backups"}

# Support old ES env variables
export SEARCH_INDEXES_DIR=${SEARCH_INDEXES_DIR:=$ES_INDEXES_DIR}
export SEARCH_LOGS_DIR=${SEARCH_LOGS_DIR:=$ES_LOGS_DIR}
export SEARCH_PID=${SEARCH_PID:=$ES_PID}
export SEARCH_USERNAME=${SEARCH_USERNAME:=$ES_USERNAME}
export SEARCH_PASSWORD=${SEARCH_PASSWORD:=$ES_PASSWORD}
export SEARCH_HOST=${SEARCH_HOST:=$ES_HOST}
export SEARCH_PORT=${SEARCH_PORT:=$ES_PORT}
export SEARCH_URL=${SEARCH_URL:=$ES_URL}
# These are read by opensearch itself, so we cannot rename to SEARCH_XXX
export OPENSEARCH_JAVA_HOME=${OPENSEARCH_JAVA_HOME:=$ES_JAVA_HOME}
export OPENSEARCH_JAVA_OPTS=${OPENSEARCH_JAVA_OPTS:=$ES_JAVA_OPTS}
export OPENSEARCH_HOME=${OPENSEARCH_HOME:=$ES_HOME}

# -------------------- Hosts and ports --------------------
export MAIL_HOST=${MAIL_HOST:="localhost"}
export MAIL_PORT=${MAIL_PORT:="@SMTP_PORT@"}
export SEARCH_HOST=${SEARCH_HOST:="localhost"}
export SEARCH_PORT=${SEARCH_PORT:="@SEARCH_PORT@"}
export DEPLOYER_HOST=${DEPLOYER_HOST:="localhost"}
export DEPLOYER_PORT=${DEPLOYER_PORT:="@DEPLOYER_PORT@"}
export TOMCAT_HOST=${TOMCAT_HOST:="localhost"}
export TOMCAT_HTTP_PORT=${TOMCAT_HTTP_PORT:="@TOMCAT_HTTP_PORT@"}
export TOMCAT_HTTPS_PORT=${TOMCAT_HTTPS_PORT:="@TOMCAT_HTTPS_PORT@"}
export TOMCAT_AJP_PORT=${TOMCAT_AJP_PORT:="@TOMCAT_AJP_PORT@"}
export TOMCAT_SHUTDOWN_PORT=${TOMCAT_SHUTDOWN_PORT:="@TOMCAT_SHUTDOWN_PORT@"}
export TOMCAT_DEBUG_PORT=${TOMCAT_DEBUG_PORT:="@TOMCAT_DEBUG_PORT@"}

# -------------------- URLs --------------------
export SEARCH_URL=${SEARCH_URL:="http://$SEARCH_HOST:$SEARCH_PORT"}
export DEPLOYER_URL=${DEPLOYER_URL:="http://$DEPLOYER_HOST:$DEPLOYER_PORT"}
export ENGINE_URL=${ENGINE_URL:="http://$TOMCAT_HOST:$TOMCAT_HTTP_PORT"}
export STUDIO_URL=${STUDIO_URL:="http://localhost:8080/studio"}

# -------------------- Java opts --------------------
export OPENSEARCH_JAVA_OPTS=${OPENSEARCH_JAVA_OPTS:="-server -Xss1024K -Xms1G -Xmx1G -Dlog4j2.formatMsgNoLookups=true -XX:-UseBASE64Intrinsics"}
export DEPLOYER_JAVA_OPTS=${DEPLOYER_JAVA_OPTS:="-server -Xss1024K -Xmx1G -Dlog4j2.formatMsgNoLookups=true"}
export CATALINA_OPTS=${CATALINA_OPTS:="-server -Xss1024K -Xms1G -Xmx2G -Dlog4j2.formatMsgNoLookups=true"}

# -------------------- OpenSearch variables --------------------
export OPENSEARCH_JAVA_HOME=${OPENSEARCH_JAVA_HOME:=$JAVA_HOME}
export OPENSEARCH_HOME=${OPENSEARCH_HOME:="$CRAFTER_BIN_DIR/opensearch"}
export SEARCH_INDEXES_DIR=${SEARCH_INDEXES_DIR:="$CRAFTER_DATA_DIR/indexes"}
export SEARCH_LOGS_DIR=${SEARCH_LOGS_DIR:="$CRAFTER_LOGS_DIR/search"}
export SEARCH_PID=${SEARCH_PID:="$OPENSEARCH_HOME/bin/opensearch.pid"}
export SEARCH_USERNAME=${SEARCH_USERNAME:=""}
export SEARCH_PASSWORD=${SEARCH_PASSWORD:=""}
export SEARCH_DOCKER_NAME=${SEARCH_DOCKER_NAME:="delivery-search"}

# -------------------- Deployer variables --------------------
export DEPLOYER_HOME=${DEPLOYER_HOME:="$CRAFTER_BIN_DIR/crafter-deployer"}
export DEPLOYER_DATA_DIR=${DEPLOYER_DATA_DIR:="$CRAFTER_DATA_DIR/deployer"}
export DEPLOYER_LOGS_DIR=${DEPLOYER_LOGS_DIR:="$CRAFTER_LOGS_DIR/deployer"}
export DEPLOYER_DEPLOYMENTS_DIR=${DEPLOYER_DEPLOYMENTS_DIR:="$CRAFTER_DATA_DIR/repos/sites"}
export DEPLOYER_SDOUT=${DEPLOYER_SDOUT:="$DEPLOYER_LOGS_DIR/crafter-deployer.out"}
export DEPLOYER_PID=${DEPLOYER_PID:="$DEPLOYER_HOME/crafter-deployer.pid"}

# -------------------- Tomcat variables --------------------
export CATALINA_HOME=${CATALINA_HOME:="$CRAFTER_BIN_DIR/apache-tomcat"}
export CATALINA_PID=${CATALINA_PID:="$CATALINA_HOME/tomcat.pid"}
export CATALINA_LOGS_DIR=${CATALINA_LOGS_DIR:="$CRAFTER_LOGS_DIR/tomcat"}
export CATALINA_OUT=${CATALINA_OUT:="$CATALINA_LOGS_DIR/catalina.out"}
export CATALINA_TMPDIR=${CATALINA_TMPDIR:="$CRAFTER_TEMP_DIR/tomcat"}

# -------------------- Git variables --------------------
export GIT_CONFIG_NOSYSTEM=${GIT_CONFIG_NOSYSTEM:="true"}

# -------------------- Per-installation generated values --------------------
# A leftover lock directory is stale after 5 seconds. The waiter retries for 8 seconds
# so a start that finds a recent leftover lock waits until it is stale and clears it.
_CRAFTER_LOCK_STALE_SECONDS=5
_CRAFTER_LOCK_WAIT_TRIES=80

# Generates <bytes> random bytes as lowercase hex.
_crafter_random_hex() {
  local bytes="$1"
  local value
  value=$(od -An -tx1 -N"$bytes" /dev/urandom | tr -d ' \n')
  if [ "${#value}" -ne $((bytes * 2)) ]; then
    echo "ERROR: Unable to generate $bytes random bytes from /dev/urandom" >&2
    return 1
  fi
  printf '%s' "$value"
}

# Atomically creates <filePath> with <content> under mode 0600 inside a mode 0700 directory
# without overwriting a non-empty file, so concurrent first starts share one set of values.
# An existing empty file is replaced.
_crafter_ensure_env_file() {
  local filePath="$1"
  local content="$2"
  local dir
  local lockDir
  dir=$(dirname "$filePath")
  lockDir="${filePath}.lock"
  if [ ! -d "$CRAFTER_DATA_DIR" ]; then
    mkdir -p "$CRAFTER_DATA_DIR" || {
      echo "ERROR: Unable to create data directory $CRAFTER_DATA_DIR" >&2
      return 1
    }
  fi
  (
    umask 077
    mkdir -p "$dir" && chmod 700 "$dir"
  ) || {
    echo "ERROR: Unable to create or set permissions on $dir" >&2
    return 1
  }
  if [ -s "$filePath" ]; then
    return 0
  fi
  (
    umask 077
    tmpFile="$filePath.tmp.$.${RANDOM:-0}"
    printf '%s\n' "$content" > "$tmpFile" || exit 1
    chmod 600 "$tmpFile" || { rm -f "$tmpFile"; exit 1; }
    if [ -e "$filePath" ] && [ ! -s "$filePath" ]; then
      tries=0
      _crafter_clear_stale_lock "$lockDir"
      while ! mkdir "$lockDir" 2>/dev/null; do
        if [ -s "$filePath" ]; then
          rm -f "$tmpFile"
          exit 0
        fi
        _crafter_clear_stale_lock "$lockDir"
        tries=$((tries + 1))
        if [ "$tries" -gt "$_CRAFTER_LOCK_WAIT_TRIES" ]; then
          rm -f "$tmpFile"
          exit 1
        fi
        sleep 0.1
      done
      if [ -s "$filePath" ]; then
        rmdir "$lockDir" 2>/dev/null
        rm -f "$tmpFile"
        exit 0
      fi
      if [ -e "$filePath" ] && [ ! -s "$filePath" ]; then
        rm -f "$filePath"
      fi
    fi
    if [ -s "$filePath" ]; then
      rmdir "$lockDir" 2>/dev/null
      rm -f "$tmpFile"
      exit 0
    fi
    if ! ln "$tmpFile" "$filePath" 2>/dev/null; then
      if [ ! -s "$filePath" ]; then
        mv -n "$tmpFile" "$filePath" || { rm -f "$tmpFile"; rmdir "$lockDir" 2>/dev/null; exit 1; }
      fi
    fi
    rm -f "$tmpFile"
    rmdir "$lockDir" 2>/dev/null
    [ -s "$filePath" ] || exit 1
    chmod 600 "$filePath" || exit 1
  ) || {
    echo "ERROR: Unable to write $filePath" >&2
    return 1
  }
}

# Reads <key>=<value> from <filePath>.
_crafter_read_env_value() {
  local filePath="$1"
  local key="$2"
  if [ ! -r "$filePath" ]; then
    echo "ERROR: Unable to read $filePath" >&2
    return 1
  fi
  sed -n "s/^${key}=//p" "$filePath" | head -n 1
}

# Backup and restore set this so a fresh data directory can be archived or restored
# before configuration encryption values are present.
_crafter_defer_secret_setup() {
  [ "${CRAFTER_DEFER_SECRET_SETUP:-}" = "true" ]
}

# A lock directory left behind by a killed process is treated as stale after
# $_CRAFTER_LOCK_STALE_SECONDS seconds.
_crafter_lock_is_stale() {
  local lockDir="$1"
  local now mtime
  [ -d "$lockDir" ] || return 1
  now=$(date +%s)
  mtime=$(stat -c %Y "$lockDir" 2>/dev/null || stat -f %m "$lockDir" 2>/dev/null || echo "$now")
  [ $((now - mtime)) -ge "$_CRAFTER_LOCK_STALE_SECONDS" ]
}

_crafter_clear_stale_lock() {
  local lockDir="$1"
  if _crafter_lock_is_stale "$lockDir"; then
    echo "WARNING: Removing stale lock directory $lockDir" >&2
    rmdir "$lockDir" 2>/dev/null || rm -rf "$lockDir"
  fi
}

# -------------------- Management tokens ----------------
# Send these values in the X-Crafter-Management-Token header.
# Engine and Deployer management APIs still accept ?token=.
# Deployer /api/1/target/* accepts the header only.
# Environment variables are the preferred way to configure these tokens. When unset, distinct random tokens
# are generated once on first start and stored in CRAFTER_MANAGEMENT_TOKENS_FILE (mode 0600).
export CRAFTER_MANAGEMENT_TOKENS_FILE=${CRAFTER_MANAGEMENT_TOKENS_FILE:="$CRAFTER_DATA_DIR/security/management-tokens.env"}
if [ -z "${ENGINE_MANAGEMENT_TOKEN:-}" ] || [ -z "${DEPLOYER_MANAGEMENT_TOKEN:-}" ]; then
  if [ ! -s "$CRAFTER_MANAGEMENT_TOKENS_FILE" ] && ! _crafter_defer_secret_setup; then
    _engine_mgmt=$(_crafter_random_hex 32) &&
    _deployer_mgmt=$(_crafter_random_hex 32) &&
    _crafter_ensure_env_file "$CRAFTER_MANAGEMENT_TOKENS_FILE" "$(printf 'ENGINE_MANAGEMENT_TOKEN=%s\nDEPLOYER_MANAGEMENT_TOKEN=%s' "$_engine_mgmt" "$_deployer_mgmt")"
    unset _engine_mgmt _deployer_mgmt
  fi
  if [ -r "$CRAFTER_MANAGEMENT_TOKENS_FILE" ]; then
    [ -z "${ENGINE_MANAGEMENT_TOKEN:-}" ] && ENGINE_MANAGEMENT_TOKEN=$(_crafter_read_env_value "$CRAFTER_MANAGEMENT_TOKENS_FILE" ENGINE_MANAGEMENT_TOKEN)
    [ -z "${DEPLOYER_MANAGEMENT_TOKEN:-}" ] && DEPLOYER_MANAGEMENT_TOKEN=$(_crafter_read_env_value "$CRAFTER_MANAGEMENT_TOKENS_FILE" DEPLOYER_MANAGEMENT_TOKEN)
  fi
fi
if ! _crafter_defer_secret_setup; then
  for _token_var in ENGINE_MANAGEMENT_TOKEN DEPLOYER_MANAGEMENT_TOKEN; do
    if [ -z "${!_token_var:-}" ]; then
      echo "WARNING: $_token_var is empty; management requests for that component will be rejected." >&2
    fi
  done
fi
unset _token_var
export ENGINE_MANAGEMENT_TOKEN DEPLOYER_MANAGEMENT_TOKEN
# Token sent to Studio when listing sites. Must match STUDIO_SITE_MANAGEMENT_TOKEN on authoring.
export STUDIO_SITE_MANAGEMENT_TOKEN=${STUDIO_SITE_MANAGEMENT_TOKEN:=""}

# -------------------- Encryption variables --------------------
# These variables are used to encrypt and decrypt values inside the configuration files.
# Delivery must use the same CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT as authoring to decrypt shared values.
# Fresh delivery installs leave these unset until they are provided. Existing installs with $CRAFTER_DATA_DIR/repos
# and no configuration-encryption.env keep the previous default values.
export CRAFTER_ENCRYPTION_FILE=${CRAFTER_ENCRYPTION_FILE:="$CRAFTER_DATA_DIR/security/configuration-encryption.env"}
if [ -z "${CRAFTER_ENCRYPTION_KEY:-}" ] || [ -z "${CRAFTER_ENCRYPTION_SALT:-}" ]; then
  if [ ! -s "$CRAFTER_ENCRYPTION_FILE" ]; then
    if [ -d "$CRAFTER_DATA_DIR/repos" ]; then
      echo "WARNING: Existing installation data detected at $CRAFTER_DATA_DIR/repos without $CRAFTER_ENCRYPTION_FILE." >&2
      echo "WARNING: Writing previous default configuration encryption key and salt to $CRAFTER_ENCRYPTION_FILE to preserve existing encrypted values. Set CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT explicitly to match authoring when rotating keys." >&2
      _crafter_ensure_env_file "$CRAFTER_ENCRYPTION_FILE" "$(printf 'CRAFTER_ENCRYPTION_KEY=%s\nCRAFTER_ENCRYPTION_SALT=%s' 'zEtRii1jWUuUUB0W' 'DgGN9xhq3GOn6zxg')"
    elif _crafter_defer_secret_setup; then
      :
    else
      echo "ERROR: CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT are not set on this fresh delivery installation." >&2
      echo "ERROR: Delivery must use the same configuration encryption key and salt as authoring." >&2
      echo "ERROR: Set CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT as environment variables, or copy authoring's values into $CRAFTER_ENCRYPTION_FILE with mode 0600." >&2
      echo "ERROR: Authoring stores generated values in \$CRAFTER_DATA_DIR/security/configuration-encryption.env." >&2
      return 1 2>/dev/null || exit 1
    fi
  fi
  if [ -r "$CRAFTER_ENCRYPTION_FILE" ]; then
    [ -z "${CRAFTER_ENCRYPTION_KEY:-}" ] && CRAFTER_ENCRYPTION_KEY=$(_crafter_read_env_value "$CRAFTER_ENCRYPTION_FILE" CRAFTER_ENCRYPTION_KEY)
    [ -z "${CRAFTER_ENCRYPTION_SALT:-}" ] && CRAFTER_ENCRYPTION_SALT=$(_crafter_read_env_value "$CRAFTER_ENCRYPTION_FILE" CRAFTER_ENCRYPTION_SALT)
  fi
fi
if [ -z "${CRAFTER_ENCRYPTION_KEY:-}" ] || [ -z "${CRAFTER_ENCRYPTION_SALT:-}" ]; then
  if _crafter_defer_secret_setup; then
    echo "WARNING: CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT are not set; continuing because backup and restore do not require them." >&2
  else
    echo "ERROR: CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT must be non-empty. Check permissions on $CRAFTER_ENCRYPTION_FILE or set the environment variables." >&2
    return 1 2>/dev/null || exit 1
  fi
fi
export CRAFTER_ENCRYPTION_KEY CRAFTER_ENCRYPTION_SALT

# Delivery does not issue preview tokens; pass through preview token values if provided.
export CRAFTER_PREVIEW_TOKEN_KEY=${CRAFTER_PREVIEW_TOKEN_KEY:=""}
export CRAFTER_PREVIEW_TOKEN_SALT=${CRAFTER_PREVIEW_TOKEN_SALT:=""}

# -------------------- Configuration variables --------------------
export CRAFTER_ENVIRONMENT=${CRAFTER_ENVIRONMENT:=default}

# -------------------- Serverless variables --------------------
export AWS_S3_ENDPOINT=${AWS_S3_ENDPOINT:=""}
export AWS_S3_PATH_STYLE_ACCESS=${AWS_S3_PATH_STYLE_ACCESS:="false"}

export SERVERLESS_NAMESPACE=${SERVERLESS_NAMESPACE:=cloud-sites}

export PREVIEW_BUCKET_NAME_PATTERN=${PREVIEW_BUCKET_NAME_PATTERN:="${SERVERLESS_NAMESPACE}-blobs-\${siteName}"}
export PREVIEW_BUCKET_PREFIX_PATTERN=${PREVIEW_BUCKET_PREFIX_PATTERN:=""}

export STAGING_BUCKET_NAME_PATTERN=${STAGING_BUCKET_NAME_PATTERN:="${SERVERLESS_NAMESPACE}-site-\${siteName}-staging"}
export STAGING_BUCKET_PREFIX_PATTERN=${STAGING_BUCKET_PREFIX_PATTERN:=""}

export LIVE_BUCKET_NAME_PATTERN=${LIVE_BUCKET_NAME_PATTERN:="${SERVERLESS_NAMESPACE}-site-\${siteName}"}
export LIVE_BUCKET_PREFIX_PATTERN=${LIVE_BUCKET_PREFIX_PATTERN:=""}

# -------------------- SSH variables --------------------
# The path of the folder used for the SSH configuration
export CRAFTER_SSH_CONFIG=${CRAFTER_SSH_CONFIG:="$CRAFTER_DATA_DIR/ssh"}
