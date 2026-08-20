export type SemanticErrorCode =
  | 'INVALID_OBJECT_ID'
  | 'CID_NOT_ALLOWED'
  | 'UNKNOWN_PROFILE'
  | 'PROFILE_ALREADY_REGISTERED'
  | 'MALFORMED_OBJECT'
  | 'MALFORMED_RELATION'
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
