import { PersonRef } from '@/lib/meetings';

export function InviteeTable({ people }: { people: PersonRef[] }) {
  if (!people.length) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
        No expected participants. Anyone with the link can ask to join as an unlisted guest.
      </p>
    );
  }
  return (
    <div className="max-h-96 overflow-auto rounded-xl border border-slate-200">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="px-4 py-2 font-medium">Email</th>
            <th className="px-4 py-2 font-medium">Mobile</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id} className="border-t border-slate-100">
              <td className="px-4 py-2 font-medium">
                {p.name}
                {p.isActive === false && <span className="ml-2 text-xs font-normal text-slate-400">(inactive)</span>}
              </td>
              <td className="px-4 py-2 text-slate-600">{p.email}</td>
              <td className="px-4 py-2 text-slate-600">{p.mobile ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
