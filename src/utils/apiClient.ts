let inMemoryAuthToken: string | null = null;

export function setMemoryAuthToken(token: string | null) {
  inMemoryAuthToken = token ? token.trim() : null;
}

export function getMemoryAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function clearMemoryAuthToken() {
  inMemoryAuthToken = null;
}

export async function getActiveBearerToken(): Promise<string | null> {
  return inMemoryAuthToken;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = await getActiveBearerToken();
  const headers = new Headers(init.headers || {});

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  return fetch(input, {
    ...init,
    headers,
  });
}
