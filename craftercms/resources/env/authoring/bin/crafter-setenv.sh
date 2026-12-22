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
# Crafter Studio uses its own embedded MariaDB, so MARIADB_HOST is always the local host.
# External databases are deprecated and unsupported: CRAFTER_DEPRECATED_EXTERNAL_DB_HOST points to one, and Studio also
# requires 'studio.db.allowExternal: true' in studio-config-override.yaml. Both will be removed in a future release.
if [ -n "$CRAFTER_DEPRECATED_EXTERNAL_DB_HOST" ]; then
  export MARIADB_HOST="$CRAFTER_DEPRECATED_EXTERNAL_DB_HOST"
elif [ -n "$MARIADB_HOST" ] && [ "$MARIADB_HOST" != "127.0.0.1" ] && [ "$MARIADB_HOST" != "localhost" ] && [ "$MARIADB_HOST" != "::1" ]; then
  # Still honored for backward compatibility, will be removed in a future release
  echo "WARN: Setting MARIADB_HOST to an external database host is deprecated. Use CRAFTER_DEPRECATED_EXTERNAL_DB_HOST instead. External databases are deprecated and unsupported." >&2
  export MARIADB_HOST
else
  export MARIADB_HOST="127.0.0.1"
fi
export MARIADB_PORT=${MARIADB_PORT:="@MARIADB_PORT@"}
export TOMCAT_HOST=${TOMCAT_HOST:="localhost"}
export TOMCAT_HTTP_PORT=${TOMCAT_HTTP_PORT:="@TOMCAT_HTTP_PORT@"}
export TOMCAT_HTTPS_PORT=${TOMCAT_HTTPS_PORT:="@TOMCAT_HTTPS_PORT@"}
export TOMCAT_AJP_PORT=${TOMCAT_AJP_PORT:="@TOMCAT_AJP_PORT@"}
export TOMCAT_SHUTDOWN_PORT=${TOMCAT_SHUTDOWN_PORT:="@TOMCAT_SHUTDOWN_PORT@"}
export TOMCAT_DEBUG_PORT=${TOMCAT_DEBUG_PORT:="@TOMCAT_DEBUG_PORT@"}

# -------------------- URLs --------------------
export SEARCH_URL=${SEARCH_URL:="http://$SEARCH_HOST:$SEARCH_PORT"}
export DEPLOYER_URL=${DEPLOYER_URL:="http://$DEPLOYER_HOST:$DEPLOYER_PORT"}
export STUDIO_URL=${STUDIO_URL:="http://$TOMCAT_HOST:$TOMCAT_HTTP_PORT/studio"}
export ENGINE_URL=${ENGINE_URL:="http://$TOMCAT_HOST:$TOMCAT_HTTP_PORT"}

# -------------------- Java opts --------------------
export OPENSEARCH_JAVA_OPTS=${OPENSEARCH_JAVA_OPTS:="-server -Xss1024K -Xms1G -Xmx1G -Dlog4j2.formatMsgNoLookups=true -XX:-UseBASE64Intrinsics"}
export DEPLOYER_JAVA_OPTS=${DEPLOYER_JAVA_OPTS:="-server -Xss1024K -Xmx1G -Dlog4j2.formatMsgNoLookups=true"}
export CATALINA_OPTS=${CATALINA_OPTS:="-server -Xss1024K -Xms1G -Xmx4G -Dlog4j2.formatMsgNoLookups=true"}

# -------------------- OpenSearch variables --------------------
export OPENSEARCH_JAVA_HOME=${OPENSEARCH_JAVA_HOME:=$JAVA_HOME}
export OPENSEARCH_HOME=${OPENSEARCH_HOME:="$CRAFTER_BIN_DIR/opensearch"}
export SEARCH_INDEXES_DIR=${SEARCH_INDEXES_DIR:="$CRAFTER_DATA_DIR/indexes"}
export SEARCH_LOGS_DIR=${SEARCH_LOGS_DIR:="$CRAFTER_LOGS_DIR/search"}
export SEARCH_PID=${SEARCH_PID:="$OPENSEARCH_HOME/bin/opensearch.pid"}
export SEARCH_USERNAME=${SEARCH_USERNAME:=""}
export SEARCH_PASSWORD=${SEARCH_PASSWORD:=""}
export SEARCH_DOCKER_NAME=${SEARCH_DOCKER_NAME:="authoring-search"}

