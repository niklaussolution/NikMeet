'use client';

import { useState } from 'react';
import { joinUrl } from '@/lib/meetings';

/** Shows a join link with a one-click copy button. */
export function CopyLink({ code, compact = false }: { code: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const url = joinUrl(code);

  async function copy(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Fallback for browsers that block the async clipboard API.
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (compact) {
    return (
      <button onClick={copy} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-50" title={url}>
        {copied ? 'Copied ✓' : 'Copy link'}
      </button>
    );
  }

  return (
    <div className="flex items-stretch overflow-hidden rounded-xl border border-slate-300 bg-white">
      <input readOnly value={url} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 px-3 py-2.5 font-mono text-sm text-slate-700 outline-none" />
      <button onClick={copy} className="shrink-0 bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
        {copied ? 'Copied ✓' : 'Copy link'}
      </button>
    </div>
  );
}
