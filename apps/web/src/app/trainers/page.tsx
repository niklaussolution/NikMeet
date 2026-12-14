'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { Button, Field, Modal, inputClass } from '@/components/ui';
import { api, ApiError, type Participant } from '@/lib/api';
import { describeSeries } from '@/lib/meetings';
import { DeleteDialog } from '@/components/DeleteDialog';
import { AddParticipantsForm } from '@/components/AddParticipantsForm';
import type { ClassOption } from '@/components/useClasses';
import { FiArrowLeft, FiBookOpen, FiDownload, FiEdit2, FiFileText, FiPlus, FiSearch, FiTrash2, FiUserPlus, FiUsers, FiX } from 'react-icons/fi';
import { ParticipantForm } from '@/app/participants/ParticipantForm';
import { downloadStudentsPdf } from '@/lib/studentsPdf';

interface TrainerDeleteImpact {
  name: string;
  classes: number;
  participants: number;
  generalMeetings: number;
  heldSessions: number;
  attendanceRecords: number;
  live: number;
}

interface Trainer {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  createdAt: string;
  classes: number;
  participants: number;
}

interface UnassignedClass {
  id: string;
  title: string;
  daysOfWeek: number[];
  startTimeLocal: string;
  durationMinutes: number;
  isActive: boolean;
  participants: number;
  sessions: number;
}

/** Admin: trainer accounts, and old classes that still need a trainer. */
export default function TrainersPage() {
  return (
    <AppShell>
      <Trainers />
    </AppShell>
  );
}

