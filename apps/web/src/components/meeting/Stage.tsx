"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CarouselLayout,
  FocusLayoutContainer,
  GridLayout,
  ParticipantTile,
  TrackRefContext,
  isTrackReference,
  useMaybeTrackRefContext,
  useParticipantAttributes,
  useRoomContext,
  useSpeakingParticipants,
  useTracks,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react";
import { RoomEvent, Track, type Participant } from "livekit-client";
import { useMyRole, useRoomApi, useRoomState } from "./roomHooks";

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
  if (!v) throw new Error("PinProvider missing");
  return v;
}

const nameOf = (room: ReturnType<typeof useRoomContext>, identity: string) =>
  (room.localParticipant.identity === identity
    ? room.localParticipant
    : room.remoteParticipants.get(identity)
  )?.name || "Someone";

/**
 * Two kinds of pin:
 * - "Pin for me": only changes this device's screen, nobody else sees it.
 * - "Pin for everyone" (host/co-host): stored in the room, so every
 *   participant's screen shows only that person.
 * My own pin wins over the host's while I keep it.
 */
export function PinProvider({
  notify,
  children,
}: {
  notify: (t: string) => void;
  children: React.ReactNode;
}) {
  const room = useRoomContext();
  const api = useRoomApi();
  const role = useMyRole();
  const canSpotlight = role === "HOST" || role === "COHOST";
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
      notify(
        spotlight === room.localParticipant.identity
          ? "The host pinned you for everyone."
          : `The host pinned ${nameOf(room, spotlight)} for everyone.`,
      );
    else notify("The host removed the pin.");
  }, [spotlight, canSpotlight, notify, room]);

  const setSpotlight = useCallback(
    async (identity: string | null) => {
      try {
        await api.call("/live/spotlight", {
          method: "POST",
          body: JSON.stringify({ identity }),
        });
        notify(
          identity
            ? `${nameOf(room, identity)} is pinned for everyone.`
            : "Pin removed for everyone.",
        );
      } catch (e) {
        notify(e instanceof Error ? e.message : "Could not change the pin.");
      }
    },
    [api, notify, room],
  );

  const value = useMemo(
    () => ({ mine, setMine, spotlight, canSpotlight, setSpotlight }),
    [mine, spotlight, canSpotlight, setSpotlight],
  );
  return <PinContext.Provider value={value}>{children}</PinContext.Provider>;
}

/** Who is in focus: my pin, else the host's pin, as long as they are still here. */
function focusIdentity(
  pins: Pins,
  tracks: TrackReferenceOrPlaceholder[],
): { identity: string; byMe: boolean } | null {
  const here = (id: string | null) =>
    !!id && tracks.some((t) => t.participant.identity === id);
  if (here(pins.mine)) return { identity: pins.mine!, byMe: true };
  if (here(pins.spotlight)) return { identity: pins.spotlight!, byMe: false };
  return null;
}

