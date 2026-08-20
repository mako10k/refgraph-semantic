# Architecture

## Layer boundary

`refgraph-core` supplies CID-addressed blocks, DAG-CBOR structural links, reverse `incoming()`
lookup, roots, reachability, fsck, and explicit garbage collection. This package interprets a small
subset of those DAG-CBOR blocks as semantic records. Both layers operate on one physical IPLD graph.
The constructor accepts `refgraph-core.RefGraph` directly; tests exercise that integration with the
core in-memory block store rather than introducing another storage implementation.

Authorization, publication names, mutable refs, protocols, and application projections belong to
higher layers. A semantic index may accelerate queries, but it is derived and rebuildable.

## Identity and canonicalization

An `ObjectID` is a TypeScript-branded CID of exactly one canonical ObjectRecord. It has no lookup
table or alternate identity. Object link CIDs are sorted lexically and deduplicated before encoding;
profile parent IDs and mapping entries receive the same deterministic treatment. Equivalent
normalized values therefore encode to the same DAG-CBOR bytes and ObjectID.

The brand prevents a general CID from entering an Object API accidentally. An ObjectID remains
usable wherever the lower-level core requires a CID.

## Records

```text
ObjectRecord {
  version: 1
  profile: Link<Profile Object>
  content: Link<Content>
  links: sorted unique List<Link<RelationRecord>>
}

RelationRecord {
  version: 1
  profile: Link<Relation Profile Object>
  target: Link<Target Object>
  mapping?: sorted List<{ source: Selector, target: Selector, mode?: CID-free IPLD Value }>
  attributes?: CID-free IPLD Value
}
```

The Object attaching a RelationRecord is its source. The semantic edge returned by queries is
`RelationOccurrence = (source ObjectID, relation CID, target ObjectID)`. Adding `source` to the
record would duplicate and potentially contradict that canonical fact.

Relation attributes and mapping modes reject CIDs recursively. Because core treats every DAG-CBOR
CID as a structural edge, CID-bearing references must be introduced only through explicit semantic
schema fields.

## Profiles

A profile is ordinary Object content whose immutable payload has kind
`refgraph-semantic/profile`, a name, and a sorted unique `extends` list. `profileClosure` walks that
list in deterministic ancestor-before-descendant order, deduplicates diamond ancestors, and fails
on cycles. `profileIsA` is derived from that closure.
Profile identity and bootstrapping policy are deployment/fixture concerns; there is no persisted
profile registry in this layer.

Executable validators live in a runtime-only `ProfileRegistry`. Every validator in the closure runs
base-first exactly once. Validation returns `valid`, `invalid` with stable diagnostics attributed to
the validator Profile, or `unknown-profile` with all discoverable missing Profiles. No validator is
run when the closure or registry is incomplete. Adding a validator can change a validation result
but cannot change stored bytes, ObjectID, or Relation CID.

`Seal`, `Transformation`, and `Selector` can be modeled by profiles and content. They are not engine
entities. In particular, `revision-of` is a relation profile extending `derived-from`.

## Derivation direction

Canonical derivation points from a derived Object through its attached `derived-from` RelationRecord to
the parent Object. The reverse Parent -> Derived view is computed from core `incoming()` edges and
then filtered twice: the candidate must decode as a RelationRecord targeting the parent, and each
referrer must decode as an ObjectRecord that actually attaches that link. Relation profile
specialization is checked afterward.

No HEAD, stale bit, separate revision graph, or separate cause graph is persisted.

## Core dependency baseline

The core dependency is pinned to commit `8373b5b3f182ef504862682e8a7f7c2f46d58a84`, which makes
commit-pinned Git installation produce its declared runtime and type exports. The packaging gap was
resolved upstream in `refgraph-core` Issue #2 rather than worked around by copying core here.