function Trainers() {
  const [trainers, setTrainers] = useState<Trainer[] | null>(null);
  const [classes, setClasses] = useState<UnassignedClass[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Trainer | 'new' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ trainer: Trainer; impact: TrainerDeleteImpact } | null>(null);
  const [assigning, setAssigning] = useState<Trainer | null>(null);
  const [managing, setManaging] = useState<Trainer | null>(null);
  const [viewing, setViewing] = useState<Trainer | null>(null);

  async function startDelete(t: Trainer) {
    try {
      setDeleting({ trainer: t, impact: await api<TrainerDeleteImpact>(`/trainers/${t.id}/delete-preview`) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check what would be deleted.');
    }
  }

  const load = useCallback(async () => {
    try {
      const [t, c] = await Promise.all([api<Trainer[]>('/trainers'), api<UnassignedClass[]>('/trainers/unassigned-classes')]);
      setTrainers(t);
      setClasses(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load trainers.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function setActive(t: Trainer, isActive: boolean) {
    if (!isActive && !confirm(`Turn off ${t.name}'s account? They will not be able to sign in. Their classes and students are kept.`)) return;
    try {
      await api(`/trainers/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      setNotice(isActive ? `${t.name} can sign in again.` : `${t.name} can no longer sign in.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the trainer.');
    }
  }

  const active = trainers?.filter((t) => t.isActive) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Trainers</h1>
          <p className="mt-1 text-sm text-slate-500">
            Trainers sign in on the same page with their email and password. They see only their own recurring classes and their own participant list.
          </p>
        </div>
        <Button onClick={() => setEditing('new')}>Add trainer</Button>
      </div>

      {notice && <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
      {error && <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <div className="mt-6">
        {!trainers ? (
          <p className="text-slate-500">Loading…</p>
        ) : trainers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-slate-500">
            No trainers yet. Add one with their email and a password, then share those with them.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {trainers.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{t.name}</span>
                    {!t.isActive && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Turned off</span>}
                  </div>
                  <div className="truncate text-sm text-slate-500">{t.email}</div>
                </div>
                <div className="text-sm text-slate-500">
                  {t.classes} {t.classes === 1 ? 'class' : 'classes'} · {t.participants} participants
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setAssigning(t)} disabled={!t.isActive} title={t.isActive ? undefined : 'Turn the account on first'}>
                    <FiUserPlus aria-hidden /> Assign students
                  </Button>
                  <Button variant="secondary" onClick={() => setViewing(t)}>
                    <FiUsers aria-hidden /> Students
                  </Button>
                  <Button variant="secondary" onClick={() => setManaging(t)}>
                    <FiBookOpen aria-hidden /> Classes
                  </Button>
                  <Button variant="secondary" onClick={() => setEditing(t)}>
                    Edit
                  </Button>
                  <Button variant="ghost" onClick={() => setActive(t, !t.isActive)}>
                    {t.isActive ? 'Turn off' : 'Turn on'}
                  </Button>
                  <Button variant="ghost" className="text-red-600" onClick={() => startDelete(t)}>
                    Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {classes.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">Classes to assign</h2>
          <p className="mt-1 text-sm text-slate-500">
            These recurring classes were made from an admin login. Give each one to a trainer: its sessions, attendance and students move with it, and its link
            stays the same. Your participant list is not changed.
          </p>
          <div className="mt-4 grid gap-3">
            {classes.map((c) => (
              <AssignRow
                key={c.id}
                cls={c}
                trainers={active}
                onDone={async (msg) => {
                  setNotice(msg);
                  await load();
                }}
              />
            ))}
          </div>
        </section>
      )}

      <DeleteDialog
        open={!!deleting}
        title="Delete trainer?"
        confirmLabel="Delete trainer"
        typeToConfirm="DELETE"
        message={
          deleting && (
            <>
              <p>
                <b>{deleting.trainer.name}</b> ({deleting.trainer.email}) and <b>all their data</b> will be deleted:
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>
                  {deleting.impact.classes} class{deleting.impact.classes === 1 ? '' : 'es'} with all sessions ({deleting.impact.heldSessions} held) and chat
                </li>
                <li>{deleting.impact.attendanceRecords} attendance records</li>
                <li>
                  {deleting.impact.generalMeetings} general meeting{deleting.impact.generalMeetings === 1 ? '' : 's'}
                </li>
                <li>Their participant list ({deleting.impact.participants} people)</li>
                <li>Their login</li>
              </ul>
              {deleting.impact.live > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">One of their meetings is live now. End it first, then delete.</p>
              )}
              <p>Class links stop working. Your own participant list is not changed. This cannot be undone; to only stop their sign-in, use Turn off.</p>
            </>
          )
        }
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await api(`/trainers/${deleting.trainer.id}`, { method: 'DELETE' });
          setNotice(`${deleting.trainer.name} and all their data were deleted.`);
          setDeleting(null);
          await load();
        }}
      />

      <Modal open={!!assigning} title={assigning ? `Assign students to ${assigning.name}` : ''} onClose={() => setAssigning(null)} wide>
        {assigning && (
          <AssignStudents
            trainer={assigning}
            onCancel={() => setAssigning(null)}
            onSaved={async (msg) => {
              setNotice(`${assigning.name}: ${msg}.`);
              setAssigning(null);
              await load();
            }}
          />
        )}
      </Modal>

      <Modal open={!!viewing} title={viewing ? `${viewing.name}’s students` : ''} onClose={() => setViewing(null)} wide>
        {viewing && <TrainerStudents trainer={viewing} onClose={() => setViewing(null)} />}
      </Modal>

      <Modal open={!!managing} title={managing ? `${managing.name}’s classes` : ''} onClose={() => setManaging(null)} wide>
        {managing && <TrainerClasses trainer={managing} onChanged={load} onClose={() => setManaging(null)} />}
      </Modal>

      <TrainerDialog
        target={editing}
        onClose={() => setEditing(null)}
        onSaved={async (msg) => {
          setEditing(null);
          setNotice(msg);
          await load();
        }}
      />
    </>
  );
}

interface Student {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  isActive: boolean;
}

interface StudentBatch {
  id: string | null;
  title: string;
  isActive: boolean;
  students: Student[];
}

function csvCell(v: string) {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Read-only: a trainer's students batch by batch, with email and mobile, a search and a CSV download. */
function TrainerStudents({ trainer, onClose }: { trainer: Trainer; onClose: () => void }) {
  const [batches, setBatches] = useState<StudentBatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [batch, setBatch] = useState('all');
  const [editing, setEditing] = useState<{ student: Participant; classes: ClassOption[] } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const load = useCallback(() => {
    api<StudentBatch[]>(`/trainers/${trainer.id}/students`)
      .then(setBatches)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the students.'));
  }, [trainer.id]);
  useEffect(load, [load]);

  async function startEdit(id: string) {
    setOpening(id);
    setNotice(null);
    try {
      const [student, classes] = await Promise.all([
        api<Participant>(`/trainers/${trainer.id}/students/${id}`),
        api<ClassOption[]>(`/trainers/${trainer.id}/classes`),
      ]);
      setEditing({ student, classes: classes.filter((c) => c.isActive) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the student.');
    } finally {
      setOpening(null);
    }
  }

  async function pdf() {
    setPdfBusy(true);
    try {
      await downloadStudentsPdf(trainer, shown);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make the PDF.');
    } finally {
      setPdfBusy(false);
    }
  }

  const term = q.trim().toLowerCase();
  const shown = (batches ?? [])
    .filter((b) => batch === 'all' || (b.id ?? 'none') === batch)
    .map((b) => ({
      ...b,
      students: term
        ? b.students.filter((s) => s.name.toLowerCase().includes(term) || s.email.includes(term) || (s.mobile ?? '').includes(term))
        : b.students,
    }))
    .filter((b) => !term || b.students.length > 0);
  const total = shown.reduce((n, b) => n + b.students.length, 0);

  function download() {
    const lines = [['Batch', 'Name', 'Email', 'Mobile'].join(',')];
    for (const b of shown) for (const s of b.students) lines.push([b.title, s.name, s.email, s.mobile ?? ''].map(csvCell).join(','));
    const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${trainer.name.replace(/[^\w-]+/g, '_')}_students.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (editing)
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setEditing(null)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-brand-600"
        >
          <FiArrowLeft aria-hidden /> Back to the list
        </button>
        <h3 className="font-semibold">Edit {editing.student.name}</h3>
        <ParticipantForm
          key={editing.student.id}
          participant={editing.student}
          classes={editing.classes}
          endpoint={`/trainers/${trainer.id}/students`}
          onCancel={() => setEditing(null)}
          onSaved={(p) => {
            setEditing(null);
            setNotice(`Saved ${p.name}.`);
            load();
          }}
        />
      </div>
    );
  if (!batches) return error ? <p className="text-sm text-red-600">{error}</p> : <p className="text-sm text-slate-500">Loading students…</p>;
  if (batches.every((b) => b.students.length === 0))
    return (
      <div className="space-y-4">
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
          {trainer.name} has no students yet. Add them with <b>Assign students</b>.
        </p>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <FiSearch aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className={`${inputClass} pl-9`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email or mobile" aria-label="Search students" />
        </div>
        <select className={`${inputClass} w-auto! min-w-40`} value={batch} onChange={(e) => setBatch(e.target.value)} aria-label="Class (batch)">
          <option value="all">All batches</option>
          {batches.map((b) => (
            <option key={b.id ?? 'none'} value={b.id ?? 'none'}>
              {b.title} ({b.students.length})
            </option>
          ))}
        </select>
        <Button variant="secondary" onClick={download} disabled={total === 0}>
          <FiDownload aria-hidden /> CSV
        </Button>
        <Button variant="secondary" onClick={pdf} disabled={total === 0 || pdfBusy}>
          <FiFileText aria-hidden /> {pdfBusy ? 'Making…' : 'PDF'}
        </Button>
      </div>
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{notice}</p>}
      {error && <p className="rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p>}

      {shown.length === 0 ? (
        <p className="text-sm text-slate-500">No student matches.</p>
      ) : (
        shown.map((b) => (
          <section key={b.id ?? 'none'}>
            <div className="mb-1.5 flex items-center gap-2">
              <h3 className="font-semibold">{b.title}</h3>
              <span className="text-sm text-slate-500">
                {b.students.length} student{b.students.length === 1 ? '' : 's'}
              </span>
              {!b.isActive && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Stopped</span>}
            </div>
            {b.students.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-3 text-sm text-slate-500">No students in this batch yet.</p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <table className="nm-stack w-full text-left text-sm sm:table-fixed">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="w-12 px-4 py-2 font-medium">#</th>
                      <th className="w-[32%] px-4 py-2 font-medium">Name</th>
                      <th className="px-4 py-2 font-medium">Email</th>
                      <th className="w-36 px-4 py-2 font-medium">Mobile</th>
                      <th className="w-20 px-4 py-2">
                        <span className="sr-only">Edit</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.students.map((s, i) => (
                      <tr key={s.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 text-slate-400">{i + 1}</td>
                        <td className="px-4 py-2 font-medium">
                          {s.name}
                          {!s.isActive && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-500">Inactive</span>}
                        </td>
                        <td className="break-all px-4 py-2 text-slate-600" data-label="Email">
                          {s.email}
                        </td>
                        <td className="px-4 py-2 text-slate-600" data-label="Mobile">
                          {s.mobile ? <a href={`tel:${s.mobile}`} className="hover:text-brand-600 hover:underline">{s.mobile}</a> : '-'}
                        </td>
                        <td className="px-4 py-1.5 sm:text-right">
                          <button
                            type="button"
                            onClick={() => startEdit(s.id)}
                            disabled={opening !== null}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50"
                            aria-label={`Edit ${s.name}`}
                          >
                            <FiEdit2 aria-hidden /> {opening === s.id ? '…' : 'Edit'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-slate-500">
          {total} student{total === 1 ? '' : 's'} shown
        </span>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

interface ClassDeleteImpact {
  title: string;
  students: number;
  heldSessions: number;
  attendanceRecords: number;
  live: number;
}

interface TrainerClass extends ClassOption {
  students: number;
}

/** A trainer's classes (batches): the list, and a way to add several more by name. */
function TrainerClasses({ trainer, onChanged, onClose }: { trainer: Trainer; onChanged: () => void; onClose: () => void }) {
  const [list, setList] = useState<TrainerClass[] | null>(null);
  const [names, setNames] = useState<string[]>(['']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ cls: TrainerClass; impact: ClassDeleteImpact } | null>(null);
  const [checking, setChecking] = useState<string | null>(null);

  async function startDelete(c: TrainerClass) {
    setChecking(c.id);
    setError(null);
    setNotice(null);
    try {
      setDeleting({ cls: c, impact: await api<ClassDeleteImpact>(`/trainers/${trainer.id}/classes/${c.id}/delete-preview`) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check what would be deleted.');
    } finally {
      setChecking(null);
    }
  }

  const fetchList = useCallback(() => {
    api<TrainerClass[]>(`/trainers/${trainer.id}/classes`)
      .then(setList)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the classes.'));
  }, [trainer.id]);
  useEffect(fetchList, [fetchList]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const clean = names.map((n) => n.trim()).filter(Boolean);
    if (!clean.length) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ added: number; skipped: number }>(`/trainers/${trainer.id}/classes`, { method: 'POST', body: JSON.stringify({ names: clean }) });
      setNotice(
        `Added ${r.added} class${r.added === 1 ? '' : 'es'}${r.skipped ? ` (${r.skipped} already existed)` : ''}. ${trainer.name} sets the days and times.`,
      );
      setNames(['']);
      fetchList();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the classes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{notice}</p>}
      {error && <p className="rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p>}
      {!list ? (
        <p className="text-sm text-slate-500">Loading classes…</p>
      ) : list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
          No classes yet. Add the first one below.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <table className="nm-stack w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Class (batch)</th>
                <th className="px-4 py-2 font-medium">Students</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="w-24 px-4 py-2">
                  <span className="sr-only">Delete</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-medium">{c.title}</td>
                  <td className="px-4 py-2 text-slate-600" data-label="Students">{c.students}</td>
                  <td className="px-4 py-2">
                    {!c.isActive ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Stopped</span>
                    ) : c.scheduled ? (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Running</span>
                    ) : (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Schedule not set</span>
                    )}
                  </td>
                  <td className="px-4 py-1.5 sm:text-right">
                    <button
                      type="button"
                      onClick={() => startDelete(c)}
                      disabled={checking !== null}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                      aria-label={`Delete ${c.title}`}
                    >
                      <FiTrash2 aria-hidden /> {checking === c.id ? '…' : 'Delete'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <DeleteDialog
        open={!!deleting}
        title="Delete class?"
        confirmLabel="Delete class"
        typeToConfirm="DELETE"
        message={
          deleting && (
            <>
              <p>
                <b>{deleting.cls.title}</b> ({trainer.name}) will be deleted with:
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>
                  All its sessions ({deleting.impact.heldSessions} held) and their chat
                </li>
                <li>{deleting.impact.attendanceRecords} attendance records</li>
              </ul>
              <p>
                Its {deleting.impact.students} student{deleting.impact.students === 1 ? '' : 's'} stay on {trainer.name}&rsquo;s list, in no class. The class
                link stops working. This cannot be undone.
              </p>
              {deleting.impact.live > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">A session of this class is live now. End it first, then delete.</p>
              )}
            </>
          )
        }
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await api(`/trainers/${trainer.id}/classes/${deleting.cls.id}`, { method: 'DELETE' });
          setNotice(`"${deleting.cls.title}" was deleted.`);
          setDeleting(null);
          fetchList();
          onChanged();
        }}
      />

      <form onSubmit={add} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <span className="block text-sm font-medium">Add classes</span>
        <p className="text-xs text-slate-500">Name each class. You can assign students to it right away; {trainer.name} sets the days and times.</p>
        {names.map((n, i) => (
          <div key={i} className="flex gap-2">
            <input
              className={`${inputClass} bg-white`}
              value={n}
              onChange={(e) => setNames((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
              maxLength={150}
              placeholder="e.g. Java Batch B"
              aria-label={`New class name ${i + 1}`}
              autoFocus={i === names.length - 1 && i > 0}
            />
            {names.length > 1 && (
              <button
                type="button"
                onClick={() => setNames((cur) => cur.filter((_, j) => j !== i))}
                aria-label={`Remove class name ${i + 1}`}
                className="shrink-0 rounded-md px-2 text-slate-400 hover:bg-slate-100 hover:text-red-600"
              >
                <FiX aria-hidden />
              </button>
            )}
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {names.length < 30 ? (
            <button
              type="button"
              onClick={() => setNames((cur) => [...cur, ''])}
              className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
            >
              <FiPlus aria-hidden /> Another class
            </button>
          ) : (
            <span />
          )}
          <Button type="submit" disabled={busy || !names.some((n) => n.trim())}>
            {busy ? 'Adding…' : 'Add classes'}
          </Button>
        </div>
      </form>

      <div className="flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Loads the trainer's running classes, then the add form where every student needs a class (batch). */
function AssignStudents({ trainer, onSaved, onCancel }: { trainer: Trainer; onSaved: (msg: string) => void; onCancel: () => void }) {
  const [classes, setClasses] = useState<ClassOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ClassOption[]>(`/trainers/${trainer.id}/classes`)
      .then((list) => setClasses(list.filter((c) => c.isActive)))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the classes.'));
  }, [trainer.id]);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!classes) return <p className="text-sm text-slate-500">Loading classes…</p>;
  if (classes.length === 0)
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          {trainer.name} has no running class yet. Add one with the <b>Classes</b> button, then assign students to it.
        </p>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Students go on {trainer.name}&rsquo;s list in the class (batch) you choose and attend every session of that class. A student {trainer.name} already has
        is moved to the chosen class.
      </p>
      <AddParticipantsForm classes={classes} endpoint={`/trainers/${trainer.id}/students`} classRequired noun="student" onCancel={onCancel} onSaved={onSaved} />
    </div>
  );
}

function AssignRow({ cls, trainers, onDone }: { cls: UnassignedClass; trainers: Trainer[]; onDone: (msg: string) => void }) {
  const [trainerId, setTrainerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function assign() {
    const t = trainers.find((x) => x.id === trainerId);
    if (!t) return;
    if (!confirm(`Give "${cls.title}" to ${t.name}? It will leave the admin side and appear only in ${t.name}'s Classes.`)) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ participantsCopied: number }>(`/trainers/${t.id}/assign-class`, { method: 'POST', body: JSON.stringify({ seriesId: cls.id }) });
      onDone(`"${cls.title}" now belongs to ${t.name}. ${r.participantsCopied} participants were added to ${t.name}'s list.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not assign the class.');
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium">{cls.title}</span>
            {!cls.isActive && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Stopped</span>}
          </div>
          <div className="text-sm text-slate-500">
            {describeSeries(cls)} · {cls.participants} students · {cls.sessions} sessions
          </div>
        </div>
        <select
          className={`${inputClass} w-auto! min-w-44`}
          value={trainerId}
          onChange={(e) => setTrainerId(e.target.value)}
          aria-label={`Trainer for ${cls.title}`}
        >
          <option value="">Choose trainer…</option>
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <Button onClick={assign} disabled={!trainerId || busy}>
          {busy ? 'Assigning…' : 'Assign'}
        </Button>
      </div>
      {trainers.length === 0 && <p className="mt-2 text-sm text-slate-500">Add a trainer first.</p>}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

/** Add a trainer, or edit one (name, new password). */
function TrainerDialog({ target, onClose, onSaved }: { target: Trainer | 'new' | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const isNew = target === 'new';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  /** Class names to create for this trainer; they fill in days, months and times. */
  const [classNames, setClassNames] = useState<string[]>(['']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!target) return;
    setName(target === 'new' ? '' : target.name);
    setEmail(target === 'new' ? '' : target.email);
    setPassword('');
    setShow(false);
    setClassNames(['']);
    setError(null);
    setFieldErrors({});
    setBusy(false);
  }, [target]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    if ((isNew || password) && password.length < 8) return setFieldErrors({ password: 'At least 8 characters' });
    setBusy(true);
    setError(null);
    setFieldErrors({});
    const classes = classNames.map((c) => c.trim()).filter(Boolean);
    const madeClasses = classes.length ? ` ${classes.length} class${classes.length === 1 ? ' was' : 'es were'} created for them to set up.` : '';
    try {
      if (target === 'new') {
        await api('/trainers', {
          method: 'POST',
          body: JSON.stringify({ name, email, password, classes }),
        });
        onSaved(`${name} was added. Share the email and password with them; they sign in on the usual login page.${madeClasses}`);
      } else {
        await api(`/trainers/${target.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, ...(password ? { password } : {}), newClasses: classes }),
        });
        onSaved((password ? `${name}'s password was changed. Share the new one with them.` : `${name} was updated.`) + madeClasses);
      }
    } catch (err) {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
      setError(err instanceof Error ? err.message : 'Could not save.');
      setBusy(false);
    }
  }

  return (
    <Modal open={!!target} title={isNew ? 'Add trainer' : 'Edit trainer'} onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" error={fieldErrors.name}>
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus />
        </Field>
        <Field label="Email" error={fieldErrors.email} hint={isNew ? 'They sign in with this email.' : 'The sign-in email cannot be changed.'}>
          <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!isNew} autoComplete="off" />
        </Field>
        <Field
          label={isNew ? 'Password' : 'New password'}
          error={fieldErrors.password}
          hint={isNew ? 'At least 8 characters.' : 'Leave empty to keep the current password.'}
        >
          <div className="flex gap-2">
            <input
              className={inputClass}
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required={isNew}
              minLength={isNew ? 8 : undefined}
              autoComplete="new-password"
            />
            <Button type="button" variant="secondary" onClick={() => setShow((s) => !s)}>
              {show ? 'Hide' : 'Show'}
            </Button>
          </div>
        </Field>
        {isNew && (
          <div>
            <span className="mb-1 block text-sm font-medium">Classes</span>
            <p className="mb-2 text-xs text-slate-500">
              Optional. Name the classes (batches) this trainer will run; add more later with the Classes button. The trainer sets the days, months and times.
            </p>
            <div className="space-y-2">
              {classNames.map((c, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    className={inputClass}
                    value={c}
                    onChange={(e) => setClassNames((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
                    maxLength={150}
                    placeholder="e.g. Java Batch A"
                    aria-label={`Class name ${i + 1}`}
                  />
                  {classNames.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setClassNames((cur) => cur.filter((_, j) => j !== i))}
                      aria-label={`Remove class name ${i + 1}`}
                      className="shrink-0 rounded-md px-2 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
            {classNames.length < 30 && (
              <button type="button" onClick={() => setClassNames((cur) => [...cur, ''])} className="mt-2 text-sm font-medium text-brand-600 hover:underline">
                + Add class
              </button>
            )}
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : isNew ? 'Add trainer' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
