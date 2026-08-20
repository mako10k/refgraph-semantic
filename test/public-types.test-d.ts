import type { CID } from 'multiformats/cid'
import type { CidFreeIpldValue, ObjectID, RelationRecord } from '../src/index.js'

declare const cid: CID
declare const id: ObjectID

const usableAsCid: CID = id
void usableAsCid
// @ts-expect-error A structural CID is not a semantic ObjectID.
const notAnObjectId: ObjectID = cid
void notAnObjectId

// @ts-expect-error CID-free values cannot create implicit structural edges.
const notCidFree: CidFreeIpldValue = cid
void notCidFree

const relation: RelationRecord = {
  version: 1,
  profile: id,
  target: id,
  attributes: { operation: 'derive' },
}
void relation
