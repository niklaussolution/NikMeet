'use client';

import { useRef, useState } from 'react';
import { FiPlus, FiTrash2, FiUserPlus, FiUsers, FiX } from 'react-icons/fi';
import { ActionMenu } from '@/components/ActionMenu';
import { MdOutlineAdminPanelSettings } from 'react-icons/md';
import { api } from '@/lib/api';
import type { PersonRef } from '@/lib/meetings';
import { Button, Modal, inputClass } from '@/components/ui';

const MAX_COHOSTS = 2;

/**
 * The people expected in a meeting. The admin can feed people straight into
 * an upcoming or live meeting (name, email, mobile), make up to two of them co-host,
 * and take people off the list. Everyone on the list gets attendance.
 */
export function MeetingPeople({ meetingId, people, canEdit, onChanged }: { meetingId: string; people: PersonRef[]; canEdit: boolean; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cohosts = people.filter((p) => p.isCohost).length;

  async function run(id: string, path: string, init: RequestInit) {
    setBusy(id);
    setError(null);
    try {
      await api(`/meetings/${meetingId}/people/${id}${path}`, init);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <FiUsers className="text-brand-600" aria-hidden /> Expected participants · {people.length}
        </h2>
        {canEdit && (
          <Button onClick={() => setAdding(true)}>
            <FiUserPlus aria-hidden /> Add people
          </Button>
        )}
      </div>
      {canEdit && (
        <p className="-mt-1 mb-3 text-sm text-slate-500">
          People you add here belong to this meeting only and get attendance (Present, Absent or your own word). Use ⋮ to make someone co-host (at most{' '}
          {MAX_COHOSTS}) or remove them.
        </p>
      )}
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {people.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
          No expected participants. Anyone with the link can ask to join as an unlisted guest.
        </p>
      ) : (
        <div className="max-h-[28rem] overflow-auto rounded-xl border border-slate-200 bg-white">
          <table className="nm-stack w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Mobile</th>
                <th className="px-4 py-2 font-medium">Role</th>
                {canEdit && <th className="px-4 py-2" />}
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
                  <td className="px-4 py-2 text-slate-600" data-label="Mobile">{p.mobile || '—'}</td>
                  <td className="px-4 py-2">
                    <CohostBadge on={!!p.isCohost} />
                  </td>
                  {canEdit && (
                    <td className="nm-actions px-2 py-1.5 text-right">
                      <ActionMenu
                        label={`Options for ${p.name}`}
                        disabled={busy === p.id}
                        actions={[
                          p.isCohost
                            ? {
                                key: 'cohost',
                                label: 'Remove co-host',
                                icon: <MdOutlineAdminPanelSettings />,
                                onClick: () => run(p.id, '', { method: 'PATCH', body: JSON.stringify({ cohost: false }) }),
                              }
                            : {
                                key: 'cohost',
                                label: 'Make co-host',
                                icon: <MdOutlineAdminPanelSettings />,
                                disabled: cohosts >= MAX_COHOSTS,
                                note: cohosts >= MAX_COHOSTS ? `At most ${MAX_COHOSTS} co-hosts` : 'Joins as co-host once you let them in',
                                onClick: () => run(p.id, '', { method: 'PATCH', body: JSON.stringify({ cohost: true }) }),
                              },
                          {
                            key: 'remove',
                            label: 'Remove from this meeting',
                            icon: <FiTrash2 />,
                            danger: true,
                            onClick: () => confirm(`Take ${p.name} off this meeting's list?`) && run(p.id, '', { method: 'DELETE' }),
                          },
                        ]}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={adding} title="Add people to this meeting" onClose={() => setAdding(false)} wide>
        <FeedForm
          meetingId={meetingId}
          cohostsLeft={MAX_COHOSTS - cohosts}
          onCancel={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            onChanged();
          }}
        />
      </Modal>
    </section>
  );
}

function CohostBadge({ on }: { on: boolean }) {
  return on ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
      <MdOutlineAdminPanelSettings aria-hidden /> Co-host
    </span>
  ) : (
    <span className="text-xs text-slate-500">Participant</span>
  );
}

interface Row {
  key: number;
  name: string;
  email: string;
  mobile: string;
  cohost: boolean;
}
type RowErrors = Record<number, { name?: string; email?: string; mobile?: string }>;

function FeedForm({ meetingId, cohostsLeft, onSaved, onCancel }: { meetingId: string; cohostsLeft: number; onSaved: () => void; onCancel: () => void }) {
  const next = useRef(1);
  const blank = (): Row => ({ key: next.current++, name: '', email: '', mobile: '', cohost: false });
  const [rows, setRows] = useState<Row[]>(() => [blank()]);
  const [errors, setErrors] = useState<RowErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstInputs = useRef(new Map<number, HTMLInputElement>());
  const cohostsPicked = rows.filter((r) => r.cohost).length;

  const update = (key: number, patch: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  function addRow() {
    const row = blank();
    setRows((cur) => [...cur, row]);
    setTimeout(() => firstInputs.current.get(row.key)?.focus(), 0);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const r = await api<{ added: number; rowErrors: RowErrors }>(`/meetings/${meetingId}/people`, {
        method: 'POST',
        body: JSON.stringify({ rows: rows.map(({ name, email, mobile, cohost }) => ({ name, email, mobile, cohost })) }),
      });
      if (Object.keys(r.rowErrors).length) {
        setErrors(r.rowErrors);
        setFormError('Nothing was saved. Fix the rows marked in red.');
        setBusy(false);
        return;
      }
      onSaved();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save');
      setBusy(false);
    }
  }

  const cols = 'sm:grid-cols-[1fr_1.3fr_1fr_auto_auto]';
  const err = (m?: string) => (m ? <span className="mt-0.5 block text-xs text-red-600">{m}</span> : null);
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className={`hidden gap-2 px-1 text-xs font-medium uppercase tracking-wide text-slate-500 sm:grid ${cols}`}>
        <span>Full name</span>
        <span>Email</span>
        <span>Mobile</span>
        <span>Co-host</span>
        <span className="w-8" />
      </div>
      <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1 sm:space-y-2">
        {rows.map((r, i) => {
          const e = errors[i] ?? {};
          return (
            <div key={r.key} className={`grid gap-2 rounded-xl border border-slate-200 p-3 sm:items-start sm:rounded-none sm:border-0 sm:p-0 ${cols}`}>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500 sm:hidden">Full name</span>
                <input
                  ref={(el) => {
                    if (el) firstInputs.current.set(r.key, el);
                    else firstInputs.current.delete(r.key);
                  }}
                  className={`${inputClass} ${e.name ? 'border-red-400' : ''}`}
                  value={r.name}
                  onChange={(ev) => update(r.key, { name: ev.target.value })}
                  required
                  maxLength={120}
                  autoFocus={i === 0}
                  aria-label={`Row ${i + 1} name`}
                />
                {err(e.name)}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500 sm:hidden">Email</span>
                <input
                  type="email"
                  className={`${inputClass} ${e.email ? 'border-red-400' : ''}`}
                  value={r.email}
                  onChange={(ev) => update(r.key, { email: ev.target.value })}
                  required
                  maxLength={254}
                  aria-label={`Row ${i + 1} email`}
                />
                {err(e.email)}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500 sm:hidden">Mobile</span>
                <input
                  type="tel"
                  inputMode="tel"
                  className={`${inputClass} ${e.mobile ? 'border-red-400' : ''}`}
                  value={r.mobile}
                  onChange={(ev) => update(r.key, { mobile: ev.target.value })}
                  required
                  maxLength={30}
                  placeholder="10-digit number"
                  aria-label={`Row ${i + 1} mobile`}
                />
                {err(e.mobile)}
              </label>
              <label
                className="flex h-10 items-center gap-2 text-sm"
                title={!r.cohost && cohostsPicked >= cohostsLeft ? `At most ${MAX_COHOSTS} co-hosts` : undefined}
              >
                <input
                  type="checkbox"
                  checked={r.cohost}
                  disabled={!r.cohost && cohostsPicked >= cohostsLeft}
                  onChange={(ev) => update(r.key, { cohost: ev.target.checked })}
                  className="h-4 w-4 accent-brand-600"
                />
                <span className="sm:sr-only">Make co-host</span>
                <MdOutlineAdminPanelSettings className={`hidden text-lg sm:block ${r.cohost ? 'text-brand-600' : 'text-slate-300'}`} aria-hidden />
              </label>
              <button
                type="button"
                onClick={() => setRows((cur) => (cur.length === 1 ? cur : cur.filter((x) => x.key !== r.key)))}
                disabled={rows.length === 1}
                aria-label={`Remove row ${i + 1}`}
                className="flex h-10 w-8 items-center justify-center justify-self-end rounded-md text-slate-400 hover:bg-slate-100 hover:text-red-600 disabled:invisible"
              >
                <FiX aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={addRow}
        disabled={rows.length >= 200}
        className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
      >
        <FiPlus aria-hidden /> Add another
      </button>
      {formError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
      <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          <FiUserPlus aria-hidden /> {busy ? 'Adding…' : rows.length === 1 ? 'Add person' : `Add ${rows.length} people`}
        </Button>
      </div>
    </form>
  );
}
