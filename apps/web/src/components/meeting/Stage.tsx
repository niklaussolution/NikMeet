'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  CarouselLayout,
  FocusLayoutContainer,
  ParticipantTile,
  TrackRefContext,
  VideoTrack,
  isTrackReference,
  useMaybeTrackRefContext,
  useParticipantAttributes,
  useRoomContext,
  useSpeakingParticipants,
  useTracks,
  useGridLayout,
  usePagination,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import { RoomEvent, Track, type Participant } from 'livekit-client';
import { useMyRole, useRoomApi, useRoomState } from './roomHooks';
import { IS_PHONE } from './useLocalMedia';
import { AnnotationLayer } from './Annotation';
import { FaHand } from 'react-icons/fa6';
import { FiChevronLeft, FiChevronRight, FiVideoOff, FiX } from 'react-icons/fi';
import { MdOutlinePushPin, MdPushPin } from 'react-icons/md';

// ------------------------------------------------------------------- pins

interface Pins {
  /** Pinned on this device only. */
  mine: string | null;
  setMine: (identity: string | null) => void;
  /** Pinned for everyone by the host or a co-host. */
  spotlight: string | null;
  canSpotlight: boolean;
  setSpotlight: (identity: string | null) => Promise<void>;
}

const PinContext = createContext<Pins | null>(null);

export function usePins(): Pins {
  const v = useContext(PinContext);
  if (!v) throw new Error('PinProvider missing');
  return v;
}

const nameOf = (room: ReturnType<typeof useRoomContext>, identity: string) =>
  (room.localParticipant.identity === identity ? room.localParticipant : room.remoteParticipants.get(identity))?.name || 'Someone';

/**
 * Two kinds of pin:
 * - "Pin for me": only changes this device's screen, nobody else sees it.
 * - "Pin for everyone" (host/co-host): stored in the room, so every
 *   participant's screen shows only that person.
 * My own pin wins over the host's while I keep it.
 */
export function PinProvider({ notify, children }: { notify: (t: string) => void; children: React.ReactNode }) {
  const room = useRoomContext();
  const api = useRoomApi();
  const role = useMyRole();
  const canSpotlight = role === 'HOST' || role === 'COHOST';
  const { spotlight } = useRoomState();
  const [mine, setMine] = useState<string | null>(null);

  // Forget my pin when that person leaves.
  useEffect(() => {
    if (!mine) return;
    const onLeft = (p: Participant) => p.identity === mine && setMine(null);
    room.on(RoomEvent.ParticipantDisconnected, onLeft);
    return () => {
      room.off(RoomEvent.ParticipantDisconnected, onLeft);
    };
  }, [room, mine]);

  // Tell participants when the host pins or unpins someone.
  const prev = useRef(spotlight);
  useEffect(() => {
    if (prev.current === spotlight) return;
    prev.current = spotlight;
    if (canSpotlight) return; // staff get their own confirmation
    if (spotlight)
      notify(spotlight === room.localParticipant.identity ? 'The host pinned you for everyone.' : `The host pinned ${nameOf(room, spotlight)} for everyone.`);
    else notify('The host removed the pin.');
  }, [spotlight, canSpotlight, notify, room]);

  const setSpotlight = useCallback(
    async (identity: string | null) => {
      try {
        await api.call('/live/spotlight', {
          method: 'POST',
          body: JSON.stringify({ identity }),
        });
        notify(identity ? `${nameOf(room, identity)} is pinned for everyone.` : 'Pin removed for everyone.');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not change the pin.');
      }
    },
    [api, notify, room],
  );

  const value = useMemo(() => ({ mine, setMine, spotlight, canSpotlight, setSpotlight }), [mine, spotlight, canSpotlight, setSpotlight]);
  return <PinContext.Provider value={value}>{children}</PinContext.Provider>;
}

/** Who is in focus: my pin, else the host's pin, as long as they are still here. */
function focusIdentity(pins: Pins, tracks: TrackReferenceOrPlaceholder[]): { identity: string; byMe: boolean } | null {
  const here = (id: string | null) => !!id && tracks.some((t) => t.participant.identity === id);
  if (here(pins.mine)) return { identity: pins.mine!, byMe: true };
  if (here(pins.spotlight)) return { identity: pins.spotlight!, byMe: false };
  return null;
}

