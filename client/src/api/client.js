export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest(path, options = {}) {
  const { body, headers, ...requestOptions } = options;
  const response = await fetch(`/api${path}`, {
    ...requestOptions,
    credentials: 'include',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  if (!response.ok) {
    const responseBody = await response.json().catch(() => null);
    throw new ApiError(
      responseBody?.error?.message ?? `Request failed with status ${response.status}`,
      {
        status: response.status,
        code: responseBody?.error?.code,
        details: responseBody?.error?.details,
      },
    );
  }

  if (response.status === 204) return null;
  return response.json();
}

