'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import {
  DAY_SHORT,
  MeetingDetail,
  MeetingKind,
  PersonRef,
  SeriesDetail,
  addMinutesHm,
  minutesBetween,
  monthLabel,
  monthOf,
  monthRange,
  toLocalInput,
  todayYmd,
  upcomingMonths,
} from '@/lib/meetings';
import { Button, Field, inputClass } from '@/components/ui';
import { ParticipantPicker } from '@/components/ParticipantPicker';
import { useSessionUser } from '@/components/AppShell';

/** 'new': admin's one-off meeting. 'newClass': a trainer's recurring class. */
type Mode = { type: 'new' } | { type: 'newClass' } | { type: 'editMeeting'; meeting: MeetingDetail } | { type: 'editSeries'; series: SeriesDetail };
type When = 'instant' | 'scheduled' | 'recurring';

const DURATIONS = [30, 45, 60, 90, 120, 180];

function nextHalfHour(): Date {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  return d;
}

/** Create a meeting (admin) or a recurring class (trainer), or edit one. */
export function MeetingForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const meeting = mode.type === 'editMeeting' ? mode.meeting : null;
  const series = mode.type === 'editSeries' ? mode.series : null;

  const initialDuration = meeting
    ? Math.round((new Date(meeting.scheduledEnd).getTime() - new Date(meeting.scheduledStart).getTime()) / 60000)
    : (series?.durationMinutes ?? 60);

  const [when, setWhen] = useState<When>(series || mode.type === 'newClass' ? 'recurring' : 'scheduled');
  const [title, setTitle] = useState(meeting?.title ?? series?.title ?? '');
  const [description, setDescription] = useState(meeting?.description ?? series?.description ?? '');
  // Trainers: classes are always CLASS, their one-off meetings always GENERAL (link only, no attendance).
  const isTrainer = useSessionUser()?.role === 'TRAINER';
  const [kind, setKind] = useState<MeetingKind>(meeting?.kind ?? series?.kind ?? (mode.type === 'new' && isTrainer ? 'GENERAL' : 'CLASS'));
  // Trainers never pick people here: students join a class from the Participants page
  // (their "batch"), and general meetings have no list.
  const showPeople = !isTrainer;
  const [start, setStart] = useState(meeting ? toLocalInput(meeting.scheduledStart) : toLocalInput(nextHalfHour()));
  const [duration, setDuration] = useState(initialDuration);
  // A class the admin only named has no schedule yet: the trainer fills it in like a new class.
  const isDraft = !!series && series.daysOfWeek.length === 0;
  const [days, setDays] = useState<number[]>(series && !isDraft ? series.daysOfWeek : [1, 2, 3, 4, 5]);
  const [startTime, setStartTime] = useState(series?.startTimeLocal ?? '10:00');
  const [endTime, setEndTime] = useState(series ? addMinutesHm(series.startTimeLocal, series.durationMinutes) : '11:00');
  // A class runs from a start date to an end date; the month pickers fill both.
  // Old classes made without an end date may keep running until stopped.
  const openEnded = !!series && !series.endDate && !isDraft;
  const [startDate, setStartDate] = useState(series && !isDraft ? series.startDate : todayYmd());
  const [endDate, setEndDate] = useState(series && !isDraft ? (series.endDate ?? '') : monthRange(monthOf(todayYmd())).last);
  const [people, setPeople] = useState<PersonRef[]>(meeting?.invitees ?? series?.invitees ?? []);
  const [waitingRoom, setWaitingRoom] = useState(meeting?.waitingRoomEnabled ?? series?.waitingRoomEnabled ?? true);
  const [chat, setChat] = useState(meeting?.chatEnabled ?? series?.chatEnabled ?? true);
  const [screenShare, setScreenShare] = useState(meeting?.screenShareEnabled ?? series?.screenShareEnabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isNew = mode.type === 'new' || mode.type === 'newClass';
  const fromMonth = monthOf(startDate);
  const toMonth = endDate ? monthOf(endDate) : '';
  const fromMonths = [...new Set([fromMonth, ...upcomingMonths(12)])].sort();
  const toMonths = [...new Set([...(toMonth ? [toMonth] : []), ...upcomingMonths(24)])].sort().filter((m) => m >= fromMonth);
  function pickFromMonth(m: string) {
    const first = monthRange(m).first;
    const s = (isNew || isDraft) && first < todayYmd() ? todayYmd() : first;
    setStartDate(s);
    if (!endDate || endDate < s) setEndDate(monthRange(m).last);
  }
  const pickToMonth = (m: string) => setEndDate(m ? monthRange(m).last : '');
  const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (when === 'recurring' && days.length === 0) return setError('Choose at least one day of the week.');
    if (when === 'recurring' && !startDate) return setError('Choose the start date.');
    if (when === 'recurring' && !endDate && !openEnded) return setError('Choose the end date.');
    if (when === 'recurring' && endDate && endDate < startDate) return setError('The end date is before the start date.');
    const classMinutes = minutesBetween(startTime, endTime);
    if (when === 'recurring' && classMinutes < 5) return setError('The end time must be after the start time.');
    if (when === 'recurring' && classMinutes > 600) return setError('A class can be at most 10 hours long.');
    setBusy(true);

    const common = {
      title,
      description,
      durationMinutes: when === 'recurring' ? classMinutes : duration,
      // Hidden picker: new items start with nobody listed; edits leave the list as it is.
      participantIds: showPeople ? people.map((p) => p.id) : isNew ? [] : undefined,
      waitingRoomEnabled: waitingRoom,
      chatEnabled: chat,
      screenShareEnabled: screenShare,
    };
    try {
      if (mode.type === 'editSeries') {
        await api(`/series/${mode.series.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...common,
            daysOfWeek: days,
            startTime,
            startDate,
            endDate: endDate || null,
          }),
        });
        router.push(`/classes/${mode.series.id}`);
      } else if (mode.type === 'editMeeting') {
        await api(`/meetings/${mode.meeting.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...common,
            scheduledStart: new Date(start).toISOString(),
          }),
        });
        router.push(`/meetings/${mode.meeting.id}`);
      } else if (when === 'recurring') {
        const s = await api<{ id: string }>('/series', {
          method: 'POST',
          body: JSON.stringify({
            ...common,
            kind,
            daysOfWeek: days,
            startTime,
            startDate,
            endDate,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        });
        router.push(`/classes/${s.id}?created=1`);
      } else {
        const m = await api<{ id: string }>('/meetings', {
          method: 'POST',
          body: JSON.stringify({
            ...common,
            kind,
            scheduledStart: when === 'scheduled' ? new Date(start).toISOString() : undefined,
          }),
        });
        router.push(`/meetings/${m.id}?created=1`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {mode.type === 'new' && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">When</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {(
              [
                ['instant', 'Start now', 'Get a link to use right away'],
                ['scheduled', 'Schedule once', 'A single meeting at a set time'],
              ] as const
            ).map(([value, label, hint]) => (
              <button
                key={value}
                type="button"
                onClick={() => setWhen(value)}
                aria-pressed={when === value}
                className={`rounded-xl border p-4 text-left transition ${
                  when === value ? 'border-brand-600 bg-brand-50 ring-2 ring-brand-100' : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="font-medium">{label}</div>
                <div className="mt-0.5 text-xs text-slate-500">{hint}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-2">
        <div className="md:col-span-2">
          <Field label="Title">
            <input
              className={inputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={150}
              placeholder="e.g. Java Batch A – Daily Class"
            />
          </Field>
        </div>
        {mode.type === 'new' && !isTrainer && (
          <Field label="Type">
            <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as MeetingKind)}>
              <option value="CLASS">Class (students list)</option>
              <option value="GENERAL">General meeting</option>
            </select>
          </Field>
        )}
        {when !== 'recurring' && (
          <Field label="Duration">
            <select className={inputClass} value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[...new Set([...DURATIONS, duration])]
                .sort((a, b) => a - b)
                .map((d) => (
                  <option key={d} value={d}>
                    {d < 60 ? `${d} minutes` : `${d / 60} hour${d === 60 ? '' : 's'}`}
                  </option>
                ))}
            </select>
          </Field>
        )}

        {when === 'scheduled' && (
          <Field label="Starts at">
            <input type="datetime-local" className={inputClass} value={start} onChange={(e) => setStart(e.target.value)} required />
          </Field>
        )}

        {when === 'recurring' && (
          <>
            <div className="md:col-span-2">
              <span className="mb-1 block text-sm font-medium">Repeats on</span>
              <div className="flex flex-wrap gap-2">
                {DAY_SHORT.map((label, d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => toggleDay(d)}
                    aria-pressed={days.includes(d)}
                    className={`h-10 w-12 rounded-lg border text-sm font-medium ${
                      days.includes(d) ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button type="button" onClick={() => setDays([1, 2, 3, 4, 5])} className="px-2 text-xs font-medium text-brand-600 hover:underline">
                  Mon–Fri
                </button>
                <button type="button" onClick={() => setDays([1, 2, 3, 4, 5, 6])} className="px-2 text-xs font-medium text-brand-600 hover:underline">
                  Mon–Sat
                </button>
              </div>
            </div>
            <Field label="Start month">
              <select className={inputClass} value={fromMonth} onChange={(e) => pickFromMonth(e.target.value)}>
                {fromMonths.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="End month">
              <select className={inputClass} value={toMonth} onChange={(e) => pickToMonth(e.target.value)}>
                {openEnded && <option value="">No end, until I stop the class</option>}
                {toMonths.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Class start date">
              <input
                type="date"
                className={inputClass}
                value={startDate}
                min={isNew || isDraft ? todayYmd() : undefined}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </Field>
            <Field label="Class end date" hint={openEnded && !endDate ? 'Empty: the class repeats until you stop it.' : undefined}>
              <input type="date" className={inputClass} value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} required={!openEnded} />
            </Field>
            <Field label="Start time">
              <input type="time" className={inputClass} value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
            </Field>
            <Field label="End time">
              <input type="time" className={inputClass} value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
            </Field>
          </>
        )}

        <div className="md:col-span-2">
          <Field label="Description" hint="Optional.">
            <textarea className={inputClass} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
          </Field>
        </div>
      </section>

      {showPeople && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{when === 'recurring' ? 'Students' : 'Expected participants'}</h2>
          <p className="mb-3 text-sm text-slate-500">
            People on this list get attendance. Anyone else who opens the link can ask to join as an unlisted guest, without attendance.
          </p>
          <ParticipantPicker value={people} onChange={setPeople} />
        </section>
      )}
      {!showPeople && isNew && (
        <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
          {when === 'recurring'
            ? 'After you create the class, add students on the Participants page: choose this class as their batch when you add, edit or import them.'
            : 'After you create the meeting, copy its link and send it to the people you want. They join with their email and you let them in. There is no attendance for general meetings.'}
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Meeting settings</h2>
        <div className="space-y-3">
          <Toggle checked={waitingRoom} onChange={setWaitingRoom} label="Waiting room" hint="Host or co-host admits each person before they enter." />
          <Toggle checked={chat} onChange={setChat} label="Chat" hint="Participants can send messages during the meeting." />
          <Toggle checked={screenShare} onChange={setScreenShare} label="Screen sharing for participants" hint="The host can always share." />
        </div>
      </section>

      {series && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Saving rebuilds this class&apos;s upcoming sessions that nobody has joined yet. The class link stays the same.
        </p>
      )}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : !isNew ? 'Save changes' : when === 'instant' ? 'Create & get link' : when === 'recurring' ? 'Create class' : 'Schedule meeting'}
        </Button>
      </div>
    </form>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-slate-500">{hint}</span>
      </span>
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full bg-slate-300 transition peer-checked:bg-brand-600 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-100 after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5"
      />
    </label>
  );
}
