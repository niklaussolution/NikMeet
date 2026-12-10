'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api, ApiError, homeFor, SessionUser, UserRole } from '@/lib/api';

const UserContext = createContext<SessionUser | null>(null);
export const useSessionUser = () => useContext(UserContext);

type NavItem = { href: string; label: string; also?: string[] };

const NAV: Record<UserRole, NavItem[]> = {
  ADMIN: [
    { href: '/dashboard', label: 'Dashboard' },
    { href: '/meetings', label: 'Meetings' },
    { href: '/trainers', label: 'Trainers' },
  ],
  TRAINER: [
    { href: '/classes', label: 'Classes' },
    { href: '/meetings', label: 'General meetings' },
    { href: '/participants', label: 'Participants' },
  ],
};

/**
 * Authenticated page frame: checks the session, shows header + navigation.
 * `allow` lists the account roles that may open the page (default: admins);
 * anyone else is sent to their own home page.
 */
export function AppShell({ children, allow = ['ADMIN'] }: { children: React.ReactNode; allow?: UserRole[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);

  const allowKey = allow.join(',');
  useEffect(() => {
    api<{ user: SessionUser }>('/auth/me')
      .then((r) => {
        if (!allowKey.split(',').includes(r.user.role)) router.replace(homeFor(r.user.role));
        else setUser(r.user);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.replace('/login');
      });
  }, [router, allowKey]);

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
        <header className="sticky top-0 z-20 border-b border-white/10 bg-night/95 text-white backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
            <div className="flex items-center gap-8">
              <Link href={homeFor(user.role)} className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-night shadow-[0_0_18px_rgba(255,122,26,0.35)]">NM</div>
                <span className="font-semibold">
                  Niklaus <span className="text-brand-500">Meet</span>
                </span>
              </Link>
              <nav className="flex gap-1 text-sm">
                {NAV[user.role].map((n) => {
                  const active = [n.href, ...(n.also ?? [])].some((h) => pathname === h || pathname.startsWith(h + '/'));
                  return (
                    <Link
                      key={n.href}
                      href={n.href}
                      className={`rounded-lg px-3 py-1.5 font-medium ${active ? 'bg-brand-500/15 text-brand-400' : 'text-neutral-300 hover:bg-white/10 hover:text-white'}`}
                    >
                      {n.label}
                    </Link>
                  );
                })}
              </nav>
            </div>
            <div className="flex items-center gap-4 text-sm">
              <span className="text-neutral-300">
                {user.name}
                {user.role === 'TRAINER' && <span className="ml-1.5 rounded bg-brand-500/15 px-1.5 py-0.5 text-xs font-medium text-brand-400">Trainer</span>}
              </span>
              <button onClick={logout} className="rounded-lg border border-white/20 px-3 py-1.5 text-white hover:border-brand-500 hover:bg-brand-500 hover:text-night">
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
