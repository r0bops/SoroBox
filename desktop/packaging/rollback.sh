#!/bin/sh
set -eu
cd "${XDG_DATA_HOME:-$HOME/.local/share}/sorobox/apps"
[ -x previous/sorobox-desktop ] || { echo 'No previous installation found.' >&2; exit 1; }
(cd previous && sha256sum --strict --quiet -c SHA256SUMS)
old=$(readlink current)
ln -s "$(readlink previous)" ".current-$$"
mv -Tf ".current-$$" current
ln -sfnT "$old" previous
echo 'Restored previous SoroBox application. Workspace data is unchanged.'
