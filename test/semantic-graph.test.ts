import { MemoryBlockStore, RefGraph } from '@mako10k/refgraph-core'
import { CID } from 'multiformats/cid'
import { identity } from 'multiformats/hashes/identity'
import { describe, expect, test } from 'vitest'
import {
  SemanticError,
  SemanticGraph,
  decodeLinkRecord,
  decodeObjectRecord,
  objectId,
  type ObjectID,
} from '../src/index.js'

function setup(): SemanticGraph {
  return new SemanticGraph(new RefGraph({ blocks: new MemoryBlockStore() }))
}

const metaProfile = objectId(CID.createV1(0x55, identity.digest(new Uint8Array([1]))))

async function profile(
  graph: SemanticGraph,
  name: string,
  parents: readonly ObjectID[] = [],
): Promise<ObjectID> {
  const content = await graph.putProfileContent({
    kind: 'refgraph-semantic/profile',
    version: 1,
    name,
    extends: parents,
  })
  return graph.putObject({ version: 1, profile: metaProfile, content, links: [] })
}

describe('canonical records', () => {
  test('equivalent object input and link order produce one ObjectID', async () => {
    const graph = setup()
    const objectProfile = await profile(graph, 'object')
    const relationProfile = await profile(graph, 'relation')
    const content = await graph.core.putValue({ hello: 'world' })
    const target = await graph.putObject({ version: 1, profile: objectProfile, content, links: [] })
    const a = await graph.putLink({ version: 1, profile: relationProfile, target })
    const b = await graph.putLink({ version: 1, profile: relationProfile, target, attributes: 'b' })
    const first = await graph.putObject({
      version: 1,
      profile: objectProfile,
      content,
      links: [b, a, a],
    })
    const second = await graph.putObject({
      version: 1,
      profile: objectProfile,
      content,
      links: [a, b],
    })
    expect(first.equals(second)).toBe(true)
  })

  test('mapping, merge, and split shapes round-trip canonically', async () => {
    const graph = setup()
    const relationProfile = await profile(graph, 'transformation')
    const objectProfile = await profile(graph, 'object')
    const content = await graph.core.putValue('parent')
    const target = await graph.putObject({ version: 1, profile: objectProfile, content, links: [] })
    const input = {
      version: 1 as const,
      profile: relationProfile,
      target,
      mapping: [
        { source: { path: ['parts', 1] }, target: { path: ['right'] }, mode: 'split' },
        { source: { path: ['parts', 0] }, target: { path: ['left'] }, mode: 'merge' },
      ],
      attributes: { strategy: 'lossless' },
    }
    const id = await graph.putLink(input)
    const decoded = await graph.getLink(id)
    expect(await graph.putLink(decoded)).toEqual(id)
    expect(decoded.mapping).toHaveLength(2)
  })
})

