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
node --input-type=module - "$out/index.html" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const endpoint = process.env.LEADERBOARD_API_URL;
let attribute = 'data-board="device"';
if (endpoint) {
  const url = new URL(endpoint);
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!loopback && url.protocol !== 'https:') || url.username || url.password || url.hash) {
    throw new Error('LEADERBOARD_API_URL must be an HTTPS endpoint or a local test endpoint');
  }
  const escaped = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  attribute = `data-leaderboard-api="${escaped}"`;
}
const html = readFileSync(file, 'utf8');
writeFileSync(file, html.replace('<html lang="en">', `<html lang="en" ${attribute}>`));
NODE
touch "$out/.nojekyll"
