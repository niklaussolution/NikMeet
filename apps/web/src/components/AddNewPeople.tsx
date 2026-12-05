'use client';

import { useRef, useState } from 'react';
import { api, apiUpload, ApiError } from '@/lib/api';
import { PersonRef } from '@/lib/meetings';
import { Button, Field, inputClass } from '@/components/ui';

interface Row {
  name: string;
  email: string;
  mobile?: string;
}

interface AddResult {
  people: PersonRef[];
  created: number;
  existing: number;
  skipped: { row: number; name: string; email: string; reason: string }[];
}

const MAX_ROWS = 500;

/**
 * Add people who are not in the participant list yet, straight from the class
 * form: one at a time, or many by pasting rows or uploading a sheet. They are
 * saved to the participant list and put on this class's list. An email that is
 * already in the list just selects that person.
 */
export function AddNewPeople({ onAdd }: { onAdd: (people: PersonRef[]) => void }) {
  const [tab, setTab] = useState<'one' | 'many'>('one');
  const [result, setResult] = useState<AddResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(rows: Row[]): Promise<boolean> {
    setError(null);
    setResult(null);
    if (!rows.length) {
      setError('Nothing to add.');
      return false;
    }
    if (rows.length > MAX_ROWS) {
      setError(`Too many rows (${rows.length}). Add at most ${MAX_ROWS} at a time.`);
      return false;
    }
    try {
      const r = await api<AddResult>('/participants/add-many', { method: 'POST', body: JSON.stringify({ rows }) });
      onAdd(r.people);
      setResult(r);
      return r.people.length > 0;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add.');
      return false;
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
        <span className="mr-auto text-sm font-medium">New people, not in your list yet</span>
        {(
          [
            ['one', 'Add one'],
            ['many', 'Add many'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setTab(value);
              setResult(null);
              setError(null);
            }}
            aria-pressed={tab === value}
            className={`rounded-lg px-3 py-1 text-sm font-medium ${tab === value ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="p-3">
        {tab === 'one' ? <AddOne send={send} /> : <AddMany send={send} onError={setError} />}
        {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {result && (
          <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {result.people.length} added to this class
            {result.created ? ` (${result.created} new in your participant list)` : ''}.
            {result.skipped.length > 0 && (
              <div className="mt-2 text-amber-800">
                <div className="font-medium">
                  {result.skipped.length} row{result.skipped.length === 1 ? '' : 's'} skipped:
                </div>
                <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-5">
                  {result.skipped.map((s, i) => (
                    <li key={i}>
                      Row {s.row}
                      {s.email ? ` (${s.email})` : s.name ? ` (${s.name})` : ''}: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AddOne({ send }: { send: (rows: Row[]) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [busy, setBusy] = useState(false);

  // Not a nested <form>: this sits inside the class form.
  async function add() {
    if (!name.trim() || !email.trim()) return;
    setBusy(true);
    const ok = await send([{ name, email, mobile }]);
    setBusy(false);
    if (ok) {
      setName('');
      setEmail('');
      setMobile('');
    }
  }
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void add();
    }
  };

  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
      <Field label="Name">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} maxLength={200} />
      </Field>
      <Field label="Email">
        <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={onEnter} maxLength={254} />
      </Field>
      <Field label="Mobile number">
        <input className={inputClass} type="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} onKeyDown={onEnter} maxLength={32} />
      </Field>
      <Button type="button" onClick={add} disabled={busy || !name.trim() || !email.trim()}>
        {busy ? 'Adding…' : 'Add'}
      </Button>
    </div>
  );
}

/** "Name, email, mobile" per line; tabs (pasted from Excel/Sheets) work too. A header row is ignored. */
function parsePasted(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());
    if (rows.length === 0 && cells.some((c) => /^e-?mail/i.test(c)) && !cells.some((c) => c.includes('@'))) continue;
    // Allow the email in any column: the cell with "@" is the email, the first other is the name.
    const at = cells.findIndex((c) => c.includes('@'));
    const rest = cells.filter((_, i) => i !== at);
    rows.push({ name: rest[0] ?? '', email: at >= 0 ? cells[at] : '', mobile: rest[1] ?? '' });
  }
  return rows;
}

function AddMany({ send, onError }: { send: (rows: Row[]) => Promise<boolean>; onError: (msg: string | null) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const count = parsePasted(text).length;

  async function addPasted() {
    setBusy(true);
    if (await send(parsePasted(text))) setText('');
    setBusy(false);
  }

  async function upload(file: File) {
    setBusy(true);
    onError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const p = await apiUpload<{ rows: { name: string; email: string; mobile: string }[] }>('/participants/import/preview', form);
      await send(p.rows.map((r) => ({ name: r.name, email: r.email, mobile: r.mobile })));
    } catch (e) {
      onError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not read the file.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="space-y-3">
      <Field label="Paste rows" hint="One person per line: Name, Email, Mobile. You can copy rows straight from Excel or Google Sheets.">
        <textarea
          className={`${inputClass} font-mono text-xs`}
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Priya S, priya@example.com, 9876543210\nArun K, arun@example.com, 9123456780'}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={addPasted} disabled={busy || count === 0}>
          {busy ? 'Adding…' : `Add ${count || ''} ${count === 1 ? 'person' : 'people'}`.replace('  ', ' ')}
        </Button>
        <span className="text-sm text-slate-500">or</span>
        <label className={`cursor-pointer text-sm font-medium text-brand-600 hover:underline ${busy ? 'pointer-events-none opacity-50' : ''}`}>
          Upload a sheet (.xlsx or .csv)
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
        </label>
      </div>
    </div>
  );
}
