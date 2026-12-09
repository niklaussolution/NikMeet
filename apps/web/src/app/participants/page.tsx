'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { Button, Modal, inputClass } from '@/components/ui';
import { api, Participant } from '@/lib/api';
import { ParticipantForm } from './ParticipantForm';
import { AddParticipantsForm } from '@/components/AddParticipantsForm';
import { ImportWizard } from './ImportWizard';
import { classLabel, useClassOptions } from '@/components/useClasses';
import { DeleteDialog } from '@/components/DeleteDialog';

interface DeleteImpact {
  people: number;
  attendanceRecords: number;
  classPlaces: number;
  inLiveMeeting: number;
}

type StatusFilter = 'active' | 'inactive' | 'all';

interface ListResponse {
  items: Participant[];
  total: number;
  page: number;
  pageSize: number;
  totals: { active: number; inactive: number };
}

const PAGE_SIZE = 25;

export default function ParticipantsPage() {
  return (
    <AppShell allow={['TRAINER']}>
      <ParticipantsDirectory />
    </AppShell>
  );
}

function ParticipantsDirectory() {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Participant | null | undefined>(undefined); // undefined = closed, null = new
  const [importOpen, setImportOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const classes = useClassOptions();
  const [classFilter, setClassFilter] = useState(''); // '' all, 'none', or a class id
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [bulkClass, setBulkClass] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  /** People about to be deleted, with what that would remove. */
  const [deleting, setDeleting] = useState<{ ids: string[]; label: string; impact: DeleteImpact } | null>(null);
  const cols = 7;

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => {
    setPage(1);
    setTicked(new Set());
  }, [debounced, status, classFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        status,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debounced.trim()) params.set('q', debounced.trim());
      if (classFilter) params.set('classId', classFilter);
      setData(await api<ListResponse>(`/participants?${params}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load participants');
    } finally {
      setLoading(false);
    }
  }, [debounced, status, page, classFilter]);

  const pageIds = data?.items.map((p) => p.id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => ticked.has(id));
  function tick(id: string, on: boolean) {
    setTicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function startDelete(ids: string[], label: string) {
    try {
      const impact = await api<DeleteImpact>('/participants/delete/preview', { method: 'POST', body: JSON.stringify({ participantIds: ids }) });
      setDeleting({ ids, label, impact });
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not check what would be deleted.');
    }
  }

  /** Puts the ticked people in the chosen class, or (empty choice) out of every class. */
  async function assignTicked(remove: boolean) {
    const target = classes.open.find((c) => c.id === bulkClass);
    const n = ticked.size;
    if (!remove && !target) return;
    const what = remove
      ? `Take ${n} ${n === 1 ? 'person' : 'people'} out of their classes?`
      : `Put ${n} ${n === 1 ? 'person' : 'people'} in "${classLabel(target!)}"?`;
    if (!confirm(`${what} Their upcoming sessions are updated; past attendance is kept.`)) return;
    setBulkBusy(true);
    try {
      const r = await api<{ assigned: number }>('/participants/assign', {
        method: 'POST',
        body: JSON.stringify({ participantIds: [...ticked], seriesId: remove ? null : bulkClass }),
      });
      setToast(remove ? `${r.assigned} taken out of their classes` : `${r.assigned} put in ${target!.title}`);
      setTicked(new Set());
      setBulkClass('');
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not assign the class.');
    } finally {
      setBulkBusy(false);
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  async function toggleActive(p: Participant) {
    if (p.isActive && !confirm(`Deactivate ${p.name}? They will no longer appear when selecting people for meetings. You can reactivate them later.`)) return;
    await api(`/participants/${p.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !p.isActive }),
    });
    setToast(`${p.name} ${p.isActive ? 'deactivated' : 'reactivated'}`);
    load();
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Participants</h1>
          <p className="mt-1 text-sm text-slate-500">
            {data ? `${data.totals.active} active · ${data.totals.inactive} inactive` : 'People you can add to meetings and classes'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setImportOpen(true)}>
            Import from sheet
          </Button>
          <Button onClick={() => setEditing(null)}>Add participant</Button>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <input
          type="search"
          placeholder="Search name, email or mobile"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`${inputClass} max-w-sm bg-white`}
        />
        <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
          {(['active', 'inactive', 'all'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`rounded-md px-3 py-1.5 capitalize ${status === s ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {s}
            </button>
          ))}
        </div>
        <select
          className={`${inputClass} w-auto min-w-48 bg-white`}
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          aria-label="Filter by class"
        >
          <option value="">All classes</option>
          <option value="none">Not in any class</option>
          {classes.all.map((c) => (
            <option key={c.id} value={c.id}>
              {classLabel(c)}
              {c.isActive ? '' : ' (stopped)'}
            </option>
          ))}
        </select>
      </div>

      {ticked.size > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-brand-100 bg-brand-50 px-4 py-2.5 text-sm">
          <span className="font-medium">{ticked.size} selected</span>
          <button type="button" onClick={() => setTicked(new Set())} className="text-slate-500 hover:underline">
            Clear
          </button>
          <span className="flex-1" />
          <select
            className={`${inputClass} w-auto min-w-48 bg-white`}
            value={bulkClass}
            onChange={(e) => setBulkClass(e.target.value)}
            aria-label="Class to put the selected people in"
          >
            <option value="">Choose class…</option>
            {classes.open.map((c) => (
              <option key={c.id} value={c.id}>
                {classLabel(c)}
              </option>
            ))}
          </select>
          <Button onClick={() => assignTicked(false)} disabled={bulkBusy || !bulkClass}>
            {bulkBusy ? 'Saving…' : 'Assign to class'}
          </Button>
          <Button variant="secondary" onClick={() => assignTicked(true)} disabled={bulkBusy}>
            Remove from class
          </Button>
          <Button
            variant="secondary"
            className="text-red-600"
            disabled={bulkBusy}
            onClick={() => startDelete([...ticked], `${ticked.size} ${ticked.size === 1 ? 'participant' : 'participants'}`)}
          >
            Delete selected
          </Button>
        </div>
      )}

      <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-10 px-4 py-3">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={allOnPage}
                  onChange={(e) => pageIds.forEach((id) => tick(id, e.target.checked))}
                  aria-label="Select everyone on this page"
                />
              </th>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Email</th>
              <th className="px-4 py-3 font-medium">Mobile</th>
              <th className="px-4 py-3 font-medium">Batch</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {error && (
              <tr>
                <td colSpan={cols} className="px-4 py-10 text-center text-red-600">
                  {error}
                </td>
              </tr>
            )}
            {!error && loading && !data && (
              <tr>
                <td colSpan={cols} className="px-4 py-10 text-center text-slate-500">
                  Loading…
                </td>
              </tr>
            )}
            {!error && data && data.items.length === 0 && (
              <tr>
                <td colSpan={cols} className="px-4 py-12 text-center text-slate-500">
                  {debounced || classFilter ? 'No participants match your search or filter.' : 'No participants yet. Add one or import your sheet.'}
                </td>
              </tr>
            )}
            {data?.items.map((p) => (
              <tr key={p.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                <td className="px-4 py-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={ticked.has(p.id)}
                    onChange={(e) => tick(p.id, e.target.checked)}
                    aria-label={`Select ${p.name}`}
                  />
                </td>
                <td className="px-4 py-3 font-medium">{p.name}</td>
                <td className="px-4 py-3 text-slate-600">{p.email}</td>
                <td className="px-4 py-3 text-slate-600">{p.mobile ?? '—'}</td>
                <td className="px-4 py-3">
                  {p.batches?.length ? (
                    <div className="flex flex-wrap gap-1">
                      {p.batches.map((b) => (
                        <span key={b.id} className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
                          {classLabel(b)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${p.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
                  >
                    {p.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <Button variant="ghost" onClick={() => setEditing(p)}>
                    Edit
                  </Button>
                  <Button variant="ghost" onClick={() => toggleActive(p)}>
                    {p.isActive ? 'Deactivate' : 'Reactivate'}
                  </Button>
                  <Button variant="ghost" className="text-red-600" onClick={() => startDelete([p.id], p.name)}>
                    Delete
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && data.total > PAGE_SIZE && (
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
          <span>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, data.total)} of {data.total}
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Adding: several rows at once, each with its own class. Editing: one person. */}
      <Modal open={editing === null} title="Add participants" onClose={() => setEditing(undefined)} wide>
        {editing === null && (
          <AddParticipantsForm
            classes={classes.open}
            onCancel={() => setEditing(undefined)}
            onSaved={(msg) => {
              setToast(msg);
              setEditing(undefined);
              load();
            }}
          />
        )}
      </Modal>
      <Modal open={!!editing} title="Edit participant" onClose={() => setEditing(undefined)}>
        {editing && (
          <ParticipantForm
            key={editing.id}
            participant={editing}
            classes={classes.open}
            onCancel={() => setEditing(undefined)}
            onSaved={(p) => {
              setToast(`Saved ${p.name}`);
              setEditing(undefined);
              load();
            }}
          />
        )}
      </Modal>

      <DeleteDialog
        open={!!deleting}
        title={deleting && deleting.ids.length > 1 ? `Delete ${deleting.label}?` : 'Delete participant?'}
        confirmLabel="Delete"
        typeToConfirm={deleting && deleting.impact.attendanceRecords > 0 ? 'DELETE' : undefined}
        message={
          deleting && (
            <>
              <p>
                <b>{deleting.label}</b> will be removed from your participant list
                {deleting.impact.classPlaces > 0 ? ', from their classes and from upcoming sessions' : ''}.
              </p>
              {deleting.impact.attendanceRecords > 0 ? (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
                  {deleting.impact.attendanceRecords} attendance record{deleting.impact.attendanceRecords === 1 ? '' : 's'} will be erased with them. Download
                  the attendance register first if you need it.
                </p>
              ) : (
                <p>They have no attendance records.</p>
              )}
              {deleting.impact.inLiveMeeting > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">Some of them are on a meeting that is live now. Delete after it ends.</p>
              )}
              <p>This cannot be undone. To only hide someone from lists, use Deactivate instead.</p>
            </>
          )
        }
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const r = await api<{ deleted: number }>('/participants/delete', { method: 'POST', body: JSON.stringify({ participantIds: deleting.ids }) });
          setToast(`${r.deleted} deleted`);
          setTicked((cur) => new Set([...cur].filter((id) => !deleting.ids.includes(id))));
          setDeleting(null);
          load();
        }}
      />

      <Modal open={importOpen} title="Import participants from a sheet" onClose={() => setImportOpen(false)} wide>
        <ImportWizard
          classes={classes.open}
          onClose={() => setImportOpen(false)}
          onImported={(msg) => {
            setToast(msg);
            load();
          }}
        />
      </Modal>

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-ink px-4 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </>
  );
}
