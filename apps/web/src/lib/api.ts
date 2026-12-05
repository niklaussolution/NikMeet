export type UserRole = 'ADMIN' | 'TRAINER';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

/** Where each kind of account lands after signing in. */
export const homeFor = (role: UserRole) => (role === 'TRAINER' ? '/classes' : '/dashboard');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = res.statusText;
    let fieldErrors: Record<string, string> = {};
    try {
      const body = await res.json();
      message = Array.isArray(body.message) ? body.message.join(', ') : (body.message ?? message);
      fieldErrors = body.fieldErrors ?? {};
    } catch {}
    throw new ApiError(res.status, message, fieldErrors);
  }
  return res.json() as Promise<T>;
}

/** Calls the API through the same-origin /api proxy, sending the session cookie. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  return handle<T>(res);
}

/** Multipart upload (browser sets the boundary header itself). */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    body: form,
    credentials: 'include',
  });
  return handle<T>(res);
}

export interface Participant {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Classes (batches) this person is in; for admins also whose class it is. */
  batches?: { id: string; title: string; trainer?: string | null }[];
}