# -------------------- Deployer variables --------------------
export DEPLOYER_HOME=${DEPLOYER_HOME:="$CRAFTER_BIN_DIR/crafter-deployer"}
export DEPLOYER_DATA_DIR=${DEPLOYER_DATA_DIR:="$CRAFTER_DATA_DIR/deployer"}
export DEPLOYER_LOGS_DIR=${DEPLOYER_LOGS_DIR:="$CRAFTER_LOGS_DIR/deployer"}
export DEPLOYER_DEPLOYMENTS_DIR=${DEPLOYER_DEPLOYMENTS_DIR:="$CRAFTER_DATA_DIR/repos/sites"}
export DEPLOYER_SDOUT=${DEPLOYER_SDOUT:="$DEPLOYER_LOGS_DIR/crafter-deployer.out"}
export DEPLOYER_PID=${DEPLOYER_PID:="$DEPLOYER_HOME/crafter-deployer.pid"}

# -------------------- MariaDB variables --------------------
export MARIADB_SCHEMA=${MARIADB_SCHEMA:="crafter"}
export MARIADB_HOME=${MARIADB_HOME:="$CRAFTER_BIN_DIR/dbms"}
export MARIADB_DATA_DIR=${MARIADB_DATA_DIR:="$CRAFTER_DATA_DIR/db"}
export MARIADB_ROOT_USER=${MARIADB_ROOT_USER:="root"}
export MARIADB_ROOT_PASSWD=${MARIADB_ROOT_PASSWD:="root"}
export MARIADB_USER=${MARIADB_USER:="crafter"}
export MARIADB_PASSWD=${MARIADB_PASSWD:="crafter"}
export MARIADB_SOCKET_TIMEOUT=${MARIADB_SOCKET_TIMEOUT:="120000"}
export MARIADB_TCP_TIMEOUT=${MARIADB_TCP_TIMEOUT:="120"}

case "$(uname -s)" in
  Darwin)
    MARIADB_PID_FILE_NAME="$(echo "$HOSTNAME" | awk -F'.' '{print $1}' ).pid"
  ;;
  *)
    MARIADB_PID_FILE_NAME="$HOSTNAME.pid"
  ;;
esac

export MARIADB_PID=${MARIADB_PID:="$MARIADB_HOME/$MARIADB_PID_FILE_NAME"}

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
# before generated tokens and encryption values are present.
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
# Studio, Engine and Deployer management APIs still accept ?token=.
# Deployer /api/1/target/* accepts the header only.
# Environment variables are the preferred way to configure these tokens. When unset, distinct random tokens
# are generated once on first start and stored in CRAFTER_MANAGEMENT_TOKENS_FILE (mode 0600).
export CRAFTER_MANAGEMENT_TOKENS_FILE=${CRAFTER_MANAGEMENT_TOKENS_FILE:="$CRAFTER_DATA_DIR/security/management-tokens.env"}
if [ -z "${STUDIO_MANAGEMENT_TOKEN:-}" ] || [ -z "${STUDIO_SITE_MANAGEMENT_TOKEN:-}" ] || [ -z "${ENGINE_MANAGEMENT_TOKEN:-}" ] || [ -z "${DEPLOYER_MANAGEMENT_TOKEN:-}" ]; then
  if [ ! -s "$CRAFTER_MANAGEMENT_TOKENS_FILE" ] && ! _crafter_defer_secret_setup; then
    _studio_mgmt=$(_crafter_random_hex 32) &&
    _studio_site_mgmt=$(_crafter_random_hex 32) &&
    _engine_mgmt=$(_crafter_random_hex 32) &&
    _deployer_mgmt=$(_crafter_random_hex 32) &&
    _crafter_ensure_env_file "$CRAFTER_MANAGEMENT_TOKENS_FILE" "$(printf 'STUDIO_MANAGEMENT_TOKEN=%s\nSTUDIO_SITE_MANAGEMENT_TOKEN=%s\nENGINE_MANAGEMENT_TOKEN=%s\nDEPLOYER_MANAGEMENT_TOKEN=%s' "$_studio_mgmt" "$_studio_site_mgmt" "$_engine_mgmt" "$_deployer_mgmt")"
    unset _studio_mgmt _studio_site_mgmt _engine_mgmt _deployer_mgmt
  fi
  if [ -r "$CRAFTER_MANAGEMENT_TOKENS_FILE" ]; then
    [ -z "${STUDIO_MANAGEMENT_TOKEN:-}" ] && STUDIO_MANAGEMENT_TOKEN=$(_crafter_read_env_value "$CRAFTER_MANAGEMENT_TOKENS_FILE" STUDIO_MANAGEMENT_TOKEN)
    [ -z "${STUDIO_SITE_MANAGEMENT_TOKEN:-}" ] && STUDIO_SITE_MANAGEMENT_TOKEN=$(_crafter_read_env_value "$CRAFTER_MANAGEMENT_TOKENS_FILE" STUDIO_SITE_MANAGEMENT_TOKEN)
    [ -z "${ENGINE_MANAGEMENT_TOKEN:-}" ] && ENGINE_MANAGEMENT_TOKEN=$(_crafter_read_env_value "$CRAFTER_MANAGEMENT_TOKENS_FILE" ENGINE_MANAGEMENT_TOKEN)
    [ -z "${DEPLOYER_MANAGEMENT_TOKEN:-}" ] && DEPLOYER_MANAGEMENT_TOKEN=$(_crafter_read_env_value "$CRAFTER_MANAGEMENT_TOKENS_FILE" DEPLOYER_MANAGEMENT_TOKEN)
  fi
