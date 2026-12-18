#!/bin/sh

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

# Both Git SSH images append one KexAlgorithms value. sshd -T must print
# that algorithm and no other. Requires OpenSSH >= 9.9 (Alpine 3.21).

set -eu

expected='mlkem768x25519-sha256'
root=$(CDPATH= cd -- "$(dirname "$0")" && pwd)

sshd_bin=$(command -v sshd || true)
if [ -z "$sshd_bin" ] && [ -x /usr/sbin/sshd ]; then
    sshd_bin=/usr/sbin/sshd
fi
if [ -z "$sshd_bin" ]; then
    echo "sshd is required (OpenSSH 9.9 or newer, as in the Alpine 3.21 images)" >&2
    exit 1
fi
if ! command -v ssh-keygen >/dev/null 2>&1; then
    echo "ssh-keygen is required" >&2
    exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# sshd -T refuses to run without a host key file. This key is not a
# HostKeyAlgorithms change; the test config does not set that option.
ssh-keygen -t ed25519 -f "${tmp}/host" -N "" -q

for image in git_ssh_server git_ssh_server_rootless; do
    dockerfile="${root}/${image}/Dockerfile"
    value=$(sed -n "s/.*echo 'KexAlgorithms \\([^']*\\)' >> \\/etc\\/ssh\\/sshd_config.*/\\1/p" "$dockerfile")
    if [ "$value" != "$expected" ]; then
        echo "${image}: Dockerfile must set KexAlgorithms ${expected} exactly once (found: ${value:-none})" >&2
        exit 1
    fi

    cat > "${tmp}/sshd_config" <<EOF
HostKey ${tmp}/host
PidFile ${tmp}/sshd.pid
KexAlgorithms ${value}
EOF

    "$sshd_bin" -T -f "${tmp}/sshd_config" > "${tmp}/effective"
    effective=$(awk '$1 == "kexalgorithms" { print $2 }' "${tmp}/effective")
    if [ "$effective" != "$expected" ]; then
        echo "${image}: sshd -T kexalgorithms is '${effective}', expected only '${expected}'" >&2
        exit 1
    fi
    case "$effective" in
        *,*)
            echo "${image}: sshd -T printed more than one key exchange algorithm: ${effective}" >&2
            exit 1
            ;;
    esac
    echo "${image}: sshd -T kexalgorithms ${effective}"
done
