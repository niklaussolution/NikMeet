'use client';

import Link from 'next/link';
import { FiArrowRight, FiUsers, FiVideo } from 'react-icons/fi';
import { AppShell, useSessionUser } from '@/components/AppShell';

const sections = [
  {
    title: 'Meetings',
    text: 'Start a meeting now or schedule one, and share the link.',
    href: '/meetings',
    icon: FiVideo,
  },
  {
    title: 'Trainers',
    text: 'Add trainers. Each one runs their own recurring classes with their own participant list.',
    href: '/trainers',
    icon: FiUsers,
  },
];

export default function DashboardPage() {
  return (
    <AppShell>
      <Dashboard />
    </AppShell>
  );
}

function Dashboard() {
  const user = useSessionUser();
  return (
    <>
      <h1 className="text-2xl font-semibold">Welcome, {user?.name}</h1>
      <p className="mt-1 text-slate-500">Manage meetings and trainers.</p>

      <div className="mt-6 grid gap-4 sm:mt-8 md:grid-cols-2">
        {sections.map((c) => (
          <Link
            key={c.title}
            href={c.href}
            className="group flex h-full items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-brand-500 hover:shadow-[0_8px_24px_rgba(255,122,26,0.12)]"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-night text-xl text-brand-500" aria-hidden>
              <c.icon />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 font-semibold">
                {c.title}
                <FiArrowRight className="text-brand-500 transition group-hover:translate-x-1" aria-hidden />
              </span>
              <span className="mt-1 block text-sm text-slate-500">{c.text}</span>
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
