#!/bin/sh
set -eu
root=$(dirname -- "$(readlink -f -- "$0")")
data="${XDG_DATA_HOME:-$HOME/.local/share}"
apps="$data/sorobox/apps"
bin="$HOME/.local/bin"
entry="$data/applications/sorobox.desktop"
mkdir -p "$apps" "$bin" "$data/applications"
link="$bin/sorobox-desktop"
if [ -e "$link" ] && [ "$(readlink "$link" || true)" != "$apps/current/sorobox-desktop" ]; then
  echo "Refusing to replace an unrelated launcher at $link" >&2
  exit 1
fi
stage=$(mktemp -d "$apps/.install.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cp -a "$root/." "$stage/"
(cd "$stage" && sha256sum --strict --quiet -c SHA256SUMS)
id=$(sha256sum "$stage/SHA256SUMS" | cut -d' ' -f1)
dest="build-$id"
if [ -e "$apps/$dest" ]; then
  (cd "$apps/$dest" && sha256sum --strict --quiet -c "$stage/SHA256SUMS")
else
  mv -T "$stage" "$apps/$dest"
fi
cd "$apps"
old=$(readlink current || true)
if [ -n "$old" ] && [ "$old" != "$dest" ]; then ln -sfnT "$old" previous; fi
ln -s "$dest" ".current-$$"
mv -Tf ".current-$$" current
ln -sfnT "$apps/current/sorobox-desktop" "$link"
{
  grep -vE '^(Exec|Icon)=' current/sorobox.desktop
  escaped=$(printf '%s' "$link" | sed 's/[%]/%%/g; s/["`$\\]/\\\\&/g')
  printf 'Exec="%s"\nIcon=%s\n' "$escaped" "$apps/current/sorobox.png"
} > "$entry"
echo "Installed SoroBox at $link"
