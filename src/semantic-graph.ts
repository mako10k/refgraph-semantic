import { MissingBlockError, type RefGraph } from '@mako10k/refgraph-core'
import type { CID } from 'multiformats/cid'
import { SemanticError } from './errors.js'
import { ProfileRegistry } from './profile-registry.js'
import {
  decodeObjectRecord,
  decodeProfileContent,
  decodeRelationRecord,
  normalizeObjectRecord,
  normalizeProfileContent,
  normalizeRelationRecord,
  objectId,
} from './records.js'
import type {
  ObjectID,
  ObjectRecord,
  ProfileValidationResult,
  ProfileContent,
  Query,
  RelationOccurrence,
  RelationRecord,
  SemanticIndex,
  ValidatedRelationOccurrence,
} from './types.js'

export class SemanticGraph {
  constructor(
    readonly core: RefGraph,
    readonly semanticIndex?: SemanticIndex,
    readonly profiles: ProfileRegistry = new ProfileRegistry(),
  ) {}

  async putObject(record: ObjectRecord): Promise<ObjectID> {
    return objectId(await this.core.putValue(normalizeObjectRecord(record)))
  }

  async getObject(id: ObjectID): Promise<ObjectRecord> {
    return decodeObjectRecord(await this.core.getValue(id))
  }

  async putRelation(record: RelationRecord): Promise<CID> {
    return this.core.putValue(normalizeRelationRecord(record))
  }

  async getRelation(id: CID): Promise<RelationRecord> {
    return decodeRelationRecord(await this.core.getValue(id))
  }

  async putProfileContent(content: ProfileContent): Promise<CID> {
    return this.core.putValue(normalizeProfileContent(content))
  }

  async getProfileContent(id: ObjectID): Promise<ProfileContent> {
    try {
      const profile = await this.getObject(id)
      return decodeProfileContent(await this.core.getValue(profile.content))
    } catch (error) {
      if (error instanceof MissingBlockError) {
        throw new SemanticError('UNKNOWN_PROFILE', `profile is unavailable: ${id.toString()}`)
      }
      throw error
    }
  }

  async profileIsA(profile: ObjectID, expected: ObjectID): Promise<boolean> {
    return (await this.profileClosure(profile)).some((candidate) => candidate.equals(expected))
  }

  async profileClosure(profile: ObjectID): Promise<readonly ObjectID[]> {
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const result: ObjectID[] = []
    const walk = async (current: ObjectID): Promise<void> => {
      const key = current.toString()
      if (visiting.has(key)) throw new SemanticError('PROFILE_CYCLE', `cycle at ${key}`)
      if (visited.has(key)) return
      visiting.add(key)
      const content = await this.getProfileContent(current)
      for (const parent of content.extends) await walk(parent)
      visiting.delete(key)
      visited.add(key)
      result.push(current)
    }
    await walk(profile)
    return result
  }

  async validateObject(id: ObjectID): Promise<ProfileValidationResult> {
    const object = await this.getObject(id)
    const content = await this.core.getValue(object.content)
    const closure = await this.validationClosure(object.profile)
    if ('missingProfiles' in closure)
      return { status: 'unknown-profile', profile: object.profile, ...closure }
    return this.profiles.validate(object.profile, closure.profiles, {
      kind: 'object',
      object,
      content,
    })
  }

  async validateRelation(id: CID): Promise<ProfileValidationResult> {
    const relation = await this.getRelation(id)
    const closure = await this.validationClosure(relation.profile)
    if ('missingProfiles' in closure)
      return { status: 'unknown-profile', profile: relation.profile, ...closure }
    return this.profiles.validate(relation.profile, closure.profiles, {
      kind: 'relation',
      relation,
    })
  }

  async relationsFrom(source: ObjectID): Promise<readonly ValidatedRelationOccurrence[]> {
    const object = await this.getObject(source)
    const result = await Promise.all(
      object.links.map(async (relation) => {
        const record = await this.getRelation(relation)
        return { source, relation, target: record.target, record }
      }),
    )
    return Promise.all(
      result.sort(compareRelationOccurrence).map((item) => this.validateOccurrence(item)),
    )
  }

