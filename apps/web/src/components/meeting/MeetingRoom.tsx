'use client';

import '@livekit/components-styles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ConnectionStateToast,
  DisconnectButton,
  LayoutContextProvider,
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useDataChannel,
  useTrackToggle,
  useLocalParticipant,
  useParticipantAttributes,
  useParticipants,
  useRoomContext,
} from '@livekit/components-react';
import { DisconnectReason, RoomEvent, Track, facingModeFromLocalTrack, type LocalVideoTrack, type RoomOptions } from 'livekit-client';
import type { DeviceChoices, MediaGrant } from '@/lib/live';
import { ROLE_LABEL } from '@/lib/live';
import { joinUrl } from '@/lib/meetings';
import { AttendanceSheet } from '@/components/AttendanceSheet';
import { ChatPanel, PanelShell, ParticipantPeoplePanel, StaffPeoplePanel } from './RoomPanels';
import { RoomApi, RoomApiContext, useAttributeMap, useChat, useMyRole, useRoomApi, useRoomState, useRoster, type ChatMessage } from './roomHooks';import { AUDIO, IS_PHONE, VIDEO, deviceErrorText } from './useLocalMedia';
import { FaHand } from 'react-icons/fa6';
import {
  FiCheck,
  FiChevronUp,
  FiClipboard,
  FiClock,
  FiCornerUpLeft,
  FiLock,
  FiMessageSquare,
  FiMic,
  FiMicOff,
  FiMoreHorizontal,
  FiUsers,
  FiVideo,
  FiVideoOff,
  FiX,
} from 'react-icons/fi';
import { MdCallEnd, MdOutlineCameraswitch, MdScreenShare, MdStopScreenShare } from 'react-icons/md';
import { HandsQueue } from './HandsQueue';
import { FiBarChart2, FiHelpCircle } from 'react-icons/fi';
import { BsEasel } from 'react-icons/bs';
import { AnnotationProvider } from './Annotation';
import { PollsPanel, usePolls } from './PollsPanel';
import { QaPanel, useQuestions } from './QaPanel';
import { Whiteboard } from './Whiteboard';
import {
  FullscreenButton,
  FullscreenProvider,
  FullscreenTip,
  ImmersiveStage,
  MiniWindowButton,
  PinProvider,
  PipProvider,
  Stage,
  useFullscreen,
  usePip,
} from './Stage';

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

// Phones on mobile data: send several qualities and only receive what fits on screen.
const ROOM_OPTIONS: RoomOptions = {
  // Keep receiving video when the page is in the background: the mini window shows it.
  adaptiveStream: { pauseVideoInBackground: false },
  // LiveKit would hang up when the phone puts Chrome in the background
  // (mini window, Home button). StayConnected only hangs up when the tab closes.
  disconnectOnPageLeave: false,
  dynacast: true,
  // Phones cap their upload so a weak mobile connection is not flooded.
  publishDefaults: IS_PHONE
    ? {
        simulcast: true,
        videoEncoding: { maxBitrate: 900_000, maxFramerate: 24 },
      }
    : { simulcast: true },
  audioCaptureDefaults: AUDIO,
  videoCaptureDefaults: VIDEO,
};

/** Screen sharing works in desktop browsers only. */
function screenShareSupported() {
  if (typeof navigator === 'undefined') return false;
  return !!navigator.mediaDevices?.getDisplayMedia && !IS_PHONE;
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
  /**
   * What the person chose on the device check. The page must have released
   * its preview tracks: the room opens the mic/camera itself once connected.
   */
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
    () => ({
      meetingId: api.meetingId,
      call: (path, init) => apiRef.current.call(path, init),
    }),
    [api.meetingId],
  );
  // Read once: LiveKit turns the devices on at connect; later toggles happen in the room.
  const [initial] = useState(devices);
  return (
    <RoomApiContext.Provider value={stableApi}>
      <LiveKitRoom
        serverUrl={grant.serverUrl}
        token={grant.token}
        connect
        // Opened by LiveKit as soon as the room is connected (capture options in ROOM_OPTIONS).
        audio={initial.micOn}
        video={initial.camOn}
        options={ROOM_OPTIONS}
        onDisconnected={(r) => onLeave(toLeaveReason(r))}
        data-lk-theme="default"
        // Inline: LiveKit's unlayered CSS (height: 100%) would override Tailwind utilities.
        style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}
      >
        <KeepScreenAwake />
        <LayoutContextProvider>
          <FullscreenProvider>
            <RoomLayout
              title={title}
              shareCode={shareCode}
              canScreenShare={canScreenShare && screenShareSupported()}
              hasAttendance={grant.meeting.hasAttendance !== false}
              scheduledEnd={grant.meeting.scheduledEnd ?? null}
              meetingId={grant.meeting.id}
            />
          </FullscreenProvider>
        </LayoutContextProvider>
        <RoomAudioRenderer />
        {/* Phones may block sound until the person taps once. */}
        <StartAudio
          label="Tap to turn on sound"
          style={{
            position: 'fixed',
            left: '50%',
            top: '40%',
            transform: 'translateX(-50%)',
            zIndex: 60,
            background: 'var(--color-brand-600, #ea5f0c)',
            color: 'white',
            padding: '0.85rem 1.4rem',
            borderRadius: '9999px',
            fontWeight: 600,
            boxShadow: '0 10px 25px rgba(0,0,0,.35)',
          }}
        />
        <ConnectionStateToast />
      </LiveKitRoom>
    </RoomApiContext.Provider>
  );
}

/**
 * Shows mic/camera failures instead of failing silently. A device that is
 * "busy" right after the preview let go of it gets one quiet retry first
 * (common on Android phones).
 */
