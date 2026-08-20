import * as dagCbor from '@ipld/dag-cbor'
import { CID } from 'multiformats/cid'
import { SemanticError, type SemanticErrorCode } from './errors.js'
import type {
  CidFreeIpldValue,
  MappingEntry,
  ObjectID,
  ObjectRecord,
  ProfileContent,
  RelationRecord,
  Selector,
} from './types.js'

export function objectId(cid: CID): ObjectID {
  return cid as ObjectID
}

export function objectIdToCid(id: ObjectID): CID {
  return id
}

export function normalizeObjectRecord(input: ObjectRecord): ObjectRecord {
  const profile = requireCid(input.profile, 'MALFORMED_OBJECT', 'profile') as ObjectID
  const content = requireCid(input.content, 'MALFORMED_OBJECT', 'content')
  if (input.version !== 1) fail('MALFORMED_OBJECT', 'version must be 1')
  if (!Array.isArray(input.links)) fail('MALFORMED_OBJECT', 'links must be an array')
  const links = input.links.map((link, index) =>
    requireCid(link, 'MALFORMED_OBJECT', `links[${index}]`),
  )
  links.sort(compareCid)
  const unique = links.filter((link, index) => index === 0 || !link.equals(links[index - 1]!))
  return { version: 1, profile, content, links: unique }
}

export function decodeObjectRecord(value: unknown): ObjectRecord {
  if (!isRecord(value)) fail('MALFORMED_OBJECT', 'record must be a map')
  return normalizeObjectRecord({
    version: value.version as 1,
    profile: value.profile as ObjectID,
    content: value.content as CID,
    links: value.links as readonly CID[],
  })
}

export function normalizeRelationRecord(input: RelationRecord): RelationRecord {
  if (input.version !== 1) fail('MALFORMED_LINK', 'version must be 1')
  const profile = requireCid(input.profile, 'MALFORMED_LINK', 'profile') as ObjectID
  const target = requireCid(input.target, 'MALFORMED_LINK', 'target') as ObjectID
  const mapping = input.mapping?.map(normalizeMappingEntry)
  if (mapping !== undefined) mapping.sort(compareMapping)
  if (input.attributes !== undefined)
    validateCidFreeIpld(input.attributes, 'attributes', 'MALFORMED_LINK')
  return {
    version: 1,
    profile,
    target,
    ...(mapping === undefined ? {} : { mapping }),
    ...(input.attributes === undefined ? {} : { attributes: input.attributes }),
  }
}

export function decodeRelationRecord(value: unknown): RelationRecord {
  if (!isRecord(value)) fail('MALFORMED_LINK', 'record must be a map')
  if (value.mapping !== undefined && !Array.isArray(value.mapping))
    fail('MALFORMED_MAPPING', 'mapping must be an array')
  return normalizeRelationRecord({
    version: value.version as 1,
    profile: value.profile as ObjectID,
    target: value.target as ObjectID,
    ...(value.mapping === undefined ? {} : { mapping: value.mapping as readonly MappingEntry[] }),
    ...(value.attributes === undefined ? {} : { attributes: value.attributes as CidFreeIpldValue }),
  })
}

/** Compatibility alias for the v0.1 function name. */
export const normalizeLinkRecord = normalizeRelationRecord

/** Compatibility alias for the v0.1 function name. */
export const decodeLinkRecord = decodeRelationRecord

export function normalizeProfileContent(input: ProfileContent): ProfileContent {
  if (input.kind !== 'refgraph-semantic/profile') fail('MALFORMED_PROFILE', 'kind is invalid')
  if (input.version !== 1) fail('MALFORMED_PROFILE', 'version must be 1')
  if (typeof input.name !== 'string' || input.name.length === 0)
    fail('MALFORMED_PROFILE', 'name must be a non-empty string')
  if (!Array.isArray(input.extends)) fail('MALFORMED_PROFILE', 'extends must be an array')
  const parents = input.extends.map((id, index) =>
    requireCid(id, 'MALFORMED_PROFILE', `extends[${index}]`),
  )
  parents.sort(compareCid)
  const unique = parents.filter((id, index) => index === 0 || !id.equals(parents[index - 1]!))
  return { kind: input.kind, version: 1, name: input.name, extends: unique as ObjectID[] }
}

export function decodeProfileContent(value: unknown): ProfileContent {
  if (!isRecord(value)) fail('MALFORMED_PROFILE', 'content must be a map')
  return normalizeProfileContent({
    kind: value.kind as ProfileContent['kind'],
    version: value.version as 1,
    name: value.name as string,
    extends: value.extends as readonly ObjectID[],
  })
}

function normalizeMappingEntry(value: MappingEntry, index: number): MappingEntry {
  if (!isRecord(value)) fail('MALFORMED_MAPPING', `mapping[${index}] must be a map`)
  const source = normalizeSelector(value.source, `mapping[${index}].source`)
  const target = normalizeSelector(value.target, `mapping[${index}].target`)
  if (value.mode !== undefined)
    validateCidFreeIpld(value.mode, `mapping[${index}].mode`, 'MALFORMED_MAPPING')
  return { source, target, ...(value.mode === undefined ? {} : { mode: value.mode }) }
}

function normalizeSelector(value: Selector, path: string): Selector {
  if (!isRecord(value) || !Array.isArray(value.path))
    fail('MALFORMED_MAPPING', `${path} must contain a path array`)
  const segments: unknown[] = value.path
  for (const [index, segment] of segments.entries()) {
    if (
      typeof segment !== 'string' &&
      (typeof segment !== 'number' || !Number.isSafeInteger(segment) || segment < 0)
    )
      fail('MALFORMED_MAPPING', `${path}.path[${index}] must be a string or non-negative integer`)
  }
  return { path: segments as (string | number)[] }
}

function validateCidFreeIpld(
  value: unknown,
  path: string,
  malformedCode: SemanticErrorCode,
): asserts value is CidFreeIpldValue {
  if (CID.asCID(value) !== null) fail('CID_NOT_ALLOWED', `${path} must not contain a CID`)
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    value instanceof Uint8Array
  )
    return
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      validateCidFreeIpld(item, `${path}[${index}]`, malformedCode)
    })
    return
  }
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value))
      validateCidFreeIpld(item, `${path}.${key}`, malformedCode)
    return
  }
  fail(malformedCode, `${path} is not an IPLD value`)
}

function requireCid(value: unknown, code: SemanticErrorCode, path: string): CID {
  const cid = CID.asCID(value)
  if (cid === null) fail(code, `${path} must be a CID`)
  return cid
}

function compareCid(a: CID, b: CID): number {
  return a.toString().localeCompare(b.toString())
}

function compareMapping(a: MappingEntry, b: MappingEntry): number {
  return compareBytes(dagCbor.encode(a), dagCbor.encode(b))
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const difference = a[index]! - b[index]!
    if (difference !== 0) return difference
  }
  return a.length - b.length
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(code: SemanticErrorCode, message: string): never {
  throw new SemanticError(code, message)
}
