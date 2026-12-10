'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useDataChannel, useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { RoomEvent, Track, type RemoteParticipant } from 'livekit-client';
import { FiEdit3, FiX } from 'react-icons/fi';
import { DrawSurface, DrawToolbar, type Pen } from './DrawSurface';
import { El, validEl } from './drawing';
import { isStaffRole, useMyRole, useRoomApi, useRoomState } from './roomHooks';

/**
 * Drawing over a shared screen. Everyone keeps the drawings for each person
 * sharing; changes travel as LiveKit data messages on the "annot" topic. The
 * host and co-hosts can always draw ("host mode"); participants only when the
 * host allows it. Someone joining late asks the sharer for what is drawn.
 * Drawings go away when the screen share stops.
 */
type Msg =
  | { t: 'add'; s: string; el: El }
  | { t: 'live'; s: string; el: El | null }
  | { t: 'erase'; s: string; ids: string[] }
  | { t: 'clear'; s: string }
  | { t: 'sync?'; s: string }
  | { t: 'sync'; s: string; els: El[] };

interface AnnotationApi {
  els: (sharer: string) => El[];
  drafts: (sharer: string) => El[];
  add: (sharer: string, el: El) => void;
  live: (sharer: string, el: El | null) => void;
  erase: (sharer: string, ids: string[]) => void;
  clear: (sharer: string) => void;
  /** Joined late: ask the sharer for what is already drawn. */
  ask: (sharer: string) => void;
  /** Bumps when anything changes, so layers re-render. */
  version: number;
  me: string;
}

const Ctx = createContext<AnnotationApi | null>(null);
const MAX_ELS = 2000;
const enc = (m: Msg) => new TextEncoder().encode(JSON.stringify(m));

