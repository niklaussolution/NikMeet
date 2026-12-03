'use client';

import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { MeetingForm } from '@/components/MeetingForm';

export default function NewMeetingPage() {
  return (
    <AppShell>
      <div className="mx-auto max-w-4xl">
        <Link href="/meetings" className="text-sm text-slate-500 hover:text-ink">
          ← Meetings
        </Link>
        <h1 className="mt-2 mb-6 text-2xl font-semibold">New meeting</h1>
        <MeetingForm mode={{ type: 'new' }} />
      </div>
    </AppShell>
  );
}
