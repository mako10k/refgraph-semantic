# Contributor guardrails

- Keep `refgraph-core` domain-neutral and unmodified from this repository.
- Persist only immutable Object and Relation envelopes. Profiles, Seals, Transformations, and Selectors
  are content/profile conventions, not additional graph engines.
- `ObjectID` is exactly the CID of one canonical ObjectRecord. Do not add a resolver database.
- A RelationRecord has no mandatory source. Its source is the ObjectRecord that attaches its CID.
- Relation attributes and mapping modes must remain CID-free. Add CID-bearing references only as
  explicit schema fields whose structural-edge behavior is intentional.
- Keep executable Profile validators in the runtime-only registry; registry membership and results
  must never enter ObjectID or Relation identity.
- Store derivation as derived Object -> Relation -> parent Object. Compute the reverse view with
  `incoming()` and semantic validation.
- Keep `revision-of` as a profile extending `derived-from`; never persist HEAD or stale state here.
- Semantic indexes are rebuildable derived state. Canonical data must remain sufficient without one.
- Unknown or malformed semantic records fail closed with stable error codes.
- Do not add Principal, Grant, Namespace, Ref, TTL, HTTP, MCP, SealGraph-specific behavior, or a
  string query parser.
- Material architecture changes require explicit maintainer acceptance; documentation is not an
  implicit ADR acceptance mechanism.