function DeviceErrors({ notify }: { notify: (t: string) => void }) {
  const room = useRoomContext();
  useEffect(() => {
    const retried = new Set<string>();
    const onError = (e: Error, kind?: MediaDeviceKind) => {
      const isAudio = kind ? kind === 'audioinput' : /audio|microphone/i.test(e.message);
      const key = isAudio ? 'audio' : 'video';
      if ((e.name === 'NotReadableError' || e.name === 'AbortError') && !retried.has(key)) {
        retried.add(key);
        setTimeout(() => {
          const lp = room.localParticipant;
          (isAudio ? lp.setMicrophoneEnabled(true) : lp.setCameraEnabled(true)).catch(() => {});
        }, 800);
        return;
      }
      notify(deviceErrorText(e, isAudio ? 'audio' : 'video'));
    };
    room.on(RoomEvent.MediaDevicesError, onError);
    return () => {
      room.off(RoomEvent.MediaDevicesError, onError);
    };
  }, [room, notify]);
  return null;
}

/**
 * Phones only play sound after a tap on the page. Any tap in the room turns
 * sound on, so nobody depends on finding the "Tap to turn on sound" button.
 */
function UnlockAudio() {
  const room = useRoomContext();
  useEffect(() => {
    const unlock = () => {
      if (!room.canPlaybackAudio) room.startAudio().catch(() => {});
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    return () => {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
    };
  }, [room]);
  return null;
}

/**
 * Keeps the call going while Chrome is in the background on a phone.
 * LiveKit hangs up on the browser's "freeze" signal (sent when the app is
 * left) even with disconnectOnPageLeave off, so that signal is stopped here.
 * The call only ends when the page is really closed, or with Leave.
 */
function StayConnected() {
  const room = useRoomContext();
  useEffect(() => {
    const leave = (room as unknown as { onPageLeave?: EventListener }).onPageLeave;
    const unhook = () => leave && window.removeEventListener('freeze', leave);
    unhook();
    room.on(RoomEvent.Connected, unhook);
    room.on(RoomEvent.Reconnected, unhook);
    // Backup: our listener runs first and stops LiveKit's from seeing it.
    const block = (e: Event) => e.stopImmediatePropagation();
    window.addEventListener('freeze', block, true);
    // Tab really closed (not just hidden or kept in the back/forward cache).
    const onHide = (e: PageTransitionEvent) => {
      if (!e.persisted) void room.disconnect();
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      room.off(RoomEvent.Connected, unhook);
      room.off(RoomEvent.Reconnected, unhook);
      window.removeEventListener('freeze', block, true);
      window.removeEventListener('pagehide', onHide);
    };
  }, [room]);
  return null;
}

/** Asks before the tab is closed or the site is left by accident (Leave ends the meeting properly). */
function LeaveWarning() {
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  return null;
}

/**
 * The phone's Back button must not drop the person out of the class.
 * An extra history entry (same address) is kept on top while in the room;
 * Back only removes it, and we put it back. Then the meeting goes into the
 * mini window if the browser allows it, otherwise a small sheet asks:
 * stay, mini window, or leave. Only the Leave button really leaves.
 */
function BackGuard() {
  const pip = usePip();
  const room = useRoomContext();
  const [asking, setAsking] = useState(false);
  const tryEnter = useRef(pip.tryEnter);
  tryEnter.current = pip.tryEnter;

  useEffect(() => {
    const trap = () => window.history.pushState({ nmTrap: true }, '', window.location.href);
    if (!window.history.state?.nmTrap) trap();
    const onBack = () => {
      if (window.history.state?.nmTrap) return; // moved forward onto our own entry
      trap();
      void tryEnter.current().then((ok) => {
        if (!ok) setAsking(true);
      });
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

  if (!asking) return null;
  const btn = 'w-full rounded-xl px-4 py-3 text-sm font-semibold';
  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Leave the meeting?"
    >
      <div className="nm-pop w-full max-w-sm rounded-2xl bg-white p-4 text-ink shadow-2xl" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
        <h2 className="text-base font-semibold">You are still in the meeting</h2>
        <p className="mt-1 text-sm text-slate-600">
          {pip.supported
            ? 'Open the mini window to keep watching while you use other apps. Your mic and camera stay as they are.'
            : 'Stay in the meeting, or leave it.'}
        </p>
        <div className="mt-4 space-y-2">
          {pip.supported && (
            <button
              className={`${btn} bg-brand-600 text-white`}
              onClick={() => {
                setAsking(false);
                pip.enter();
              }}
            >
              Open mini window
            </button>
          )}
          <button className={`${btn} bg-slate-100`} onClick={() => setAsking(false)}>
            Stay in the meeting
          </button>
          <button
            className={`${btn} text-red-600 hover:bg-red-50`}
            onClick={() => {
              setAsking(false);
              void room.disconnect();
            }}
          >
            Leave meeting
          </button>
        </div>
      </div>
    </div>
  );
}

/** Stops the phone screen from sleeping during the class (where supported). */
function KeepScreenAwake() {
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: 'screen') => Promise<Sentinel> };
    };
    if (!nav.wakeLock) return;
    let lock: Sentinel | null = null;
    const acquire = () => {
      if (document.visibilityState === 'visible')
        nav
          .wakeLock!.request('screen')
          .then((l) => (lock = l))
          .catch(() => {});
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      lock?.release().catch(() => {});
    };
  }, []);
  return null;
}

type Panel = 'people' | 'chat' | 'attendance' | 'polls' | 'qa' | null;

interface ChatPopup {
  id: string;
  name: string;
  role: string;
  body: string;
  /** chat: a message. ask: a new Q&A question (host/co-hosts). answer: a reply to a question (everyone). */
  kind?: 'chat' | 'ask' | 'answer';
  /** ask/answer: the question's id. */
  qid?: string;
  /** answer: the question being answered. */
  question?: string;
  /** answer: it was my question. */
  mine?: boolean;
}

