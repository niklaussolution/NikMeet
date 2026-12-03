'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, SessionUser } from '@/lib/api';

const upcoming = [
  { title: 'Participants', text: 'Import your list from a sheet or add people one by one.', phase: 'Phase 2' },
  { title: 'Meetings & classes', text: 'Create instant, scheduled or daily recurring classes and share the link.', phase: 'Phase 3' },
  { title: 'Attendance', text: 'Mark Present / Absent with host and up to two co-hosts.', phase: 'Phase 6' },
];

export default function DashboardPage() {
  const router = useRouter();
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
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">NM</div>
            <span className="font-semibold">Niklaus Meet</span>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <span className="text-slate-600">{user.name}</span>
            <button onClick={logout} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">
        <h1 className="text-2xl font-semibold">Welcome, {user.name}</h1>
        <p className="mt-1 text-slate-500">Foundation is ready. These sections arrive in the next phases.</p>

        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {upcoming.map((c) => (
            <div key={c.title} className="rounded-2xl border border-slate-200 bg-white p-5">
              <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-600">{c.phase}</span>
              <h2 className="mt-3 font-semibold">{c.title}</h2>
              <p className="mt-1 text-sm text-slate-500">{c.text}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