describe('global semantic view', () => {
  test('resolves outgoing parent and incoming derived objects including revision-of', async () => {
    const graph = setup()
    const objectProfile = await profile(graph, 'object')
    const derivedFrom = await profile(graph, 'derived-from')
    const revisionOf = await profile(graph, 'revision-of', [derivedFrom])
    const parentContent = await graph.core.putValue({ value: 1 })
    const parent = await graph.putObject({
      version: 1,
      profile: objectProfile,
      content: parentContent,
      links: [],
    })
    const relation = await graph.putLink({
      version: 1,
      profile: revisionOf,
      target: parent,
      mapping: [{ source: { path: ['value'] }, target: { path: ['value'] } }],
    })
    const childContent = await graph.core.putValue({ value: 2 })
    const child = await graph.putObject({
      version: 1,
      profile: objectProfile,
      content: childContent,
      links: [relation],
    })

    expect((await graph.linksFrom(child))[0]?.record.target.equals(parent)).toBe(true)
    expect((await graph.linksTo(parent))[0]?.source.equals(child)).toBe(true)
    expect(await graph.profileIsA(revisionOf, derivedFrom)).toBe(true)
    expect((await graph.objectsDerivedFrom(parent, derivedFrom)).map(String)).toEqual([
      String(child),
    ])
  })

  test('fails closed for an unknown profile', async () => {
    const graph = setup()
    const missing = objectId(CID.createV1(0x71, identity.digest(new Uint8Array([9]))))
    await expect(graph.getProfileContent(missing)).rejects.toMatchObject({
      code: 'UNKNOWN_PROFILE',
    })
    await expect(
      graph.putProfileContent({
        kind: 'refgraph-semantic/profile',
        version: 1,
        name: '',
        extends: [],
      }),
    ).rejects.toMatchObject({ code: 'MALFORMED_PROFILE' })
  })

  test('fails closed when profile inheritance is cyclic', async () => {
    const graph = new SemanticGraph(new CyclicProfileGraph())
    await expect(graph.profileIsA(cycleA, unrelatedProfile)).rejects.toMatchObject({
      code: 'PROFILE_CYCLE',
    })
  })

  test('rejects malformed mappings with stable diagnostics', async () => {
    const graph = setup()
    const p = await profile(graph, 'relation')
    await expect(
      graph.putLink({
        version: 1,
        profile: p,
        target: p,
        mapping: [{ source: { path: [-1] }, target: { path: [] } }],
      }),
    ).rejects.toEqual(
      expect.objectContaining<Partial<SemanticError>>({ code: 'MALFORMED_MAPPING' }),
    )
  })

  test('rejects malformed object and link envelopes with stable diagnostics', () => {
    expectSemanticError(() => decodeObjectRecord({ version: 2, links: [] }), 'MALFORMED_OBJECT')
    expectSemanticError(
      () => decodeLinkRecord({ version: 1, profile: metaProfile }),
      'MALFORMED_LINK',
    )
  })

  test('canonicalizes mapping modes independently of map key order', async () => {
    const graph = setup()
    const p = await profile(graph, 'relation')
    const first = await graph.putLink({
      version: 1,
      profile: p,
      target: p,
      mapping: [
        { source: { path: ['b'] }, target: { path: [] }, mode: { alpha: 1, beta: 2 } },
        { source: { path: ['a'] }, target: { path: [] }, mode: { beta: 2, alpha: 1 } },
      ],
    })
    const second = await graph.putLink({
      version: 1,
      profile: p,
      target: p,
      mapping: [
        { source: { path: ['a'] }, target: { path: [] }, mode: { alpha: 1, beta: 2 } },
        { source: { path: ['b'] }, target: { path: [] }, mode: { beta: 2, alpha: 1 } },
      ],
    })
    expect(first.equals(second)).toBe(true)
  })
})

const cycleA = syntheticObjectId(21)
const cycleB = syntheticObjectId(22)
const cycleAContent = syntheticCid(23)
const cycleBContent = syntheticCid(24)
const unrelatedProfile = syntheticObjectId(25)

class CyclicProfileGraph extends RefGraph {
  constructor() {
    super({ blocks: new MemoryBlockStore() })
  }

  override async getValue(cid: CID): Promise<unknown> {
    if (cid.equals(cycleA))
      return { version: 1, profile: metaProfile, content: cycleAContent, links: [] }
    if (cid.equals(cycleB))
      return { version: 1, profile: metaProfile, content: cycleBContent, links: [] }
    if (cid.equals(cycleAContent))
      return {
        kind: 'refgraph-semantic/profile',
        version: 1,
        name: 'cycle-a',
        extends: [cycleB],
      }
    if (cid.equals(cycleBContent))
      return {
        kind: 'refgraph-semantic/profile',
        version: 1,
        name: 'cycle-b',
        extends: [cycleA],
      }
    return super.getValue(cid)
  }
}

function syntheticObjectId(value: number): ObjectID {
  return objectId(syntheticCid(value))
}

function syntheticCid(value: number): CID {
  return CID.createV1(0x71, identity.digest(new Uint8Array([value])))
}

function expectSemanticError(action: () => unknown, code: SemanticError['code']): void {
  try {
    action()
    throw new Error(`expected ${code}`)
  } catch (error) {
    expect(error).toBeInstanceOf(SemanticError)
    expect((error as SemanticError).code).toBe(code)
  }
}
