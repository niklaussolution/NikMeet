'use client';

import { useEffect, useRef, useState } from 'react';

/** What the page needs from Google's ID token (the server checks the token itself). */
export interface GoogleAccount {
  credential: string;
  email: string;
  name: string;
  picture?: string;
}

interface GsiId {
  initialize(o: {
    client_id: string;
    callback: (r: { credential: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    use_fedcm_for_prompt?: boolean;
    context?: 'signin' | 'signup' | 'use';
    ux_mode?: 'popup' | 'redirect';
    login_uri?: string;
  }): void;
  renderButton(el: HTMLElement, o: Record<string, unknown>): void;
  prompt(): void;
  cancel(): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GsiId } };
  }
}

const SCRIPT = 'https://accounts.google.com/gsi/client';
let loading: Promise<void> | null = null;
function loadGsi() {
  if (typeof window !== 'undefined' && window.google?.accounts?.id) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('Could not load Google sign-in'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Reads the (already signed) ID token's payload for display only. */
export function readToken(credential: string): Omit<GoogleAccount, 'credential'> | null {
  try {
    const part = credential.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(part.padEnd(part.length + ((4 - (part.length % 4)) % 4), '='))
        .split('')
        .map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))
        .join(''),
    );
    const p = JSON.parse(json) as { email?: string; name?: string; picture?: string };
    return p.email ? { email: p.email, name: p.name ?? p.email.split('@')[0]!, picture: p.picture } : null;
  } catch {
    return null;
  }
}

/** iPhone/iPad (iPadOS reports itself as a Mac with touch). */
export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Server path Google posts to in redirect mode (must be an authorised redirect URI in Google Cloud). */
export const GOOGLE_RETURN_PATH = '/api/public/google/return';

/**
 * Google's own "Continue with Google" button and account chooser (the accounts
 * already signed in on the phone or browser). Also opens the chooser by itself
 * once when `autoPrompt` is set.
 *
 * On iPhone/iPad Google's popup is often blocked, so with `returnCode` the
 * button goes to Google's page and back instead (redirect mode): the server
 * sends the account back to /m/<returnCode> in the URL fragment.
 */
export function GoogleAccountButton({
  clientId,
  onPicked,
  autoPrompt = true,
  returnCode,
}: {
  clientId: string;
  onPicked: (a: GoogleAccount) => void;
  autoPrompt?: boolean;
  returnCode?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const picked = useRef(onPicked);
  picked.current = onPicked;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    loadGsi()
      .then(() => {
        const id = window.google?.accounts.id;
        if (gone || !id || !box.current) return;
        const redirect = !!returnCode && isIOS();
        if (redirect) {
          // Tells the server which meeting to send the account back to.
          document.cookie = `nm_gjoin=${encodeURIComponent(returnCode)}; Path=/api/public/google; Max-Age=900; SameSite=None; Secure`;
        }
        id.initialize({
          client_id: clientId,
          callback: ({ credential }) => {
            const p = readToken(credential);
            if (p) picked.current({ credential, ...p });
            else setError('Google sign-in did not work. Try again.');
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_prompt: true,
          context: 'use',
          ...(redirect ? { ux_mode: 'redirect' as const, login_uri: window.location.origin + GOOGLE_RETURN_PATH } : {}),
        });
        const width = Math.min(400, Math.max(220, Math.floor(box.current.getBoundingClientRect().width)));
        id.renderButton(box.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          logo_alignment: 'left',
          width,
        });
        if (autoPrompt && !redirect) id.prompt();
      })
      .catch(() => !gone && setError('Could not reach Google. Check your internet connection and reload the page.'));
    return () => {
      gone = true;
      window.google?.accounts.id.cancel();
    };
  }, [clientId, autoPrompt, returnCode]);

  return (
    <div>
      <div ref={box} className="flex min-h-11 w-full justify-center" />
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}
