#!/usr/bin/env bash
set -euo pipefail
out=${1:-_site}
vendor="$out/vendor/three"
mkdir -p "$vendor/build"
cp -R public/. "$out/"
cp node_modules/three/build/three.module.min.js "$vendor/build/three.module.js"
cp node_modules/three/LICENSE "$vendor/LICENSE"
for addon in objects/Sky geometries/RoundedBoxGeometry utils/BufferGeometryUtils; do
  mkdir -p "$vendor/examples/jsm/$(dirname "$addon")"
  cp "node_modules/three/examples/jsm/$addon.js" "$vendor/examples/jsm/$addon.js"
done
sed 's/<html lang="en">/<html lang="en" data-board="device">/' public/index.html > "$out/index.html"
touch "$out/.nojekyll"
