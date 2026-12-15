'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { describeSeries, formatDateTime, formatTime, MeetingKind, MeetingStatus } from '@/lib/meetings';
import type { AttendeeStatus, DeviceChoices, MediaGrant } from '@/lib/live';
import { Button, Field, inputClass } from '@/components/ui';
import { DevicePreview } from '@/components/meeting/DevicePreview';
import { MeetingRoom, type LeaveReason } from '@/components/meeting/MeetingRoom';
import { useLocalMedia } from '@/components/meeting/useLocalMedia';
import { GoogleAccountButton, readToken, type GoogleAccount } from '@/components/GoogleAccountButton';

interface PublicMeeting {
  id: string;
  title: string;
  description: string | null;
  kind: MeetingKind;
  status: MeetingStatus;
  scheduledStart: string;
  scheduledEnd: string;
  host: { name: string };
}

interface Resolved {
  type: 'meeting' | 'series';
  meeting: PublicMeeting | null;
  series: { title: string; isActive: boolean; daysOfWeek: number[]; startTime: string; durationMinutes: number; timezone: string } | null;
  /** Set when participants pick their email from Google's account chooser. */
  googleClientId?: string | null;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'unavailable'; title: string; text: string }
  | { kind: 'form' }
  | { kind: 'waiting'; status: AttendeeStatus; notice?: string }
  | { kind: 'room'; grant: MediaGrant }
  | { kind: 'after'; reason: LeaveReason | 'denied' };

const POLL_MS = 3000;
const RETRY_FULL_MS = 10000;

const tokenKey = (code: string) => `nikmeet:attendee:${code}`;

/** Emails used to join from this device, newest first (kept only on this device). */
const RECENT_KEY = 'nikmeet:recent-identities';
interface RecentIdentity {
  name: string;
  email: string;
}
function loadRecent(): RecentIdentity[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.email === 'string' && typeof x.name === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}
function rememberIdentity(id: RecentIdentity) {
  const email = id.email.trim().toLowerCase();
  const list = [{ name: id.name.trim(), email }, ...loadRecent().filter((x) => x.email !== email)].slice(0, 5);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: not important */
  }
}
function forgetIdentity(email: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(loadRecent().filter((x) => x.email !== email)));
  } catch {
    /* ignore */
  }
}

