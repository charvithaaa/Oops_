import { HttpError } from './errors.js';

export function validateBody(schema) {
  return (request, _response, next) => {
    const result = schema.safeParse(request.body);
    if (!result.success) {
      return next(
        new HttpError(400, 'VALIDATION_ERROR', 'Request body is invalid', result.error.issues),
      );
    }
    request.body = result.data;
    next();
  };
}

function validateRequestPart(schema, part, target) {
  return (request, _response, next) => {
    const result = schema.safeParse(request[part]);
    if (!result.success) {
      return next(
        new HttpError(400, 'VALIDATION_ERROR', `${part} is invalid`, result.error.issues),
      );
    }
    request[target] = result.data;
    next();
  };
}

export function validateParams(schema) {
  return validateRequestPart(schema, 'params', 'validatedParams');
}

export function validateQuery(schema) {
  return validateRequestPart(schema, 'query', 'validatedQuery');
}
