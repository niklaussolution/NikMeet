'use client';

import { useMemo, useRef, useState } from 'react';
import { api, apiUpload } from '@/lib/api';
import { Button, inputClass } from '@/components/ui';
import { classLabel, type ClassOption } from '@/components/useClasses';

type RowStatus = 'new' | 'update' | 'unchanged' | 'invalid' | 'duplicate';

interface PreviewRow {
  rowNumber: number;
  name: string;
  email: string;
  mobile: string;
  status: RowStatus;
  errors: { name?: string; email?: string; mobile?: string };
  existing?: { name: string; mobile: string | null };
  duplicateOfRow?: number;
}

interface Preview {
  summary: Record<RowStatus, number> & { total: number };
  rows: PreviewRow[];
}

interface CommitResult {
  created: number;
  updated: number;
  unchanged: number;
  skippedExisting: number;
  skippedInvalid: number;
  placed?: number;
}

const STATUS_META: Record<RowStatus, { label: string; cls: string }> = {
  new: { label: 'New', cls: 'bg-emerald-50 text-emerald-700' },
  update: { label: 'Changed', cls: 'bg-amber-50 text-amber-700' },
  unchanged: { label: 'Already exists', cls: 'bg-slate-100 text-slate-600' },
  invalid: { label: 'Error', cls: 'bg-red-50 text-red-700' },
  duplicate: { label: 'Duplicate in file', cls: 'bg-orange-50 text-orange-700' },
};

