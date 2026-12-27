#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${ROOT_DIR}/dist/desktop"
OUT_BIN="${OUT_DIR}/agent-blackboard-overlay-darwin"
SRC="${SCRIPT_DIR}/main.swift"

mkdir -p "${OUT_DIR}"

FRAMEWORKS=(-framework AppKit -framework WebKit -framework Carbon -framework CoreGraphics)

if [[ "${1:-}" == "--native-only" ]]; then
  swiftc -swift-version 5 -O "${SRC}" "${FRAMEWORKS[@]}" -o "${OUT_BIN}"
else
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "${TMP_DIR}"' EXIT

  swiftc -swift-version 5 -O -target arm64-apple-macos12.0 "${SRC}" "${FRAMEWORKS[@]}" -o "${TMP_DIR}/overlay-arm64"
  swiftc -swift-version 5 -O -target x86_64-apple-macos12.0 "${SRC}" "${FRAMEWORKS[@]}" -o "${TMP_DIR}/overlay-x86_64"
  lipo -create -output "${OUT_BIN}" "${TMP_DIR}/overlay-arm64" "${TMP_DIR}/overlay-x86_64"
fi

strip -x "${OUT_BIN}" 2>/dev/null || true
chmod 755 "${OUT_BIN}"
ls -lh "${OUT_BIN}"
file "${OUT_BIN}" || true
