'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePreviewTracks } from '@livekit/components-react';
import { Track, type LocalVideoTrack } from 'livekit-client';
import type { DeviceChoices } from '@/lib/live';

/**
 * Camera preview with mic/camera toggles, shown before joining so people can
 * check their devices. Tracks are released when the component unmounts.
 */
export function DevicePreview({
  value,
  onChange,
  name,
}: {
  value: DeviceChoices;
  onChange: (v: DeviceChoices) => void;
  name?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const options = useMemo(() => ({ audio: value.micOn, video: value.camOn }), [value.micOn, value.camOn]);
  const tracks = usePreviewTracks(options, (e) => {
    setError(deviceErrorText(e));
    // Join with devices off rather than failing inside the room; people can turn them back on to retry.
    onChange({ micOn: false, camOn: false });
  });
  const video = tracks?.find((t) => t.kind === Track.Kind.Video) as LocalVideoTrack | undefined;
  const videoEl = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!video || !videoEl.current) return;
    const el = videoEl.current;
    video.attach(el);
    return () => {
      video.detach(el);
    };
  }, [video]);

  useEffect(() => {
    if (tracks && tracks.length > 0) setError(null);
  }, [tracks]);

  const initials = (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

  return (
    <div>
      <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-slate-900">
        {value.camOn && video ? (
          <video ref={videoEl} className="h-full w-full -scale-x-100 object-cover" muted playsInline autoPlay />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-slate-700 text-2xl font-semibold text-white">
              {initials || '🙂'}
            </div>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex justify-center gap-3 p-3">
          <Toggle on={value.micOn} label={value.micOn ? 'Turn off microphone' : 'Turn on microphone'} onClick={() => onChange({ ...value, micOn: !value.micOn })}>
            {value.micOn ? 'Mic on' : 'Mic off'}
          </Toggle>
          <Toggle on={value.camOn} label={value.camOn ? 'Turn off camera' : 'Turn on camera'} onClick={() => onChange({ ...value, camOn: !value.camOn })}>
            {value.camOn ? 'Camera on' : 'Camera off'}
          </Toggle>
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-amber-700">{error}</p>}
    </div>
  );
}

function Toggle({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={`rounded-full px-4 py-2 text-sm font-medium shadow ${on ? 'bg-white/90 text-ink hover:bg-white' : 'bg-red-600 text-white hover:bg-red-700'}`}
    >
      {children}
    </button>
  );
}

function deviceErrorText(e: Error): string {
  if (e.name === 'NotAllowedError') return 'Camera or microphone permission was blocked. Allow it in your browser’s address bar, or join with them off.';
  if (e.name === 'NotFoundError') return 'No camera or microphone was found. You can still join with them off.';
  if (e.name === 'NotReadableError') return 'Your camera or microphone is being used by another app.';
  return `Could not start your camera or microphone (${e.message}).`;
}
