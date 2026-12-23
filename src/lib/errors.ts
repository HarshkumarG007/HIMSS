export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;
  public readonly headers?: Record<string, string>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
    headers?: Record<string, string>
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export function badRequest(
  message: string,
  details?: Record<string, string[]>
): AppError {
  return new AppError(400, "BAD_REQUEST", message, details);
}

export function unauthorized(message = "Authentication required"): AppError {
  return new AppError(401, "UNAUTHORIZED", message);
}

export function forbidden(
  message = "You do not have permission to perform this action"
): AppError {
  return new AppError(403, "FORBIDDEN", message);
}

export function notFound(message = "Resource not found"): AppError {
  return new AppError(404, "NOT_FOUND", message);
}

export function conflict(
  message: string,
  code = "CONFLICT",
  details?: Record<string, unknown>
): AppError {
  return new AppError(409, code, message, details);
}

export function unprocessable(
  message: string,
  code = "UNPROCESSABLE_ENTITY",
  details?: Record<string, string[]>
): AppError {
  return new AppError(422, code, message, details);
}

export function payloadTooLarge(
  message = "Request body exceeds maximum allowed size"
): AppError {
  return new AppError(413, "PAYLOAD_TOO_LARGE", message);
}

export function tooManyRequests(
  message = "Too many attempts. Please try again later.",
  retryAfterSeconds = 60
): AppError {
  return new AppError(
    429,
    "RATE_LIMITED",
    message,
    undefined,
    { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) }
  );
}

export function serviceUnavailable(
  message = "Service temporarily unavailable",
  code = "SERVICE_UNAVAILABLE"
): AppError {
  return new AppError(503, code, message);
}