fi
if ! _crafter_defer_secret_setup; then
  for _token_var in STUDIO_MANAGEMENT_TOKEN STUDIO_SITE_MANAGEMENT_TOKEN ENGINE_MANAGEMENT_TOKEN DEPLOYER_MANAGEMENT_TOKEN; do
    if [ -z "${!_token_var:-}" ]; then
      echo "WARNING: $_token_var is empty; management requests for that component will be rejected." >&2
    fi
  done
fi
unset _token_var
export STUDIO_MANAGEMENT_TOKEN STUDIO_SITE_MANAGEMENT_TOKEN ENGINE_MANAGEMENT_TOKEN DEPLOYER_MANAGEMENT_TOKEN

# -------------------- Encryption variables --------------------
# These variables are used to encrypt and decrypt values inside the configuration files.
# When unset, a random key and salt are generated once on fresh installs and stored in CRAFTER_ENCRYPTION_FILE.
# Installations that read each other's encrypted values (for example authoring and delivery) must use the same key and salt.
export CRAFTER_ENCRYPTION_FILE=${CRAFTER_ENCRYPTION_FILE:="$CRAFTER_DATA_DIR/security/configuration-encryption.env"}
if [ -z "${CRAFTER_ENCRYPTION_KEY:-}" ] || [ -z "${CRAFTER_ENCRYPTION_SALT:-}" ]; then
  if [ ! -s "$CRAFTER_ENCRYPTION_FILE" ]; then
    if _crafter_defer_secret_setup; then
      :
    elif [ -d "$CRAFTER_DATA_DIR/repos" ]; then
      echo "WARNING: Existing installation data detected at $CRAFTER_DATA_DIR/repos without $CRAFTER_ENCRYPTION_FILE." >&2
      echo "WARNING: Writing previous default configuration encryption key and salt to $CRAFTER_ENCRYPTION_FILE to preserve existing encrypted values. Set CRAFTER_ENCRYPTION_KEY and CRAFTER_ENCRYPTION_SALT explicitly (and share them with delivery) when rotating keys." >&2
      _crafter_ensure_env_file "$CRAFTER_ENCRYPTION_FILE" "$(printf 'CRAFTER_ENCRYPTION_KEY=%s\nCRAFTER_ENCRYPTION_SALT=%s' 'zEtRii1jWUuUUB0W' 'DgGN9xhq3GOn6zxg')"
    else
      _enc_key=$(_crafter_random_hex 32) &&
      _enc_salt=$(_crafter_random_hex 16) &&
      _crafter_ensure_env_file "$CRAFTER_ENCRYPTION_FILE" "$(printf 'CRAFTER_ENCRYPTION_KEY=%s\nCRAFTER_ENCRYPTION_SALT=%s' "$_enc_key" "$_enc_salt")"
      unset _enc_key _enc_salt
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

