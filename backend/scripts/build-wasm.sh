#!/usr/bin/env bash
# Construit le moteur pour le navigateur, le plus léger possible, et affiche sa taille.
#   build-wasm.sh            module livré, dans frontend/src/infrastructure/wasm/
#   build-wasm.sh --testing  le même avec les fonctions de test, dans frontend/src/infrastructure/wasm-testing/
# Il faut Rust (rustup) et Node. Les outils manquants s'installent dans backend/.tools/.
set -euo pipefail

BINARYEN_VERSION=132.0.0

backend="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tools="$backend/.tools"
infrastructure="$backend/../frontend/src/infrastructure"

case "${1:-}" in
  "") out="$infrastructure/wasm" features=() ;;
  --testing) out="$infrastructure/wasm-testing" features=(--features test-hooks) ;;
  *) echo "Usage : build-wasm.sh [--testing]" >&2; exit 2 ;;
esac

require() {
  command -v "$1" >/dev/null || { echo "Il manque $1 : installe $2, puis relance ce script." >&2; exit 1; }
}
require cargo "Rust (https://rustup.rs)"
require node "Node.js (https://nodejs.org)"
require npm "npm, livré avec Node.js"

cd "$backend"

# L'outil doit avoir exactement la version de la bibliothèque, celle de Cargo.lock.
bindgen="$tools/bin/wasm-bindgen"
bindgen_version="$(cargo pkgid --locked wasm-bindgen | sed 's/.*[@#]//')"
if [ "$("$bindgen" --version 2>/dev/null)" != "wasm-bindgen $bindgen_version" ]; then
  cargo install wasm-bindgen-cli --version "$bindgen_version" --locked --root "$tools"
fi

optimizer="$tools/binaryen-$BINARYEN_VERSION"
if [ ! -x "$optimizer/node_modules/.bin/wasm-opt" ]; then
  npm install --prefix "$optimizer" --no-audit --no-fund --no-package-lock "binaryen@$BINARYEN_VERSION"
fi

# Le module cite les fichiers source dans ses messages d'arrêt : le dossier personnel de qui compile n'y a pas sa place.
# Cette variable remplace RUSTFLAGS : les options déjà demandées y sont reprises, séparées par le caractère 0x1F.
separator=$'\x1f'
flags="${CARGO_ENCODED_RUSTFLAGS:-}"
if [ -z "$flags" ] && [ -n "${RUSTFLAGS:-}" ]; then
  read -r -a words <<<"$RUSTFLAGS"
  flags="$(IFS="$separator"; echo "${words[*]}")"
fi
CARGO_ENCODED_RUSTFLAGS="${flags:+$flags$separator}--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo" \
  cargo build --locked -p cyberlab-engine-wasm --lib --profile wasm --target wasm32-unknown-unknown \
  ${features[@]+"${features[@]}"}

rm -rf "$out"
# `--experimental-reset-state-function` : l'interface repart d'une instance neuve après un arrêt du moteur.
"$bindgen" "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/wasm/cyberlab_engine_wasm.wasm" \
  --target web --out-dir "$out" --out-name engine \
  --experimental-reset-state-function --remove-name-section --remove-producers-section
"$optimizer/node_modules/.bin/wasm-opt" -Oz "$out/engine_bg.wasm" -o "$out/engine_bg.wasm"

node --input-type=module - "$out/engine_bg.wasm" <<'JS'
import { readFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";

const wasm = readFileSync(process.argv[2]);
const kib = (bytes) => `${(bytes.length / 1024).toFixed(1)} Kio`;
console.log(`${process.argv[2]} : ${kib(wasm)}, gzip ${kib(gzipSync(wasm, { level: 9 }))}, brotli ${kib(brotliCompressSync(wasm))}`);
JS
