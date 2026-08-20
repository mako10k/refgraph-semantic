import type { CID } from 'multiformats/cid'
import type { ObjectID } from '../src/index.js'

declare const cid: CID
declare const id: ObjectID

const usableAsCid: CID = id
void usableAsCid
// @ts-expect-error A structural CID is not a semantic ObjectID.
const notAnObjectId: ObjectID = cid
void notAnObjectId
