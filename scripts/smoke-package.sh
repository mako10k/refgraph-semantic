#!/usr/bin/env bash
set -euo pipefail

package_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
temporary_root=$(mktemp -d "${TMPDIR:-/tmp}/refgraph-semantic-package-smoke.XXXXXX")
consumer_root="$temporary_root/consumer"
trap 'rm -rf -- "$temporary_root"' EXIT

mkdir "$consumer_root"
package_name=$(npm pack --silent --pack-destination "$temporary_root" --prefix "$package_root")
npm install \
  --prefix "$consumer_root" \
  --no-audit \
  --no-fund \
  "$temporary_root/$package_name"

cd "$consumer_root"
node --input-type=module <<'EOF'
import { SemanticGraph, SemanticError, objectId } from '@mako10k/refgraph-semantic'
if (typeof SemanticGraph !== 'function') throw new Error('SemanticGraph runtime export is missing')
if (typeof SemanticError !== 'function') throw new Error('SemanticError runtime export is missing')
if (typeof objectId !== 'function') throw new Error('objectId runtime export is missing')
EOF

installed_root="$consumer_root/node_modules/@mako10k/refgraph-semantic"
test -f "$installed_root/dist/index.js"
test -f "$installed_root/dist/index.d.ts"
unexpected=$(find "$installed_root" -type f \
  ! -path "$installed_root/LICENSE-MIT" \
  ! -path "$installed_root/README.md" \
  ! -path "$installed_root/package.json" \
  ! -path "$installed_root/dist/*" -print)
if [[ -n "$unexpected" ]]; then
  printf 'unexpected installed package files:\n%s\n' "$unexpected" >&2
  exit 1
fi

printf 'Package smoke passed for %s\n' "$package_name"
