import { SemanticError } from './errors.js'
import type {
  ObjectID,
  ProfileValidationInput,
  ProfileValidationResult,
  ProfileValidator,
  ValidationDiagnostic,
} from './types.js'

export class ProfileRegistry {
  private readonly validators = new Map<string, ProfileValidator>()

  register(profile: ObjectID, validator: ProfileValidator): void {
    const key = profile.toString()
    if (this.validators.has(key)) {
      throw new SemanticError('PROFILE_ALREADY_REGISTERED', `validator already exists for ${key}`)
    }
    this.validators.set(key, validator)
  }

  has(profile: ObjectID): boolean {
    return this.validators.has(profile.toString())
  }

  validate(profile: ObjectID, input: ProfileValidationInput): ProfileValidationResult {
    const validator = this.validators.get(profile.toString())
    if (validator === undefined) return { status: 'unknown-profile', profile }
    const diagnostics = normalizeDiagnostics(validator(input))
    return diagnostics.length === 0
      ? { status: 'valid', profile }
      : { status: 'invalid', profile, diagnostics }
  }
}

function normalizeDiagnostics(
  diagnostics: readonly ValidationDiagnostic[],
): readonly ValidationDiagnostic[] {
  const normalized = diagnostics.map((diagnostic) => {
    if (
      typeof diagnostic.code !== 'string' ||
      diagnostic.code.length === 0 ||
      typeof diagnostic.path !== 'string' ||
      typeof diagnostic.message !== 'string' ||
      diagnostic.message.length === 0
    ) {
      throw new TypeError('profile validator returned a malformed diagnostic')
    }
    return { code: diagnostic.code, path: diagnostic.path, message: diagnostic.message }
  })
  normalized.sort((a, b) =>
    `${a.path}\u0000${a.code}\u0000${a.message}`.localeCompare(
      `${b.path}\u0000${b.code}\u0000${b.message}`,
    ),
  )
  return normalized.filter(
    (diagnostic, index) =>
      index === 0 ||
      diagnostic.path !== normalized[index - 1]!.path ||
      diagnostic.code !== normalized[index - 1]!.code ||
      diagnostic.message !== normalized[index - 1]!.message,
  )
}