  async relationsTo(target: ObjectID): Promise<readonly ValidatedRelationOccurrence[]> {
    const result: RelationOccurrence[] = []
    for (const relationReferrer of await this.core.incoming(target)) {
      let record: RelationRecord
      try {
        record = await this.getRelation(relationReferrer.cid)
      } catch (error) {
        if (error instanceof SemanticError) continue
        throw error
      }
      if (!record.target.equals(target)) continue
      for (const objectReferrer of await this.core.incoming(relationReferrer.cid)) {
        let object: ObjectRecord
        try {
          object = await this.getObject(objectId(objectReferrer.cid))
        } catch (error) {
          if (error instanceof SemanticError) continue
          throw error
        }
        if (!object.links.some((id) => id.equals(relationReferrer.cid))) continue
        result.push({
          source: objectId(objectReferrer.cid),
          relation: relationReferrer.cid,
          target,
          record,
        })
      }
    }
    const occurrences = deduplicateOccurrences(result).sort(compareRelationOccurrence)
    return Promise.all(occurrences.map((item) => this.validateOccurrence(item)))
  }

  async objectsDerivedFrom(
    parent: ObjectID,
    derivedFromProfile: ObjectID,
  ): Promise<readonly ObjectID[]> {
    const matches: ObjectID[] = []
    for (const occurrence of await this.relationsTo(parent)) {
      if (await this.profileIsA(occurrence.record.profile, derivedFromProfile))
        matches.push(occurrence.source)
    }
    return deduplicateObjects(matches).sort((a, b) => a.toString().localeCompare(b.toString()))
  }

  async query(
    query: Extract<Query, { readonly type: 'relations-from' | 'relations-to' }>,
  ): Promise<readonly ValidatedRelationOccurrence[]>
  async query(
    query: Extract<Query, { readonly type: 'objects-derived-from' }>,
  ): Promise<readonly ObjectID[]>
  async query(query: Query): Promise<readonly ValidatedRelationOccurrence[] | readonly ObjectID[]>
  async query(query: Query): Promise<readonly ValidatedRelationOccurrence[] | readonly ObjectID[]> {
    switch (query.type) {
      case 'relations-from':
        return this.relationsFrom(query.object)
      case 'relations-to':
        return this.relationsTo(query.object)
      case 'objects-derived-from':
        return this.objectsDerivedFrom(query.object, query.derivedFromProfile)
    }
  }

  async rebuildSemanticIndex(): Promise<void> {
    await this.core.rebuildIndex()
    await this.semanticIndex?.rebuild()
  }

  private async validationClosure(
    profile: ObjectID,
  ): Promise<
    { readonly profiles: readonly ObjectID[] } | { readonly missingProfiles: readonly ObjectID[] }
  > {
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const profiles: ObjectID[] = []
    const missing = new Map<string, ObjectID>()
    const walk = async (current: ObjectID): Promise<void> => {
      const key = current.toString()
      if (visiting.has(key)) throw new SemanticError('PROFILE_CYCLE', `cycle at ${key}`)
      if (visited.has(key)) return
      visiting.add(key)
      let content: ProfileContent
      try {
        content = await this.getProfileContent(current)
      } catch (error) {
        if (!(error instanceof SemanticError) || error.code !== 'UNKNOWN_PROFILE') throw error
        missing.set(key, current)
        visiting.delete(key)
        visited.add(key)
        return
      }
      for (const parent of content.extends) await walk(parent)
      visiting.delete(key)
      visited.add(key)
      profiles.push(current)
    }
    await walk(profile)
    return missing.size === 0
      ? { profiles }
      : { missingProfiles: [...missing.values()].sort(compareObjectId) }
  }

  private async validateOccurrence(
    occurrence: RelationOccurrence,
  ): Promise<ValidatedRelationOccurrence> {
    const [source, relation, target] = await Promise.all([
      this.validateObject(occurrence.source),
      this.validateRelation(occurrence.relation),
      this.validateObject(occurrence.target),
    ])
    return { ...occurrence, validation: { source, relation, target } }
  }
}

function deduplicateOccurrences(occurrences: readonly RelationOccurrence[]): RelationOccurrence[] {
  return [
    ...new Map(
      occurrences.map((occurrence) => [
        `${occurrence.source.toString()}:${occurrence.relation.toString()}`,
        occurrence,
      ]),
    ).values(),
  ]
}

function deduplicateObjects(objects: readonly ObjectID[]): ObjectID[] {
  return [...new Map(objects.map((id) => [id.toString(), id])).values()]
}

function compareObjectId(a: ObjectID, b: ObjectID): number {
  return a.toString().localeCompare(b.toString())
}

function compareRelationOccurrence(a: RelationOccurrence, b: RelationOccurrence): number {
  return `${a.source.toString()}:${a.relation.toString()}`.localeCompare(
    `${b.source.toString()}:${b.relation.toString()}`,
  )
}
