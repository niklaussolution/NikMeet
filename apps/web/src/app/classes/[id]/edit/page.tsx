"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { MeetingForm } from "@/components/MeetingForm";
import { api } from "@/lib/api";
import { SeriesDetail } from "@/lib/meetings";

export default function EditClassPage() {
  const { id } = useParams<{ id: string }>();
  const [s, setS] = useState<SeriesDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<SeriesDetail>(`/series/${id}`)
      .then(setS)
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <AppShell allow={["TRAINER"]}>
      <div className="mx-auto max-w-4xl">
        <Link
          href={`/classes/${id}`}
          className="text-sm text-slate-500 hover:text-ink"
        >
          ← Back to class
        </Link>
        <h1 className="mt-2 mb-6 text-2xl font-semibold">Edit class</h1>
        {error && <p className="text-red-600">{error}</p>}
        {s && !s.isActive && (
          <p className="text-slate-600">
            This class has been stopped and can no longer be edited.
          </p>
        )}
        {s && s.isActive && (
          <MeetingForm mode={{ type: "editSeries", series: s }} />
        )}
        {!s && !error && <p className="text-slate-500">Loading…</p>}
      </div>
    </AppShell>
  );
}
