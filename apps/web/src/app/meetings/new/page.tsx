'use client';

import Link from 'next/link';
import { AppShell, useSessionUser } from '@/components/AppShell';
import { MeetingForm } from '@/components/MeetingForm';

export default function NewMeetingPage() {
  return (
    <AppShell allow={['ADMIN', 'TRAINER']}>
      <NewMeeting />
    </AppShell>
  );
}

function NewMeeting() {
  const isTrainer = useSessionUser()?.role === 'TRAINER';
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/meetings" className="text-sm text-slate-500 hover:text-ink">
        ← {isTrainer ? 'General meetings' : 'Meetings'}
      </Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">{isTrainer ? 'New general meeting' : 'New meeting'}</h1>
      <MeetingForm mode={{ type: 'new' }} />
    </div>
  );
}