/** A person's screen share if they have one, else their camera. */
function trackOf(tracks: TrackReferenceOrPlaceholder[], identity: string) {
  return (
    tracks.find(
      (t) =>
        t.participant.identity === identity &&
        isTrackReference(t) &&
        t.source === Track.Source.ScreenShare,
    ) ??
    tracks.find(
      (t) =>
        t.participant.identity === identity && t.source === Track.Source.Camera,
    )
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
  const main = focus
    ? trackOf(tracks, focus.identity)
    : tracks.find(
        (t) => isTrackReference(t) && t.source === Track.Source.ScreenShare,
      );

  if (main) {
    const others = tracks.filter((t) => t !== main);
    const strip = others.length > 0 && (!focus || pins.canSpotlight);
    return (
      <div className="relative h-full">
        {strip ? (
          <FocusLayoutContainer style={{ height: "100%" }}>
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
        {focus && (
          <PinBanner
            identity={focus.identity}
            name={main.participant.name || "Someone"}
            byMe={focus.byMe}
          />
        )}
      </div>
    );
  }
  return (
    <GridLayout tracks={tracks} style={{ height: "100%" }}>
      <Tile />
    </GridLayout>
  );
}

function PinBanner({
  identity,
  name,
  byMe,
}: {
  identity: string;
  name: string;
  byMe: boolean;
}) {
  const pins = usePins();
  const everyone = pins.spotlight === identity;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-2">
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-black/55 py-1 pl-3 pr-1 text-xs text-white backdrop-blur">
        <span className="truncate">
          📌 {name} · {byMe ? "pinned for you" : "pinned by the host"}
        </span>
        {byMe ? (
          <button
            onClick={() => pins.setMine(null)}
            className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 font-medium hover:bg-white/25"
          >
            Unpin
          </button>
        ) : (
          pins.canSpotlight &&
          everyone && (
            <button
              onClick={() => void pins.setSpotlight(null)}
              className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 font-medium hover:bg-white/25"
            >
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
  return (
    <div style={{ position: "relative", height: "100%", width: "100%" }}>
      <ParticipantTile style={{ height: "100%" }} />
      <div className="pointer-events-none absolute left-2 top-2 flex gap-1.5">
        {attributes?.hand && (
          <span
            className="rounded-md bg-amber-400 px-1.5 py-0.5 text-sm"
            title="Hand raised"
          >
            ✋
          </span>
        )}
        {(role === "HOST" || role === "COHOST") && (
          <span className="rounded-md bg-black/60 px-1.5 py-0.5 text-xs text-white">
            {role === "HOST" ? "Host" : "Co-host"}
          </span>
        )}
        {id && pins.spotlight === id && (
          <span className="rounded-md bg-brand-600 px-1.5 py-0.5 text-xs text-white">
            📌 Pinned
          </span>
        )}
      </div>
      {id && (
        <PinMenu identity={id} name={participant?.name || "this person"} />
      )}
    </div>
  );
}

function PinMenu({ identity, name }: { identity: string; name: string }) {
  const pins = usePins();
  const [open, setOpen] = useState(false);
  const mine = pins.mine === identity;
  const everyone = pins.spotlight === identity;
  const item = "block w-full px-4 py-2.5 text-left hover:bg-slate-50";
  return (
    <div className="absolute right-1.5 top-1.5 z-10">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={`Pin options for ${name}`}
        aria-expanded={open}
        className={`flex h-8 w-8 items-center justify-center rounded-full text-sm text-white backdrop-blur transition ${mine || everyone ? "bg-brand-600" : "bg-black/45 hover:bg-black/65"}`}
      >
        📌
      </button>
      {open && (
        <>
          <button
            className="fixed inset-0 z-40 cursor-default"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
          />
          <div
            className="absolute right-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-xl bg-white py-1 text-sm text-ink shadow-xl"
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
              {mine ? "Unpin for me" : "Pin for me"}
              <span className="block text-[11px] text-slate-500">
                Only your screen changes
              </span>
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
                {everyone ? "Unpin for everyone" : "Pin for everyone"}
                <span className="block text-[11px] text-slate-500">
                  {everyone
                    ? "Everyone goes back to the grid"
                    : "Participants see only this person"}
                </span>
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

/** Fills the whole screen with the meeting (not available on iPhone browsers). */
export function FullscreenButton({ className }: { className?: string }) {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const d = document as FsDoc;
    setSupported(!!(document.fullscreenEnabled || d.webkitFullscreenEnabled));
    const update = () =>
      setOn(!!(document.fullscreenElement || d.webkitFullscreenElement));
    update();
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
    };
  }, []);
  if (!supported) return null;

  async function toggle() {
    const d = document as FsDoc;
    try {
      if (document.fullscreenElement || d.webkitFullscreenElement)
        await (document.exitFullscreen ?? d.webkitExitFullscreen)?.call(
          document,
        );
      else {
        const el = document.documentElement as FsEl;
        await (el.requestFullscreen ?? el.webkitRequestFullscreen)?.call(el, {
          navigationUI: "hide",
        });
      }
    } catch {
      /* refused by the browser: nothing to do */
    }
  }

  return (
    <button
      onClick={toggle}
      aria-label={on ? "Exit full screen" : "Full screen"}
      title={on ? "Exit full screen" : "Full screen"}
      className={className}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden
      >
        {on ? (
          <path d="M8 3v5H3M12 3v5h5M8 17v-5H3M12 17v-5h5" />
        ) : (
          <path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" />
        )}
      </svg>
    </button>
  );
}

// --------------------------------------------------------- mini window (PiP)

interface Pip {
  supported: boolean;
  active: boolean;
  enter: () => void;
}
const PipContext = createContext<Pip>({
  supported: false,
  active: false,
  enter: () => {},
});
export const usePip = () => useContext(PipContext);

type PipDoc = Document & { pictureInPictureEnabled?: boolean };

/**
 * Keeps a small floating video of the meeting when the person switches app or
 * tab, until they press Leave. The window shows, in order: the pinned person,
 * a shared screen, whoever spoke last, the host, anyone else, then yourself.
 *
 * - Laptop Chrome/Edge open it on their own when you switch tab.
 * - Phones need one tap on "Mini window" (browsers do not let a page open it by
 *   itself there); after that it floats over other apps.
 * It closes when the room is left.
 */
export function PipProvider({
  notify,
  children,
}: {
  notify: (t: string) => void;
  children: React.ReactNode;
}) {
  const pins = usePins();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(
    () => setSupported(!!(document as PipDoc).pictureInPictureEnabled),
    [],
  );

  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare], {
    onlySubscribed: true,
  });
  const speaking = useSpeakingParticipants();
  const lastSpeaker = useRef<string | null>(null);
  const remoteSpeaker = speaking.find((p) => !p.isLocal);
  if (remoteSpeaker) lastSpeaker.current = remoteSpeaker.identity;

  const pick = useMemo(() => {
    const live = tracks.filter(
      (t) =>
        isTrackReference(t) && t.publication.track && !t.publication.isMuted,
    );
    const cam = (id: string | null | undefined) =>
      id
        ? live.find(
            (t) =>
              t.participant.identity === id && t.source === Track.Source.Camera,
          )
        : undefined;
    const focus = focusIdentity(pins, live);
    return (
      (focus && trackOf(live, focus.identity)) ||
      live.find((t) => t.source === Track.Source.ScreenShare) ||
      cam(lastSpeaker.current) ||
      live.find(
        (t) =>
          !t.participant.isLocal &&
          t.participant.attributes?.role === "HOST" &&
          t.source === Track.Source.Camera,
      ) ||
      live.find((t) => !t.participant.isLocal) ||
      live.find((t) => t.participant.isLocal)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, pins, remoteSpeaker?.identity]);

  const mst =
    pick && isTrackReference(pick)
      ? pick.publication.track?.mediaStreamTrack
      : undefined;

  // Feed the hidden video element with the chosen track.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const current = (el.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (current === mst) return;
    el.srcObject = mst ? new MediaStream([mst]) : null;
    if (mst) el.play().catch(() => {});
  }, [mst]);

  const enter = useCallback(() => {
    const el = videoRef.current;
    if (!el || !(document as PipDoc).pictureInPictureEnabled)
      return notify("This browser does not support a mini window.");
    if (!el.srcObject)
      return notify(
        "Nobody has a camera on yet, so there is nothing to show in a mini window.",
      );
    el.requestPictureInPicture().catch(() =>
      notify("The browser did not allow the mini window. Try again."),
    );
  }, [notify]);

  // Open on its own when the page is left (where the browser allows it).
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onEnter = () => setActive(true);
    const onLeave = () => setActive(false);
    el.addEventListener("enterpictureinpicture", onEnter);
    el.addEventListener("leavepictureinpicture", onLeave);

    const ms =
      typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    const action = "enterpictureinpicture" as MediaSessionAction;
    try {
      ms?.setActionHandler(action, () => {
        if (el.srcObject) el.requestPictureInPicture().catch(() => {});
      });
    } catch {
      /* not supported */
    }
    const onHidden = () => {
      if (
        document.visibilityState === "hidden" &&
        !document.pictureInPictureElement &&
        el.srcObject
      )
        el.requestPictureInPicture().catch(() => {});
    };
    document.addEventListener("visibilitychange", onHidden);

    return () => {
      el.removeEventListener("enterpictureinpicture", onEnter);
      el.removeEventListener("leavepictureinpicture", onLeave);
      document.removeEventListener("visibilitychange", onHidden);
      try {
        ms?.setActionHandler(action, null);
      } catch {
        /* ignore */
      }
      // Leaving the meeting closes the mini window.
      if (document.pictureInPictureElement === el)
        document.exitPictureInPicture().catch(() => {});
    };
  }, []);

  // Safari: allow its automatic mini window when the app is left.
  useEffect(() => {
    videoRef.current?.setAttribute("autopictureinpicture", "");
  }, []);

  const value = useMemo(
    () => ({ supported, active, enter }),
    [supported, active, enter],
  );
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
        style={{
          position: "fixed",
          left: 0,
          bottom: 0,
          width: 2,
          height: 2,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
    </PipContext.Provider>
  );
}

export function MiniWindowButton({ className }: { className?: string }) {
  const pip = usePip();
  if (!pip.supported) return null;
  return (
    <button
      onClick={pip.enter}
      aria-label="Mini window"
      title="Mini window (keeps the meeting on screen when you switch app)"
      className={className}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden
      >
        <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
        <rect
          x="10"
          y="9.5"
          width="6"
          height="4.5"
          rx="0.8"
          fill="currentColor"
          stroke="none"
        />
      </svg>
    </button>
  );
}