/** A person's screen share if they have one, else their camera. */
function trackOf(tracks: TrackReferenceOrPlaceholder[], identity: string) {
  return (
    tracks.find((t) => t.participant.identity === identity && isTrackReference(t) && t.source === Track.Source.ScreenShare) ??
    tracks.find((t) => t.participant.identity === identity && t.source === Track.Source.Camera)
  );
}

// ------------------------------------------------------------------ stage

/**
 * The video area:
 * - someone pinned: participants see only that person, full size; the host and
 *   co-hosts also keep a strip of everyone else so they can still manage.
 * - someone sharing a screen: the screen large, everyone else in a strip.
 * - otherwise: a grid of everyone.
 */
export function Stage() {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const pins = usePins();
  const focus = focusIdentity(pins, tracks);
  const main = focus ? trackOf(tracks, focus.identity) : tracks.find((t) => isTrackReference(t) && t.source === Track.Source.ScreenShare);

  if (main) {
    const others = tracks.filter((t) => t !== main);
    const strip = others.length > 0 && (!focus || pins.canSpotlight);
    return (
      <div className="relative h-full">
        {strip ? (
          <FocusLayoutContainer style={{ height: '100%' }}>
            <CarouselLayout tracks={others}>
              <Tile />
            </CarouselLayout>
            <TrackRefContext.Provider value={main}>
              <Tile />
            </TrackRefContext.Provider>
          </FocusLayoutContainer>
        ) : (
          <div className="h-full">
            <TrackRefContext.Provider value={main}>
              <Tile />
            </TrackRefContext.Provider>
          </div>
        )}
        {focus && <PinBanner identity={focus.identity} name={main.participant.name || 'Someone'} byMe={focus.byMe} />}
      </div>
    );
  }
  return <CentredGrid tracks={tracks} />;
}

/**
 * LiveKit's grid sizes plus 2×2 and 2×3 for phones held upright, so a class
 * on a phone shows six people a page instead of two.
 */
const GRID = [
  { columns: 1, rows: 1 },
  { columns: 1, rows: 2, orientation: 'portrait' as const },
  { columns: 2, rows: 1, orientation: 'landscape' as const },
  { columns: 2, rows: 2, minWidth: 300 },
  { columns: 2, rows: 3, minWidth: 300, orientation: 'portrait' as const },
  { columns: 3, rows: 3, minWidth: 700 },
  { columns: 4, rows: 4, minWidth: 960 },
  { columns: 5, rows: 5, minWidth: 1100 },
];

/**
 * Everyone in a grid sized to the window (LiveKit's layout rules), with a
 * short last row centred instead of hanging on the left. Pages when there
 * are more people than fit.
 */
