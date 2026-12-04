'use client';

import { useEffect, useRef, useState } from 'react';
import {
  createLocalAudioTrack,
  createLocalTracks,
  createLocalVideoTrack,
  Track,
  type AudioCaptureOptions,
  type LocalAudioTrack,
  type LocalVideoTrack,
  type VideoCaptureOptions,
} from 'livekit-client';
import type { DeviceChoices } from '@/lib/live';

export interface LocalMedia {
  audio?: LocalAudioTrack;
  video?: LocalVideoTrack;
}

type Kind = 'audio' | 'video';

export const AUDIO: AudioCaptureOptions = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
/** True on phones and tablets (evaluated in the browser; false while rendering on the server). */
export const IS_PHONE = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
// Phones on mobile data send 540p: lighter to upload and smoother over weak networks.
export const VIDEO: VideoCaptureOptions = {
  facingMode: 'user',
  resolution: IS_PHONE ? { width: 960, height: 540, frameRate: 24 } : { width: 1280, height: 720, frameRate: 24 },
};

const alive = (t?: { mediaStreamTrack?: MediaStreamTrack }) => !!t && t.mediaStreamTrack?.readyState !== 'ended';

/**
 * Owns the camera and microphone on the device check (before joining).
 *
 * Pass `active` false once the room opens: the tracks are released there and
 * the room opens the devices itself (LiveKit's standard path). Phones allow
 * only one open camera, so the preview must let go before the room asks.
 *
 * - Both devices are asked for together first (one permission prompt). If that
 *   fails, each is tried alone, so only the device that failed is turned off.
 * - Turning a device off in the lobby releases it (the camera light goes out).
 * - `active` false (left the room, page with no lobby) releases everything.
 */
export function useLocalMedia(active: boolean, choices: DeviceChoices, setChoices: (c: DeviceChoices) => void) {
  const [media, setMedia] = useState<LocalMedia>({});
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState({ audio: false, video: false });
  const [tick, setTick] = useState(0);

  const mediaRef = useRef(media);
  mediaRef.current = media;
  const want = useRef({ active, choices });
  want.current = { active, choices };
  const setChoicesRef = useRef(setChoices);
  setChoicesRef.current = setChoices;
  const pending = useRef({ audio: false, video: false });

  const wanted = (k: Kind) => want.current.active && (k === 'audio' ? want.current.choices.micOn : want.current.choices.camOn);

  useEffect(() => {
    // Release what is no longer wanted.
    (['audio', 'video'] as Kind[]).forEach((k) => {
      const t = mediaRef.current[k];
      if (t && !wanted(k)) {
        t.stop();
        setMedia((m) => ({ ...m, [k]: undefined }));
      }
    });

    const need = (k: Kind) => wanted(k) && !alive(mediaRef.current[k]) && !pending.current[k];
    const kinds = (['audio', 'video'] as Kind[]).filter(need);
    if (kinds.length === 0) return;

    const begin = (ks: Kind[]) => {
      ks.forEach((k) => (pending.current[k] = true));
      setStarting((s) => ({ ...s, ...Object.fromEntries(ks.map((k) => [k, true])) }));
    };
    const finish = (ks: Kind[]) => {
      ks.forEach((k) => (pending.current[k] = false));
      setStarting((s) => ({ ...s, ...Object.fromEntries(ks.map((k) => [k, false])) }));
      setTick((n) => n + 1); // re-check: choices may have changed meanwhile
    };
    const keep = (k: Kind, track: LocalAudioTrack | LocalVideoTrack) => {
      if (!wanted(k)) return track.stop();
      setMedia((m) => {
        if (m[k] && m[k] !== track) m[k]!.stop();
        return { ...m, [k]: track };
      });
    };
    const fail = (k: Kind, e: Error) => {
      setError(deviceErrorText(e, k));
      const c = want.current.choices;
      setChoicesRef.current({ ...c, [k === 'audio' ? 'micOn' : 'camOn']: false });
    };
    const one = async (k: Kind) => {
      try {
        keep(k, k === 'audio' ? await createLocalAudioTrack(AUDIO) : await createLocalVideoTrack(VIDEO));
        return true;
      } catch (e) {
        fail(k, e as Error);
        return false;
      }
    };

    begin(kinds);
    void (async () => {
      let ok = true;
      if (kinds.length === 2) {
        try {
          const tracks = await createLocalTracks({ audio: AUDIO, video: VIDEO });
          for (const t of tracks) keep(t.kind === Track.Kind.Audio ? 'audio' : 'video', t as LocalAudioTrack | LocalVideoTrack);
        } catch {
          // Find out which one is the problem.
          ok = (await one('audio')) && ok;
          ok = (await one('video')) && ok;
        }
      } else {
        ok = await one(kinds[0]!);
      }
      if (ok) setError(null);
      finish(kinds);
    })();
  }, [active, choices.micOn, choices.camOn, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Release on unmount.
  useEffect(
    () => () => {
      mediaRef.current.audio?.stop();
      mediaRef.current.video?.stop();
    },
    [],
  );

  return { media, error, starting };
}

export function deviceErrorText(e: Error, kind: Kind): string {
  const what = kind === 'audio' ? 'microphone' : 'camera';
  if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
    return `Permission for the ${what} was blocked. Allow it from the lock icon next to the web address, then turn it on again.`;
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return `No ${what} was found on this device.`;
  if (e.name === 'NotReadableError' || e.name === 'AbortError')
    return `The ${what} is busy in another app (for example a call or the camera app). Close it, then turn the ${what} on again.`;
  return `Could not start the ${what} (${e.message}).`;
}
