export class ClientApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    details?: Record<string, unknown>,
    code?: string
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}

export async function apiFetch<T>(
  url: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      ...options?.headers,
    },
  });

  if (
    res.status === 401 &&
    typeof window !== "undefined" &&
    !window.location.pathname.startsWith("/login")
  ) {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    const nextPath = `${window.location.pathname}${window.location.search}`;
    const loginUrl = new URL(
      `/login?next=${encodeURIComponent(nextPath)}`,
      window.location.origin
    );
    window.location.assign(loginUrl.toString());
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = typeof json?.error?.code === "string" ? json.error.code : undefined;
    const details = json?.error?.details as Record<string, unknown> | undefined;
    const firstFieldMsg = details
      ? Object.values(details)
          .filter((v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string"))
          .flat()
          .find(Boolean)
      : undefined;
    throw new ClientApiError(
      code && code !== "VALIDATION_ERROR" && code !== "BAD_REQUEST"
        ? json?.error?.message || firstFieldMsg || `Request failed (${res.status})`
        : firstFieldMsg || json?.error?.message || `Request failed (${res.status})`,
      res.status,
      details,
      code
    );
  }

  return json.data as T;
}
