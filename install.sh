#!/usr/bin/env bash
set -euo pipefail
DESTINATION_ROOT="${DESTINATION_ROOT:?Set DESTINATION_ROOT to the target skills folder path}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$SCRIPT_DIR/SKILL.md" ]]; then
  echo "SKILL.md must sit beside install.sh." >&2
  exit 1
fi
mkdir -p "$(dirname "$DESTINATION_ROOT")"
cp -R "$SCRIPT_DIR" "$DESTINATION_ROOT"
echo "Installed navigator-compass to $DESTINATION_ROOT"
