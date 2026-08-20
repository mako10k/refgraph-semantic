import { MemoryBlockStore, RefGraph } from '@mako10k/refgraph-core'
import { CID } from 'multiformats/cid'
import { identity } from 'multiformats/hashes/identity'
import { describe, expect, test } from 'vitest'
import {
  SemanticError,
  SemanticGraph,
  decodeRelationRecord,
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
  test('equivalent object input and relation order produce one ObjectID', async () => {
    const graph = setup()
    const objectProfile = await profile(graph, 'object')
    const relationProfile = await profile(graph, 'relation')
    const content = await graph.core.putValue({ hello: 'world' })
    const target = await graph.putObject({ version: 1, profile: objectProfile, content, links: [] })
    const a = await graph.putRelation({ version: 1, profile: relationProfile, target })
    const b = await graph.putRelation({
      version: 1,
      profile: relationProfile,
      target,
      attributes: 'b',
    })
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
    const id = await graph.putRelation(input)
    const decoded = await graph.getRelation(id)
    expect(await graph.putRelation(decoded)).toEqual(id)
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
    const relation = await graph.putRelation({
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

    expect((await graph.relationsFrom(child))[0]).toMatchObject({
      source: child,
      relation,
      target: parent,
    })
    expect((await graph.relationsTo(parent))[0]).toMatchObject({
      source: child,
      relation,
      target: parent,
    })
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
      graph.putRelation({
        version: 1,
        profile: p,
        target: p,
        mapping: [{ source: { path: [-1] }, target: { path: [] } }],
      }),
    ).rejects.toEqual(
      expect.objectContaining<Partial<SemanticError>>({ code: 'MALFORMED_MAPPING' }),
    )
  })

  test('rejects CIDs recursively inside relation attributes and mapping modes', async () => {
    const graph = setup()
    const p = await profile(graph, 'relation')
    await expect(
      graph.putRelation({
        version: 1,
        profile: p,
        target: p,
        attributes: { nested: [p as never] },
      }),
    ).rejects.toMatchObject({ code: 'CID_NOT_ALLOWED' })
    await expect(
      graph.putRelation({
        version: 1,
        profile: p,
        target: p,
        mapping: [{ source: { path: [] }, target: { path: [] }, mode: p as never }],
      }),
    ).rejects.toMatchObject({ code: 'CID_NOT_ALLOWED' })
  })

  test('rejects malformed object and relation envelopes with stable diagnostics', () => {
    expectSemanticError(() => decodeObjectRecord({ version: 2, links: [] }), 'MALFORMED_OBJECT')
    expectSemanticError(
      () => decodeRelationRecord({ version: 1, profile: metaProfile }),
      'MALFORMED_RELATION',
    )
  })

  test('canonicalizes mapping modes independently of map key order', async () => {
    const graph = setup()
    const p = await profile(graph, 'relation')
    const first = await graph.putRelation({
      version: 1,
      profile: p,
      target: p,
      mapping: [
        { source: { path: ['b'] }, target: { path: [] }, mode: { alpha: 1, beta: 2 } },
        { source: { path: ['a'] }, target: { path: [] }, mode: { beta: 2, alpha: 1 } },
      ],
    })
    const second = await graph.putRelation({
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

  test('keeps runtime profile validation outside object identity', async () => {
    const graph = setup()
    const objectProfile = await profile(graph, 'validated-object')
    const content = await graph.core.putValue({ title: 42 })
    const object = await graph.putObject({
      version: 1,
      profile: objectProfile,
      content,
      links: [],
    })

    expect(await graph.validateObject(object)).toEqual({
      status: 'unknown-profile',
      profile: objectProfile,
      missingProfiles: [objectProfile],
    })
    graph.profiles.register(objectProfile, (input) => {
      if (input.kind !== 'object')
        return [{ code: 'WRONG_KIND', path: '', message: 'expected object input' }]
      return [
        { code: 'TITLE_TYPE', path: '/title', message: 'title must be a string' },
        { code: 'TITLE_TYPE', path: '/title', message: 'title must be a string' },
      ]
    })
    expect(await graph.validateObject(object)).toEqual({
      status: 'invalid',
      profile: objectProfile,
      diagnostics: [
        {
          code: 'TITLE_TYPE',
          path: '/title',
          message: 'title must be a string',
          validatorProfile: objectProfile,
        },
      ],
    })
    expect(
      (
        await graph.putObject({
          version: 1,
          profile: objectProfile,
          content,
          links: [],
        })
      ).equals(object),
    ).toBe(true)
  })

  test('validates relation records through an exact runtime profile', async () => {
    const graph = setup()
    const relationProfile = await profile(graph, 'validated-relation')
    const relation = await graph.putRelation({
      version: 1,
      profile: relationProfile,
      target: relationProfile,
      attributes: { operation: 'derive' },
    })
    expect(await graph.validateRelation(relation)).toMatchObject({
      status: 'unknown-profile',
      profile: relationProfile,
      missingProfiles: [relationProfile],
    })
    graph.profiles.register(relationProfile, (input) =>
      input.kind === 'relation'
        ? []
        : [{ code: 'WRONG_KIND', path: '', message: 'expected relation input' }],
    )
    expect(await graph.validateRelation(relation)).toEqual({
      status: 'valid',
      profile: relationProfile,
    })
  })

  test('composes inherited validators base-first exactly once across a diamond', async () => {
    const graph = setup()
    const base = await profile(graph, 'base')
    const left = await profile(graph, 'left', [base])
    const right = await profile(graph, 'right', [base])
    const derived = await profile(graph, 'derived', [right, left])
    const calls: string[] = []
    for (const [candidate, name] of [
      [base, 'base'],
      [left, 'left'],
      [right, 'right'],
      [derived, 'derived'],
    ] as const)
      graph.profiles.register(candidate, () => {
        calls.push(name)
        return []
      })
    const content = await graph.core.putValue({ value: 1 })
    const object = await graph.putObject({ version: 1, profile: derived, content, links: [] })

    expect(await graph.validateObject(object)).toEqual({ status: 'valid', profile: derived })
    expect(calls[0]).toBe('base')
    expect(calls.at(-1)).toBe('derived')
    expect(calls.slice(1, -1).sort()).toEqual(['left', 'right'])
    expect(calls).toHaveLength(4)
    expect((await graph.profileClosure(derived)).map(String)).toHaveLength(4)
  })

  test('identifies an unavailable ancestor and does not run partial validation', async () => {
    const graph = setup()
    const missing = syntheticObjectId(31)
    const derived = await profile(graph, 'derived-with-missing-base', [missing])
    let called = false
    graph.profiles.register(derived, () => {
      called = true
      return []
    })
    const content = await graph.core.putValue({ value: 1 })
    const object = await graph.putObject({ version: 1, profile: derived, content, links: [] })

    expect(await graph.validateObject(object)).toEqual({
      status: 'unknown-profile',
      profile: derived,
      missingProfiles: [missing],
    })
    expect(called).toBe(false)
  })

  test('preserves invalid and unknown facts in a validated relation projection', async () => {
    const graph = setup()
    const sourceProfile = await profile(graph, 'source')
    const targetProfile = await profile(graph, 'target')
    const relationProfile = await profile(graph, 'relation')
    graph.profiles.register(sourceProfile, () => [
      { code: 'SOURCE_INVALID', path: '', message: 'source is invalid' },
    ])
    graph.profiles.register(targetProfile, () => [])
    const targetContent = await graph.core.putValue({ role: 'target' })
    const target = await graph.putObject({
      version: 1,
      profile: targetProfile,
      content: targetContent,
      links: [],
    })
    const relation = await graph.putRelation({
      version: 1,
      profile: relationProfile,
      target,
    })
    const sourceContent = await graph.core.putValue({ role: 'source' })
    const source = await graph.putObject({
      version: 1,
      profile: sourceProfile,
      content: sourceContent,
      links: [relation],
    })

    const [occurrence] = await graph.relationsFrom(source)
    expect(occurrence?.source.equals(source)).toBe(true)
    expect(occurrence?.target.equals(target)).toBe(true)
    expect(occurrence?.validation.source.status).toBe('invalid')
    expect(occurrence?.validation.relation).toEqual({
      status: 'unknown-profile',
      profile: relationProfile,
      missingProfiles: [relationProfile],
    })
    expect(occurrence?.validation.target).toEqual({ status: 'valid', profile: targetProfile })
  })

  test('models merge and split as relation occurrences without selecting a result', async () => {
    const graph = setup()
    const objectProfile = await profile(graph, 'object')
    const derivedFrom = await profile(graph, 'derived-from')
    const makeObject = async (label: string, relations: readonly CID[] = []): Promise<ObjectID> => {
      const content = await graph.core.putValue({ label })
      return graph.putObject({
        version: 1,
        profile: objectProfile,
        content,
        links: relations,
      })
    }

    const left = await makeObject('left')
    const right = await makeObject('right')
    const fromLeft = await graph.putRelation({
      version: 1,
      profile: derivedFrom,
      target: left,
      mapping: [{ source: { path: ['combined', 0] }, target: { path: [] }, mode: 'merge' }],
    })
    const fromRight = await graph.putRelation({
      version: 1,
      profile: derivedFrom,
      target: right,
      mapping: [{ source: { path: ['combined', 1] }, target: { path: [] }, mode: 'merge' }],
    })
    const merged = await makeObject('merged', [fromRight, fromLeft])
    expect((await graph.objectsDerivedFrom(left, derivedFrom)).map(String)).toEqual([
      String(merged),
    ])
    expect((await graph.objectsDerivedFrom(right, derivedFrom)).map(String)).toEqual([
      String(merged),
    ])

    const original = await makeObject('original')
    const splitRelation = await graph.putRelation({
      version: 1,
      profile: derivedFrom,
      target: original,
      attributes: { operation: 'split' },
    })
    const first = await makeObject('first', [splitRelation])
    const second = await makeObject('second', [splitRelation])
    expect((await graph.objectsDerivedFrom(original, derivedFrom)).map(String)).toEqual(
      [first, second].map(String).sort(),
    )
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
