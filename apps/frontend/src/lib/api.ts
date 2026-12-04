export function resolveApiBaseUrl(
  configured = process.env.NEXT_PUBLIC_API_URL,
  nodeEnv = process.env.NODE_ENV
): string {
  const trimmed = configured?.trim();
  if (trimmed !== undefined) {
    return trimmed.replace(/\/$/, "");
  }
  // In production builds without NEXT_PUBLIC_API_URL, use same-origin relative paths
  // proxied by Next.js rewrites so localhost URLs never leak and auth cookies stay first-party.
  if (nodeEnv === "production") {
    return "";
  }
  return "http://localhost:5000";
}

export const API_BASE_URL = resolveApiBaseUrl();

let memoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  memoryCsrfToken = token;
}

export function getCsrfToken(): string | null {
  if (typeof document !== "undefined") {
    const match = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("fincore_csrf="));
    if (match) {
      return decodeURIComponent(match.slice("fincore_csrf=".length));
    }
  }
  return memoryCsrfToken;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");

  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const csrf = getCsrfToken();
    if (csrf) {
      headers.set("x-csrf-token", csrf);
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const errObj = payload && typeof payload === "object" && "error" in payload ? payload.error : null;
    const code = errObj && typeof errObj.code === "string" ? errObj.code : `HTTP_${response.status}`;
    const message =
      errObj && typeof errObj.message === "string"
        ? errObj.message
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, code, message, errObj?.details);
  }

  return payload as T;
}
