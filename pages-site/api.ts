import { backend, leaveForBackend } from "./navigation";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  options?: { token?: string; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  const headers = new Headers();
  if (options?.token) headers.set("Authorization", "Bearer " + options.token);
  const method = options?.body === undefined ? "GET" : "POST";
  if (method === "POST") headers.set("Content-Type", "application/json");
  const response = await fetch(backend + "/api/pages/" + path, {
    method,
    headers,
    credentials: "omit",
    signal: options?.signal,
    body: method === "POST" ? JSON.stringify(options?.body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (data?.beta) {
    // The beta cookie can't be shared across sites, so testers have to use the main one.
    leaveForBackend();
    return new Promise<T>(() => {});
  }
  if (!response.ok || data === null)
    throw new ApiError(
      data?.error ?? "BEASTYARD could not load this page. Try again in a moment.",
      response.status,
    );
  return data;
}
