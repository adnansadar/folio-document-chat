export class RequestError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const DEFAULT_FAILURE = "Could not complete the request. Try again in a moment.";

export async function readApiResponse<T>(response: Response, failure = DEFAULT_FAILURE): Promise<T> {
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const isJson = contentType === "application/json" || contentType?.endsWith("+json");
  const body: unknown = isJson ? await response.json().catch(() => undefined) : undefined;

  if (response.ok && body !== undefined) return body as T;
  if (!response.ok && body && typeof body === "object" && "error" in body && typeof body.error === "string") {
    const code = "code" in body && typeof body.code === "string" ? body.code : "request_failed";
    throw new RequestError(code, body.error);
  }
  if (response.status === 401) {
    throw new RequestError("sign_in_required", "Your session expired. Refresh the page and sign in again.");
  }
  if (response.status === 413) {
    throw new RequestError("request_too_large", "The server rejected the request because it was too large.");
  }
  throw new RequestError("request_failed", failure);
}

export async function api<T>(url: string, options?: RequestInit, failure = DEFAULT_FAILURE): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    throw new RequestError("network_error", failure);
  }
  return readApiResponse<T>(response, failure);
}
