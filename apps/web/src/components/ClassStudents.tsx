'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { PersonRef, SeriesListItem } from '@/lib/meetings';
import { Button, inputClass } from '@/components/ui';

/** A class's students, with a way to move the ticked ones to another class. */
export function ClassStudents({ seriesId, people, onMoved }: { seriesId: string; people: PersonRef[]; onMoved: (msg: string) => void }) {
  const [classes, setClasses] = useState<SeriesListItem[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    api<SeriesListItem[]>('/series')
      .then((all) => setClasses(all.filter((c) => c.id !== seriesId && c.isActive)))
      .catch(() => setClasses([]));
  }, [seriesId]);

  // Forget ticks for people who are no longer in this class.
  useEffect(() => setTicked((cur) => new Set([...cur].filter((id) => people.some((p) => p.id === id)))), [people]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? people.filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)) : people;
  }, [people, query]);
  const allShownTicked = shown.length > 0 && shown.every((p) => ticked.has(p.id));

  function tick(id: string, on: boolean) {
    setTicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function move() {
    const target = classes.find((c) => c.id === to);
    if (!target || !ticked.size) return;
    const n = ticked.size;
    if (!confirm(`Move ${n} student${n === 1 ? '' : 's'} to "${target.title}"? They leave this class's upcoming sessions. Their past attendance here is kept.`))
      return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ moved: number }>(`/series/${seriesId}/move-students`, {
        method: 'POST',
        body: JSON.stringify({ participantIds: [...ticked], toSeriesId: to }),
      });
      setTicked(new Set());
      setTo('');
      onMoved(`${r.moved} student${r.moved === 1 ? ' was' : 's were'} moved to "${target.title}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not move the students.');
    } finally {
      setBusy(false);
    }
  }

  if (!people.length) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
        No students yet. On the Participants page, choose this class as the batch when you add, edit or import people.
      </p>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
        <input
          type="search"
          placeholder="Search students"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`${inputClass} w-auto min-w-48 flex-1`}
        />
        <select className={`${inputClass} w-auto min-w-44`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Class to move students to">
          <option value="">Move to class…</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <Button onClick={move} disabled={busy || !to || ticked.size === 0}>
          {busy ? 'Moving…' : `Move selected${ticked.size ? ` (${ticked.size})` : ''}`}
        </Button>
      </div>
      {classes.length === 0 && <p className="border-b border-slate-100 px-3 py-2 text-xs text-slate-500">Create another class to move students into it.</p>}
      {error && <p className="border-b border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={allShownTicked}
                  onChange={(e) => shown.forEach((p) => tick(p.id, e.target.checked))}
                  aria-label="Select all shown students"
                />
              </th>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Email</th>
              <th className="px-3 py-2 font-medium">Mobile</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={ticked.has(p.id)}
                    onChange={(e) => tick(p.id, e.target.checked)}
                    aria-label={`Select ${p.name}`}
                  />
                </td>
                <td className="px-3 py-2 font-medium">
                  {p.name}
                  {p.isActive === false && <span className="ml-2 text-xs font-normal text-slate-400">(inactive)</span>}
                </td>
                <td className="px-3 py-2 text-slate-600">{p.email}</td>
                <td className="px-3 py-2 text-slate-600">{p.mobile ?? '—'}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                  No student matches “{query}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
