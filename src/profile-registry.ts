import { SemanticError } from './errors.js'
import type {
  ObjectID,
  ProfileValidationInput,
  ProfileValidationResult,
  ProfileValidationDiagnostic,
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

  validate(
    profile: ObjectID,
    closure: readonly ObjectID[],
    input: ProfileValidationInput,
  ): ProfileValidationResult {
    const missingProfiles = closure.filter(
      (candidate) => !this.validators.has(candidate.toString()),
    )
    if (missingProfiles.length > 0) return { status: 'unknown-profile', profile, missingProfiles }
    const diagnostics = closure.flatMap((validatorProfile) =>
      normalizeDiagnostics(this.validators.get(validatorProfile.toString())!(input)).map(
        (diagnostic): ProfileValidationDiagnostic => ({ ...diagnostic, validatorProfile }),
      ),
    )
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
