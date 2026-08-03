/**
 * Domain errors carrying the HTTP status they should surface as.
 *
 * Services throw these; the http layer is the only thing that turns them into
 * responses. Nothing below services should construct one.
 */
export class ApiError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

/** Submission lifecycle. A guess — the real set of states is unknown. */
export const STATUS = { DRAFT: 'draft', SUBMITTED: 'submitted' };