# These variables are used by Studio to encrypt and decrypt values in the database.
export CRAFTER_SYSTEM_ENCRYPTION_KEY=${CRAFTER_SYSTEM_ENCRYPTION_KEY:="zEtRii1jWUuUUB0W"}
export CRAFTER_SYSTEM_ENCRYPTION_SALT=${CRAFTER_SYSTEM_ENCRYPTION_SALT:="DgGN9xhq3GOn6zxg"}

# These variables are used to encrypt and decrypt preview tokens shared by Studio and Engine.
# In clustered authoring deployments, inject shared values via environment variables or a cluster secret.
export CRAFTER_PREVIEW_TOKEN_FILE=${CRAFTER_PREVIEW_TOKEN_FILE:="$CRAFTER_DATA_DIR/security/preview-token.env"}
if [ -z "${CRAFTER_PREVIEW_TOKEN_KEY:-}" ] || [ -z "${CRAFTER_PREVIEW_TOKEN_SALT:-}" ]; then
  if [ ! -s "$CRAFTER_PREVIEW_TOKEN_FILE" ] && ! _crafter_defer_secret_setup; then
    _pt_key=$(_crafter_random_hex 32) &&
    _pt_salt=$(_crafter_random_hex 16) &&
    _crafter_ensure_env_file "$CRAFTER_PREVIEW_TOKEN_FILE" "$(printf 'CRAFTER_PREVIEW_TOKEN_KEY=%s\nCRAFTER_PREVIEW_TOKEN_SALT=%s' "$_pt_key" "$_pt_salt")"
    unset _pt_key _pt_salt
  fi
  if [ -r "$CRAFTER_PREVIEW_TOKEN_FILE" ]; then
    [ -z "${CRAFTER_PREVIEW_TOKEN_KEY:-}" ] && CRAFTER_PREVIEW_TOKEN_KEY=$(_crafter_read_env_value "$CRAFTER_PREVIEW_TOKEN_FILE" CRAFTER_PREVIEW_TOKEN_KEY)
    [ -z "${CRAFTER_PREVIEW_TOKEN_SALT:-}" ] && CRAFTER_PREVIEW_TOKEN_SALT=$(_crafter_read_env_value "$CRAFTER_PREVIEW_TOKEN_FILE" CRAFTER_PREVIEW_TOKEN_SALT)
  fi
fi
if ! _crafter_defer_secret_setup && { [ "${#CRAFTER_PREVIEW_TOKEN_KEY}" -lt 32 ] || [ "${#CRAFTER_PREVIEW_TOKEN_SALT}" -lt 16 ]; }; then
  echo "WARNING: CRAFTER_PREVIEW_TOKEN_KEY must be at least 32 characters and CRAFTER_PREVIEW_TOKEN_SALT at least 16 characters; preview requests will be refused until updated." >&2
fi
export CRAFTER_PREVIEW_TOKEN_KEY CRAFTER_PREVIEW_TOKEN_SALT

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

# -------------------- Studio's access tokens ---------------------
# *************************************************************************************
# ************************* IMPORTANT *************************************************
# The following variables control the access tokens used for Studio's API.
# When unset, unique per-installation passwords are generated on first start.
# *************************************************************************************

