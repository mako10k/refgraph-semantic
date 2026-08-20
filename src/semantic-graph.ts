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
  SemanticLink,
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

  /** Compatibility alias for the v0.1 method name. */
  async putLink(record: RelationRecord): Promise<CID> {
    return this.putRelation(record)
  }

  /** Compatibility alias for the v0.1 method name. */
  async getLink(id: CID): Promise<RelationRecord> {
    return this.getRelation(id)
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
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const walk = async (current: ObjectID): Promise<boolean> => {
      if (current.equals(expected)) return true
      const key = current.toString()
      if (visiting.has(key)) throw new SemanticError('PROFILE_CYCLE', `cycle at ${key}`)
      if (visited.has(key)) return false
      visiting.add(key)
      const content = await this.getProfileContent(current)
      for (const parent of content.extends) if (await walk(parent)) return true
      visiting.delete(key)
      visited.add(key)
      return false
    }
    return walk(profile)
  }

  async validateObject(id: ObjectID): Promise<ProfileValidationResult> {
    const object = await this.getObject(id)
    const content = await this.core.getValue(object.content)
    return this.profiles.validate(object.profile, { kind: 'object', object, content })
  }

  async validateRelation(id: CID): Promise<ProfileValidationResult> {
    const relation = await this.getRelation(id)
    return this.profiles.validate(relation.profile, { kind: 'relation', relation })
  }

  async relationsFrom(source: ObjectID): Promise<readonly RelationOccurrence[]> {
    const object = await this.getObject(source)
    const result = await Promise.all(
      object.links.map(async (relation) => {
        const record = await this.getRelation(relation)
        return { source, relation, target: record.target, record }
      }),
    )
    return result.sort(compareRelationOccurrence)
  }

  async relationsTo(target: ObjectID): Promise<readonly RelationOccurrence[]> {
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
    return deduplicateOccurrences(result).sort(compareRelationOccurrence)
  }

  async linksFrom(source: ObjectID): Promise<readonly SemanticLink[]> {
    return (await this.relationsFrom(source)).map((occurrence) => ({
      ...occurrence,
      id: occurrence.relation,
    }))
  }

  async linksTo(target: ObjectID): Promise<readonly SemanticLink[]> {
    return (await this.relationsTo(target)).map((occurrence) => ({
      ...occurrence,
      id: occurrence.relation,
    }))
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

  async query(query: Query): Promise<readonly RelationOccurrence[] | readonly ObjectID[]> {
    switch (query.type) {
      case 'links-from':
        return this.linksFrom(query.object)
      case 'links-to':
        return this.linksTo(query.object)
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

function compareRelationOccurrence(a: RelationOccurrence, b: RelationOccurrence): number {
  return `${a.source.toString()}:${a.relation.toString()}`.localeCompare(
    `${b.source.toString()}:${b.relation.toString()}`,
  )
}
