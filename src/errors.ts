export type SemanticErrorCode =
  | 'INVALID_OBJECT_ID'
  | 'UNKNOWN_PROFILE'
  | 'MALFORMED_OBJECT'
  | 'MALFORMED_LINK'
  | 'MALFORMED_MAPPING'
  | 'MALFORMED_PROFILE'
  | 'PROFILE_CYCLE'

export class SemanticError extends Error {
  constructor(
    readonly code: SemanticErrorCode,
    message: string,
  ) {
    super(`${code}: ${message}`)
    this.name = 'SemanticError'
  }
}