/** Calls an attendee endpoint with the join token as a Bearer header. */
function attendeeApi<T>(path: string, token: string, init: RequestInit = {}) {
  return api<T>(path, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
}

/**
 * Public page participants reach from a shared link: enter name + email,
 * wait for the host to admit them, then join the video room.
 */
export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const [info, setInfo] = useState<Resolved | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  // Participants start with mic and camera off; they turn them on themselves (preview or in the meeting).
  const [devices, setDevices] = useState<DeviceChoices>({ micOn: false, camOn: false });
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const lastFullAttempt = useRef(0);
  const [recent, setRecent] = useState<RecentIdentity[]>([]);
  const [typing, setTyping] = useState(false);
  const [googleAcc, setGoogleAcc] = useState<GoogleAccount | null>(null);
  const googleId = info?.googleClientId ?? null;

  // Camera/mic preview before joining. Released when the room opens; the room opens them itself.
  const mediaActive = phase.kind === 'form' || phase.kind === 'waiting';
  const local = useLocalMedia(mediaActive, devices, setDevices);

  useEffect(() => {
    const r = loadRecent();
    setRecent(r);
    if (r.length === 0) setTyping(true);
    else {
      // Pre-select the last one used on this device.
      setName((n) => n || r[0]!.name);
      setEmail((e) => e || r[0]!.email);
    }
  }, []);

  // Back from Google's redirect sign-in (iPhone/iPad): the account is in the URL fragment.
  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const credential = hash.get('g');
    const failed = hash.has('gerr');
    if (!credential && !failed) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    const p = credential ? readToken(credential) : null;
    if (credential && p) {
      setGoogleAcc({ credential, ...p });
      setName(p.name);
      setEmail(p.email);
      setTyping(false);
    } else {
      setFormError('Google sign-in did not work. Please try again.');
    }
  }, []);

  const forget = useCallback(() => {
    tokenRef.current = null;
    sessionStorage.removeItem(tokenKey(code));
  }, [code]);

  /** Tries to get a media token; returns true when the room is ready to open. */
  const tryEnter = useCallback(async (status: AttendeeStatus): Promise<void> => {
    const token = tokenRef.current;
    if (!token) return;
    if (Date.now() - lastFullAttempt.current < RETRY_FULL_MS) return;
    try {
      const grant = await attendeeApi<MediaGrant>('/public/attendee/media-token', token, { method: 'POST' });
      setPhase({ kind: 'room', grant });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        lastFullAttempt.current = Date.now();
        setPhase({ kind: 'waiting', status, notice: e.message });
      } else if (e instanceof ApiError && e.status === 403) {
        setPhase({ kind: 'after', reason: 'denied' });
      } else {
        setPhase({ kind: 'waiting', status, notice: e instanceof Error ? e.message : 'Could not join.' });
      }
    }
  }, []);

  /** Applies a status poll result. */
  const applyStatus = useCallback(
    async (s: AttendeeStatus) => {
      if (s.attendee.admission === 'DENIED') return setPhase({ kind: 'after', reason: 'denied' });
      if (s.attendee.admission === 'REMOVED') return setPhase({ kind: 'after', reason: 'removed' });
      if (s.meeting.status === 'ENDED' || s.meeting.status === 'CANCELLED') {
        forget();
        return setPhase({ kind: 'after', reason: 'ended' });
      }
      if (s.attendee.admission === 'ADMITTED' && s.meeting.status === 'LIVE') {
        setPhase((p) => (p.kind === 'waiting' ? { ...p, status: s } : { kind: 'waiting', status: s }));
        return tryEnter(s);
      }
      setPhase((p) => (p.kind === 'waiting' ? { kind: 'waiting', status: s, notice: p.notice } : { kind: 'waiting', status: s }));
    },
    [forget, tryEnter],
  );

  // First load: what does this link point to, and did this tab already ask to join?
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let resolved: Resolved;
      try {
        resolved = await api<Resolved>(`/public/join/${encodeURIComponent(code)}`);
      } catch (e) {
        if (!cancelled) setPhase({ kind: 'unavailable', title: 'Link not available', text: e instanceof Error ? e.message : 'This link is not valid.' });
        return;
      }
      if (cancelled) return;
      setInfo(resolved);
      const blocked = unavailableReason(resolved);
      const saved = sessionStorage.getItem(tokenKey(code));
      if (saved && resolved.meeting) {
        try {
          const s = await attendeeApi<AttendeeStatus>('/public/attendee/status', saved);
          if (cancelled) return;
          if (s.meeting.id === resolved.meeting.id) {
            tokenRef.current = saved;
            setName(s.attendee.displayName);
            setEmail(s.attendee.email);
            return applyStatus(s);
          }
        } catch {
          /* expired or for another session: ask again */
        }
        sessionStorage.removeItem(tokenKey(code));
      }
      setPhase(blocked ?? { kind: 'form' });
    })();
    return () => {
      cancelled = true;
    };
  }, [code, applyStatus]);

  // While waiting, poll the status so we move on as soon as the host admits us.
  const waiting = phase.kind === 'waiting';
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      const token = tokenRef.current;
      if (!token) return;
      try {
        await applyStatus(await attendeeApi<AttendeeStatus>('/public/attendee/status', token));
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
          forget();
          setPhase({ kind: 'form' });
        }
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [waiting, applyStatus, forget]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      const r = await api<AttendeeStatus & { attendeeToken: string }>(`/public/join/${encodeURIComponent(code)}/request`, {
        method: 'POST',
        body: JSON.stringify(googleId ? { name: name.trim(), googleCredential: googleAcc?.credential } : { name: name.trim(), email: email.trim() }),
      });
      tokenRef.current = r.attendeeToken;
      sessionStorage.setItem(tokenKey(code), r.attendeeToken);
      if (!googleId) rememberIdentity({ name, email });
      lastFullAttempt.current = 0;
      await applyStatus({ attendee: r.attendee, meeting: r.meeting });
    } catch (err) {
      setFormError(
        err instanceof ApiError && err.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : err instanceof Error
            ? err.message
            : 'Could not join.',
      );
      // Google's sign-in expires after a while: let them pick the account again.
      if (googleId && err instanceof Error && /Google/.test(err.message)) setGoogleAcc(null);
    } finally {
      setBusy(false);
    }
  }

  async function rejoin() {
    const token = tokenRef.current;
    if (!token) return setPhase({ kind: 'form' });
    lastFullAttempt.current = 0;
    setPhase({ kind: 'loading' });
    try {
      await applyStatus(await attendeeApi<AttendeeStatus>('/public/attendee/status', token));
    } catch {
      forget();
      setPhase({ kind: 'form' });
    }
  }

  function leaveRoom(reason: LeaveReason) {
    if (reason === 'ended') forget();
    setPhase({ kind: 'after', reason });
  }

  if (phase.kind === 'room') {
    const token = tokenRef.current!;
    const meetingId = phase.grant.meeting.id;
    return (
      <MeetingRoom
        grant={phase.grant}
        devices={devices}
        canScreenShare={phase.grant.meeting.screenShareEnabled}
        title={phase.grant.meeting.title}
        api={{ meetingId, call: (path, init) => attendeeApi(`/meetings/${meetingId}${path}`, token, init) }}
        onLeave={leaveRoom}
      />
    );
  }

  const m = info?.meeting;
  const showLobby = phase.kind === 'form' || phase.kind === 'waiting';

  return (
    <main className="flex min-h-dvh items-start justify-center bg-night bg-[radial-gradient(90%_50%_at_50%_0%,rgba(255,122,26,0.16),transparent_70%)] px-3 py-4 sm:items-center sm:px-4 sm:py-10">
      <div className={`w-full ${showLobby ? 'max-w-4xl' : 'max-w-md'}`}>
        <div className="mb-4 flex items-center justify-center gap-3 sm:mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-sm font-bold text-night shadow-[0_0_24px_rgba(255,122,26,0.4)]">NM</div>
          <span className="text-lg font-semibold text-white">
            Niklaus <span className="text-brand-500">Meet</span>
          </span>
        </div>

        {phase.kind === 'loading' && (
          <Card>
            <p className="text-center text-slate-500">Loading…</p>
          </Card>
        )}
        {phase.kind === 'unavailable' && (
          <Card>
            <Message title={phase.title} text={phase.text} />
          </Card>
        )}
        {phase.kind === 'after' && (
          <Card>
            <AfterMessage
              reason={phase.reason}
              title={m?.title}
              onRejoin={rejoin}
              // Back to the join form (name and email kept); sending it asks the host again.
              onAskAgain={() => {
                forget();
                setPhase({ kind: 'form' });
              }}
            />
          </Card>
        )}

        {showLobby && m && (
          <div className="grid items-start gap-4 sm:gap-6 md:grid-cols-[1.4fr_1fr]">
            <DevicePreview value={devices} onChange={setDevices} name={name} photo={googleAcc?.picture} media={local.media} error={local.error} starting={local.starting} />
            <Card>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{m.kind === 'CLASS' ? 'Class' : 'Meeting'}</p>
              <h1 className="mt-1 text-xl font-semibold">{m.title}</h1>
              <p className="mt-1 text-sm text-slate-600">
                {formatDateTime(m.scheduledStart)} – {formatTime(m.scheduledEnd)}
              </p>
              <p className="text-sm text-slate-500">Host: {m.host.name}</p>

              {phase.kind === 'form' && (
                <form onSubmit={submit} className="mt-5 space-y-3" noValidate>
                  {googleId &&
                    (!googleAcc ? (
                      <div className="space-y-2">
                        <p className="text-sm font-medium">Choose your Google account to join</p>
                        <GoogleAccountButton
                          clientId={googleId}
                          returnCode={code}
                          onPicked={(a) => {
                            setGoogleAcc(a);
                            setName(a.name);
                            setEmail(a.email);
                            setFormError(null);
                          }}
                        />
                        <p className="text-xs text-slate-500">Use the email your host has for you. Your email is taken from Google, so no typing is needed.</p>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-3 rounded-xl border border-brand-500 bg-brand-50 px-3 py-2.5 ring-2 ring-brand-100">
                          {googleAcc.picture ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={googleAcc.picture} alt="" referrerPolicy="no-referrer" className="h-9 w-9 shrink-0 rounded-full" />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">
                              {googleAcc.name[0]?.toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{googleAcc.name}</span>
                            <span className="block truncate text-xs text-slate-500">{googleAcc.email}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setGoogleAcc(null);
                              setName('');
                              setEmail('');
                            }}
                            className="shrink-0 rounded-lg px-2 py-1 text-sm font-medium text-brand-600 hover:bg-white"
                          >
                            Change
                          </button>
                        </div>
                        <Field label="Your name" hint="Shown to others in the meeting.">
                          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
                        </Field>
                      </>
                    ))}
                  {!googleId && recent.length > 0 && (
                    <fieldset>
                      <legend className="mb-2 text-sm font-medium">Join as</legend>
                      <div className="space-y-2">
                        {recent.map((r) => {
                          const picked = !typing && email.trim().toLowerCase() === r.email;
                          return (
                            <div key={r.email} className="flex items-center gap-2">
                              <button
                                type="button"
                                aria-pressed={picked}
                                onClick={() => {
                                  setName(r.name);
                                  setEmail(r.email);
                                  setTyping(false);
                                }}
                                className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                                  picked ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-100' : 'border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">
                                  {(r.name || r.email)[0]!.toUpperCase()}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate font-medium">{r.name}</span>
                                  <span className="block truncate text-xs text-slate-500">{r.email}</span>
                                </span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Remove ${r.email} from this device`}
                                title="Remove from this device"
                                onClick={() => {
                                  forgetIdentity(r.email);
                                  const left = recent.filter((x) => x.email !== r.email);
                                  setRecent(left);
                                  if (email.trim().toLowerCase() === r.email) {
                                    setEmail('');
                                    setName('');
                                  }
                                  if (left.length === 0) setTyping(true);
                                }}
                                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-ink"
                              >
                                ✕
                              </button>
                            </div>
                          );
                        })}
                        {!typing && (
                          <button
                            type="button"
                            onClick={() => {
                              setTyping(true);
                              setName('');
                              setEmail('');
                            }}
                            className="w-full rounded-xl border border-dashed border-slate-300 px-3 py-2.5 text-sm text-slate-600 hover:bg-slate-50"
                          >
                            + Use another email
                          </button>
                        )}
                      </div>
                    </fieldset>
                  )}
                  {!googleId && typing && (
                    <>
                      <Field label="Your name">
                        <input
                          className={inputClass}
                          name="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          maxLength={80}
                          autoComplete="name"
                          required
                        />
                      </Field>
                      <Field label="Email" hint="Use the email your host has for you. Your phone may suggest the email you are signed in with.">
                        <input
                          className={inputClass}
                          type="email"
                          name="email"
                          inputMode="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          maxLength={254}
                          autoComplete="email"
                          required
                        />
                      </Field>
                    </>
                  )}
                  {formError && <p className="text-sm text-red-600">{formError}</p>}
                  {(!googleId || googleAcc) && (
                    <Button type="submit" className="w-full" disabled={busy || !name.trim() || (googleId ? !googleAcc : !email.trim())}>
                      {busy ? 'Joining…' : 'Ask to join'}
                    </Button>
                  )}
                </form>
              )}

              {phase.kind === 'waiting' && <WaitingNote status={phase.status} notice={phase.notice} onCancel={() => (forget(), setPhase({ kind: 'form' }))} />}
            </Card>
          </div>
        )}
      </div>
    </main>
  );
}

function WaitingNote({ status, notice, onCancel }: { status: AttendeeStatus; notice?: string; onCancel: () => void }) {
  const admitted = status.attendee.admission === 'ADMITTED';
  const text = notice
    ? notice
    : admitted
      ? status.meeting.status === 'LIVE'
        ? 'Joining…'
        : 'You’re in. The host hasn’t started yet — you’ll join automatically when they do.'
      : 'Waiting for the host to let you in…';
  return (
    <div className="mt-5">
      <div className="flex items-center gap-3 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-brand-500" />
        <span role="status">{text}</span>
      </div>
      <p className="mt-3 text-sm text-slate-500">
        Joining as <span className="font-medium text-ink">{status.attendee.displayName}</span> ({status.attendee.email})
        {status.attendee.type === 'UNLISTED' && ' · Guest'}
      </p>
      <button onClick={onCancel} className="mt-2 text-sm text-slate-500 hover:text-ink">
        Not you? Use a different email
      </button>
    </div>
  );
}

function AfterMessage({ reason, title, onRejoin, onAskAgain }: { reason: LeaveReason | 'denied'; title?: string; onRejoin: () => void; onAskAgain: () => void }) {
  const t = title ?? 'Meeting';
  switch (reason) {
    case 'ended':
      return <Message title={t} text="The meeting has ended. Thanks for joining." />;
    case 'denied':
      return (
        <Message title={t} text="The host declined your request to join. If that was a mistake, you can ask again.">
          <Button className="mt-4" onClick={onAskAgain}>
            Ask to join again
          </Button>
        </Message>
      );
    case 'removed':
      return <Message title={t} text="You were removed from this meeting." />;
    case 'duplicate':
      return (
        <Message title={t} text="You joined this meeting from another tab or device, so this one was disconnected.">
          <Button variant="secondary" className="mt-4" onClick={onRejoin}>
            Use this tab instead
          </Button>
        </Message>
      );
    case 'lost':
      return (
        <Message title={t} text="Your connection was lost.">
          <Button className="mt-4" onClick={onRejoin}>
            Rejoin
          </Button>
        </Message>
      );
    default:
      return (
        <Message title={t} text="You left the meeting.">
          <Button className="mt-4" onClick={onRejoin}>
            Rejoin
          </Button>
        </Message>
      );
  }
}

function unavailableReason(r: Resolved): Phase | null {
  const { meeting: m, series: s } = r;
  if (s && !s.isActive) return { kind: 'unavailable', title: s.title, text: 'This class has ended. Contact your host for a new link.' };
  if (!m) {
    return {
      kind: 'unavailable',
      title: s?.title ?? 'Class',
      text: s
        ? `No upcoming session is scheduled. Usual schedule: ${describeSeries({ daysOfWeek: s.daysOfWeek, startTimeLocal: s.startTime, durationMinutes: s.durationMinutes })}.`
        : 'Nothing scheduled.',
    };
  }
  if (m.status === 'CANCELLED') return { kind: 'unavailable', title: m.title, text: 'This meeting was cancelled.' };
  if (m.status === 'ENDED') return { kind: 'unavailable', title: m.title, text: 'This meeting has ended.' };
  return null;
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">{children}</div>;
}

function Message({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-slate-500">{text}</p>
      {children}
    </div>
  );
}