# Issuer for the generated access tokens
export STUDIO_TOKEN_ISSUER=${STUDIO_TOKEN_ISSUER:="Crafter Studio"}
# List of accepted issuers for validation of access tokens (separated by commas)
export STUDIO_TOKEN_VALID_ISSUERS=${STUDIO_TOKEN_VALID_ISSUERS:="Crafter Studio"}
# The audience for generation and validation of access tokens (if empty the instance id will be used)
export STUDIO_TOKEN_AUDIENCE=${STUDIO_TOKEN_AUDIENCE:=""}
# Time in minutes for the expiration of the access tokens
export STUDIO_TOKEN_TIMEOUT=${STUDIO_TOKEN_TIMEOUT:=5}
# Password for signing the access tokens (needs to be equal or greater than 512 bits in length)
# Password for encrypting the access tokens
# When unset, distinct random passwords are generated once on first start and stored in CRAFTER_STUDIO_ACCESS_TOKENS_FILE.
# In clustered authoring deployments, inject shared values via environment variables or a cluster secret.
export CRAFTER_STUDIO_ACCESS_TOKENS_FILE=${CRAFTER_STUDIO_ACCESS_TOKENS_FILE:="$CRAFTER_DATA_DIR/security/studio-access-tokens.env"}
if [ -z "${STUDIO_TOKEN_SIGN_PASSWORD:-}" ] || [ -z "${STUDIO_TOKEN_ENCRYPT_PASSWORD:-}" ]; then
  if [ ! -s "$CRAFTER_STUDIO_ACCESS_TOKENS_FILE" ] && ! _crafter_defer_secret_setup; then
    _sign_pw=$(_crafter_random_hex 64) &&
    _enc_pw=$(_crafter_random_hex 32) &&
    _crafter_ensure_env_file "$CRAFTER_STUDIO_ACCESS_TOKENS_FILE" "$(printf 'STUDIO_TOKEN_SIGN_PASSWORD=%s\nSTUDIO_TOKEN_ENCRYPT_PASSWORD=%s' "$_sign_pw" "$_enc_pw")"
    unset _sign_pw _enc_pw
  fi
  if [ -r "$CRAFTER_STUDIO_ACCESS_TOKENS_FILE" ]; then
    [ -z "${STUDIO_TOKEN_SIGN_PASSWORD:-}" ] && STUDIO_TOKEN_SIGN_PASSWORD=$(_crafter_read_env_value "$CRAFTER_STUDIO_ACCESS_TOKENS_FILE" STUDIO_TOKEN_SIGN_PASSWORD)
    [ -z "${STUDIO_TOKEN_ENCRYPT_PASSWORD:-}" ] && STUDIO_TOKEN_ENCRYPT_PASSWORD=$(_crafter_read_env_value "$CRAFTER_STUDIO_ACCESS_TOKENS_FILE" STUDIO_TOKEN_ENCRYPT_PASSWORD)
  fi
fi
if [ "${STUDIO_TOKEN_SIGN_PASSWORD:-}" = "E1oEGMMEaxvUQJTFePPyniOLNxVLHuoPHGaedqMe1tQqXa28u3MvRTBgTZfRqIzM" ] || [ "${STUDIO_TOKEN_ENCRYPT_PASSWORD:-}" = "fEo7tQCXX1RYHE2ODOtjtBzmL0zzonSI" ]; then
  echo "WARNING: STUDIO_TOKEN_SIGN_PASSWORD or STUDIO_TOKEN_ENCRYPT_PASSWORD uses a legacy default value. Replace both with unique per-installation values." >&2
fi
if [ -z "${STUDIO_TOKEN_SIGN_PASSWORD:-}" ] || [ -z "${STUDIO_TOKEN_ENCRYPT_PASSWORD:-}" ]; then
  if _crafter_defer_secret_setup; then
    echo "WARNING: STUDIO_TOKEN_SIGN_PASSWORD and STUDIO_TOKEN_ENCRYPT_PASSWORD are not set; continuing because backup and restore do not require them." >&2
  else
    echo "ERROR: STUDIO_TOKEN_SIGN_PASSWORD and STUDIO_TOKEN_ENCRYPT_PASSWORD must be non-empty. Check permissions on $CRAFTER_STUDIO_ACCESS_TOKENS_FILE or set the environment variables." >&2
    return 1 2>/dev/null || exit 1
  fi
fi
export STUDIO_TOKEN_SIGN_PASSWORD STUDIO_TOKEN_ENCRYPT_PASSWORD
# Name of the cookie to store the refresh token
export STUDIO_REFRESH_TOKEN_NAME=${STUDIO_REFRESH_TOKEN_NAME:="refresh_token"}
# Time in seconds for the expiration of the refresh token cookie
export STUDIO_REFRESH_TOKEN_MAX_AGE=${STUDIO_REFRESH_TOKEN_MAX_AGE:=300}
# Indicates if the refresh token cookie should be secure
export STUDIO_REFRESH_TOKEN_SECURE=${STUDIO_REFRESH_TOKEN_SECURE:="false"}
# The domain used to set the refresh token cookie (if set to empty the domain will be detected from the request)
export STUDIO_REFRESH_TOKEN_DOMAIN=${STUDIO_REFRESH_TOKEN_DOMAIN:=""}