function CentredGrid({ tracks }: { tracks: TrackReferenceOrPlaceholder[] }) {
  const box = useRef<HTMLDivElement>(null);
  const { layout } = useGridLayout(box as React.RefObject<HTMLDivElement>, tracks.length, { gridLayouts: GRID });
  const page = usePagination(layout.maxTiles, tracks);
  const cols = layout.columns;
  const rows = Math.max(1, Math.min(layout.rows, Math.ceil(page.tracks.length / cols)));
  const gap = '0.6rem';
  return (
    <div className="relative h-full">
      <div ref={box} className="flex h-full flex-wrap content-center justify-center" style={{ gap }}>
        {page.tracks.map((t) => (
          <div
            key={`${t.participant.identity}:${t.source}`}
            style={{
              width: `calc((100% - ${cols - 1} * ${gap}) / ${cols})`,
              height: `calc((100% - ${rows - 1} * ${gap}) / ${rows})`,
            }}
          >
            <TrackRefContext.Provider value={t}>
              <Tile />
            </TrackRefContext.Provider>
          </div>
        ))}
      </div>
      {page.totalPageCount > 1 && (
        <div className="absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 p-1 text-sm text-white ring-1 ring-white/10 backdrop-blur">
          <button type="button" onClick={page.prevPage} disabled={page.currentPage <= 1} aria-label="Previous people" className="rounded-full p-1.5 hover:bg-white/15 disabled:opacity-30">
            <FiChevronLeft aria-hidden />
          </button>
          <span className="px-1 tabular-nums">
            {page.currentPage} / {page.totalPageCount}
          </span>
          <button type="button" onClick={page.nextPage} disabled={page.currentPage >= page.totalPageCount} aria-label="More people" className="rounded-full p-1.5 hover:bg-white/15 disabled:opacity-30">
            <FiChevronRight aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

function PinBanner({ identity, name, byMe }: { identity: string; name: string; byMe: boolean }) {
  const pins = usePins();
  const everyone = pins.spotlight === identity;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-2">
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-black/55 py-1 pl-3 pr-1 text-xs text-white backdrop-blur">
        <span className="truncate">
          <MdPushPin className="mr-1 inline" aria-hidden />
          {name} · {byMe ? 'pinned for you' : 'pinned by the host'}
        </span>
        {byMe ? (
          <button onClick={() => pins.setMine(null)} className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 font-medium hover:bg-white/25">
            Unpin
          </button>
        ) : (
          pins.canSpotlight &&
          everyone && (
            <button onClick={() => void pins.setSpotlight(null)} className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 font-medium hover:bg-white/25">
              Unpin for everyone
            </button>
          )
        )}
      </div>
    </div>
  );
}

/** A participant tile with hand/role badges and the pin menu. */
export function Tile() {
  const ref = useMaybeTrackRefContext();
  const participant = ref?.participant;
  const { attributes } = useParticipantAttributes({ participant });
  const role = attributes?.role;
  const pins = usePins();
  const id = participant?.identity;
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const isScreen = ref?.source === Track.Source.ScreenShare;
  return (
    <div ref={setBox} className="nm-tile" style={{ position: 'relative', height: '100%', width: '100%', containerType: 'size' }}>
      <ParticipantTile style={{ height: '100%' }} />
      {isScreen && id && <AnnotationLayer sharer={id} container={box} compact={(box?.clientWidth ?? 0) < 360} />}
      {participant && <Avatar name={participant.name || participant.identity} seed={participant.identity} photo={attributes?.avatar} />}
      <div className="pointer-events-none absolute left-2 top-2 flex gap-1.5">
        {attributes?.hand && (
          <span className="rounded-md bg-amber-400 px-1.5 py-0.5 text-sm" title="Hand raised">
            <FaHand className="text-slate-900" aria-hidden />
          </span>
        )}
        {(role === 'HOST' || role === 'COHOST') && (
          <span className="rounded-md bg-black/60 px-1.5 py-0.5 text-xs text-white">{role === 'HOST' ? 'Host' : 'Co-host'}</span>
        )}
        {id && pins.spotlight === id && (
          <span className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-1.5 py-0.5 text-xs text-white">
            <MdPushPin aria-hidden /> Pinned
          </span>
        )}
      </div>
      {id && <PinMenu identity={id} name={participant?.name || 'this person'} />}
    </div>
  );
}

// Warm colours in the Niklaus orange family, so the room reads as one brand.
const AVATAR_COLOURS = [
  'from-brand-400 to-brand-700',
  'from-amber-400 to-orange-700',
  'from-rose-400 to-red-700',
  'from-stone-400 to-stone-700',
  'from-orange-300 to-brand-600',
  'from-red-400 to-rose-800',
  'from-yellow-400 to-amber-700',
  'from-neutral-500 to-neutral-800',
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase();
}

/**
 * Shown when the camera is off (CSS shows it only then): a coloured circle
 * with the person's initials, with rings rippling out while they talk.
 */
function Avatar({ name, seed, photo }: { name: string; seed: string; photo?: string }) {
  const [broken, setBroken] = useState(false);
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const colour = AVATAR_COLOURS[h % AVATAR_COLOURS.length];
  return (
    <div className="nm-avatar-wrap pointer-events-none absolute inset-0 flex items-center justify-center pb-[6cqh]" aria-hidden>
      <div
        className={`nm-avatar relative flex items-center justify-center rounded-full bg-gradient-to-br ${colour} font-semibold text-white shadow-2xl ring-4 ring-white/10`}
        style={{ width: 'min(38cqmin, 128px)', height: 'min(38cqmin, 128px)', fontSize: 'min(14cqmin, 46px)' }}
      >
        {initials(name)}
        {/* Their Google profile photo, over the initials (which stay if it fails to load). */}
        {photo && !broken && (
          <img
            src={photo}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="absolute inset-0 h-full w-full rounded-full object-cover"
          />
        )}
      </div>
    </div>
  );
}

function PinMenu({ identity, name }: { identity: string; name: string }) {
  const pins = usePins();
  const [open, setOpen] = useState(false);
  const mine = pins.mine === identity;
  const everyone = pins.spotlight === identity;
  const item = 'block w-full px-4 py-2.5 text-left hover:bg-slate-50';
  return (
    <div className="absolute right-1.5 top-1.5 z-10">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={`Pin options for ${name}`}
        aria-expanded={open}
        className={`flex h-8 w-8 items-center justify-center rounded-full text-sm text-white backdrop-blur transition ${mine || everyone ? 'bg-brand-600' : 'bg-black/45 hover:bg-black/65'}`}
      >
        {mine || everyone ? <MdPushPin aria-hidden /> : <MdOutlinePushPin aria-hidden />}
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div
            className="nm-menu-down absolute right-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-2xl bg-white py-1 text-sm text-ink shadow-2xl"
            role="menu"
          >
            <button
              role="menuitem"
              className={item}
              onClick={() => {
                pins.setMine(mine ? null : identity);
                setOpen(false);
              }}
            >
              {mine ? 'Unpin for me' : 'Pin for me'}
              <span className="block text-[11px] text-slate-500">Only your screen changes</span>
            </button>
            {pins.canSpotlight && (
              <button
                role="menuitem"
                className={`${item} border-t border-slate-100`}
                onClick={() => {
                  void pins.setSpotlight(everyone ? null : identity);
                  setOpen(false);
                }}
              >
                {everyone ? 'Unpin for everyone' : 'Pin for everyone'}
                <span className="block text-[11px] text-slate-500">{everyone ? 'Everyone goes back to the grid' : 'Participants see only this person'}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// -------------------------------------------------------------- fullscreen

type FsDoc = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void>;
};
type FsEl = HTMLElement & {
  webkitRequestFullscreen?: (o?: FullscreenOptions) => Promise<void>;
};

interface Fs {
  /** A full screen view is possible here (real full screen, or the phone view on iPhone). */
  supported: boolean;
  on: boolean;
  /** Phones in full screen: one big video with the controls floating over it. */
  immersive: boolean;
  toggle: () => void;
}
const FsContext = createContext<Fs>({ supported: false, on: false, immersive: false, toggle: () => {} });
export const useFullscreen = () => useContext(FsContext);

const nativeFsElement = () => {
  const d = document as FsDoc;
  return document.fullscreenElement || d.webkitFullscreenElement || null;
};

/**
 * Full screen for the meeting.
 * - Laptops: the whole room fills the screen, same layout.
 * - Phones: the main video fills the screen and the controls float over it.
 *   Android Chrome then keeps the class playing in a small window when the
 *   person presses Home or switches app.
 * - iPhone browsers cannot go real full screen: they get the same phone view
 *   inside the page.
 * Leaving the meeting leaves full screen.
 */
export function FullscreenProvider({ children }: { children: React.ReactNode }) {
  const [native, setNative] = useState(false);
  const [nativeOn, setNativeOn] = useState(false);
  const [pseudo, setPseudo] = useState(false);

  useEffect(() => {
    const d = document as FsDoc;
    setNative(!!(document.fullscreenEnabled || d.webkitFullscreenEnabled));
    const update = () => {
      const on = !!nativeFsElement();
      setNativeOn(on);
      // Back button / swipe out of full screen also leaves the phone view.
      if (!on) setPseudo(false);
    };
    update();
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
      if (nativeFsElement()) Promise.resolve((document.exitFullscreen ?? d.webkitExitFullscreen)?.call(document)).catch(() => {});
    };
  }, []);

  const on = nativeOn || pseudo;
  const toggle = useCallback(async () => {
    const d = document as FsDoc;
    if (on) {
      setPseudo(false);
      if (nativeFsElement())
        try {
          await (document.exitFullscreen ?? d.webkitExitFullscreen)?.call(document);
        } catch {
          /* already left */
        }
      return;
    }
    if (native) {
      try {
        const el = document.documentElement as FsEl;
        await (el.requestFullscreen ?? el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' });
        return;
      } catch {
        /* refused: fall back to the phone view below */
      }
    }
    if (IS_PHONE) setPseudo(true);
  }, [on, native]);

  const value = useMemo(() => ({ supported: native || IS_PHONE, on, immersive: IS_PHONE && on, toggle }), [native, on, toggle]);
  return <FsContext.Provider value={value}>{children}</FsContext.Provider>;
}

export function FullscreenButton({ className }: { className?: string }) {
  const fs = useFullscreen();
  if (!fs.supported) return null;
  return (
    <button
      onClick={fs.toggle}
      aria-label={fs.on ? 'Exit full screen' : 'Full screen'}
      title={fs.on ? 'Exit full screen' : 'Full screen'}
      className={className}
    >
      <FullscreenIcon on={fs.on} />
    </button>
  );
}

function FullscreenIcon({ on }: { on: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      {on ? <path d="M8 3v5H3M12 3v5h5M8 17v-5H3M12 17v-5h5" /> : <path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" />}
    </svg>
  );
}

/**
 * Phones: a one-time tip, because the floating window on Android only works
 * from full screen (browsers do not allow it from a normal page).
 */
export function FullscreenTip() {
  const fs = useFullscreen();
  const pip = usePip();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem('nm-fs-tip') === '1');
    } catch {
      setHidden(false);
    }
  }, []);
  if (!IS_PHONE || !fs.supported || fs.on || hidden || !pip.supported) return null;
  const close = () => {
    setHidden(true);
    try {
      localStorage.setItem('nm-fs-tip', '1');
    } catch {
      /* private mode */
    }
  };
  return (
    <div className="nm-pop pointer-events-auto absolute inset-x-2 top-2 z-30 flex items-center gap-3 rounded-2xl bg-slate-900/90 p-3 text-sm text-white shadow-xl ring-1 ring-white/10 backdrop-blur">
      <span className="min-w-0 flex-1 leading-snug">
        Tap <b>Full screen</b>. Then if you leave Chrome, the class keeps playing in a small window.
      </span>
      <button
        onClick={() => {
          fs.toggle();
          close();
        }}
        className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-ink"
      >
        Full screen
      </button>
      <button onClick={close} aria-label="Hide tip" className="-m-1 shrink-0 rounded-full p-1.5 text-white/60 hover:bg-white/10 hover:text-white">
        <FiX aria-hidden />
      </button>
    </div>
  );
}

// --------------------------------------------------------- mini window (PiP)

interface Pip {
  supported: boolean;
  active: boolean;
  enter: () => void;
  /** Opens the mini window without any message; false if the browser refused. */
  tryEnter: () => Promise<boolean>;
  /** Whose video the mini window (and the phone full screen view) shows. */
  current: TrackReferenceOrPlaceholder | undefined;
  /** The video element itself (phone full screen draws annotations over it). */
  video: HTMLVideoElement | null;
}
const PipContext = createContext<Pip>({
  supported: false,
  active: false,
  enter: () => {},
  tryEnter: async () => false,
  current: undefined,
  video: null,
});
export const usePip = () => useContext(PipContext);

type PipDoc = Document & { pictureInPictureEnabled?: boolean };

/**
 * One video element that shows the most useful video: the pinned person, a
 * shared screen, whoever spoke last, the host, anyone else, then yourself.
 * - Hidden on a normal page; it is what the mini window shows.
 * - On phones in full screen it fills the screen, so Android Chrome turns it
 *   into a floating window when the person leaves Chrome.
 * - Laptop Chrome/Edge open the mini window on their own when you switch tab.
 * - Any browser: one tap on "Mini window".
 * It closes when the room is left.
 */
export function PipProvider({ title, notify, children }: { title: string; notify: (t: string) => void; children: React.ReactNode }) {
  const pins = usePins();
  const { immersive } = useFullscreen();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(!!(document as PipDoc).pictureInPictureEnabled), []);

  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare], {
    onlySubscribed: true,
  });
  const speaking = useSpeakingParticipants();
  const lastSpeaker = useRef<string | null>(null);
  const remoteSpeaker = speaking.find((p) => !p.isLocal);
  if (remoteSpeaker) lastSpeaker.current = remoteSpeaker.identity;

  const pick = useMemo(() => {
    const live = tracks.filter((t) => isTrackReference(t) && t.publication.track && !t.publication.isMuted);
    const cam = (id: string | null | undefined) => (id ? live.find((t) => t.participant.identity === id && t.source === Track.Source.Camera) : undefined);
    const focus = focusIdentity(pins, live);
    return (
      (focus && trackOf(live, focus.identity)) ||
      live.find((t) => t.source === Track.Source.ScreenShare) ||
      cam(lastSpeaker.current) ||
      live.find((t) => !t.participant.isLocal && t.participant.attributes?.role === 'HOST' && t.source === Track.Source.Camera) ||
      live.find((t) => !t.participant.isLocal) ||
      live.find((t) => t.participant.isLocal)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, pins, remoteSpeaker?.identity]);

  const track = pick && isTrackReference(pick) ? pick.publication.track : undefined;

  // Attach through LiveKit so it sends a quality that fits this element (big in
  // full screen, the window's size in a mini window). The new video goes in
  // before the old one comes out, so an open mini window never goes blank.
  const attached = useRef<typeof track>(undefined);
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const prev = attached.current;
    if (prev === track) return;
    if (track) track.attach(el);
    if (prev) prev.detach(el);
    if (!track) el.srcObject = null;
    attached.current = track;
    if (track) el.play().catch(() => {});
  }, [track]);
  useEffect(
    () => () => {
      const el = videoRef.current;
      if (el && attached.current) attached.current.detach(el);
      attached.current = undefined;
    },
    [],
  );

  const enter = useCallback(() => {
    const el = videoRef.current;
    if (!el || !(document as PipDoc).pictureInPictureEnabled) return notify('This browser does not support a mini window.');
    if (!el.srcObject) return notify('Nobody has a camera on yet, so there is nothing to show in a mini window.');
    el.requestPictureInPicture().catch(() => notify('The browser did not allow the mini window. Try again.'));
  }, [notify]);

  // Tell the browser this page is a live call: Chrome opens the mini window
  // by itself when the tab or app is left (laptops, and newer Android Chrome).
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onEnter = () => setActive(true);
    const onLeave = () => setActive(false);
    el.addEventListener('enterpictureinpicture', onEnter);
    el.addEventListener('leavepictureinpicture', onLeave);

    const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    const action = 'enterpictureinpicture' as MediaSessionAction;
    try {
      ms?.setActionHandler(action, () => {
        if (el.srcObject) el.requestPictureInPicture().catch(() => {});
      });
    } catch {
      /* not supported */
    }

    return () => {
      el.removeEventListener('enterpictureinpicture', onEnter);
      el.removeEventListener('leavepictureinpicture', onLeave);
      try {
        ms?.setActionHandler(action, null);
        if (ms) {
          ms.metadata = null;
          ms.playbackState = 'none';
        }
      } catch {
        /* ignore */
      }
      // Leaving the meeting closes the mini window.
      if (document.pictureInPictureElement === el) document.exitPictureInPicture().catch(() => {});
    };
  }, []);

  // The name shown on the phone's media controls and the mini window.
  const who = pick?.participant.name;
  useEffect(() => {
    const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!ms || typeof MediaMetadata === 'undefined') return;
    try {
      ms.metadata = new MediaMetadata({ title, artist: who ? `${who} · Niklaus Meet` : 'Niklaus Meet' });
      ms.playbackState = 'playing';
    } catch {
      /* ignore */
    }
  }, [title, who]);

  // Safari: allow its automatic mini window when the app is left.
  useEffect(() => {
    videoRef.current?.setAttribute('autopictureinpicture', '');
  }, []);

  const tryEnter = useCallback(async () => {
    const el = videoRef.current;
    if (!el || !(document as PipDoc).pictureInPictureEnabled || !el.srcObject) return false;
    if (document.pictureInPictureElement === el) return true;
    try {
      await el.requestPictureInPicture();
      return true;
    } catch {
      return false;
    }
  }, []);

  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  useEffect(() => setVideoEl(videoRef.current), []);
  const value = useMemo(() => ({ supported, active, enter, tryEnter, current: pick, video: videoEl }), [supported, active, enter, tryEnter, pick, videoEl]);
  const isScreen = pick?.source === Track.Source.ScreenShare;
  return (
    <PipContext.Provider value={value}>
      {children}
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        aria-hidden
        tabIndex={-1}
        style={
          immersive
            ? {
                position: 'fixed',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: '#000',
                zIndex: 0,
                pointerEvents: 'none',
                // My own camera looks like a mirror, as everywhere else.
                transform: pick?.participant.isLocal && !isScreen ? 'scaleX(-1)' : undefined,
              }
            : { position: 'fixed', left: 0, bottom: 0, width: 2, height: 2, opacity: 0, pointerEvents: 'none' }
        }
      />
    </PipContext.Provider>
  );
}

