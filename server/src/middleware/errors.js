export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function asyncHandler(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

export function notFoundHandler(_request, _response, next) {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'));
}

export function errorHandler(error, _request, response, _next) {
  const status = Number.isInteger(error.status) ? error.status : 500;
  const code = error.code ?? (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');

  if (status === 500) console.error(error);
  const body = {
    error: {
      code,
      message: status === 500 ? 'An unexpected error occurred' : error.message,
    },
  };
  if (error.details !== undefined && status !== 500) body.error.details = error.details;
  response.status(status).json(body);
}

