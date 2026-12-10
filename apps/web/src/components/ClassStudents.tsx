'use client';

import { useMemo, useState } from 'react';
import { PersonRef } from '@/lib/meetings';
import { inputClass } from '@/components/ui';

/** A class's students (the admin assigns them from the Trainers page). */
export function ClassStudents({ people }: { people: PersonRef[] }) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? people.filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)) : people;
  }, [people, query]);

  if (!people.length) {
    return <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">No students in this class yet.</p>;
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 p-3">
        <input type="search" placeholder="Search students" value={query} onChange={(e) => setQuery(e.target.value)} className={inputClass} />
      </div>
      <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-auto">
        {shown.map((p) => (
          <li key={p.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700" aria-hidden>
              {(p.name.trim()[0] ?? '?').toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {p.name}
                {p.isActive === false && <span className="ml-2 text-xs font-normal text-slate-400">(inactive)</span>}
              </span>
              <span className="block truncate text-xs text-slate-500" title={p.email}>
                {p.email}
                {p.mobile ? ` · ${p.mobile}` : ''}
              </span>
            </span>
          </li>
        ))}
        {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">No student matches “{query}”.</li>}
      </ul>
    </div>
  );
}
