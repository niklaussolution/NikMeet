'use client';

import { useState } from 'react';
import { api, ApiError, Participant } from '@/lib/api';
import { Button, Field, inputClass } from '@/components/ui';

interface Props {
  participant?: Participant | null;
  onSaved: (p: Participant) => void;
  onCancel: () => void;
}

/** Add or edit one participant. */
export function ParticipantForm({ participant, onSaved, onCancel }: Props) {
  const editing = !!participant;
  const [name, setName] = useState(participant?.name ?? '');
  const [email, setEmail] = useState(participant?.email ?? '');
  const [mobile, setMobile] = useState(participant?.mobile ?? '');
  const [notes, setNotes] = useState(participant?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const body = JSON.stringify({ name, email, mobile, notes });
      const saved = editing
        ? await api<Participant>(`/participants/${participant!.id}`, { method: 'PATCH', body })
        : await api<Participant>('/participants', { method: 'POST', body });
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors).length) setErrors(err.fieldErrors);
      else setFormError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Full name" error={errors.name}>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      </Field>
      <Field label="Email" error={errors.email} hint="Used to identify the person when they join a meeting.">
        <input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} required />
      </Field>
      <Field label="Mobile number" error={errors.mobile} hint="Optional. 10–15 digits, e.g. 9876543210 or +919876543210.">
        <input type="tel" className={inputClass} value={mobile} onChange={(e) => setMobile(e.target.value)} />
      </Field>
      <Field label="Notes" hint="Optional.">
        <textarea className={inputClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </Field>
      {formError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Add participant'}
        </Button>
      </div>
    </form>
  );
}
