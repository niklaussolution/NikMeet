"use client";

import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { MeetingForm } from "@/components/MeetingForm";

export default function NewClassPage() {
  return (
    <AppShell allow={["TRAINER"]}>
      <div className="mx-auto max-w-4xl">
        <Link href="/classes" className="text-sm text-slate-500 hover:text-ink">
          ← Classes
        </Link>
        <h1 className="mt-2 mb-6 text-2xl font-semibold">
          New recurring class
        </h1>
        <MeetingForm mode={{ type: "newClass" }} />
      </div>
    </AppShell>
  );
}
