'use client';

import '@livekit/components-styles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CarouselLayout,
  ConnectionStateToast,
  ControlBar,
  FocusLayout,
  FocusLayoutContainer,
  GridLayout,
  LayoutContextProvider,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  isTrackReference,
  useDataChannel,
  useLocalParticipant,
  useMaybeTrackRefContext,
  useParticipantAttributes,
  useTracks,
} from '@livekit/components-react';
import { DisconnectReason, Track } from 'livekit-client';
import type { DeviceChoices, MediaGrant } from '@/lib/live';
import { joinUrl } from '@/lib/meetings';
import { AttendanceSheet } from '@/components/AttendanceSheet';
import { ChatPanel, PanelShell, ParticipantPeoplePanel, StaffPeoplePanel } from './RoomPanels';
import { RoomApi, RoomApiContext, useAttributeMap, useChat, useMyRole, useRoomApi, useRoomState, useRoster } from './roomHooks';

export type LeaveReason = 'left' | 'ended' | 'removed' | 'duplicate' | 'lost';

function toLeaveReason(r?: DisconnectReason): LeaveReason {
  switch (r) {
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return 'ended';
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'removed';
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'duplicate';
    case DisconnectReason.CLIENT_INITIATED:
      return 'left';
    default:
      return 'lost';
  }
}

/** The live video room: header, video stage with controls, side panels. */
export function MeetingRoom({
  grant,
  devices,
  canScreenShare,
  api,
  title,
  shareCode,
  onLeave,
}: {
  grant: MediaGrant;
  devices: DeviceChoices;
  canScreenShare: boolean;
  api: RoomApi;
  title: string;
  /** Join code to copy (host view only). */
  shareCode?: string;
  onLeave: (reason: LeaveReason) => void;
}) {
  // Callers may pass a new object each render; keep one stable API object per meeting.
  const apiRef = useRef(api);
  apiRef.current = api;
  const stableApi = useMemo<RoomApi>(
    () => ({ meetingId: api.meetingId, call: (path, init) => apiRef.current.call(path, init) }),
    [api.meetingId],
  );
  return (
    <RoomApiContext.Provider value={stableApi}>
      <LiveKitRoom
        serverUrl={grant.serverUrl}
        token={grant.token}
        connect
        audio={devices.micOn}
        video={devices.camOn}
        onDisconnected={(r) => onLeave(toLeaveReason(r))}
        data-lk-theme="default"
        // Inline: LiveKit's unlayered CSS (height: 100%) would override Tailwind utilities.
        style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}
      >
        <LayoutContextProvider>
          <RoomLayout title={title} shareCode={shareCode} canScreenShare={canScreenShare} />
        </LayoutContextProvider>
        <RoomAudioRenderer />
        <ConnectionStateToast />
      </LiveKitRoom>
    </RoomApiContext.Provider>
  );
}

type Panel = 'people' | 'chat' | 'attendance' | null;

function RoomLayout({ title, shareCode, canScreenShare }: { title: string; shareCode?: string; canScreenShare: boolean }) {
  const role = useMyRole();
  const staff = role === 'HOST' || role === 'COHOST';
  const api = useRoomApi();
  const [panel, setPanel] = useState<Panel>(null);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const chat = useChat(panel === 'chat');
  const { roster, reload } = useRoster(staff);
  const hands = useAttributeMap('hand');
  const handCount = Object.values(hands).filter(Boolean).length;
  const waiting = roster?.attendees.filter((a) => a.admission === 'WAITING').length ?? 0;

  const notify = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  // The host opens with the people panel; tell people when their role changes.
  const prevRole = useRef(role);
  useEffect(() => {
    if (role === 'HOST' && prevRole.current !== 'HOST') setPanel((p) => p ?? 'people');
    if (prevRole.current === 'PARTICIPANT' && role === 'COHOST') notify('You are now a co-host. You can admit people from the People panel.');
    if (prevRole.current === 'COHOST' && role === 'PARTICIPANT') {
      notify('You are no longer a co-host.');
      setPanel((p) => (p === 'attendance' ? null : p));
    }
    prevRole.current = role;
  }, [role, notify]);

  // Let staff know someone is waiting even when the panel is closed.
  const prevWaiting = useRef(0);
  useEffect(() => {
    if (staff && waiting > prevWaiting.current && panel !== 'people') notify(waiting === 1 ? 'Someone is waiting to join.' : `${waiting} people are waiting to join.`);
    prevWaiting.current = waiting;
  }, [waiting, staff, panel, notify]);

  const toggle = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));

  return (
    <>
      <Header title={title} shareCode={shareCode} notify={notify} />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1 p-2">
            <Stage />
            <Reactions />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 border-t border-white/10 px-3 py-2">
            <ControlBar
              // Icons only while a side panel takes space, so the bar stays on one line.
              variation={panel ? 'minimal' : 'verbose'}
              controls={{ chat: false, screenShare: canScreenShare, settings: false }}
              style={{ border: 0, padding: 0 }}
            />
            <HandButton notify={notify} />
            <ReactionPicker />
            <BarButton active={panel === 'chat'} onClick={() => toggle('chat')} badge={chat.unread}>
              Chat
            </BarButton>
            <BarButton active={panel === 'people'} onClick={() => toggle('people')} badge={staff ? waiting + handCount : handCount}>
              People
            </BarButton>
            {staff && (
              <BarButton active={panel === 'attendance'} onClick={() => toggle('attendance')}>
                Attendance
              </BarButton>
            )}
          </div>
        </div>
        {panel === 'chat' && <ChatPanel messages={chat.messages} send={chat.send} onClose={() => setPanel(null)} />}
        {panel === 'attendance' && staff && (
          <PanelShell title="Attendance" onClose={() => setPanel(null)}>
            <div className="flex-1 overflow-y-auto px-4 py-3">
              <AttendanceSheet call={api.call} pollMs={5000} compact />
            </div>
          </PanelShell>
        )}
        {panel === 'people' &&
          (staff ? (
            <StaffPeoplePanel roster={roster} reload={reload} onClose={() => setPanel(null)} notify={notify} />
          ) : (
            <ParticipantPeoplePanel onClose={() => setPanel(null)} />
          ))}
      </div>
      <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="rounded-lg bg-white px-4 py-2 text-sm text-ink shadow-lg">
            {t.text}
          </div>
        ))}
      </div>
    </>
  );
}

