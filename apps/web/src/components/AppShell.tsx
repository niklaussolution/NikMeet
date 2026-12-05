"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, ApiError, homeFor, SessionUser, UserRole } from "@/lib/api";

const UserContext = createContext<SessionUser | null>(null);
export const useSessionUser = () => useContext(UserContext);

type NavItem = { href: string; label: string; also?: string[] };

const NAV: Record<UserRole, NavItem[]> = {
  ADMIN: [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/meetings", label: "Meetings" },
    { href: "/participants", label: "Participants" },
    { href: "/trainers", label: "Trainers" },
  ],
  // Class sessions open under /meetings/<id>.
  TRAINER: [
    { href: "/classes", label: "Classes", also: ["/meetings"] },
    { href: "/participants", label: "Participants" },
  ],
};

/**
 * Authenticated page frame: checks the session, shows header + navigation.
 * `allow` lists the account roles that may open the page (default: admins);
 * anyone else is sent to their own home page.
 */
export function AppShell({
  children,
  allow = ["ADMIN"],
}: {
  children: React.ReactNode;
  allow?: UserRole[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);

  const allowKey = allow.join(",");
  useEffect(() => {
    api<{ user: SessionUser }>("/auth/me")
      .then((r) => {
        if (!allowKey.split(",").includes(r.user.role))
          router.replace(homeFor(r.user.role));
        else setUser(r.user);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401)
          router.replace("/login");
      });
  }, [router, allowKey]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center text-slate-500">
        Loading…
      </main>
    );
  }

  return (
    <UserContext.Provider value={user}>
      <div className="min-h-screen">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
            <div className="flex items-center gap-8">
              <Link
                href={homeFor(user.role)}
                className="flex items-center gap-3"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">
                  NM
                </div>
                <span className="font-semibold">Niklaus Meet</span>
              </Link>
              <nav className="flex gap-1 text-sm">
                {NAV[user.role].map((n) => {
                  const active = [n.href, ...(n.also ?? [])].some(
                    (h) => pathname === h || pathname.startsWith(h + "/"),
                  );
                  return (
                    <Link
                      key={n.href}
                      href={n.href}
                      className={`rounded-lg px-3 py-1.5 font-medium ${active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100"}`}
                    >
                      {n.label}
                    </Link>
                  );
                })}
              </nav>
            </div>
            <div className="flex items-center gap-4 text-sm">
              <span className="text-slate-600">
                {user.name}
                {user.role === "TRAINER" && (
                  <span className="ml-1.5 rounded bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-700">
                    Trainer
                  </span>
                )}
              </span>
              <button
                onClick={logout}
                className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </div>
    </UserContext.Provider>
  );
}
