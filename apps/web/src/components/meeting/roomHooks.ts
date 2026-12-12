'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useDataChannel, useLocalParticipant, useParticipantAttribute, useRoomContext, useRoomInfo } from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import type { AttendeeRole, Roster } from '@/lib/live';

/** Calls /meetings/:id/... as the current person (host cookie or attendee token). */
export interface RoomApi {
  meetingId: string;
  call<T>(path: string, init?: RequestInit): Promise<T>;
}

export const RoomApiContext = createContext<RoomApi | null>(null);

export function useRoomApi(): RoomApi {
  const v = useContext(RoomApiContext);
  if (!v) throw new Error('RoomApiContext missing');
  return v;
}

export interface RoomState {
  chatEnabled: boolean;
  locked: boolean;
  /** Identity pinned for everyone by the host/co-host. */
  spotlight: string | null;
  /** The whiteboard is open for everyone. */
  board: boolean;
  /** Participants may draw on the whiteboard. */
  boardDraw: boolean;
  /** Participants may draw on a shared screen. */
  annotateAll: boolean;
  /** "Mute all" is on: participants cannot turn their microphone on. */
  micsOff: boolean;
}

/** Room-wide settings the server keeps in the LiveKit room metadata. */
export function useRoomState(): RoomState {
  const { metadata } = useRoomInfo();
  try {
    const s = metadata ? JSON.parse(metadata) : {};
    return {
      chatEnabled: s.chatEnabled !== false,
      locked: s.locked === true,
      spotlight: typeof s.spotlight === 'string' ? s.spotlight : null,
      board: s.board === true,
      boardDraw: s.boardDraw === true,
      annotateAll: s.annotateAll === true,
      micsOff: s.micsOff === true,
    };
  } catch {
    return { chatEnabled: true, locked: false, spotlight: null, board: false, boardDraw: false, annotateAll: false, micsOff: false };
  }
}

/** Is this person the host or a co-host (from their server-set role attribute)? */
export const isStaffRole = (role: string | undefined) => role === 'HOST' || role === 'COHOST';

/** Calls `fn` at most once per `ms` (trailing call kept), for refetching on room pings. */
export function useThrottled(fn: () => void, ms: number) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      fnRef.current();
    }, ms);
  }, [ms]);
}

/** My current role; the server updates it live when the host promotes or demotes me. */
export function useMyRole(): AttendeeRole {
  const { localParticipant } = useLocalParticipant();
  const role = useParticipantAttribute('role', {
    participant: localParticipant,
  });
  return (role as AttendeeRole) || 'PARTICIPANT';
}

/** identity → value of one attribute, for everyone in the room (kept live). */
export function useAttributeMap(key: string): Record<string, string> {
  const room = useRoomContext();
  const [map, setMap] = useState<Record<string, string>>({});
  useEffect(() => {
    const compute = () => {
      const m: Record<string, string> = {};
      for (const p of [room.localParticipant, ...room.remoteParticipants.values()]) m[p.identity] = p.attributes?.[key] ?? '';
      setMap(m);
    };
    compute();
    const events = [RoomEvent.ParticipantAttributesChanged, RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.Connected] as const;
    events.forEach((e) => room.on(e, compute));
    return () => {
      events.forEach((e) => room.off(e, compute));
    };
  }, [room, key]);
  return map;
}

// ------------------------------------------------------------------- chat

export interface ChatMessage {
  id: string;
  body: string;
  createdAt: string;
  from: { attendeeId: string; name: string; role: AttendeeRole };
}

/**
 * Chat history + live messages. Messages arrive only from the server (a data
 * packet without a sending participant), so nobody can fake one from a client.
 */
export function useChat(isOpen: boolean, onIncoming?: (m: ChatMessage) => void) {
  const api = useRoomApi();
  const { localParticipant } = useLocalParticipant();
  const myAttendeeId = useParticipantAttribute('attendeeId', {
    participant: localParticipant,
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const openRef = useRef(isOpen);
  openRef.current = isOpen;
  const seen = useRef(new Set<string>());
  const meRef = useRef(myAttendeeId);
  meRef.current = myAttendeeId;
  const incomingRef = useRef(onIncoming);
  incomingRef.current = onIncoming;

  const add = useCallback((m: ChatMessage, live: boolean) => {
    setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
    // The server sends every message to everyone, the sender included: count each once, never our own.
    if (seen.current.has(m.id)) return;
    seen.current.add(m.id);
    if (!live || m.from.attendeeId === meRef.current) return;
    if (!openRef.current) setUnread((n) => n + 1);
    incomingRef.current?.(m);
  }, []);

  useEffect(() => {
    api
      .call<ChatMessage[]>('/live/chat')
      .then((history) => {
        history.forEach((m) => seen.current.add(m.id));
        setMessages((list) => mergeById(history, list));
      })
      .catch(() => {});
  }, [api]);

  useEffect(() => {
    if (isOpen) setUnread(0);
  }, [isOpen]);

  useDataChannel('chat', (msg) => {
    if (msg.from) return; // only trust the server
    try {
      add(JSON.parse(new TextDecoder().decode(msg.payload)), true);
    } catch {
      /* ignore malformed */
    }
  });

  const send = useCallback(
    async (body: string) => {
      const m = await api.call<ChatMessage>('/live/chat', {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      add(m, false);
    },
    [api, add],
  );

  return { messages, unread, send };
}

function mergeById(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const seen = new Set(a.map((m) => m.id));
  return [...a, ...b.filter((m) => !seen.has(m.id))].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
}

// ----------------------------------------------------------------- roster

/** Host/co-host roster, polled while enabled. */
export function useRoster(enabled: boolean, everyMs = 3000) {
  const api = useRoomApi();
  const [roster, setRoster] = useState<Roster | null>(null);
  const load = useCallback(() => {
    api
      .call<Roster>('/roster')
      .then(setRoster)
      .catch(() => {});
  }, [api]);
  useEffect(() => {
    if (!enabled) {
      setRoster(null);
      return;
    }
    load();
    const t = setInterval(load, everyMs);
    return () => clearInterval(t);
  }, [enabled, load, everyMs]);
  return { roster, reload: load };
}