// ----------------------------------------------------------------- header

function Header({ title, shareCode, notify }: { title: string; shareCode?: string; notify: (t: string) => void }) {
  const role = useMyRole();
  const api = useRoomApi();
  const { chatEnabled, locked } = useRoomState();
  const [busy, setBusy] = useState(false);

  async function setting(changes: { locked?: boolean; chatEnabled?: boolean }, done: string) {
    setBusy(true);
    try {
      await api.call('/live/settings', { method: 'POST', body: JSON.stringify(changes) });
      notify(done);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    if (!confirm('End the meeting for everyone?')) return;
    setBusy(true);
    try {
      // The server closes the room; LiveKit then disconnects everyone.
      await api.call('/end', { method: 'POST' });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not end the meeting.');
      setBusy(false);
    }
  }

  async function copy() {
    if (!shareCode) return;
    await navigator.clipboard.writeText(joinUrl(shareCode));
    notify('Meeting link copied.');
  }

  const btn = 'rounded-lg border border-white/20 px-3 py-1.5 text-sm hover:bg-white/10 disabled:opacity-50';
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2.5 text-white">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-xs font-bold">NM</div>
      <span className="min-w-0 flex-1 truncate font-medium">
        {title}
        {locked && <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-xs text-amber-300">Locked</span>}
        {role === 'COHOST' && <span className="ml-2 rounded bg-brand-500/30 px-1.5 py-0.5 text-xs text-brand-100">Co-host</span>}
      </span>
      {role === 'HOST' && (
        <>
          {shareCode && (
            <button onClick={copy} className={btn}>
              Copy link
            </button>
          )}
          <button
            onClick={() => setting({ locked: !locked }, locked ? 'Meeting unlocked: people can ask to join again.' : 'Meeting locked: no new people can ask to join.')}
            disabled={busy}
            aria-pressed={locked}
            className={btn}
          >
            {locked ? 'Unlock' : 'Lock'}
          </button>
          <button
            onClick={() => setting({ chatEnabled: !chatEnabled }, chatEnabled ? 'Chat turned off for participants.' : 'Chat turned on.')}
            disabled={busy}
            aria-pressed={!chatEnabled}
            className={btn}
          >
            {chatEnabled ? 'Turn off chat' : 'Turn on chat'}
          </button>
          <button onClick={end} disabled={busy} className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium hover:bg-red-700 disabled:opacity-50">
            End for everyone
          </button>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------- bar controls

function BarButton({ active, badge, onClick, children, ...rest }: { active?: boolean; badge?: number; onClick: () => void; children: React.ReactNode } & React.HTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className="lk-button" aria-pressed={active} onClick={onClick} style={{ position: 'relative' }}>
      {children}
      {!!badge && badge > 0 && (
        <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-amber-500 px-1 text-center text-[11px] leading-5 font-semibold text-white">{badge}</span>
      )}
    </button>
  );
}

function HandButton({ notify }: { notify: (t: string) => void }) {
  const api = useRoomApi();
  const { localParticipant } = useLocalParticipant();
  const { attributes } = useParticipantAttributes({ participant: localParticipant });
  const raised = !!attributes?.hand;
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      await api.call('/live/hand', { method: 'POST', body: JSON.stringify({ raised: !raised }) });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <BarButton active={raised} onClick={toggle} aria-disabled={busy}>
      ✋ {raised ? 'Lower hand' : 'Raise hand'}
    </BarButton>
  );
}

// -------------------------------------------------------------- reactions

const REACTIONS = ['👍', '👏', '❤️', '😂', '😮', '🎉'] as const;

interface FloatingReaction {
  id: number;
  emoji: string;
  name: string;
  left: number;
}

const reactionBus = new EventTarget();

function ReactionPicker() {
  const { send } = useDataChannel('reaction');
  const { localParticipant } = useLocalParticipant();
  const [open, setOpen] = useState(false);
  const last = useRef(0);
  async function react(emoji: string) {
    if (Date.now() - last.current < 600) return; // gentle rate limit
    last.current = Date.now();
    reactionBus.dispatchEvent(new CustomEvent('reaction', { detail: { emoji, name: localParticipant.name || 'You' } }));
    await send(new TextEncoder().encode(JSON.stringify({ emoji })), { reliable: false, topic: 'reaction' });
  }
  return (
    <div className="relative">
      <BarButton active={open} onClick={() => setOpen((o) => !o)}>
        😊 React
      </BarButton>
      {open && (
        <div className="absolute bottom-full left-1/2 mb-2 flex -translate-x-1/2 gap-1 rounded-full bg-neutral-800 p-1.5 shadow-lg" role="menu">
          {REACTIONS.map((e) => (
            <button key={e} role="menuitem" aria-label={`React ${e}`} onClick={() => react(e)} className="rounded-full px-1.5 text-2xl transition hover:scale-125">
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Emojis floating up over the stage, with who sent them. */
function Reactions() {
  const [items, setItems] = useState<FloatingReaction[]>([]);
  const show = useCallback((emoji: string, name: string) => {
    if (!(REACTIONS as readonly string[]).includes(emoji)) return; // only known emojis
    const id = Date.now() + Math.random();
    setItems((list) => [...list.slice(-20), { id, emoji, name, left: 5 + Math.random() * 20 }]);
    setTimeout(() => setItems((list) => list.filter((x) => x.id !== id)), 3500);
  }, []);

  useDataChannel('reaction', (msg) => {
    if (!msg.from) return;
    try {
      const { emoji } = JSON.parse(new TextDecoder().decode(msg.payload));
      show(String(emoji), msg.from.name || 'Someone');
    } catch {
      /* ignore */
    }
  });

  useEffect(() => {
    const onLocal = (e: Event) => {
      const { emoji, name } = (e as CustomEvent).detail;
      show(emoji, name);
    };
    reactionBus.addEventListener('reaction', onLocal);
    return () => reactionBus.removeEventListener('reaction', onLocal);
  }, [show]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {items.map((r) => (
        <div key={r.id} className="nm-float absolute bottom-4 flex flex-col items-center" style={{ left: `${r.left}%` }}>
          <span className="text-4xl">{r.emoji}</span>
          <span className="mt-0.5 max-w-28 truncate rounded bg-black/60 px-1.5 text-[11px] text-white">{r.name}</span>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ stage

/** Grid of everyone; switches to a focus layout while someone shares a screen. */
function Stage() {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const screen = useMemo(() => tracks.find((t) => isTrackReference(t) && t.source === Track.Source.ScreenShare), [tracks]);

  if (screen) {
    return (
      <FocusLayoutContainer style={{ height: '100%' }}>
        <CarouselLayout tracks={tracks.filter((t) => t !== screen)}>
          <Tile />
        </CarouselLayout>
        <FocusLayout trackRef={screen} />
      </FocusLayoutContainer>
    );
  }
  return (
    <GridLayout tracks={tracks}>
      <Tile />
    </GridLayout>
  );
}

/** A participant tile with a raised-hand and role badge on top. */
function Tile() {
  const ref = useMaybeTrackRefContext();
  const { attributes } = useParticipantAttributes({ participant: ref?.participant });
  const role = attributes?.role;
  return (
    <div style={{ position: 'relative', height: '100%', width: '100%' }}>
      <ParticipantTile style={{ height: '100%' }} />
      <div className="pointer-events-none absolute left-2 top-2 flex gap-1.5">
        {attributes?.hand && <span className="rounded-md bg-amber-400 px-1.5 py-0.5 text-sm" title="Hand raised">✋</span>}
        {(role === 'HOST' || role === 'COHOST') && (
          <span className="rounded-md bg-black/60 px-1.5 py-0.5 text-xs text-white">{role === 'HOST' ? 'Host' : 'Co-host'}</span>
        )}
      </div>
    </div>
  );
}
