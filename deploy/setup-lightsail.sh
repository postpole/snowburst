#!/usr/bin/env bash
# One-time setup on a fresh Ubuntu 22.04/24.04 Lightsail instance.
# Usage: DOMAIN=game.example.com bash deploy/setup-lightsail.sh   (run from the project folder)
set -euo pipefail
: "${DOMAIN:?set DOMAIN=your.domain}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Caddy
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy

# App
cd "$APP_DIR"
npm ci --omit=dev || npm install --omit=dev
mkdir -p data
sed "s#/home/ubuntu/snowburst#$APP_DIR#; s#User=ubuntu#User=$USER#" deploy/snowburst.service | sudo tee /etc/systemd/system/snowburst.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now snowburst

sed "s/game.example.com/$DOMAIN/" Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl reload caddy
echo "Done. Visit https://$DOMAIN (make sure ports 80 and 443 are open in the Lightsail firewall)."
