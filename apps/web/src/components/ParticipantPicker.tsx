'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, Participant } from '@/lib/api';
import { PersonRef } from '@/lib/meetings';
import { inputClass } from '@/components/ui';

interface ListResponse {
  items: Participant[];
  total: number;
}

/** Room limit is 25 including the host. */
const ROOM_LIMIT = 24;

/**
 * Search the participant directory and build the expected list for a
 * meeting. Selection is controlled by the parent.
 */
export function ParticipantPicker({ value, onChange }: { value: PersonRef[]; onChange: (v: PersonRef[]) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Participant[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [addingAll, setAddingAll] = useState(false);
  const selectedIds = useMemo(() => new Set(value.map((p) => p.id)), [value]);

  useEffect(() => {
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ status: 'active', pageSize: '20' });
        if (query.trim()) params.set('q', query.trim());
        const r = await api<ListResponse>(`/participants?${params}`);
        setResults(r.items);
        setTotal(r.total);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const add = (p: PersonRef) => !selectedIds.has(p.id) && onChange([...value, { id: p.id, name: p.name, email: p.email }]);
  const remove = (id: string) => onChange(value.filter((p) => p.id !== id));

  /** Adds every active participant matching the current search (all pages). */
  async function addAllMatching() {
    setAddingAll(true);
    try {
      const all: Participant[] = [];
      for (let page = 1; page <= 10; page++) {
        const params = new URLSearchParams({ status: 'active', pageSize: '100', page: String(page) });
        if (query.trim()) params.set('q', query.trim());
        const r = await api<ListResponse>(`/participants?${params}`);
        all.push(...r.items);
        if (all.length >= r.total) break;
      }
      const merged = [...value];
      for (const p of all) if (!selectedIds.has(p.id)) merged.push({ id: p.id, name: p.name, email: p.email });
      onChange(merged);
    } finally {
      setAddingAll(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="rounded-xl border border-slate-200">
        <div className="border-b border-slate-200 p-3">
          <input
            type="search"
            placeholder="Search participants"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={inputClass}
          />
          <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
            <span>{loading ? 'Searching…' : `${total} match${total === 1 ? '' : 'es'}`}</span>
            {total > 0 && (
              <button type="button" onClick={addAllMatching} disabled={addingAll} className="font-medium text-brand-600 hover:underline disabled:opacity-50">
                {addingAll ? 'Adding…' : query.trim() ? `Add all ${total} matches` : `Add all ${total} active`}
              </button>
            )}
          </div>
        </div>
        <ul className="max-h-64 overflow-y-auto">
          {results.map((p) => {
            const picked = selectedIds.has(p.id);
            return (
              <li key={p.id} className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 last:border-0">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="truncate text-xs text-slate-500">{p.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => add(p)}
                  disabled={picked}
                  className="shrink-0 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:border-transparent disabled:text-emerald-700"
                >
                  {picked ? 'Added ✓' : 'Add'}
                </button>
              </li>
            );
          })}
          {!loading && results.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">No active participants found.</li>}
        </ul>
      </div>

      <div className="rounded-xl border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-3">
          <span className="text-sm font-medium">Expected participants · {value.length}</span>
          {value.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="text-xs font-medium text-slate-500 hover:text-red-600">
              Clear all
            </button>
          )}
        </div>
        {value.length > ROOM_LIMIT && (
          <p className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            A meeting room holds 25 people including the host, so at most {ROOM_LIMIT} participants can be in the call at the same time.
          </p>
        )}
        <ul className="max-h-64 overflow-y-auto">
          {value.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 last:border-0">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{p.name}</div>
                <div className="truncate text-xs text-slate-500">{p.email}</div>
              </div>
              <button type="button" onClick={() => remove(p.id)} aria-label={`Remove ${p.name}`} className="shrink-0 rounded-md px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-red-600">
                ✕
              </button>
            </li>
          ))}
          {value.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-slate-500">
              Nobody selected yet. For an open meeting you can leave this empty; anyone with the link can ask to join as an unlisted guest.
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
