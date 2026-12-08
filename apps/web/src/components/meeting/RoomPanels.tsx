'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocalParticipant, useParticipants } from '@livekit/components-react';
import type { Roster, RosterAttendee } from '@/lib/live';
import { ROLE_LABEL, TYPE_LABEL } from '@/lib/live';
import type { ChatMessage } from './roomHooks';
import { useAttributeMap, useMyRole, useRoomApi, useRoomState } from './roomHooks';

const MAX_COHOSTS = 2;

export function PanelShell({ title, onClose, extra, children }: { title: string; onClose: () => void; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <aside
      aria-label={title}
      // Phones: covers the call (back with ✕). Wider screens: a column beside the video.
      className="nm-sheet absolute inset-x-0 bottom-0 top-2 z-40 flex flex-col overflow-hidden rounded-t-3xl bg-white text-sm text-ink shadow-[0_-12px_40px_rgba(0,0,0,0.45)] md:static md:z-auto md:w-80 md:shrink-0 md:rounded-none md:border-l md:border-slate-200 md:shadow-none"
    >
      {/* Phones: a grab handle, like a bottom sheet. */}
      <div className="flex justify-center pt-2 md:hidden" aria-hidden>
        <span className="h-1.5 w-10 rounded-full bg-slate-300" />
      </div>
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <div className="flex items-center gap-3">
          {extra}
          <button onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} className="rounded-md p-2 text-slate-500 hover:bg-slate-100 md:p-1">
            ✕
          </button>
        </div>
      </div>
      {children}
    </aside>
  );
}

// ------------------------------------------------------------------- chat