function RoomLayout({
  title,
  shareCode,
  canScreenShare,
  hasAttendance,
  scheduledEnd,
  meetingId,
}: {
  title: string;
  shareCode?: string;
  canScreenShare: boolean;
  hasAttendance: boolean;
  scheduledEnd: string | null;
  meetingId: string;
}) {
  const role = useMyRole();
  const staff = role === 'HOST' || role === 'COHOST';
  const marksAttendance = staff && hasAttendance;
  const api = useRoomApi();
  const [panel, setPanel] = useState<Panel>(null);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [popups, setPopups] = useState<ChatPopup[]>([]);
  // The popup being replied to stays until the reply is sent or closed.
  const replyingRef = useRef<string | null>(null);
  const dismissPopup = useCallback((id: string) => {
    if (replyingRef.current === id) replyingRef.current = null;
    setPopups((l) => l.filter((p) => p.id !== id));
  }, []);

  const staffRef = useRef(staff);
  staffRef.current = staff;

  // "Mute all": participants are told when their microphone is locked and when it is free again.
  const { micsOff } = useRoomState();
  const micsOffSeen = useRef<boolean | null>(null);
  useEffect(() => {
    const before = micsOffSeen.current;
    micsOffSeen.current = micsOff;
    if (staff || before === micsOff || (before === null && !micsOff)) return;
    notify(micsOff ? 'The host muted everyone. You can’t turn your microphone on until they unmute everyone.' : 'The host unmuted everyone. You can turn your microphone on now.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [micsOff, staff]);
  // While chat is closed, messages pop up: the host and co-hosts see everyone's,
  // participants see the ones from the host or a co-host.
  const onIncoming = useCallback((m: ChatMessage) => {
    if (panelRef.current === 'chat') return;
    if (!staffRef.current && m.from.role !== 'HOST' && m.from.role !== 'COHOST') return;
    // Only the newest message is shown; an older one stays only while someone is replying to it.
    setPopups((list) => [
      // Q&A pop-ups stay; of the chat ones only the one being replied to.
      ...list.filter((p) => p.id !== m.id && (p.id === replyingRef.current || p.kind === 'ask' || p.kind === 'answer')),
      { id: m.id, kind: 'chat' as const, name: m.from.name, role: m.from.role, body: m.body },
    ]);
    const hide = () => {
      if (replyingRef.current === m.id) return void setTimeout(hide, 2000);
      setPopups((list) => list.filter((p) => p.id !== m.id));
    };
    setTimeout(hide, 8000);
  }, []);

  const chat = useChat(panel === 'chat', onIncoming);
  const { roster, reload } = useRoster(staff);
  const hands = useAttributeMap('hand');
  const handCount = Object.values(hands).filter(Boolean).length;
  const waiting = roster?.attendees.filter((a) => a.admission === 'WAITING').length ?? 0;

  const notify = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), text.length > 80 ? 9000 : 4000);
  }, []);

  // The host opens with the people panel on wide screens; tell people when their role changes.
  const prevRole = useRef(role);
  useEffect(() => {
    if (role === 'HOST' && prevRole.current !== 'HOST' && window.matchMedia('(min-width: 768px)').matches) setPanel((p) => p ?? 'people');
    if (prevRole.current === 'PARTICIPANT' && role === 'COHOST') notify('You are now a co-host. You can admit people from People.');
    if (prevRole.current === 'COHOST' && role === 'PARTICIPANT') {
      notify('You are no longer a co-host.');
      setPanel((p) => (p === 'attendance' ? null : p));
    }
    prevRole.current = role;
  }, [role, notify]);

  // Let staff know someone is waiting even when the panel is closed.
  const prevWaiting = useRef(0);
  useEffect(() => {
    if (staff && waiting > prevWaiting.current && panel !== 'people')
      notify(waiting === 1 ? 'Someone is waiting to join.' : `${waiting} people are waiting to join.`);
    prevWaiting.current = waiting;
  }, [waiting, staff, panel, notify]);

  useEffect(() => {
    if (panel === 'chat') setPopups((l) => l.filter((p) => p.kind === 'ask' || p.kind === 'answer'));
    if (panel === 'qa') setPopups((l) => l.filter((p) => p.kind !== 'ask' && p.kind !== 'answer'));
  }, [panel]);

  const toggle = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));
  const peopleBadge = staff ? waiting + handCount : handCount;

  // Polls: a participant hears about a new question and gets the panel opened.
  const polls = usePolls((question) => {
    if (staffRef.current) return;
    notify(`New question: ${question.length > 60 ? `${question.slice(0, 60)}…` : question}`);
    setPanel((p) => p ?? 'polls');
  });
  // Q&A: the host and co-hosts hear about new questions while the panel is closed.
  // Q&A pop-ups: new questions for the host and co-hosts, replies for everyone else.
  const { localParticipant } = useLocalParticipant();
  const myAttendeeId = localParticipant.attributes?.attendeeId;
  const qa = useQuestions((e) => {
    if (panelRef.current === 'qa') return;
    const show = (p: ChatPopup, ms: number) => {
      // At most three on screen; the one being replied to always stays.
      setPopups((list) => {
        const next = [...list.filter((x) => x.id !== p.id), p];
        while (next.length > 3) {
          const i = next.findIndex((x) => x.id !== replyingRef.current);
          if (i < 0) break;
          next.splice(i, 1);
        }
        return next;
      });
      const hide = () => {
        if (replyingRef.current === p.id) return void setTimeout(hide, 2000);
        setPopups((list) => list.filter((x) => x.id !== p.id));
      };
      setTimeout(hide, ms);
    };
    if (e.kind === 'asked' && staffRef.current) show({ id: `ask:${e.id}`, kind: 'ask', qid: e.id, name: e.name, role: 'PARTICIPANT', body: e.body }, 12000);
    if (e.kind === 'answered' && !staffRef.current) {
      const mine = !!myAttendeeId && e.askerId === myAttendeeId;
      show({ id: `ans:${e.id}`, kind: 'answer', qid: e.id, name: e.by, role: 'HOST', body: e.answer, question: e.question, mine }, mine ? 15000 : 10000);
    }
  });
  const { board } = useRoomState();
  async function toggleBoard() {
    try {
      await api.call('/live/board', { method: 'POST', body: JSON.stringify({ open: !board }) });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not open the whiteboard.');
    }
  }

  // Phone full screen: the controls float over the video and hide after a
  // few seconds; a tap on the video brings them back.
  const { immersive } = useFullscreen();
  const [controlsShown, setControlsShown] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const keepOpen = !!panel || popups.length > 0;
  const showControls = useCallback(() => {
    setControlsShown(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsShown(false), 4500);
  }, []);
  useEffect(() => {
    if (immersive && !keepOpen) showControls();
    else {
      clearTimeout(hideTimer.current);
      setControlsShown(true);
    }
    return () => clearTimeout(hideTimer.current);
  }, [immersive, keepOpen, showControls]);
  const shown = !immersive || controlsShown || keepOpen;
  const floating = (edge: 'top' | 'bottom') =>
    `absolute inset-x-0 ${edge}-0 z-30 transition-opacity duration-300 ${edge === 'top' ? 'bg-gradient-to-b' : 'bg-gradient-to-t'} from-black/75 via-black/35 to-transparent ${shown ? '' : 'pointer-events-none opacity-0'}`;

  return (
    <PinProvider notify={notify}>
      <PipProvider title={title} notify={notify}>
       <AnnotationProvider>
        <DeviceErrors notify={notify} />
        <UnlockAudio />
        <LeaveWarning />
        <StayConnected />
        <BackGuard />
        {staff && scheduledEnd && <OvertimeNotice meetingId={meetingId} scheduledEnd={scheduledEnd} host={role === 'HOST'} notify={notify} />}
        <div
          className={immersive ? floating('top') : undefined}
          style={immersive ? { paddingTop: 'env(safe-area-inset-top)' } : undefined}
          onPointerDown={immersive ? showControls : undefined}
        >
          <div className={immersive ? undefined : 'nm-topbar'}>
            <Header title={title} shareCode={shareCode} notify={notify} overlay={immersive} />
          </div>
        </div>
        <div className="relative flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              className={immersive ? 'relative z-10 min-h-0 flex-1' : 'relative min-h-0 flex-1 p-1.5 sm:p-3'}
              onClick={immersive ? () => (controlsShown ? setControlsShown(false) : showControls()) : undefined}
            >
              {board ? (
                <div className={`h-full ${immersive ? 'bg-slate-100 p-2 pt-16' : ''}`}>
                  <Whiteboard notify={notify} />
                </div>
              ) : immersive ? (
                <ImmersiveStage controlsShown={shown} />
              ) : (
                <Stage />
              )}
              {!immersive && !board && <FullscreenTip />}
              <HandsQueue notify={notify} top={immersive} />
              <Reactions />
              <ChatPopups
                lifted={immersive && shown}
                popups={popups}
                send={chat.send}
                answer={async (qid, text) => {
                  await api.call(`/qa/${qid}/answer`, { method: 'POST', body: JSON.stringify({ answered: true, ...(text ? { answer: text } : {}) }) });
                  qa.reload();
                }}
                onOpen={(p) => setPanel(p.kind === 'ask' || p.kind === 'answer' ? 'qa' : 'chat')}
                onDismiss={dismissPopup}
                onReplying={(id) => (replyingRef.current = id)}
              />
            </div>
            <div
              className={`nm-dock-area flex justify-center px-2 ${immersive ? `${floating('bottom')} pt-10` : 'pt-1'}`}
              style={{
                paddingBottom: 'max(0.6rem, env(safe-area-inset-bottom))',
              }}
              onPointerDown={immersive ? showControls : undefined}
            >
              <div className="nm-dock nm-dock-inner flex items-center gap-1 rounded-[1.4rem] p-1.5 sm:gap-1.5 sm:p-2">
                {micsOff && !staff ? (
                  <MicLockedButton notify={notify} />
                ) : (
                  <MediaToggle
                    source={Track.Source.Microphone}
                    label="Mic"
                    spoken="Microphone"
                    on={<FiMic aria-hidden />}
                    off={<FiMicOff aria-hidden />}
                    onDeviceError={(e) => notify(deviceErrorText(e, 'audio'))}
                  />
                )}
                <CameraButton notify={notify} onDeviceError={(e) => notify(deviceErrorText(e, 'video'))} />
                {canScreenShare && (
                  <MediaToggle
                    source={Track.Source.ScreenShare}
                    label="Share"
                    spoken="Share screen"
                    on={<MdStopScreenShare aria-hidden />}
                    off={<MdScreenShare aria-hidden />}
                    captureOptions={{ audio: true, selfBrowserSurface: 'exclude' }}
                    onDeviceError={(e) =>
                      notify(e.name === 'NotAllowedError' ? 'Screen sharing was cancelled or blocked.' : `Could not share the screen (${e.message}).`)
                    }
                  />
                )}
                <span className="nm-sep" aria-hidden />
                <HandButton notify={notify} />
                <div className="hidden sm:block">
                  <ReactionPicker />
                </div>
                <span className="nm-sep" aria-hidden />
                <BarButton label="Chat" active={panel === 'chat'} onClick={() => toggle('chat')} badge={chat.unread}>
                  <FiMessageSquare className="text-lg" aria-hidden />
                </BarButton>
                <BarButton label="People" active={panel === 'people'} onClick={() => toggle('people')} badge={peopleBadge}>
                  <FiUsers className="text-lg" aria-hidden />
                </BarButton>
                {/* Classroom tools get their own buttons on wide screens; otherwise they live in More. */}
                <div className="hidden xl:block">
                  <BarButton label="Polls" active={panel === 'polls'} onClick={() => toggle('polls')} badge={staff ? 0 : polls.waiting}>
                    <FiBarChart2 className="text-lg" aria-hidden />
                  </BarButton>
                </div>
                <div className="hidden xl:block">
                  <BarButton label="Q&A" active={panel === 'qa'} onClick={() => toggle('qa')} badge={staff ? qa.open : 0}>
                    <FiHelpCircle className="text-lg" aria-hidden />
                  </BarButton>
                </div>
                {staff && (
                  <div className="hidden xl:block">
                    <BarButton label="Board" active={board} onClick={() => void toggleBoard()}>
                      <BsEasel className="text-lg" aria-hidden />
                    </BarButton>
                  </div>
                )}
                {marksAttendance && (
                  <div className="hidden xl:block">
                    <BarButton label="Attendance" active={panel === 'attendance'} onClick={() => toggle('attendance')}>
                      <FiClipboard className="text-lg" aria-hidden />
                    </BarButton>
                  </div>
                )}
                <MoreMenu
                  staff={marksAttendance}
                  onAttendance={() => toggle('attendance')}
                  extra={[
                    { key: 'polls', label: 'Polls & quiz', icon: <FiBarChart2 />, badge: staff ? 0 : polls.waiting, onClick: () => toggle('polls') },
                    { key: 'qa', label: 'Q&A', icon: <FiHelpCircle />, badge: staff ? qa.open : 0, onClick: () => toggle('qa') },
                    ...(staff ? [{ key: 'board', label: board ? 'Close whiteboard' : 'Whiteboard', icon: <BsEasel />, badge: 0, onClick: () => void toggleBoard() }] : []),
                  ]}
                  badge={staff ? qa.open : polls.waiting}
                />
                <span className="nm-sep" aria-hidden />
                <DisconnectButton className="nm-ctl nm-leave" aria-label="Leave meeting">
                  <MdCallEnd className="text-xl" aria-hidden />
                  <span className="nm-ctl-label">Leave</span>
                </DisconnectButton>
              </div>
            </div>
          </div>
          {panel === 'chat' && <ChatPanel messages={chat.messages} send={chat.send} onClose={() => setPanel(null)} />}
          {panel === 'polls' && <PollsPanel polls={polls.polls} reload={polls.reload} onClose={() => setPanel(null)} notify={notify} />}
          {panel === 'qa' && <QaPanel questions={qa.questions} reload={qa.reload} onClose={() => setPanel(null)} notify={notify} />}
          {panel === 'attendance' && marksAttendance && (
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
        <div
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 flex w-[min(92vw,26rem)] -translate-x-1/2 flex-col items-center gap-2"
          role="status"
          aria-live="polite"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="nm-toast rounded-2xl bg-slate-900/90 px-4 py-2.5 text-center text-sm font-medium text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md"
            >
              {t.text}
            </div>
          ))}
        </div>
       </AnnotationProvider>
      </PipProvider>
    </PinProvider>
  );
}

