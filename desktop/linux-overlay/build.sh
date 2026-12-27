#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${ROOT_DIR}/dist/desktop"
SRC="${SCRIPT_DIR}/main.c"

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64|amd64)
    BIN_NAME="agent-blackboard-overlay-linux-x64"
    ;;
  aarch64|arm64)
    BIN_NAME="agent-blackboard-overlay-linux-arm64"
    ;;
  *)
    BIN_NAME="agent-blackboard-overlay-linux-${ARCH}"
    ;;
esac

OUT_BIN="${OUT_DIR}/${BIN_NAME}"
mkdir -p "${OUT_DIR}"

if pkg-config --exists webkit2gtk-4.1; then
  WEBKIT_PKG="webkit2gtk-4.1"
elif pkg-config --exists webkit2gtk-4.0; then
  WEBKIT_PKG="webkit2gtk-4.0"
else
  echo "Error: Neither webkit2gtk-4.1 nor webkit2gtk-4.0 found via pkg-config." >&2
  echo "Install dependencies on Ubuntu/Debian: sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libx11-dev pkg-config" >&2
  exit 1
fi

CFLAGS_ARR=($(pkg-config --cflags gtk+-3.0 "${WEBKIT_PKG}" x11))
LIBS_ARR=($(pkg-config --libs gtk+-3.0 "${WEBKIT_PKG}" x11))

${CC:-cc} -O2 -Wall -Wextra "${SRC}" "${CFLAGS_ARR[@]}" "${LIBS_ARR[@]}" -lm -o "${OUT_BIN}"
strip "${OUT_BIN}" 2>/dev/null || true
chmod 755 "${OUT_BIN}"
ls -lh "${OUT_BIN}"
