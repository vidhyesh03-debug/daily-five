#!/usr/bin/env bash
# Builds DailyFive-PC.zip: unzip it so the files land in E:\DailyFive
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../DailyFive-PC.zip}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pkg="$tmp/DailyFive"
mkdir -p "$pkg/app/supabase"
cp "$here/app/dailyfive.mjs" "$here/app/setup-tools.ps1" "$pkg/app/"
cp -r "$here/app/sql" "$pkg/app/"
cp "$here/app/supabase/config.toml" "$pkg/app/supabase/"
cp -r "$here/app/supabase/functions" "$pkg/app/supabase/"
cp -r "$here/../web" "$pkg/app/web"
rm -f "$pkg/app/web/config.js"   # the PC version writes its own settings
# Windows needs CRLF line endings in .cmd/.ps1/.txt files
for f in DailyFive.cmd README.txt; do sed 's/$/\r/' "$here/$f" > "$pkg/$f"; done
sed -i 's/$/\r/' "$pkg/app/setup-tools.ps1"
rm -f "$out"
(cd "$tmp" && zip -qr "$out" DailyFive)
echo "Built $out"
