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
          {/* Wide screens: one row. Phones: logo + account on top, the menu as full-width tabs below. */}
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 pt-3 sm:px-6 md:flex-nowrap md:py-3">
            <Link href={homeFor(user.role)} className="flex shrink-0 items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-night shadow-[0_0_18px_rgba(255,122,26,0.35)]">NM</div>
              <span className="font-semibold">
                Niklaus <span className="text-brand-500">Meet</span>
              </span>
            </Link>
            <nav className="-mx-4 order-last flex w-[calc(100%+2rem)] gap-1 overflow-x-auto px-4 pb-2 text-sm [scrollbar-width:none] sm:-mx-6 sm:w-[calc(100%+3rem)] sm:px-6 md:order-none md:mx-0 md:w-auto md:p-0">
              {NAV[user.role].map((n) => {
                const active = [n.href, ...(n.also ?? [])].some((h) => pathname === h || pathname.startsWith(h + '/'));
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    aria-current={active ? 'page' : undefined}
                    className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-center font-medium md:flex-none md:py-1.5 ${active ? 'bg-brand-500/15 text-brand-400' : 'text-neutral-300 hover:bg-white/10 hover:text-white'}`}
                  >
                    {n.label}
                  </Link>
                );
              })}
            </nav>
            <div className="ml-auto flex min-w-0 items-center gap-3 text-sm">
              <span className="hidden min-w-0 items-center gap-1.5 text-neutral-300 sm:flex">
                <span className="truncate">{user.name}</span>
                {user.role === 'TRAINER' && <span className="shrink-0 rounded bg-brand-500/15 px-1.5 py-0.5 text-xs font-medium text-brand-400">Trainer</span>}
              </span>
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white sm:hidden"
                title={`${user.name}${user.role === 'TRAINER' ? ' (Trainer)' : ''}`}
              >
                {(user.name.trim()[0] ?? '?').toUpperCase()}
              </span>
              <button
                onClick={logout}
                className="shrink-0 whitespace-nowrap rounded-lg border border-white/20 px-3 py-1.5 text-white hover:border-brand-500 hover:bg-brand-500 hover:text-night"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      </div>
    </UserContext.Provider>
  );
}
