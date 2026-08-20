# refgraph-semantic

`refgraph-semantic` is the profile-driven semantic layer above
[`refgraph-core`](https://github.com/mako10k/refgraph-core). It stores immutable Object and Relation
envelopes in the same IPLD graph and derives semantic views from structural edges.

The initial API provides canonical Object/Relation records, branded `ObjectID`, immutable Profile
content with transitive `extends`, inherited runtime-only profile validation, validation-aware
`relationsFrom` and `relationsTo`, and `objectsDerivedFrom`. Relation attributes and mapping modes
are CID-free so only explicit schema fields add structural graph edges. Query input is a typed AST;
no string language is implied.

```ts
import { MemoryBlockStore, RefGraph } from '@mako10k/refgraph-core'
import { SemanticGraph } from '@mako10k/refgraph-semantic'

const semantic = new SemanticGraph(new RefGraph({ blocks: new MemoryBlockStore() }))
```

## Development

Node.js 20 or newer is required.

```sh
npm ci
npm run check
```

The upstream core dependency is pinned to the commit inspected for Issue #1. This package does not
copy or modify core.

## Boundaries

This repository owns Object, Relation, RelationOccurrence, Profile specialization, semantic
queries, and a replaceable semantic-index boundary. It does not own authorization, principals,
grants, namespaces, mutable refs, HTTP/MCP APIs, SealGraph stale/impact/frontier logic, repair, or a
string DSL.

See [architecture](docs/architecture.md) and [query model](docs/query-model.md).
