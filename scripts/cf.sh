#!/usr/bin/env bash
# Ayrı Cloudflare hesabı (wrangler.toml account_id). İstifadə: scripts/cf.sh deploy | d1 ... | secret put ...
# wrangler bu versiyada girişi ~/.wrangler-də saxlayır (XDG nəzərə alınmır); hesab wrangler.toml account_id ilə bərkidilib
export NODE_OPTIONS="${NODE_OPTIONS:---dns-result-order=ipv4first}"
cd "$(dirname "$0")/.." && exec wrangler "$@"
