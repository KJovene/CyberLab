#!/usr/bin/env bash
# Écrit les types TypeScript et les constantes partagés avec l'interface dans frontend/src/domain/generated/.
# Avec --check : échoue s'ils ne sont pas à jour, sans rien modifier.
set -euo pipefail

backend="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
types="$backend/../frontend/src/domain/generated"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
(cd "$backend" && cargo run --quiet --locked -p cyberlab-api --features typescript --example generate-types -- "$work")

case "${1:-}" in
  --check)
    if ! diff -r "$types" "$work"; then
      echo "Types pas à jour : lance backend/scripts/generate-types.sh" >&2
      exit 1
    fi
    ;;
  "")
    rm -rf "$types"
    mkdir -p "$types"
    cp "$work"/*.ts "$types"
    ;;
  *)
    echo "Usage : generate-types.sh [--check]" >&2
    exit 2
    ;;
esac
