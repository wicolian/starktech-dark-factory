/** A refusal the caller sees: an HTTP status, a stable code and a sentence. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function invalid(message: string): ApiError {
  return new ApiError(422, 'validation_failed', message);
}
