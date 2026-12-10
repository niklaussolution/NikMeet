'use client';

import { useEffect, useRef } from 'react';
import { CameraDisabledIcon, CameraIcon, MicDisabledIcon, MicIcon } from '@livekit/components-react';
import type { DeviceChoices } from '@/lib/live';
import type { LocalMedia } from './useLocalMedia';

/**
 * Camera preview with mic/camera toggles, shown before joining so people can
 * check their devices. The tracks belong to the page (useLocalMedia) so the
 * same ones carry on into the room.
 */
export function DevicePreview({
  value,
  onChange,
  media,
  error,
  starting,
  name,
  photo,
}: {
  value: DeviceChoices;
  onChange: (v: DeviceChoices) => void;
  media: LocalMedia;
  error: string | null;
  starting: { audio: boolean; video: boolean };
  name?: string;
  /** Google profile photo, shown while the camera is off. */
  photo?: string;
}) {
  const videoEl = useRef<HTMLVideoElement>(null);
  const video = media.video;

  useEffect(() => {
    if (!video || !videoEl.current) return;
    const el = videoEl.current;
    video.attach(el);
    return () => {
      video.detach(el);
    };
  }, [video]);

  const initials = (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

  return (
    <div>
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-neutral-900 ring-1 ring-white/10 sm:aspect-video">
        {value.camOn && video ? (
          <video ref={videoEl} className="h-full w-full -scale-x-100 object-cover" muted playsInline autoPlay />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3">
            <div className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-brand-600 text-2xl font-semibold text-white">
              {initials || '🙂'}
              {photo && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt="" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" />
              )}
            </div>
            {value.camOn && starting.video && <p className="text-sm text-slate-300">Starting camera…</p>}
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex justify-center gap-4 p-3">
          <Toggle on={value.micOn} label={value.micOn ? 'Turn off microphone' : 'Turn on microphone'} onClick={() => onChange({ ...value, micOn: !value.micOn })}>
            {value.micOn ? <MicIcon /> : <MicDisabledIcon />}
          </Toggle>
          <Toggle on={value.camOn} label={value.camOn ? 'Turn off camera' : 'Turn on camera'} onClick={() => onChange({ ...value, camOn: !value.camOn })}>
            {value.camOn ? <CameraIcon /> : <CameraDisabledIcon />}
          </Toggle>
        </div>
      </div>
      {error && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Toggle({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition [&_svg]:h-5 [&_svg]:w-5 ${
        on ? 'bg-white/90 text-ink hover:bg-white' : 'bg-red-600 text-white hover:bg-red-700'
      }`}
    >
      {children}
    </button>
  );
}
