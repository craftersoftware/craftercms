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

# Load both git HTTPS configs into the OpenSSL that their Dockerfiles use,
# then compare the protocol list and group list the server actually accepts.
# Requires docker on the host. The image's own httpd and OpenSSL do the work.

set -euo pipefail

EXPECTED_PROTOCOLS="TLSv1.3"
EXPECTED_GROUPS="X25519MLKEM768"
IMAGES_DIR="$(cd "$(dirname "$0")" && pwd)"

fail() {
    echo "git https TLS config: $*" >&2
    exit 1
}

canon() {
    local value="$1"
    if [[ -z "${value//[[:space:]]/}" ]]; then
        printf ''
        return
    fi
    # shellcheck disable=SC2086
    printf '%s\n' $value | sort -u | paste -sd' ' -
}

image_from() {
    awk '/^FROM[[:space:]]/ { print $2; exit }' "$1"
}

client_accepts() {
    local out="$1"
    shift
    if timeout 5 openssl s_client -connect 127.0.0.1:443 "$@" </dev/null >"$out" 2>&1; then
        if grep -q 'Cipher is (NONE)' "$out"; then
            return 1
        fi
        if grep -q 'Cipher is ' "$out"; then
            return 0
        fi
    fi
    return 1
}

stop_httpd() {
    if [[ -n "${httpd_pid:-}" ]]; then
        kill "$httpd_pid" 2>/dev/null || true
        wait "$httpd_pid" 2>/dev/null || true
        httpd_pid=
    fi
    if pidof httpd >/dev/null 2>&1; then
        killall httpd 2>/dev/null || true
        sleep 0.2
    fi
}

start_httpd() {
    local i
    stop_httpd
    : >/tmp/httpd.out
    httpd -D FOREGROUND >/tmp/httpd.out 2>&1 &
    httpd_pid=$!
    for i in {1..50}; do
        if grep -q "resuming normal operations" /tmp/httpd.out; then
            return 0
        fi
        if ! kill -0 "$httpd_pid" 2>/dev/null; then
            cat /tmp/httpd.out >&2
            fail "httpd exited during startup"
        fi
        sleep 0.1
    done
    cat /tmp/httpd.out >&2
    fail "httpd did not become ready"
}

assert_parsed_lists() {
    local dump protocols groups line
    dump="$(httpd -C "LoadModule info_module modules/mod_info.so" -t -D DUMP_CONFIG 2>/tmp/dump.err)" \
        || { cat /tmp/dump.err >&2; fail "httpd config dump failed"; }
    protocols="$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*SSLProtocol[[:space:]]\+//p' | sed 's/[[:space:]]*$//')"
    groups="$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*SSLOpenSSLConfCmd[[:space:]]\+Groups[[:space:]]\+//p' | sed 's/[[:space:]]*$//')"
    [[ -n "$protocols" ]] || fail "parsed config has no SSLProtocol"
    [[ -n "$groups" ]] || fail "parsed config has no SSLOpenSSLConfCmd Groups"
    while IFS= read -r line; do
        [[ "$line" == "$EXPECTED_PROTOCOLS" ]] || fail "parsed SSLProtocol is '$line', expected $EXPECTED_PROTOCOLS"
    done <<<"$protocols"
    while IFS= read -r line; do
        [[ "$line" == "$EXPECTED_GROUPS" ]] || fail "parsed Groups is '$line', expected $EXPECTED_GROUPS"
    done <<<"$groups"
}

effective_protocols() {
    local flag name got found="" out=/tmp/hs-proto.txt
    for flag in tls1 tls1_1 tls1_2 tls1_3; do
        case "$flag" in
            tls1) name="TLSv1" ;;
            tls1_1) name="TLSv1.1" ;;
            tls1_2) name="TLSv1.2" ;;
            tls1_3) name="TLSv1.3" ;;
        esac
        if client_accepts "$out" "-$flag"; then
            got="$(sed -n 's/^Protocol: //p' "$out" | head -1)"
            [[ "$got" == "$name" ]] || fail "client -$flag negotiated '$got'"
            found="$found $name"
        fi
    done
    printf '%s' "$found"
}

effective_groups() {
    local g negotiated found="" out=/tmp/hs-group.txt raw all listed=0
    raw="$(openssl list -tls1_3 -tls-groups | tr -d '[:space:]')"
    [[ "$raw" == *:* ]] || fail "OpenSSL did not return a TLS group list"
    all="${raw//:/ }"
    for g in $all; do
        listed=$((listed + 1))
        if client_accepts "$out" -tls1_3 -groups "$g"; then
            negotiated="$(sed -n 's/^Negotiated TLS1.3 group: //p' "$out" | head -1)"
            [[ -n "$negotiated" && "$negotiated" != "<NULL>" ]] || fail "group $g negotiated '$negotiated'"
            found="$found $negotiated"
        fi
    done
    [[ "$listed" -gt 1 ]] || fail "probed $listed TLS groups; the library list was not split"
    printf '%s' "$found"
}

