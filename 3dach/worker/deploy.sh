#!/usr/bin/env bash
# Worker auf den Render-PC bringen und (neu) starten: ./deploy.sh
# Ziel ~/3dach-worker auf dem Render-PC (SSH-Eintrag «renderpc» in ~/.ssh/config des NUC).
set -euo pipefail
cd "$(dirname "$0")"
ssh renderpc 'mkdir -p ~/3dach-worker /media/paede/SamsungSSD/odm/auftraege && chmod 700 ~/3dach-worker'
scp -q worker.py pvsol.py Dockerfile Dockerfile.gltf compose.yml renderpc:3dach-worker/
scp -q ../secrets/worker-token renderpc:3dach-worker/worker-token
ssh renderpc 'cd ~/3dach-worker && chmod 600 worker-token && docker build -q -t 3dach-gltf -f Dockerfile.gltf . && docker compose up -d --build && docker compose ps'
