import type {
  AuthTokenResponse,
  MagicLinkRequestResponse,
  UserResponse,
} from "../types/geopulse";

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";

let accessToken: string | null = null;
let inflightRefresh: Promise<AuthTokenResponse | null> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

async function parseErrorDetail(res: Response): Promise<string> {
  const fallback = `Permintaan gagal (${res.status})`;
  try {
    const text = await res.text();
    if (!text) return fallback;
    const parsed = JSON.parse(text) as {
      detail?: string | Array<{ msg?: string }>;
    };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) {
      return parsed.detail.trim();
    }
    if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
      const msgs = parsed.detail
        .map((item) => item?.msg)
        .filter((msg): msg is string => Boolean(msg && msg.trim()));
      if (msgs.length > 0) return msgs.join(" ");
    }
    return text.slice(0, 200);
  } catch {
    return fallback;
  }
}

async function requestAuthJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_BASE}${url}`, {
    ...init,
    headers,
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res));
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export async function refreshSession(): Promise<AuthTokenResponse | null> {
  if (inflightRefresh) {
    return inflightRefresh;
  }
  inflightRefresh = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (res.status === 401) {
        accessToken = null;
        return null;
      }
      if (!res.ok) {
        throw new Error(await parseErrorDetail(res));
      }
      const data = (await res.json()) as AuthTokenResponse;
      accessToken = data.access_token;
      return data;
    } catch {
      accessToken = null;
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();
  return inflightRefresh;
}

export async function authorizedFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const makeRequest = async (token: string | null): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    return fetch(`${API_BASE}${url}`, {
      ...init,
      headers,
      credentials: "include",
    });
  };

  if (!accessToken) {
    await refreshSession();
  }

  let res = await makeRequest(accessToken);
  if (res.status === 401) {
    const refreshed = await refreshSession();
    if (refreshed?.access_token) {
      res = await makeRequest(refreshed.access_token);
    }
  }

  if (!res.ok) {
    throw new Error(await parseErrorDetail(res));
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export async function registerEmail(
  email: string,
  password: string,
  fullName: string
): Promise<AuthTokenResponse> {
  const data = await requestAuthJson<AuthTokenResponse>("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify({
      email: email.trim(),
      password,
      full_name: fullName.trim(),
    }),
  });
  accessToken = data.access_token;
  return data;
}

export async function loginEmail(
  email: string,
  password: string
): Promise<AuthTokenResponse> {
  const data = await requestAuthJson<AuthTokenResponse>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: email.trim(),
      password,
    }),
  });
  accessToken = data.access_token;
  return data;
}

export function requestMagicLink(
  email: string,
  fullName = ""
): Promise<MagicLinkRequestResponse> {
  return requestAuthJson<MagicLinkRequestResponse>("/api/v1/auth/magic-link", {
    method: "POST",
    body: JSON.stringify({
      email: email.trim(),
      full_name: fullName.trim(),
    }),
  });
}

export async function verifyMagicLink(token: string): Promise<AuthTokenResponse> {
  const data = await requestAuthJson<AuthTokenResponse>("/api/v1/auth/magic-link/verify", {
    method: "POST",
    body: JSON.stringify({ token: token.trim() }),
  });
  accessToken = data.access_token;
  return data;
}

export async function loginGoogle(idToken: string): Promise<AuthTokenResponse> {
  const data = await requestAuthJson<AuthTokenResponse>("/api/v1/auth/google", {
    method: "POST",
    body: JSON.stringify({ id_token: idToken.trim() }),
  });
  accessToken = data.access_token;
  return data;
}

export async function logoutSession(): Promise<void> {
  accessToken = null;
  try {
    await requestAuthJson<{ status: string }>("/api/v1/auth/logout", {
      method: "POST",
    });
  } catch {
    /* ignore network error during local logout */
  }
}

export function fetchMe(): Promise<UserResponse> {
  return authorizedFetch<UserResponse>("/api/v1/auth/me");
}
