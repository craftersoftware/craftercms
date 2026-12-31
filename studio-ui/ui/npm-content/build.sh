#!/usr/bin/env bash

#
# Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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
#

libsDirectory=../../static-assets/libs

# ace build
rm -rf "$libsDirectory/ace"
rsync -ar --delete ../../node_modules/ace-builds/src-min-noconflict/ "$libsDirectory/ace/"
cp src/ace/mode-yaml/* "$libsDirectory/ace"
echo "Ace build complete"

# js-yaml build
rm -rf "$libsDirectory/js-yaml"
mkdir "$libsDirectory/js-yaml"
rsync -ar --delete ../../node_modules/js-yaml/dist/browser/js-yaml.umd.min.js "$libsDirectory/js-yaml/js-yaml.min.js"
echo "Copied js-yaml assets"

# tinymce build
rm -rf "$libsDirectory/tinymce"
cp -r ../../node_modules/tinymce "$libsDirectory/tinymce"
rsync -ar --delete ./src/tinymce/langs "$libsDirectory/tinymce"

echo "Copied TinyMCE"

# Monaco
echo "Building Monaco editor..."
yarn build:monaco
echo "Monaco editor build complete"

echo "Building jQuery..."
# jQuery - Custom build for XB
npmContentBuildDirectory=./build
guestBuildDirectory=../guest/src/
# clean/create npm build directories
rm -rf $npmContentBuildDirectory
mkdir $npmContentBuildDirectory
mkdir "$npmContentBuildDirectory/jquery"
# clean/create guest build directory
rm -rf "$guestBuildDirectory/jquery"
mkdir "$guestBuildDirectory/jquery"
git clone --quiet -c advice.detachedHead=false --branch 3.7.1 https://github.com/jquery/jquery jquery-src
rm -rf jquery-src/.git
npm --prefix ./jquery-src install -s ./jquery-src
yarn build:jquery
# Copy build files to npm build directory
rsync -ar --delete ./src/jquery/index.d.ts "$npmContentBuildDirectory/jquery/index.d.ts"
rsync -ar --delete ./jquery-src/dist/jquery.js "$npmContentBuildDirectory/jquery/index.js"
# Copy build files to guest
rsync -ar --delete ./src/jquery/index.d.ts "$guestBuildDirectory/jquery/index.d.ts"
rsync -ar --delete ./jquery-src/dist/jquery.js "$guestBuildDirectory/jquery/index.js"
rm -rf jquery-src

echo "jQuery build complete"