export function ImportWizard({ classes, onClose, onImported }: { classes?: ClassOption[] | null; onClose: () => void; onImported: (msg: string) => void }) {
  const [classId, setClassId] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState<RowStatus | 'all'>('all');
  const [updateExisting, setUpdateExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    setPreview(null);
    setFileName(file.name);
    try {
      const form = new FormData();
      form.append('file', file);
      const p = await apiUpload<Preview>('/participants/import/preview', form);
      setPreview(p);
      setFilter(p.summary.invalid + p.summary.duplicate > 0 ? 'invalid' : 'all');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the file');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const importable = useMemo(() => preview?.rows.filter((r) => r.status === 'new' || r.status === 'update') ?? [], [preview]);
  const willCreate = preview?.summary.new ?? 0;
  const willUpdate = updateExisting ? (preview?.summary.update ?? 0) : 0;
  // With a class chosen, people already in the list are sent too, so they join the class.
  const willPlace = classId ? importable.length + (preview?.summary.unchanged ?? 0) : 0;

  async function commit() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const rows = preview.rows
        .filter((r) => r.status === 'new' || (r.status === 'update' && (updateExisting || classId)) || (r.status === 'unchanged' && classId))
        .map(({ name, email, mobile }) => ({ name, email, mobile }));
      const res = await api<CommitResult>('/participants/import/commit', {
        method: 'POST',
        body: JSON.stringify({ rows, updateExisting, seriesId: classId || undefined }),
      });
      setResult(res);
      onImported(`Imported: ${res.created} added, ${res.updated} updated${res.placed ? `, ${res.placed} put in the class` : ''}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-emerald-50 p-4 text-emerald-800">
          <p className="font-semibold">Import complete</p>
          <ul className="mt-2 space-y-0.5 text-sm">
            <li>{plural(result.created, 'new participant')} added</li>
            <li>{plural(result.updated, 'existing participant')} updated</li>
            {result.unchanged > 0 && <li>{result.unchanged} already up to date</li>}
            {result.skippedExisting > 0 && <li>{result.skippedExisting} existing participants left unchanged</li>}
            {result.skippedInvalid > 0 && <li>{result.skippedInvalid} rows skipped as invalid</li>}
            {!!result.placed && (
              <li>
                {plural(result.placed, 'person')} put in {classes?.find((c) => c.id === classId)?.title ?? 'the class'}
              </li>
            )}
          </ul>
        </div>
        <div className="flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    );
  }

  const shown = preview ? preview.rows.filter((r) => filter === 'all' || r.status === filter || (filter === 'invalid' && r.status === 'duplicate')) : [];

  return (
    <div className="space-y-5">
      {/* Step 1: choose file */}
      <div className="rounded-xl border-2 border-dashed border-slate-300 p-6 text-center">
        <p className="text-sm text-slate-600">
          Upload an Excel (<b>.xlsx</b>) or <b>.csv</b> file. The first row must have the headers <b>Name</b>, <b>Email</b> and optionally <b>Mobile</b>.
        </p>
        <div className="mt-4 flex items-center justify-center gap-3">
          <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <Button onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy && !preview ? 'Reading…' : preview ? 'Choose a different file' : 'Choose file'}
          </Button>
          <a href="/participants-template.csv" download className="text-sm font-medium text-brand-600 hover:underline">
            Download template
          </a>
        </div>
        {fileName && <p className="mt-3 text-xs text-slate-500">{fileName}</p>}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {/* Step 2: review */}
      {preview && (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} label={`All rows · ${preview.summary.total}`} />
            <FilterChip active={filter === 'new'} onClick={() => setFilter('new')} label={`New · ${preview.summary.new}`} />
            <FilterChip active={filter === 'update'} onClick={() => setFilter('update')} label={`Changed · ${preview.summary.update}`} />
            <FilterChip active={filter === 'unchanged'} onClick={() => setFilter('unchanged')} label={`Already exist · ${preview.summary.unchanged}`} />
            <FilterChip
              active={filter === 'invalid'}
              onClick={() => setFilter('invalid')}
              label={`Problems · ${preview.summary.invalid + preview.summary.duplicate}`}
              warn={preview.summary.invalid + preview.summary.duplicate > 0}
            />
          </div>

          <div className="max-h-80 overflow-auto rounded-xl border border-slate-200">
            <table className="nm-stack w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Mobile</th>
                  <th className="px-3 py-2 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                      No rows in this view.
                    </td>
                  </tr>
                )}
                {shown.map((r) => (
                  <tr key={r.rowNumber} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2 text-slate-500" data-label="Row">{r.rowNumber}</td>
                    <td className="px-3 py-2">
                      {r.name || <span className="text-slate-400">—</span>}
                      {r.errors.name && <div className="text-xs text-red-600">{r.errors.name}</div>}
                      {r.status === 'update' && r.existing && r.existing.name !== r.name && (
                        <div className="text-xs text-slate-500">was: {r.existing.name}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {r.email || <span className="text-slate-400">—</span>}
                      {r.errors.email && <div className="text-xs text-red-600">{r.errors.email}</div>}
                    </td>
                    <td className="px-3 py-2">
                      {r.mobile || <span className="text-slate-400">—</span>}
                      {r.errors.mobile && <div className="text-xs text-red-600">{r.errors.mobile}</div>}
                      {r.status === 'update' && r.existing && (r.existing.mobile ?? '') !== r.mobile && (
                        <div className="text-xs text-slate-500">was: {r.existing.mobile ?? '—'}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_META[r.status].cls}`}>{STATUS_META[r.status].label}</span>
                      {r.status === 'duplicate' && <div className="mt-1 text-xs text-slate-500">same email as row {r.duplicateOfRow}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.summary.update > 0 && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} />
              <span>
                Update the {preview.summary.update} existing participant{preview.summary.update === 1 ? '' : 's'} whose name or mobile changed in the sheet
                (matched by email)
              </span>
            </label>
          )}
          {classes && classes.length > 0 && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Put everyone in a class (batch)</span>
              <select className={inputClass} value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">No class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {classLabel(c)}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-slate-500">New people and people already in your list from this file join the chosen class.</span>
            </label>
          )}
          {preview.summary.invalid + preview.summary.duplicate > 0 && (
            <p className="text-sm text-slate-600">Rows with problems will be skipped. Fix them in the sheet and import again if you need them.</p>
          )}

          <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <p className="text-sm text-slate-600">
              Will add <b>{willCreate}</b> and update <b>{willUpdate}</b>
              {classId ? (
                <>
                  , and put <b>{willPlace}</b> in the class
                </>
              ) : null}
              .
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={commit} disabled={busy || willCreate + willUpdate + willPlace === 0}>
                {busy ? 'Importing…' : 'Import'}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function plural(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

function FilterChip({ label, active, onClick, warn = false }: { label: string; active: boolean; onClick: () => void; warn?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-3 py-1 ${
        active
          ? 'border-brand-600 bg-brand-600 text-white'
          : warn
            ? 'border-red-200 bg-red-50 text-red-700'
            : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
      }`}
    >
      {label}
    </button>
  );
}
