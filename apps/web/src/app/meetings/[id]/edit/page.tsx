"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { MeetingForm } from "@/components/MeetingForm";
import { api } from "@/lib/api";
import { MeetingDetail } from "@/lib/meetings";

export default function EditMeetingPage() {
  const { id } = useParams<{ id: string }>();
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<MeetingDetail>(`/meetings/${id}`)
      .then(setM)
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <AppShell allow={["ADMIN", "TRAINER"]}>
      <div className="mx-auto max-w-4xl">
        <Link
          href={`/meetings/${id}`}
          className="text-sm text-slate-500 hover:text-ink"
        >
          ← Back to meeting
        </Link>
        <h1 className="mt-2 mb-6 text-2xl font-semibold">Edit meeting</h1>
        {error && <p className="text-red-600">{error}</p>}
        {m && m.status !== "SCHEDULED" && (
          <p className="text-slate-600">
            This meeting can no longer be edited.
          </p>
        )}
        {m && m.status === "SCHEDULED" && (
          <MeetingForm mode={{ type: "editMeeting", meeting: m }} />
        )}
        {!m && !error && <p className="text-slate-500">Loading…</p>}
      </div>
    </AppShell>
  );
}
