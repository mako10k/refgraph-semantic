import type { CID } from 'multiformats/cid'

declare const objectIdBrand: unique symbol
export type ObjectID = CID & { readonly [objectIdBrand]: true }

export type Scalar = null | boolean | number | string | Uint8Array | CID
export type IpldValue = Scalar | readonly IpldValue[] | { readonly [key: string]: IpldValue }

export interface Selector {
  readonly path: readonly (string | number)[]
}

export interface MappingEntry {
  readonly source: Selector
  readonly target: Selector
  readonly mode?: IpldValue
}

export interface ObjectRecord {
  readonly version: 1
  readonly profile: ObjectID
  readonly content: CID
  readonly links: readonly CID[]
}

export interface LinkRecord {
  readonly version: 1
  readonly profile: ObjectID
  readonly target: ObjectID
  readonly mapping?: readonly MappingEntry[]
  readonly attributes?: IpldValue
}

export interface ProfileContent {
  readonly kind: 'refgraph-semantic/profile'
  readonly version: 1
  readonly name: string
  readonly extends: readonly ObjectID[]
}

export interface SemanticLink {
  readonly source: ObjectID
  readonly id: CID
  readonly record: LinkRecord
}

export type Query =
  | { readonly type: 'links-from'; readonly object: ObjectID }
  | { readonly type: 'links-to'; readonly object: ObjectID }
  | {
      readonly type: 'objects-derived-from'
      readonly object: ObjectID
      readonly derivedFromProfile: ObjectID
    }

export interface SemanticIndex {
  rebuild(): Promise<void>
}
