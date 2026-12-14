'use client';

import { useState } from 'react';
import { api, ApiError, Participant } from '@/lib/api';
import { Button, Field, inputClass } from '@/components/ui';
import { classLabel, type ClassOption } from '@/components/useClasses';

interface Props {
  participant?: Participant | null;
  /** Running classes to choose this person's batch from (the trainer's own). */
  classes?: ClassOption[] | null;
  onSaved: (p: Participant) => void;
  onCancel: () => void;
  /** Where an edit is saved (PATCH <endpoint>/<id>); defaults to the trainer's own list. */
  endpoint?: string;
}

/** Add or edit one participant. */
export function ParticipantForm({ participant, classes, onSaved, onCancel, endpoint = '/participants' }: Props) {
  const editing = !!participant;
  const [name, setName] = useState(participant?.name ?? '');
  const [email, setEmail] = useState(participant?.email ?? '');
  const [mobile, setMobile] = useState(participant?.mobile ?? '');
  const [notes, setNotes] = useState(participant?.notes ?? '');
  const initialClass = participant?.batches?.[0]?.id ?? '';
  const [classId, setClassId] = useState(initialClass);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      // Class: only sent when chosen (new) or changed (edit); empty on edit takes them out of their class.
      const seriesId = !classes ? undefined : editing ? (classId !== initialClass ? classId || null : undefined) : classId || undefined;
      const body = JSON.stringify({ name, email, mobile, notes, seriesId });
      const saved = editing
        ? await api<Participant>(`${endpoint}/${participant!.id}`, { method: 'PATCH', body })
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
      {classes && (classes.length > 0 || !!participant?.batches?.length) && (
        <Field label="Class (batch)" hint="The class this person joins. Their upcoming sessions are updated; past attendance is kept.">
          <select className={inputClass} value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">No class</option>
            {/* Keep a stopped class visible if the person is still in it. */}
            {participant?.batches
              ?.filter((b) => !classes.some((c) => c.id === b.id))
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {classLabel(b)} (stopped)
                </option>
              ))}
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {classLabel(c)}
              </option>
            ))}
          </select>
        </Field>
      )}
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