export function MiniWindowButton({ className }: { className?: string }) {
  const pip = usePip();
  if (!pip.supported) return null;
  return (
    <button onClick={pip.enter} aria-label="Mini window" title="Mini window (keeps the meeting on screen when you switch app)" className={className}>
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
        <rect x="10" y="9.5" width="6" height="4.5" rx="0.8" fill="currentColor" stroke="none" />
      </svg>
    </button>
  );
}

// ------------------------------------------------------- phone full screen

/**
 * What sits over the big video on a phone in full screen: who is showing,
 * and a small view of my own camera. The video itself is PipProvider's.
 */
export function ImmersiveStage({ controlsShown }: { controlsShown: boolean }) {
  const { current, video } = usePip();
  const pins = usePins();
  const mine = useTracks([Track.Source.Camera], { onlySubscribed: false }).find(
    (t) => t.participant.isLocal && isTrackReference(t) && !t.publication.isMuted && t.publication.track,
  );
  const showSelf = mine && isTrackReference(mine) && !current?.participant.isLocal;
  const name = current?.participant.name || 'Someone';
  const screen = current?.source === Track.Source.ScreenShare;
  const pinned = current && (pins.mine === current.participant.identity || pins.spotlight === current.participant.identity);

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Drawings over a shared screen; view only here, draw from the normal view. */}
      {screen && current && video && (
        <div className="fixed inset-0 z-[1]">
          <AnnotationLayer sharer={current.participant.identity} video={video} compact />
        </div>
      )}
      {!current && (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-white/80">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/10 text-3xl">
            <FiVideoOff aria-hidden />
          </div>
          <p className="text-sm">No video yet. It shows here as soon as someone turns on their camera.</p>
        </div>
      )}
      {current && (
        <div
          className={`absolute left-3 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur transition-all duration-300 ${controlsShown ? 'bottom-24' : 'bottom-3'}`}
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          {pinned && <MdPushPin className="mr-1 inline" aria-hidden />}
          {current.participant.isLocal ? 'You' : name}
          {screen ? ' · screen' : ''}
        </div>
      )}
      {showSelf && (
        <div
          className={`absolute right-3 h-36 w-24 overflow-hidden rounded-2xl bg-slate-800 shadow-xl ring-1 ring-white/20 transition-all duration-300 ${controlsShown ? 'bottom-24' : 'bottom-3'}`}
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          <VideoTrack trackRef={mine} className="h-full w-full object-cover" style={{ transform: 'scaleX(-1)' }} />
        </div>
      )}
    </div>
  );
}
