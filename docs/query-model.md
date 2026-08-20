# Query model

Queries are typed data before they are syntax. Version 1 exposes this minimal discriminated union:

```ts
type Query =
  | { type: 'relations-from'; object: ObjectID }
  | { type: 'relations-to'; object: ObjectID }
  | { type: 'links-from'; object: ObjectID }
  | { type: 'links-to'; object: ObjectID }
  | {
      type: 'objects-derived-from'
      object: ObjectID
      derivedFromProfile: ObjectID
    }
```

`relations-from` reads the canonical outgoing RelationOccurrences attached to one Object.
`relations-to` starts with
`refgraph-core.incoming()` and semantically filters candidate Link and Object records.
`objects-derived-from` further selects relation profiles that are the supplied `derived-from`
profile or transitively extend it.

`links-from` and `links-to` are compatibility query names for the v0.1 API. New consumers should use
the relation names; both return occurrences rather than choosing one result Object.

Results are deterministically ordered and deduplicated. Invalid records fail when directly
addressed. Structural incoming candidates that are valid IPLD but not semantic Link/Object records
are ignored because the global graph may contain unrelated content.

This AST is a public API and an extension point. A future parser may translate a separately designed
language into it, but this repository intentionally defines no string DSL in v1.