export function AnnotationProvider({ children }: { children: React.ReactNode }) {
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const me = localParticipant.identity;
  const { annotateAll } = useRoomState();
  const allowAll = useRef(annotateAll);
  allowAll.current = annotateAll;
  const store = useRef(new Map<string, El[]>());
  const draftStore = useRef(new Map<string, Map<string, El>>());
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const { send } = useDataChannel('annot', (msg) => {
    const from = msg.from as RemoteParticipant | undefined;
    if (!from) return;
    let m: Msg;
    try {
      m = JSON.parse(new TextDecoder().decode(msg.payload));
    } catch {
      return;
    }
    if (!m || typeof m.s !== 'string') return;
    const staff = isStaffRole(from.attributes?.role);
    const isSharer = from.identity === m.s;
    const mayDraw = staff || isSharer || allowAll.current;
    const list = store.current.get(m.s) ?? [];
    switch (m.t) {
      case 'add':
        if (!mayDraw || !validEl(m.el)) return;
        if (list.length >= MAX_ELS || list.some((e) => e.id === m.el.id)) return;
        store.current.set(m.s, [...list, { ...m.el, by: from.identity }]);
        draftStore.current.get(m.s)?.delete(from.identity);
        break;
      case 'live': {
        if (!mayDraw || (m.el && !validEl(m.el))) return;
        const d = draftStore.current.get(m.s) ?? new Map<string, El>();
        if (m.el) d.set(from.identity, m.el);
        else d.delete(from.identity);
        draftStore.current.set(m.s, d);
        break;
      }
      case 'erase': {
        if (!mayDraw || !Array.isArray(m.ids)) return;
        const ids = new Set(m.ids.map(String));
        // Participants can only rub out their own lines.
        store.current.set(
          m.s,
          list.filter((e) => !(ids.has(e.id) && (staff || isSharer || e.by === from.identity))),
        );
        break;
      }
      case 'clear':
        if (!staff && !isSharer) return;
        store.current.set(m.s, []);
        break;
      case 'sync?':
        // Only the person sharing answers, and only to who asked.
        if (m.s !== me) return;
        void sendRef.current(enc({ t: 'sync', s: me, els: store.current.get(me) ?? [] }), { reliable: true, topic: 'annot', destinationIdentities: [from.identity] }).catch(() => {});
        return;
      case 'sync':
        if (!isSharer || !Array.isArray(m.els)) return;
        store.current.set(m.s, m.els.filter(validEl).slice(0, MAX_ELS));
        break;
      default:
        return;
    }
    bump();
  });
  // LiveKit gives a new `send` on every render: keep the latest so the API object stays stable.
  const sendRef = useRef(send);
  sendRef.current = send;

  // Drop the drawings when a screen share stops.
  useEffect(() => {
    const onUnpub = (pub: { source?: Track.Source }, p: { identity: string }) => {
      if (pub.source !== Track.Source.ScreenShare) return;
      store.current.delete(p.identity);
      draftStore.current.delete(p.identity);
      bump();
    };
    const onLocalUnpub = (pub: { source?: Track.Source }) => onUnpub(pub, { identity: me });
    room.on(RoomEvent.TrackUnpublished, onUnpub);
    room.on(RoomEvent.LocalTrackUnpublished, onLocalUnpub);
    return () => {
      room.off(RoomEvent.TrackUnpublished, onUnpub);
      room.off(RoomEvent.LocalTrackUnpublished, onLocalUnpub);
    };
  }, [room, me, bump]);

  const api = useMemo<AnnotationApi>(() => {
    const send = (m: Msg, opts: { reliable: boolean; destinationIdentities?: string[] }) => sendRef.current(enc(m), { ...opts, topic: 'annot' }).catch(() => {});
    const out = (m: Msg, reliable = true) => void send(m, { reliable });
    return {
      version,
      me,
      els: (s) => store.current.get(s) ?? [],
      drafts: (s) => [...(draftStore.current.get(s)?.values() ?? [])],
      add: (s, el) => {
        store.current.set(s, [...(store.current.get(s) ?? []), el]);
        bump();
        out({ t: 'add', s, el });
      },
      live: (s, el) => out({ t: 'live', s, el }, false),
      erase: (s, ids) => {
        const set = new Set(ids);
        store.current.set(s, (store.current.get(s) ?? []).filter((e) => !set.has(e.id)));
        bump();
        out({ t: 'erase', s, ids });
      },
      clear: (s) => {
        store.current.set(s, []);
        bump();
        out({ t: 'clear', s });
      },
      ask: (s) => void send({ t: 'sync?', s }, { reliable: true, destinationIdentities: [s] }),
    };
  }, [version, me, bump]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/**
 * Fits a box over the picture inside a <video> that uses object-fit: contain,
 * in coordinates of `origin` (the element the layer is placed in; the
 * screen when left out).
 */
function useVideoBox(video: HTMLVideoElement | null, origin: HTMLElement | null) {
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => {
    if (!video) return;
    const measure = () => {
      const vw = video.videoWidth,
        vh = video.videoHeight;
      const r = video.getBoundingClientRect();
      if (!vw || !vh || !r.width || !r.height) return setBox(null);
      const o = origin?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const scale = Math.min(r.width / vw, r.height / vh);
      const width = vw * scale,
        height = vh * scale;
      const next = { left: r.left - o.left + (r.width - width) / 2, top: r.top - o.top + (r.height - height) / 2, width, height };
      setBox((b) => (b && Math.abs(b.left - next.left) < 0.5 && Math.abs(b.top - next.top) < 0.5 && Math.abs(b.width - next.width) < 0.5 && Math.abs(b.height - next.height) < 0.5 ? b : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(video);
    if (origin) ro.observe(origin);
    video.addEventListener('resize', measure);
    video.addEventListener('loadedmetadata', measure);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      video.removeEventListener('resize', measure);
      video.removeEventListener('loadedmetadata', measure);
      window.removeEventListener('resize', measure);
    };
  }, [video, origin]);
  return box;
}

/**
 * The drawing layer over one person's shared screen. `container` holds the
 * <video>; the layer sits exactly over the picture. People allowed to draw get
 * an "Annotate" button that opens the tools.
 */
export function AnnotationLayer({ sharer, container, video: givenVideo, compact }: { sharer: string; container?: HTMLElement | null; video?: HTMLVideoElement | null; compact?: boolean }) {
  const api = useContext(Ctx);
  const role = useMyRole();
  const roomApi = useRoomApi();
  const { annotateAll } = useRoomState();
  const staff = role === 'HOST' || role === 'COHOST';
  const [video, setVideo] = useState<HTMLVideoElement | null>(givenVideo ?? null);
  const [drawing, setDrawing] = useState(false);
  const [pen, setPen] = useState<Pen>({ tool: 'pen', colour: '#ef4444', size: 'medium' });
  const asked = useRef(false);

  // Find the <video> LiveKit put in the tile.
  useEffect(() => {
    if (givenVideo !== undefined) return setVideo(givenVideo);
    if (!container) return;
    const find = () => setVideo(container.querySelector('video'));
    find();
    const mo = new MutationObserver(find);
    mo.observe(container, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [container, givenVideo]);

  const box = useVideoBox(video, container ?? null);
  const me = api?.me ?? '';
  const isSharer = sharer === me;
  const canDraw = staff || isSharer || annotateAll;

  // Joined while someone is already drawing: ask the sharer once.
  useEffect(() => {
    if (!api || isSharer || asked.current) return;
    asked.current = true;
    api.ask(sharer);
  }, [api, isSharer, sharer]);

  useEffect(() => {
    if (!canDraw) setDrawing(false);
  }, [canDraw]);

  if (!api) return null;
  const els = api.els(sharer);
  const drafts = api.drafts(sharer);

  async function toggleAll() {
    try {
      await roomApi.call('/live/board', { method: 'POST', body: JSON.stringify({ annotateAll: !annotateAll }) });
    } catch {
      /* the button state follows the room */
    }
  }

  return (
    <>
      {box && (
        <div className="absolute z-[5]" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
          <DrawSurface
            els={els}
            drafts={drafts}
            canDraw={drawing && canDraw}
            pen={pen}
            me={me}
            onCommit={(el) => api.add(sharer, el)}
            onErase={(ids) => api.erase(sharer, ids)}
            onLive={(el) => api.live(sharer, el)}
            canErase={(el) => staff || isSharer || el.by === me}
          />
        </div>
      )}
      {canDraw && !compact && (
        <div className="absolute inset-x-0 top-2 z-[15] flex justify-center px-2" onClick={(e) => e.stopPropagation()}>
          {drawing ? (
            <DrawToolbar
              pen={pen}
              setPen={setPen}
              dark
              onUndo={() => {
                const mine = [...els].reverse().find((e) => e.by === me);
                if (mine) api.erase(sharer, [mine.id]);
              }}
              onClear={staff || isSharer ? () => api.clear(sharer) : undefined}
              clearLabel="Clear all drawings"
            >
              {staff && (
                <button
                  type="button"
                  onClick={toggleAll}
                  className="ml-1 shrink-0 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-white/85 hover:bg-white/15"
                  title={annotateAll ? 'Participants can draw. Click for host mode (only host and co-hosts draw).' : 'Host mode: only host and co-hosts draw. Click to let participants draw.'}
                >
                  {annotateAll ? 'Everyone draws' : 'Host mode'}
                </button>
              )}
              <button type="button" onClick={() => setDrawing(false)} aria-label="Stop drawing" title="Stop drawing" className="ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white/85 hover:bg-white/15">
                <FiX />
              </button>
            </DrawToolbar>
          ) : (
            <button
              type="button"
              onClick={() => setDrawing(true)}
              className="flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white shadow-lg ring-1 ring-white/15 backdrop-blur hover:bg-black/75"
            >
              <FiEdit3 aria-hidden /> Annotate
            </button>
          )}
        </div>
      )}
    </>
  );
}
