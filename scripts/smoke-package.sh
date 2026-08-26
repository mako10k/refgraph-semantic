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

cat > query-contract.mts <<'EOF'
import {
  type ObjectID,
  type Query,
  type SemanticGraph,
} from '@mako10k/refgraph-semantic'

declare const graph: SemanticGraph
declare const object: ObjectID
declare const query: Query

async function checkQueryTypes(): Promise<void> {
  const from = await graph.query({ type: 'relations-from', object })
  from[0]?.validation.source

  const to = await graph.query({ type: 'relations-to', object })
  to[0]?.validation.target

  const derived = await graph.query({
    type: 'objects-derived-from',
    object,
    derivedFromProfile: object,
  })
  derived[0]?.equals(object)

  const general = await graph.query(query)
  const first = general[0]
  if (first && 'relation' in first) first.validation.relation
}

void checkQueryTypes
EOF
"$package_root/node_modules/.bin/tsc" \
  --noEmit \
  --strict \
  --target ES2022 \
  --module NodeNext \
  --moduleResolution NodeNext \
  --skipLibCheck \
  query-contract.mts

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
