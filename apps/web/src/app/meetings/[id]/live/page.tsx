'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { MeetingDetail } from '@/lib/meetings';
import type { DeviceChoices, MediaGrant } from '@/lib/live';
import { Button } from '@/components/ui';
import { DevicePreview } from '@/components/meeting/DevicePreview';
import { MeetingRoom, type LeaveReason } from '@/components/meeting/MeetingRoom';
import { useLocalMedia } from '@/components/meeting/useLocalMedia';

/** Host's view of a live meeting: device check, then the room with a people panel. */
export default function HostLivePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<DeviceChoices>({ micOn: true, camOn: true });
  const [grant, setGrant] = useState<MediaGrant | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(false);
  // Camera/mic preview on the device check. Released when the room opens; the room opens them itself.
  const local = useLocalMedia(!!m && !grant && !left && m.status !== 'ENDED' && m.status !== 'CANCELLED', devices, setDevices);

  useEffect(() => {
    api<MeetingDetail>(`/meetings/${id}`)
      .then(setM)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) router.replace('/login');
        else setError(e.message);
      });
  }, [id, router]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      setGrant(await api<MediaGrant>(`/meetings/${id}/host-join`, { method: 'POST' }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the meeting.');
    } finally {
      setBusy(false);
    }
  }

  const onLeave = useCallback(
    (reason: LeaveReason) => {
      setGrant(null);
      setLeft(true);
      router.push(`/meetings/${id}${reason === 'ended' ? '?ended=1' : ''}`);
    },
    [id, router],
  );

  if (grant && m) {
    return (
      <MeetingRoom
        grant={grant}
        devices={devices}
        canScreenShare
        title={m.title}
        shareCode={m.series?.joinCode ?? m.joinCode}
        api={{ meetingId: id, call: (path, init) => api(`/meetings/${id}${path}`, init) }}
        onLeave={onLeave}
      />
    );
  }

  return (
    <main className="flex min-h-dvh items-start justify-center px-3 py-4 sm:items-center sm:px-4 sm:py-10">
      <div className="w-full max-w-4xl">
        <Link href={`/meetings/${id}`} className="text-sm text-slate-500 hover:text-ink">
          ← Back to meeting
        </Link>
        {!m && !error && <p className="mt-6 text-slate-500">Loading…</p>}
        {error && !m && <p className="mt-6 text-red-600">{error}</p>}
        {m && (
          <div className="mt-4 grid items-start gap-4 sm:gap-6 md:grid-cols-[1.4fr_1fr]">
            <DevicePreview value={devices} onChange={setDevices} media={local.media} error={local.error} starting={local.starting} />
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h1 className="text-xl font-semibold">{m.title}</h1>
              <p className="mt-1 text-sm text-slate-500">
                {m.status === 'LIVE' ? 'This meeting is live. Rejoin as host.' : 'Check your camera and microphone, then start.'}
              </p>
              {m.status === 'CANCELLED' || m.status === 'ENDED' ? (
                <p className="mt-5 text-sm text-red-600">This meeting is {m.status === 'ENDED' ? 'over' : 'cancelled'}.</p>
              ) : (
                <Button className="mt-5 w-full" disabled={busy} onClick={start}>
                  {busy ? 'Starting…' : m.status === 'LIVE' ? 'Rejoin meeting' : 'Start meeting'}
                </Button>
              )}
              {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
