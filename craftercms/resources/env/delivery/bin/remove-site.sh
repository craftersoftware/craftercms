#!/bin/bash

# Script to remove a site from a delivery environment.

if [ "$(whoami)" == "root" ]; then
	echo -e "\033[38;5;196m"
	echo -e "CrafterCMS cowardly refuses to run as root."
	echo -e "Running as root is dangerous and is not supported."
	echo -e "\033[0m"
	exit 1
fi

export DELIVERY_HOME=$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )

. "$DELIVERY_HOME/crafter-setenv.sh" || exit 1

# Execute Groovy script
"$DELIVERY_HOME/groovy/bin/groovy" -cp "$DELIVERY_HOME" -Dgrape.root="$DELIVERY_HOME" "$DELIVERY_HOME/remove-site.groovy" "$@"
