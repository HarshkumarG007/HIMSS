export class ClientApiError extends Error {
  public readonly status: number;
  public readonly details?: Record<string, string[]>;

  constructor(
    message: string,
    status: number,
    details?: Record<string, string[]>
  ) {
    super(message);
    this.status = status;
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
    const details = json?.error?.details as Record<string, string[]> | undefined;
    const firstFieldMsg = details
      ? Object.values(details).flat().find(Boolean)
      : undefined;
    throw new ClientApiError(
      firstFieldMsg || json?.error?.message || `Request failed (${res.status})`,
      res.status,
      details
    );
  }

  return json.data as T;
}