// ------------------------------------------------------------ chat popups

/**
 * Host/co-host messages shown over the video, bottom left, see-through with
 * white text (like captions). Reply answers right there without opening chat.
 */
/**
 * Once the scheduled end time passes, the host and co-hosts get one notice.
 * Nothing ends by itself: the meeting carries on until the host ends it.
 * Shown once per meeting in this browser (a rejoin does not repeat it).
 */
function OvertimeNotice({ meetingId, scheduledEnd, host, notify }: { meetingId: string; scheduledEnd: string; host: boolean; notify: (t: string) => void }) {
  const api = useRoomApi();
  const key = `nm-overtime-${meetingId}`;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let seen = false;
    try {
      seen = sessionStorage.getItem(key) === '1';
    } catch {
      /* storage blocked: show it once for this page */
    }
    if (seen) return;
    const show = () => {
      setOpen(true);
      try {
        sessionStorage.setItem(key, '1');
      } catch {
        /* ignore */
      }
    };
    const left = new Date(scheduledEnd).getTime() - Date.now();
    if (left <= 0) {
      show();
      return;
    }
    // Timers longer than ~24 days overflow; a meeting is never that long.
    const t = setTimeout(show, Math.min(left, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [key, scheduledEnd]);

  if (!open) return null;
  async function end() {
    if (!confirm('End the meeting for everyone?')) return;
    setBusy(true);
    try {
      await api.call('/end', { method: 'POST' });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not end the meeting.');
      setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="nm-overtime-title">
      <div className="nm-pop w-full max-w-sm rounded-2xl bg-white p-5 text-ink shadow-2xl">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-xl text-brand-600" aria-hidden>
          <FiClock />
        </div>
        <h2 id="nm-overtime-title" className="text-lg font-semibold">
          Scheduled time is over
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          This meeting was planned to end at {new Date(scheduledEnd).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. It keeps running until{' '}
          {host ? 'you end it' : 'the host ends it'}.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          {host && (
            <button type="button" disabled={busy} onClick={end} className="rounded-lg px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50">
              End meeting
            </button>
          )}
          <button type="button" autoFocus onClick={() => setOpen(false)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            Continue meeting
          </button>
        </div>
      </div>
    </div>
  );
}

function ChatPopups({
  popups,
  send,
  answer,
  onOpen,
  onDismiss,
  onReplying,
  lifted,
}: {
  popups: ChatPopup[];
  /** Sit above the floating controls (phone full screen). */
  lifted?: boolean;
  send: (body: string) => Promise<void>;
  /** Answer a Q&A question (empty text: just mark it answered). */
  answer: (qid: string, text: string) => Promise<void>;
  onOpen: (p: ChatPopup) => void;
  onDismiss: (id: string) => void;
  onReplying: (id: string | null) => void;
}) {
  const { chatEnabled } = useRoomState();
  const role = useMyRole();
  const canSend = chatEnabled || role !== 'PARTICIPANT';
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startReply = (id: string) => {
    setReplyTo(id);
    setText('');
    setError(null);
    onReplying(id);
  };
  const stopReply = () => {
    setReplyTo(null);
    onReplying(null);
  };

  // The popup went away (e.g. chat opened): close the reply box too.
  useEffect(() => {
    if (replyTo && !popups.some((p) => p.id === replyTo)) {
      setReplyTo(null);
      onReplying(null);
    }
  }, [popups, replyTo, onReplying]);

  async function submit(e: React.FormEvent, p: ChatPopup) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      if (p.kind === 'ask') await answer(p.qid!, body);
      else await send(`@${p.name} ${body}`);
      stopReply();
      onDismiss(p.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  }

  if (popups.length === 0) return null;
  return (
    <div
      className={`absolute left-2 z-30 flex w-[min(24rem,calc(100%-1rem))] flex-col gap-2 ${lifted ? 'bottom-28' : 'bottom-2'}`}
      aria-live="polite"
      onClick={(e) => e.stopPropagation()}
    >
      {popups.map((p) => (
        <div key={p.id} className="nm-pop rounded-xl bg-black/45 p-3 text-sm text-white shadow-lg ring-1 ring-white/10 backdrop-blur-md">
          <div className="flex items-start gap-2">
            <button
              className="min-w-0 flex-1 text-left"
              onClick={() => onOpen(p)}
              aria-label={p.kind === 'ask' ? `Question from ${p.name}. Open Q&A` : p.kind === 'answer' ? 'Answer to a question. Open Q&A' : `Message from ${p.name}. Open chat`}
            >
              {p.kind === 'ask' || p.kind === 'answer' ? (
                <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-brand-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-night">
                  <FiHelpCircle aria-hidden /> {p.kind === 'ask' ? 'New question' : p.mine ? 'Your question was answered' : 'Q&A answered'}
                </span>
              ) : null}
              {p.kind === 'answer' && p.question && (
                <span className="mb-1 line-clamp-2 block break-words text-xs italic text-white/70">“{p.question}”</span>
              )}
              <span className="flex items-baseline gap-1.5">
                <span className="truncate font-semibold">{p.name}</span>
                <span className="shrink-0 text-[11px] font-medium text-white/70">
                  {p.kind === 'answer' ? 'answered' : (ROLE_LABEL[p.role as keyof typeof ROLE_LABEL] ?? '')}
                </span>
              </span>
              <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap break-words text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,.6)]">
                {p.body || (p.kind === 'answer' ? 'Answered in class.' : '')}
              </span>
            </button>
            <button onClick={() => onDismiss(p.id)} aria-label="Dismiss" className="-m-1 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white">
              <FiX aria-hidden />
            </button>
          </div>
          {p.kind === 'answer' ? null : p.kind === 'ask' || canSend ? (
            replyTo === p.id ? (
              <form onSubmit={(e) => submit(e, p)} className="mt-2 flex gap-2">
                <input
                  autoFocus
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && stopReply()}
                  maxLength={1000}
                  placeholder={p.kind === 'ask' ? 'Type the answer' : `Reply to ${p.name}`}
                  aria-label={p.kind === 'ask' ? `Answer ${p.name}'s question` : `Reply to ${p.name}`}
                  className="min-w-0 flex-1 rounded-lg border border-white/25 bg-white/10 px-3 py-2 text-base text-white placeholder:text-white/50 focus:border-white/60 focus:outline-none sm:text-sm"
                />
                <button
                  type="submit"
                  disabled={sending || !text.trim()}
                  className="rounded-lg bg-white/90 px-3 py-2 text-sm font-semibold text-ink disabled:opacity-50"
                >
                  {sending ? '…' : 'Send'}
                </button>
              </form>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => startReply(p.id)}
                  className="rounded-lg border border-white/30 px-3 py-1 text-xs font-medium text-white hover:bg-white/10"
                >
                  <FiCornerUpLeft className="inline" aria-hidden /> {p.kind === 'ask' ? 'Answer' : 'Reply'}
                </button>
                {p.kind === 'ask' && (
                  <button
                    onClick={async () => {
                      try {
                        await answer(p.qid!, '');
                        onDismiss(p.id);
                      } catch (err) {
                        setReplyTo(p.id);
                        setError(err instanceof Error ? err.message : 'Could not mark it answered.');
                      }
                    }}
                    className="rounded-lg bg-emerald-600/90 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-600"
                  >
                    <FiCheck className="inline" aria-hidden /> Answered in class
                  </button>
                )}
              </div>
            )
          ) : null}
          {error && replyTo === p.id && <p className="mt-1 text-xs text-red-300">{error}</p>}
        </div>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------- header

function Header({ title, shareCode, notify, overlay }: { title: string; shareCode?: string; notify: (t: string) => void; overlay?: boolean }) {
  const role = useMyRole();
  const api = useRoomApi();
  const { chatEnabled, locked } = useRoomState();
  const count = useParticipants().length;
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);

  async function setting(changes: { locked?: boolean; chatEnabled?: boolean }, done: string) {
    setBusy(true);
    setMenu(false);
    try {
      await api.call('/live/settings', {
        method: 'POST',
        body: JSON.stringify(changes),
      });
      notify(done);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    setMenu(false);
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
    setMenu(false);
    if (!shareCode) return;
    try {
      await navigator.clipboard.writeText(joinUrl(shareCode));
      notify('Meeting link copied.');
    } catch {
      prompt('Copy the meeting link:', joinUrl(shareCode));
    }
  }

  const actions =
    role === 'HOST' &&
    ([
      shareCode && { key: 'copy', label: 'Copy link', onClick: copy },
      {
        key: 'lock',
        label: locked ? 'Unlock meeting' : 'Lock meeting',
        onClick: () =>
          setting({ locked: !locked }, locked ? 'Meeting unlocked: people can ask to join again.' : 'Meeting locked: no new people can ask to join.'),
      },
      {
        key: 'chat',
        label: chatEnabled ? 'Turn off chat' : 'Turn on chat',
        onClick: () => setting({ chatEnabled: !chatEnabled }, chatEnabled ? 'Chat turned off for participants.' : 'Chat turned on.'),
      },
    ].filter(Boolean) as { key: string; label: string; onClick: () => void }[]);

  const btn = 'rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-medium hover:bg-white/20 disabled:opacity-50';
  const iconBtn = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20';
  return (
    <div className={`flex items-center gap-2 px-3 py-2 text-white sm:px-4 sm:py-2.5 ${overlay ? '' : 'border-b border-white/[0.06]'}`}>
      <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-xs font-bold shadow-lg sm:flex">
        NM
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold sm:text-base">{title}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/65">
          <span className="relative flex h-2 w-2" aria-hidden>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          <span>
            Live · {count} {count === 1 ? 'person' : 'people'}
          </span>
          {locked && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 text-amber-300">
              <FiLock aria-hidden /> Locked
            </span>
          )}
          {role === 'COHOST' && <span className="rounded-full bg-brand-500/40 px-2 text-brand-50">Co-host</span>}
          {role === 'HOST' && <span className="rounded-full bg-white/15 px-2">Host</span>}
        </div>
      </div>
      <MiniWindowButton className={iconBtn} />
      <FullscreenButton className={iconBtn} />
      {actions && (
        <>
          {/* Wide screens: buttons in the header. */}
          <div className="hidden items-center gap-2 md:flex">
            {actions.map((a) => (
              <button key={a.key} onClick={a.onClick} disabled={busy} className={btn}>
                {a.label}
              </button>
            ))}
            <button onClick={end} disabled={busy} className="rounded-full bg-red-600 px-3.5 py-1.5 text-sm font-medium hover:bg-red-700 disabled:opacity-50">
              End for everyone
            </button>
          </div>
          {/* Phones: one menu. */}
          <div className="relative md:hidden">
            <button
              onClick={() => setMenu((o) => !o)}
              aria-expanded={menu}
              aria-label="Host controls"
              className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium"
            >
              Host ▾
            </button>
            {menu && (
              <>
                <button className="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onClick={() => setMenu(false)} />
                <div
                  className="nm-menu-down absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-2xl bg-white py-1 text-sm text-ink shadow-2xl"
                  role="menu"
                >
                  {actions.map((a) => (
                    <button
                      key={a.key}
                      role="menuitem"
                      onClick={a.onClick}
                      disabled={busy}
                      className="block w-full px-4 py-3 text-left hover:bg-slate-50 disabled:opacity-50"
                    >
                      {a.label}
                    </button>
                  ))}
                  <button
                    role="menuitem"
                    onClick={end}
                    disabled={busy}
                    className="block w-full border-t border-slate-100 px-4 py-3 text-left font-medium text-red-600 hover:bg-red-50"
                  >
                    End for everyone
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------- bar controls

/** Mic / camera / screen share button with our own icons for on and off. */
/** The microphone while "Mute all" is on: stays off; a tap explains why. */
function MicLockedButton({ notify }: { notify: (t: string) => void }) {
  return (
    <button
      type="button"
      className="lk-button nm-ctl relative"
      data-lk-source="microphone"
      data-lk-enabled="false"
      aria-disabled="true"
      aria-label="Microphone off: the host muted everyone"
      title="The host muted everyone"
      onClick={() => notify('The host muted everyone. You can’t turn your microphone on until they unmute everyone.')}
    >
      <span className="text-lg leading-none">
        <FiMicOff aria-hidden />
      </span>
      <span className="nm-ctl-label">Mic</span>
      <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-night text-[11px] text-white ring-2 ring-night" aria-hidden>
        <FiLock />
      </span>
    </button>
  );
}

function MediaToggle({
  source,
  label,
  spoken,
  on,
  off,
  captureOptions,
  onDeviceError,
}: {
  source: Track.Source.Microphone | Track.Source.Camera | Track.Source.ScreenShare;
  label: string;
  spoken: string;
  on: React.ReactNode;
  off: React.ReactNode;
  captureOptions?: Parameters<typeof useTrackToggle>[0]['captureOptions'];
  onDeviceError?: (e: Error) => void;
}) {
  const { buttonProps, enabled } = useTrackToggle({ source, captureOptions, onDeviceError } as Parameters<typeof useTrackToggle>[0]);
  return (
    <button {...buttonProps} className="lk-button nm-ctl" aria-label={spoken} title={`${spoken} ${enabled ? 'on' : 'off'}`}>
      <span className="text-lg leading-none">{enabled ? on : off}</span>
      <span className="nm-ctl-label">{label}</span>
    </button>
  );
}

type Facing = 'user' | 'environment';
const LONG_PRESS_MS = 450;

/**
 * Camera on/off. Press and hold (or right-click) for a pop-up to pick the
 * front or back camera; picking one also turns the camera on.
 */
function CameraButton({ notify, onDeviceError }: { notify: (t: string) => void; onDeviceError: (e: Error) => void }) {
  const { buttonProps, enabled } = useTrackToggle({ source: Track.Source.Camera, onDeviceError } as Parameters<typeof useTrackToggle>[0]);
  const { localParticipant } = useLocalParticipant();
  const [menu, setMenu] = useState(false);
  const [facing, setFacing] = useState<Facing | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);

  const camTrack = () => localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;

  function openMenu() {
    const t = camTrack();
    const f = t ? facingModeFromLocalTrack(t).facingMode : undefined;
    setFacing(f === 'environment' ? 'environment' : f === 'user' ? 'user' : null);
    setMenu(true);
    navigator.vibrate?.(15);
  }
  function startPress() {
    held.current = false;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      held.current = true;
      openMenu();
    }, LONG_PRESS_MS);
  }
  function endPress() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }
  useEffect(() => endPress, []);

  async function pick(f: Facing) {
    setMenu(false);
    try {
      const t = camTrack();
      if (t && enabled) await t.restartTrack({ facingMode: f });
      else await localParticipant.setCameraEnabled(true, { facingMode: f });
      setFacing(f);
    } catch (e) {
      notify(f === 'environment' ? 'Could not open the back camera on this device.' : 'Could not open the front camera.');
      if (e instanceof Error) console.warn(e);
    }
  }

  return (
    <div className="relative">
      <button
        {...buttonProps}
        onClick={(e) => {
          // A long press opened the camera pop-up: do not also turn the camera on or off.
          if (held.current) {
            held.current = false;
            return;
          }
          buttonProps.onClick?.(e);
        }}
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onPointerCancel={endPress}
        onContextMenu={(e) => {
          e.preventDefault();
          endPress();
          held.current = false;
          openMenu();
        }}
        className="lk-button nm-ctl relative select-none [-webkit-touch-callout:none]"
        aria-label="Camera"
        aria-haspopup="menu"
        title={`Camera ${enabled ? 'on' : 'off'} · hold for front/back camera`}
      >
        <span className="text-lg leading-none">{enabled ? <FiVideo aria-hidden /> : <FiVideoOff aria-hidden />}</span>
        <span className="nm-ctl-label">Camera</span>
        <FiChevronUp className="pointer-events-none absolute right-0.5 top-0.5 text-[10px] opacity-60" aria-hidden />
      </button>
      {menu && (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-label="Close camera menu" onClick={() => setMenu(false)} />
          <div
            role="menu"
            aria-label="Choose camera"
            className="nm-menu-up absolute bottom-full left-1/2 z-50 mb-3 w-56 -translate-x-1/2 overflow-hidden rounded-3xl bg-white py-1 text-sm text-ink shadow-2xl"
          >
            <p className="px-4 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-slate-400">Camera</p>
            {(
              [
                ['user', 'Front camera'],
                ['environment', 'Back camera'],
              ] as const
            ).map(([f, label]) => (
              <button
                key={f}
                role="menuitemradio"
                aria-checked={enabled && facing === f}
                onClick={() => void pick(f)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
              >
                <MdOutlineCameraswitch className={`text-lg ${f === 'environment' ? 'scale-x-[-1]' : ''} text-slate-500`} aria-hidden />
                <span className="flex-1">{label}</span>
                {enabled && facing === f && <FiCheck className="text-brand-600" aria-hidden />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function BarButton({
  label,
  active,
  badge,
  onClick,
  children,
  ...rest
}: {
  label: string;
  active?: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className="lk-button nm-ctl" aria-label={label} title={label} aria-pressed={active} onClick={onClick} style={{ position: 'relative' }}>
      {children}
      <span className="nm-ctl-label">{label}</span>
      {!!badge && badge > 0 && (
        <span
          key={badge}
          className="nm-badge absolute -right-1 -top-1 min-w-5 rounded-full bg-amber-500 px-1 text-center text-[11px] leading-5 font-semibold text-white ring-2 ring-night"
        >
          {badge}
        </span>
      )}
    </button>
  );
}

function HandButton({ notify }: { notify: (t: string) => void }) {
  const api = useRoomApi();
  const { localParticipant } = useLocalParticipant();
  const { attributes } = useParticipantAttributes({
    participant: localParticipant,
  });
  const raised = !!attributes?.hand;
  const [busy, setBusy] = useState(false);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    try {
      await api.call('/live/hand', {
        method: 'POST',
        body: JSON.stringify({ raised: !raised }),
      });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <BarButton label={raised ? 'Lower hand' : 'Raise hand'} active={raised} onClick={toggle} aria-disabled={busy}>
      <FaHand className={`text-lg ${raised ? 'nm-wave text-amber-300' : ''}`} aria-hidden />
    </BarButton>
  );
}

interface MoreItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  badge: number;
  onClick: () => void;
}

/**
 * Everything that does not fit on the bar: on phones reactions, polls, Q&A,
 * whiteboard, attendance and switching camera; on laptops the classroom tools.
 * Wide screens (xl) show all of them on the bar, so there is no More.
 */
function MoreMenu({ staff, onAttendance, extra, badge }: { staff: boolean; onAttendance: () => void; extra: MoreItem[]; badge: number }) {
  const [open, setOpen] = useState(false);
  const react = useReact();
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const [cams, setCams] = useState(0);

  useEffect(() => {
    if (!open) return;
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) => setCams(d.filter((x) => x.kind === 'videoinput').length))
      .catch(() => {});
  }, [open]);

  async function flip() {
    setOpen(false);
    const pub = localParticipant.getTrackPublication(Track.Source.Camera);
    const track = pub?.track as LocalVideoTrack | undefined;
    if (!track) return;
    const current = facingModeFromLocalTrack(track).facingMode;
    await track
      .restartTrack({
        facingMode: current === 'environment' ? 'user' : 'environment',
      })
      .catch(() => {});
  }

  return (
    <div className="relative xl:hidden">
      <BarButton label="More" active={open} onClick={() => setOpen((o) => !o)} aria-expanded={open} badge={badge}>
        <FiMoreHorizontal className="text-xl" aria-hidden />
      </BarButton>
      {open && (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="nm-menu-up absolute bottom-full right-0 z-50 mb-3 w-64 overflow-hidden rounded-3xl bg-white text-sm text-ink shadow-2xl" role="menu">
            {/* Phones only: wider screens have the reactions button on the bar. */}
            <div className="flex justify-between border-b border-slate-100 px-3 py-2 sm:hidden">
              {REACTIONS.map((e) => (
                <button
                  key={e}
                  role="menuitem"
                  aria-label={`React ${e}`}
                  onClick={() => {
                    void react(e);
                    setOpen(false);
                  }}
                  className="rounded-full p-1 text-2xl active:scale-125"
                >
                  {e}
                </button>
              ))}
            </div>
            {extra.map((x) => (
              <button
                key={x.key}
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  x.onClick();
                }}
                className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-slate-50"
              >
                <span className="text-lg text-slate-500" aria-hidden>
                  {x.icon}
                </span>
                <span className="flex-1">{x.label}</span>
                {x.badge > 0 && <span className="min-w-5 rounded-full bg-amber-500 px-1.5 text-center text-[11px] leading-5 font-semibold text-white">{x.badge}</span>}
              </button>
            ))}
            {isCameraEnabled && cams > 1 && (
              <button role="menuitem" onClick={flip} className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-slate-50">
                <MdOutlineCameraswitch className="text-lg text-slate-500" aria-hidden /> Switch camera
              </button>
            )}
            {staff && (
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onAttendance();
                }}
                className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-slate-50"
              >
                <FiClipboard className="text-lg text-slate-500" aria-hidden /> Attendance
              </button>
            )}
          </div>
        </>
      )}
    </div>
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

function useReact() {
  const { send } = useDataChannel('reaction');
  const { localParticipant } = useLocalParticipant();
  const last = useRef(0);
  return useCallback(
    async (emoji: string) => {
      if (Date.now() - last.current < 600) return; // gentle rate limit
      last.current = Date.now();
      reactionBus.dispatchEvent(
        new CustomEvent('reaction', {
          detail: { emoji, name: localParticipant.name || 'You' },
        }),
      );
      await send(new TextEncoder().encode(JSON.stringify({ emoji })), {
        reliable: false,
        topic: 'reaction',
      });
    },
    [send, localParticipant],
  );
}

function ReactionPicker() {
  const react = useReact();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <BarButton label="React" active={open} onClick={() => setOpen((o) => !o)}>
        <span className="text-lg leading-none">😊</span>
      </BarButton>
      {open && (
        <div className="absolute bottom-full left-1/2 z-50 mb-2 flex -translate-x-1/2 gap-1 rounded-full bg-neutral-800 p-1.5 shadow-lg" role="menu">
          {REACTIONS.map((e) => (
            <button
              key={e}
              role="menuitem"
              aria-label={`React ${e}`}
              onClick={() => react(e)}
              className="rounded-full px-1.5 text-2xl transition hover:scale-125"
            >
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
