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
      <div className="max-h-96 overflow-auto">
        <table className="nm-stack w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Email</th>
              <th className="px-3 py-2 font-medium">Mobile</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                <td className="px-3 py-2 font-medium">
                  {p.name}
                  {p.isActive === false && <span className="ml-2 text-xs font-normal text-slate-400">(inactive)</span>}
                </td>
                <td className="px-3 py-2 text-slate-600">{p.email}</td>
                <td className="px-3 py-2 text-slate-600" data-label="Mobile">{p.mobile ?? '—'}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={3} className="px-3 py-6 text-center text-slate-500">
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
