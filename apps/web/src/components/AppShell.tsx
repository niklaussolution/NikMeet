'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api, ApiError, SessionUser } from '@/lib/api';

const UserContext = createContext<SessionUser | null>(null);
export const useSessionUser = () => useContext(UserContext);

const NAV: { href: string; label: string; also?: string[] }[] = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/meetings', label: 'Meetings', also: ['/classes'] },
  { href: '/participants', label: 'Participants' },
];

/** Authenticated page frame: checks the session, shows header + navigation. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    api<{ user: SessionUser }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.replace('/login');
      });
  }, [router]);

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    router.replace('/login');
  }

  if (!user) {
    return <main className="flex min-h-screen items-center justify-center text-slate-500">Loading…</main>;
  }

  return (
    <UserContext.Provider value={user}>
      <div className="min-h-screen">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
            <div className="flex items-center gap-8">
              <Link href="/dashboard" className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">NM</div>
                <span className="font-semibold">Niklaus Meet</span>
              </Link>
              <nav className="flex gap-1 text-sm">
                {NAV.map((n) => {
                  const active = [n.href, ...(n.also ?? [])].some((h) => pathname === h || pathname.startsWith(h + '/'));
                  return (
                    <Link
                      key={n.href}
                      href={n.href}
                      className={`rounded-lg px-3 py-1.5 font-medium ${active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}
                    >
                      {n.label}
                    </Link>
                  );
                })}
              </nav>
            </div>
            <div className="flex items-center gap-4 text-sm">
              <span className="text-slate-600">{user.name}</span>
              <button onClick={logout} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
                Sign out
              </button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </div>
    </UserContext.Provider>
  );
}
