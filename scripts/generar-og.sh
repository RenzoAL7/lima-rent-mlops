#!/usr/bin/env bash
# Genera las imágenes para compartir del sitio (site/og.png y site/og-en.png) desde scripts/og.html.
# Usa el Chromium sin ventana de Playwright; NAVEGADOR=/ruta/al/binario para usar otro. Con
# Brave 159 en macOS la captura se quedó colgada sin escribir la imagen.
# Uso: scripts/generar-og.sh
set -euo pipefail
cd "$(dirname "$0")/.."

CACHE="$HOME/Library/Caches/ms-playwright"
NAVEGADOR="${NAVEGADOR:-$(ls -d "$CACHE"/chromium_headless_shell-*/*/chrome-headless-shell 2> /dev/null | tail -1 || true)}"
if [ ! -x "$NAVEGADOR" ]; then
  echo "Falta el navegador. Instálalo con: npx playwright install chromium-headless-shell" >&2
  exit 1
fi
PERFIL="$(mktemp -d)"  # perfil aparte: no toca la sesión abierta del navegador
trap 'rm -rf "$PERFIL"' EXIT

captura() {
  # virtual-time-budget: espera a que carguen las fuentes antes de la captura.
  "$NAVEGADOR" --headless --user-data-dir="$PERFIL" --no-first-run --hide-scrollbars \
    --force-device-scale-factor=1 --window-size=1200,630 --virtual-time-budget=10000 \
    --screenshot="$PWD/$2" "file://$PWD/scripts/og.html#$1" 2> /dev/null
  echo "$2"
}
captura es site/og.png
captura en site/og-en.png