overlay_conf() {
    local src="$1"
    rm -rf /usr/local/apache2/conf
    cp -a /tmp/stock-conf /usr/local/apache2/conf
    cp "$src/httpd.conf" /usr/local/apache2/conf/httpd.conf
    cp "$src/extra/httpd-vhosts.conf" /usr/local/apache2/conf/extra/httpd-vhosts.conf
    cp "$src/extra/httpd-ssl.conf" /usr/local/apache2/conf/extra/httpd-ssl.conf
}

check_image() {
    local name="$1"
    local src="/images/${name}/conf"
    local openssl_ver banner protocols groups
    [[ -f "$src/extra/httpd-ssl.conf" ]] || fail "missing config for $name"
    overlay_conf "$src"
    assert_parsed_lists
    start_httpd
    openssl_ver="$(openssl version | awk '{ print $2 }')"
    banner="$(sed -n 's/.*OpenSSL\/\([0-9][0-9.]*\).*/\1/p' /tmp/httpd.out | head -1)"
    [[ "$banner" == "$openssl_ver" ]] || fail "$name httpd linked OpenSSL/$banner but the openssl command is $openssl_ver"
    awk -v v="$openssl_ver" 'BEGIN { split(v, a, "."); if ((a[1] + 0) < 3 || ((a[1] + 0) == 3 && (a[2] + 0) < 5)) exit 1 }' \
        || fail "$name OpenSSL $openssl_ver does not implement X25519MLKEM768"
    protocols="$(canon "$(effective_protocols)")"
    groups="$(canon "$(effective_groups)")"
    [[ "$protocols" == "$EXPECTED_PROTOCOLS" ]] || fail "$name effective protocol list is '$protocols', expected $EXPECTED_PROTOCOLS"
    [[ "$groups" == "$EXPECTED_GROUPS" ]] || fail "$name effective group list is '$groups', expected $EXPECTED_GROUPS"
    stop_httpd
    echo "$name effective protocols: $protocols"
    echo "$name effective groups: $groups"
}

run_inside() {
    local openssl_groups
    httpd_pid=
    trap stop_httpd EXIT
    apk info -e openssl >/dev/null 2>&1 || fail "openssl is not installed in the image under test"
    openssl_groups="$(openssl list -tls1_3 -tls-groups)"
    case ":${openssl_groups}:" in
        *:X25519MLKEM768:*) ;;
        *) fail "image OpenSSL group list has no X25519MLKEM768: ${openssl_groups}" ;;
    esac
    cp -a /usr/local/apache2/conf /tmp/stock-conf
    addgroup -S -g 1000 crafter
    adduser -S -D -u 1000 -G crafter crafter
    mkdir -p /tmp/ssl /tmp/repos /tmp/apache-home/logs /usr/local/apache2/logs
    openssl req -x509 -newkey rsa:2048 -keyout /tmp/ssl/server.key -out /tmp/ssl/server.crt \
        -days 1 -nodes -subj /CN=localhost >/dev/null 2>&1
    if command -v htpasswd >/dev/null 2>&1; then
        htpasswd -bc /tmp/ssl/.htpasswd git secret >/dev/null
    else
        printf 'git:secret\n' >/tmp/ssl/.htpasswd
    fi
    chown -R crafter:crafter /tmp/apache-home
    export GIT_REPOS_ROOT=/tmp/repos
    export PASSWD_FILE_PATH=/tmp/ssl/.htpasswd
    export SSL_CERT_FILE_PATH=/tmp/ssl/server.crt
    export SSL_PRIV_KEY_FILE_PATH=/tmp/ssl/server.key
    export APACHE_HOME=/tmp/apache-home
    check_image git_https_server
    check_image git_https_server_rootless
    echo "effective protocol list and group list match"
}

run_on_host() {
    local left right docker_bin
    left="$(image_from "$IMAGES_DIR/git_https_server/Dockerfile")"
    right="$(image_from "$IMAGES_DIR/git_https_server_rootless/Dockerfile")"
    [[ -n "$left" && "$left" == "$right" ]] || fail "both Dockerfiles must use the same base image (got '$left' and '$right')"
    if docker info >/dev/null 2>&1; then
        docker_bin=(docker)
    elif sudo docker info >/dev/null 2>&1; then
        docker_bin=(sudo docker)
    else
        fail "docker is required to load the image OpenSSL and httpd"
    fi
    "${docker_bin[@]}" run --rm --entrypoint sh \
        -v "$IMAGES_DIR/git_https_tls_config_test.sh:/test.sh:ro" \
        -v "$IMAGES_DIR/git_https_server/conf:/images/git_https_server/conf:ro" \
        -v "$IMAGES_DIR/git_https_server_rootless/conf:/images/git_https_server_rootless/conf:ro" \
        "$left" \
        -c 'apk add --no-cache bash openssl >/dev/null && bash /test.sh --inside'
}

if [[ "${1:-}" == "--inside" ]]; then
    run_inside
else
    run_on_host
fi
