import type { CID } from 'multiformats/cid'

declare const objectIdBrand: unique symbol
export type ObjectID = CID & { readonly [objectIdBrand]: true }

export type Scalar = null | boolean | number | string | Uint8Array | CID
export type IpldValue = Scalar | readonly IpldValue[] | { readonly [key: string]: IpldValue }
export type CidFreeScalar = Exclude<Scalar, CID>
export type CidFreeIpldValue =
  CidFreeScalar | readonly CidFreeIpldValue[] | { readonly [key: string]: CidFreeIpldValue }

export interface Selector {
  readonly path: readonly (string | number)[]
}

export interface MappingEntry {
  readonly source: Selector
  readonly target: Selector
  readonly mode?: CidFreeIpldValue
}

export interface ObjectRecord {
  readonly version: 1
  readonly profile: ObjectID
  readonly content: CID
  readonly links: readonly CID[]
}

export interface RelationRecord {
  readonly version: 1
  readonly profile: ObjectID
  readonly target: ObjectID
  readonly mapping?: readonly MappingEntry[]
  readonly attributes?: CidFreeIpldValue
}

export interface ProfileContent {
  readonly kind: 'refgraph-semantic/profile'
  readonly version: 1
  readonly name: string
  readonly extends: readonly ObjectID[]
}

export interface RelationOccurrence {
  readonly source: ObjectID
  readonly relation: CID
  readonly target: ObjectID
  readonly record: RelationRecord
}

export interface ValidatedRelationOccurrence extends RelationOccurrence {
  readonly validation: {
    readonly source: ProfileValidationResult
    readonly relation: ProfileValidationResult
    readonly target: ProfileValidationResult
  }
}

export type ProfileValidationInput =
  | { readonly kind: 'object'; readonly object: ObjectRecord; readonly content: unknown }
  | { readonly kind: 'relation'; readonly relation: RelationRecord }

export interface ValidationDiagnostic {
  readonly code: string
  readonly path: string
  readonly message: string
}

export interface ProfileValidationDiagnostic extends ValidationDiagnostic {
  readonly validatorProfile: ObjectID
}

export type ProfileValidator = (input: ProfileValidationInput) => readonly ValidationDiagnostic[]

export type ProfileValidationResult =
  | { readonly status: 'valid'; readonly profile: ObjectID }
  | {
      readonly status: 'unknown-profile'
      readonly profile: ObjectID
      readonly missingProfiles: readonly ObjectID[]
    }
  | {
      readonly status: 'invalid'
      readonly profile: ObjectID
      readonly diagnostics: readonly ProfileValidationDiagnostic[]
    }

export type Query =
  | { readonly type: 'relations-from'; readonly object: ObjectID }
  | { readonly type: 'relations-to'; readonly object: ObjectID }
  | {
      readonly type: 'objects-derived-from'
      readonly object: ObjectID
      readonly derivedFromProfile: ObjectID
    }

export interface SemanticIndex {
  rebuild(): Promise<void>
}
