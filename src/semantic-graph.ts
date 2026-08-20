import { MissingBlockError, type RefGraph } from '@mako10k/refgraph-core'
import type { CID } from 'multiformats/cid'
import { SemanticError } from './errors.js'
import {
  decodeLinkRecord,
  decodeObjectRecord,
  decodeProfileContent,
  normalizeLinkRecord,
  normalizeObjectRecord,
  normalizeProfileContent,
  objectId,
} from './records.js'
import type {
  LinkRecord,
  ObjectID,
  ObjectRecord,
  ProfileContent,
  Query,
  SemanticIndex,
  SemanticLink,
} from './types.js'

export class SemanticGraph {
  constructor(
    readonly core: RefGraph,
    readonly semanticIndex?: SemanticIndex,
  ) {}

  async putObject(record: ObjectRecord): Promise<ObjectID> {
    return objectId(await this.core.putValue(normalizeObjectRecord(record)))
  }

  async getObject(id: ObjectID): Promise<ObjectRecord> {
    return decodeObjectRecord(await this.core.getValue(id))
  }

  async putLink(record: LinkRecord): Promise<CID> {
    return this.core.putValue(normalizeLinkRecord(record))
  }

  async getLink(id: CID): Promise<LinkRecord> {
    return decodeLinkRecord(await this.core.getValue(id))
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

  async linksFrom(source: ObjectID): Promise<readonly SemanticLink[]> {
    const object = await this.getObject(source)
    const result = await Promise.all(
      object.links.map(async (id) => ({ source, id, record: await this.getLink(id) })),
    )
    return result.sort(compareSemanticLink)
  }

  async linksTo(target: ObjectID): Promise<readonly SemanticLink[]> {
    const result: SemanticLink[] = []
    for (const linkReferrer of await this.core.incoming(target)) {
      let record: LinkRecord
      try {
        record = await this.getLink(linkReferrer.cid)
      } catch (error) {
        if (error instanceof SemanticError) continue
        throw error
      }
      if (!record.target.equals(target)) continue
      for (const objectReferrer of await this.core.incoming(linkReferrer.cid)) {
        let object: ObjectRecord
        try {
          object = await this.getObject(objectId(objectReferrer.cid))
        } catch (error) {
          if (error instanceof SemanticError) continue
          throw error
        }
        if (!object.links.some((id) => id.equals(linkReferrer.cid))) continue
        result.push({
          source: objectId(objectReferrer.cid),
          id: linkReferrer.cid,
          record,
        })
      }
    }
    return deduplicateLinks(result).sort(compareSemanticLink)
  }

  async objectsDerivedFrom(
    parent: ObjectID,
    derivedFromProfile: ObjectID,
  ): Promise<readonly ObjectID[]> {
    const matches: ObjectID[] = []
    for (const link of await this.linksTo(parent)) {
      if (await this.profileIsA(link.record.profile, derivedFromProfile)) matches.push(link.source)
    }
    return deduplicateObjects(matches).sort((a, b) => a.toString().localeCompare(b.toString()))
  }

  async query(query: Query): Promise<readonly SemanticLink[] | readonly ObjectID[]> {
    switch (query.type) {
      case 'links-from':
        return this.linksFrom(query.object)
      case 'links-to':
        return this.linksTo(query.object)
      case 'objects-derived-from':
        return this.objectsDerivedFrom(query.object, query.derivedFromProfile)
    }
  }

  async rebuildSemanticIndex(): Promise<void> {
    await this.core.rebuildIndex()
    await this.semanticIndex?.rebuild()
  }
}

function deduplicateLinks(links: readonly SemanticLink[]): SemanticLink[] {
  return [
    ...new Map(
      links.map((link) => [`${link.source.toString()}:${link.id.toString()}`, link]),
    ).values(),
  ]
}

function deduplicateObjects(objects: readonly ObjectID[]): ObjectID[] {
  return [...new Map(objects.map((id) => [id.toString(), id])).values()]
}

function compareSemanticLink(a: SemanticLink, b: SemanticLink): number {
  return `${a.source.toString()}:${a.id.toString()}`.localeCompare(
    `${b.source.toString()}:${b.id.toString()}`,
  )
}
