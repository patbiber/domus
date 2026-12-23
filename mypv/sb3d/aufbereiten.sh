#!/usr/bin/env bash
# swissBUILDINGS3D für den Solarcheck aufbereiten (Umkreis RADIUS_KM, Standard 60 km um Bubikon).
# Lädt nur fehlende Kartenblätter nach (sb3d/zip/), schreibt daten/3d/. Dauer beim ersten Lauf: 1–2 Stunden.
set -euo pipefail
cd "$(dirname "$0")/.."
docker run --rm --user "$(id -u):$(id -g)" -e RADIUS_KM="${RADIUS_KM:-60}" -e NUR="${NUR:-}" -v "$PWD:/mypv" \
  ghcr.io/osgeo/gdal:ubuntu-small-latest python3 /mypv/sb3d/aufbereiten.py