export function ChatPanel({ messages, send, onClose }: { messages: ChatMessage[]; send: (body: string) => Promise<void>; onClose: () => void }) {
  const { chatEnabled } = useRoomState();
  const role = useMyRole();
  const canSend = chatEnabled || role !== 'PARTICIPANT';
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setSending(true);
    setError(null);
    try {
      await send(body);
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  }

  return (
    <PanelShell title="Chat" onClose={onClose}>
      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && <p className="text-slate-400">No messages yet.</p>}
        {messages.map((m) => (
          <div key={m.id}>
            <div className="flex items-baseline gap-2">
              <span className="font-medium">{m.from.name}</span>
              {ROLE_LABEL[m.from.role] && <span className="text-[11px] font-medium text-brand-600">{ROLE_LABEL[m.from.role]}</span>}
              <span className="ml-auto text-[11px] text-slate-400">{new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            <p className="whitespace-pre-wrap break-words text-slate-700">{m.body}</p>
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="border-t border-slate-200 p-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        {!chatEnabled && (
          <p className="mb-2 text-xs text-slate-500">
            {canSend ? 'Chat is off for participants. You can still send messages.' : 'The host has turned off chat.'}
          </p>
        )}
        {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
        <div className="flex gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            disabled={!canSend}
            maxLength={1000}
            rows={1}
            placeholder={canSend ? 'Message everyone' : 'Chat is off'}
            aria-label="Message"
            className="min-h-10 flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-base outline-none focus:border-brand-500 disabled:bg-slate-50 md:min-h-9 md:text-sm"
          />
          <button
            type="submit"
            disabled={!canSend || sending || !text.trim()}
            className="rounded-lg bg-brand-600 px-3 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            Send
          </button>
        </div>
      </form>
    </PanelShell>
  );
}

// ----------------------------------------------------------------- people

/** Plain list for participants: who is here, hands, mics. */
export function ParticipantPeoplePanel({ onClose }: { onClose: () => void }) {
  const people = useParticipants();
  const hands = useAttributeMap('hand');
  const roles = useAttributeMap('role');
  const { localParticipant } = useLocalParticipant();
  const sorted = [...people].sort((a, b) => rank(a.identity) - rank(b.identity) || (a.name ?? '').localeCompare(b.name ?? ''));
  function rank(id: string) {
    if (hands[id]) return Number(hands[id]) / 1e13; // raised hands first, earliest first
    return roles[id] === 'HOST' ? 2 : roles[id] === 'COHOST' ? 3 : 4;
  }
  return (
    <PanelShell title={`People · ${people.length}`} onClose={onClose}>
      <div className="flex-1 overflow-y-auto px-4 py-2">
        {sorted.map((p) => (
          <div key={p.identity} className="flex items-center gap-2 border-b border-slate-100 py-2 last:border-0">
            <span className="min-w-0 flex-1 truncate font-medium">
              {p.name || 'Guest'}
              {p.identity === localParticipant.identity && <span className="font-normal text-slate-500"> (you)</span>}
            </span>
            {hands[p.identity] && <span title="Hand raised">✋</span>}
            {ROLE_LABEL[(roles[p.identity] as keyof typeof ROLE_LABEL) ?? 'PARTICIPANT'] && (
              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                {ROLE_LABEL[roles[p.identity] as keyof typeof ROLE_LABEL]}
              </span>
            )}
            <span className={p.isMicrophoneEnabled ? 'text-slate-500' : 'text-red-500'} title={p.isMicrophoneEnabled ? 'Microphone on' : 'Microphone off'}>
              {p.isMicrophoneEnabled ? '🎙' : '🔇'}
            </span>
          </div>
        ))}
      </div>
    </PanelShell>
  );
}

/** Host / co-host panel: waiting room, people in the meeting and their controls. */
export function StaffPeoplePanel({
  roster,
  reload,
  onClose,
  notify,
}: {
  roster: Roster | null;
  reload: () => void;
  onClose: () => void;
  notify: (text: string) => void;
}) {
  const api = useRoomApi();
  const myRole = useMyRole();
  const isHost = myRole === 'HOST';
  const hands = useAttributeMap('hand');
  const [busy, setBusy] = useState<Set<string>>(new Set());

  async function run(ids: string[], path: string, body?: object, done?: string) {
    setBusy((s) => new Set([...s, ...ids]));
    try {
      await api.call(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
      if (done) notify(done);
      reload();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy((s) => new Set([...s].filter((x) => !ids.includes(x))));
    }
  }

  const people = roster?.attendees.filter((a) => a.type !== 'HOST') ?? [];
  const waiting = people.filter((a) => a.admission === 'WAITING');
  const connected = (a: RosterAttendee) => a.connectionState === 'CONNECTED' || a.connectionState === 'RECONNECTING';
  const inRoom = (roster?.attendees.filter((a) => a.admission === 'ADMITTED' && connected(a)) ?? []).sort((a, b) => handRank(a) - handRank(b));
  const away = people.filter((a) => a.admission === 'ADMITTED' && !connected(a));
  const cohosts = people.filter((a) => a.role === 'COHOST').length;
  function handRank(a: RosterAttendee) {
    const h = hands[a.livekitIdentity];
    return h ? Number(h) / 1e13 : a.type === 'HOST' ? 2 : a.role === 'COHOST' ? 3 : 4;
  }

  return (
    <PanelShell
      title="People"
      onClose={onClose}
      extra={
        roster && (
          <span className="text-xs text-slate-500" title="Seats in use in this room">
            {roster.seats.inRoom}/{roster.seats.roomLimit ?? 25} seats
          </span>
        )
      }
    >
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {roster?.locked && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Meeting is locked: new people cannot ask to join.</p>}
        <Section title={`Waiting to join · ${waiting.length}`}>
          {waiting.length === 0 ? (
            <Empty>No one is waiting.</Empty>
          ) : (
            <>
              {waiting.length > 1 && (
                <button
                  className="mb-2 w-full rounded-lg bg-brand-600 py-1.5 font-medium text-white hover:bg-brand-700"
                  onClick={() =>
                    run(
                      waiting.map((a) => a.id),
                      '/admit',
                      { attendeeIds: waiting.map((a) => a.id) },
                    )
                  }
                >
                  Admit all ({waiting.length})
                </button>
              )}
              {waiting.map((a) => (
                <Person key={a.id} a={a} note={connected(a) ? 'Asking again from another device' : undefined}>
                  <div className="mt-1.5 flex gap-2">
                    <SmallButton primary disabled={busy.has(a.id)} onClick={() => run([a.id], '/admit', { attendeeIds: [a.id] })}>
                      Admit
                    </SmallButton>
                    <SmallButton disabled={busy.has(a.id)} onClick={() => run([a.id], '/deny', { attendeeIds: [a.id] })}>
                      Deny
                    </SmallButton>
                  </div>
                </Person>
              ))}
            </>
          )}
        </Section>

        <Section
          title={`In the meeting · ${inRoom.length}`}
          action={
            isHost && inRoom.length > 1 ? (
              <button
                className="text-xs font-medium text-brand-600 hover:underline"
                onClick={() => run(['all'], '/live/mute-all', undefined, 'Muted everyone’s microphone.')}
              >
                Mute all
              </button>
            ) : undefined
          }
        >
          {inRoom.length === 0 ? (
            <Empty>No one yet.</Empty>
          ) : (
            inRoom.map((a) => {
              const hand = hands[a.livekitIdentity];
              const self = a.type === 'HOST';
              return (
                <Person key={a.id} a={a} hand={!!hand}>
                  {!self && (hand || isHost) && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {hand && (
                        <SmallButton disabled={busy.has(a.id)} onClick={() => run([a.id], `/live/attendees/${a.id}/lower-hand`)}>
                          Lower hand
                        </SmallButton>
                      )}
                      {isHost && (
                        <>
                          <SmallButton
                            disabled={busy.has(a.id)}
                            onClick={() => run([a.id], `/live/attendees/${a.id}/mute`, { kind: 'microphone' }, `Muted ${a.displayName}.`)}
                          >
                            Mute
                          </SmallButton>
                          <SmallButton
                            disabled={busy.has(a.id)}
                            onClick={() => run([a.id], `/live/attendees/${a.id}/mute`, { kind: 'camera' }, `Turned off ${a.displayName}’s camera.`)}
                          >
                            Stop video
                          </SmallButton>
                          {a.role === 'COHOST' ? (
                            <SmallButton
                              disabled={busy.has(a.id)}
                              onClick={() => run([a.id], `/live/attendees/${a.id}/role`, { role: 'PARTICIPANT' }, `${a.displayName} is no longer a co-host.`)}
                            >
                              Remove co-host
                            </SmallButton>
                          ) : (
                            <SmallButton
                              disabled={busy.has(a.id) || cohosts >= MAX_COHOSTS}
                              title={cohosts >= MAX_COHOSTS ? `At most ${MAX_COHOSTS} co-hosts` : undefined}
                              onClick={() => run([a.id], `/live/attendees/${a.id}/role`, { role: 'COHOST' }, `${a.displayName} is now a co-host.`)}
                            >
                              Make co-host
                            </SmallButton>
                          )}
                          <SmallButton
                            danger
                            disabled={busy.has(a.id)}
                            onClick={() => {
                              if (confirm(`Remove ${a.displayName} from this meeting? They will not be able to rejoin it.`))
                                run([a.id], `/live/attendees/${a.id}/remove`, undefined, `Removed ${a.displayName}.`);
                            }}
                          >
                            Remove
                          </SmallButton>
                        </>
                      )}
                    </div>
                  )}
                </Person>
              );
            })
          )}
        </Section>

        {away.length > 0 && (
          <Section title={`Admitted, not connected · ${away.length}`}>
            {away.map((a) => (
              <Person key={a.id} a={a} note={a.connectionState === 'DISCONNECTED' ? 'Left' : 'Joining…'} />
            ))}
          </Section>
        )}

        {roster && roster.notJoined.length > 0 && (
          <Section title={`Expected, not joined · ${roster.notJoined.length}`}>
            {roster.notJoined.map((p) => (
              <div key={p.id} className="py-1.5 text-slate-500">
                <div className="truncate">{p.name}</div>
                <div className="truncate text-xs">{p.email}</div>
              </div>
            ))}
          </Section>
        )}
      </div>
    </PanelShell>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-slate-400">{children}</p>;
}

function SmallButton({ primary, danger, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; danger?: boolean }) {
  const cls = primary
    ? 'bg-brand-600 text-white hover:bg-brand-700'
    : danger
      ? 'border border-red-200 text-red-700 hover:bg-red-50'
      : 'border border-slate-300 text-ink hover:bg-slate-50';
  return <button {...props} className={`rounded-md px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${cls} ${className}`} />;
}

function Person({ a, note, hand, children }: { a: RosterAttendee; note?: string; hand?: boolean; children?: React.ReactNode }) {
  const badge = a.type === 'HOST' ? 'bg-brand-100 text-brand-700' : a.type === 'UNLISTED' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';
  return (
    <div className="border-b border-slate-100 py-2 last:border-0">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">{a.displayName}</span>
        {hand && <span title="Hand raised">✋</span>}
        {a.role === 'COHOST' && <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-medium text-brand-700">Co-host</span>}
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${badge}`}>{TYPE_LABEL[a.type]}</span>
      </div>
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <span className="min-w-0 flex-1 truncate">{a.email}</span>
        {note && <span className="shrink-0">{note}</span>}
        {a.connectionState === 'RECONNECTING' && <span className="shrink-0 text-amber-700">Reconnecting</span>}
      </div>
      {children}
    </div>
  );
}
