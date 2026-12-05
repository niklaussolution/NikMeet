'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button, inputClass } from '@/components/ui';
import { classLabel, type ClassOption } from '@/components/useClasses';

interface Row {
  key: number;
  name: string;
  email: string;
  mobile: string;
  seriesId: string;
}

type RowErrors = Record<number, { name?: string; email?: string; mobile?: string; seriesId?: string }>;

const MAX_ROWS = 200;

/**
 * Add one or more people at once. Each row can go into its own class.
 * "Add another" adds a row (with the previous row's class). Nothing is saved
 * if any row has a problem; the row shows what to fix.
 */
export function AddParticipantsForm({ classes, onSaved, onCancel }: { classes: ClassOption[]; onSaved: (msg: string) => void; onCancel: () => void }) {
  const nextKey = useRef(1);
  const blank = (seriesId = ''): Row => ({ key: nextKey.current++, name: '', email: '', mobile: '', seriesId });
  const [rows, setRows] = useState<Row[]>(() => [blank()]);
  const [errors, setErrors] = useState<RowErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstInputs = useRef(new Map<number, HTMLInputElement>());
  const showClass = classes.length > 0;

  const update = (key: number, patch: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function addRow() {
    if (rows.length >= MAX_ROWS) return;
    const row = blank(rows[rows.length - 1]?.seriesId ?? '');
    setRows((cur) => [...cur, row]);
    // Focus the new row's name once it is on screen.
    setTimeout(() => firstInputs.current.get(row.key)?.focus(), 0);
  }

  function removeRow(key: number) {
    setRows((cur) => (cur.length === 1 ? cur : cur.filter((r) => r.key !== key)));
    setErrors({});
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const r = await api<{ created: number; placed: number; rowErrors: RowErrors }>('/participants/many', {
        method: 'POST',
        body: JSON.stringify({
          rows: rows.map(({ name, email, mobile, seriesId }) => ({ name, email, mobile, seriesId: seriesId || undefined })),
        }),
      });
      if (Object.keys(r.rowErrors).length) {
        setErrors(r.rowErrors);
        setFormError('Nothing was saved. Fix the rows marked in red, then add again.');
        setBusy(false);
        return;
      }
      onSaved(`Added ${r.created} ${r.created === 1 ? 'participant' : 'participants'}${r.placed ? ` (${r.placed} put in a class)` : ''}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save');
      setBusy(false);
    }
  }

  const cols = showClass ? 'sm:grid-cols-[1fr_1.2fr_0.9fr_1fr_auto]' : 'sm:grid-cols-[1fr_1.2fr_0.9fr_auto]';
  const err = (msg?: string) => (msg ? <span className="mt-0.5 block text-xs text-red-600">{msg}</span> : null);
  const bad = (msg?: string) => (msg ? 'border-red-400' : '');

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className={`hidden gap-2 px-1 text-xs font-medium uppercase tracking-wide text-slate-500 sm:grid ${cols}`}>
        <span>Full name</span>
        <span>Email</span>
        <span>Mobile (optional)</span>
        {showClass && <span>Class (batch)</span>}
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
                  className={`${inputClass} ${bad(e.name)}`}
                  value={r.name}
                  onChange={(ev) => update(r.key, { name: ev.target.value })}
                  required
                  maxLength={200}
                  autoFocus={i === 0}
                  aria-label={`Row ${i + 1} name`}
                />
                {err(e.name)}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500 sm:hidden">Email</span>
                <input
                  type="email"
                  className={`${inputClass} ${bad(e.email)}`}
                  value={r.email}
                  onChange={(ev) => update(r.key, { email: ev.target.value })}
                  required
                  maxLength={254}
                  aria-label={`Row ${i + 1} email`}
                />
                {err(e.email)}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500 sm:hidden">Mobile (optional)</span>
                <input
                  type="tel"
                  className={`${inputClass} ${bad(e.mobile)}`}
                  value={r.mobile}
                  onChange={(ev) => update(r.key, { mobile: ev.target.value })}
                  maxLength={32}
                  aria-label={`Row ${i + 1} mobile`}
                />
                {err(e.mobile)}
              </label>
              {showClass && (
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-500 sm:hidden">Class (batch)</span>
                  <select
                    className={`${inputClass} ${bad(e.seriesId)}`}
                    value={r.seriesId}
                    onChange={(ev) => update(r.key, { seriesId: ev.target.value })}
                    aria-label={`Row ${i + 1} class`}
                  >
                    <option value="">No class</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {classLabel(c)}
                      </option>
                    ))}
                  </select>
                  {err(e.seriesId)}
                </label>
              )}
              <button
                type="button"
                onClick={() => removeRow(r.key)}
                disabled={rows.length === 1}
                aria-label={`Remove row ${i + 1}`}
                className="h-10 w-8 justify-self-end rounded-md text-slate-400 hover:bg-slate-100 hover:text-red-600 disabled:invisible"
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={addRow}
        disabled={rows.length >= MAX_ROWS}
        className="text-sm font-medium text-brand-600 hover:underline disabled:opacity-50"
      >
        + Add another
      </button>

      {formError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
      <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Adding…' : rows.length === 1 ? 'Add participant' : `Add ${rows.length} participants`}
        </Button>
      </div>
    </form>
  );
}
