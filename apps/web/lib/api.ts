/** Calls the API from the browser; resolves to the JSON body or throws the API's Spanish message. */
export async function sendJson<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  // A new version of the terms came out while they used the app: they accept it first.
  if (res.status === 403 && data?.code === 'consent_required') window.location.assign('/terminos');
  if (!res.ok) throw new Error(data?.error ?? 'Algo salió mal. Intenta de nuevo.');
  return data as T;
}

export function postJson<T>(path: string, body?: unknown): Promise<T> {
  return sendJson<T>('POST', path, body);
}

export function putJson<T>(path: string, body?: unknown): Promise<T> {
  return sendJson<T>('PUT', path, body);
}

export function getJson<T>(path: string): Promise<T> {
  return sendJson<T>('GET', path);
}

export function deleteJson<T>(path: string): Promise<T> {
  return sendJson<T>('DELETE', path);
}
