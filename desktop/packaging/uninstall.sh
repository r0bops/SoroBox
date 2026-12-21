#!/bin/sh
set -eu
data="${XDG_DATA_HOME:-$HOME/.local/share}"
apps="$data/sorobox/apps"
link="$HOME/.local/bin/sorobox-desktop"
if [ "$(readlink "$link" || true)" = "$apps/current/sorobox-desktop" ]; then
  rm -f -- "$link" "$data/applications/sorobox.desktop"
fi
for dir in "$apps"/build-*; do
  [ -f "$dir/SHA256SUMS" ] && [ -f "$dir/release.json" ] || continue
  [ "$(basename -- "$dir")" = "build-$(sha256sum "$dir/SHA256SUMS" | cut -d' ' -f1)" ] || continue
  rm -rf -- "$dir"
done
for alias in current previous; do
  if [ -L "$apps/$alias" ]; then rm -- "$apps/$alias"; fi
done
echo 'Removed SoroBox applications. Your workspace and backups were kept.'
