"use client";

import Link from "next/link";
import { AppShell, useSessionUser } from "@/components/AppShell";

const sections = [
  {
    title: "Meetings",
    text: "Start a meeting now or schedule one, and share the link.",
    href: "/meetings",
    phase: "Ready",
  },
  {
    title: "Participants",
    text: "Your participant list: import it from a sheet or add people one by one.",
    href: "/participants",
    phase: "Ready",
  },
  {
    title: "Trainers",
    text: "Add trainers. Each one runs their own recurring classes with their own participant list.",
    href: "/trainers",
    phase: "Ready",
  },
];

export default function DashboardPage() {
  return (
    <AppShell>
      <Dashboard />
    </AppShell>
  );
}

function Dashboard() {
  const user = useSessionUser();
  return (
    <>
      <h1 className="text-2xl font-semibold">Welcome, {user?.name}</h1>
      <p className="mt-1 text-slate-500">
        Manage meetings, your participant list and trainers.
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {sections.map((c) => {
          const card = (
            <div
              className={`h-full rounded-2xl border border-slate-200 bg-white p-5 ${c.href ? "transition hover:border-brand-500 hover:shadow-sm" : "opacity-80"}`}
            >
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${c.href ? "bg-emerald-50 text-emerald-700" : "bg-brand-50 text-brand-600"}`}
              >
                {c.phase}
              </span>
              <h2 className="mt-3 font-semibold">{c.title}</h2>
              <p className="mt-1 text-sm text-slate-500">{c.text}</p>
            </div>
          );
          return c.href ? (
            <Link key={c.title} href={c.href}>
              {card}
            </Link>
          ) : (
            <div key={c.title}>{card}</div>
          );
        })}
      </div>
    </>
  );
}
