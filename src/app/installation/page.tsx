import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { hasAnyUser, setupTokenConfigured } from "@/lib/services/account/setup";
import { SetupForm } from "./setup-form";

export const metadata: Metadata = { title: "Installation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function InstallationPage() {
  const open = setupTokenConfigured() && !(await hasAnyUser());
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <AltairMark className="h-14 w-14" />
          <h1 className="mt-3 text-lg font-semibold text-fg">Installation d'ALTAIR</h1>
          <p className="mt-1 text-sm text-muted">Création du premier compte propriétaire.</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-card">
          {open ? (
            <SetupForm />
          ) : (
            <p className="text-sm text-muted">
              ALTAIR est déjà installé.{" "}
              <Link href="/login" className="text-accent underline">
                Se connecter
              </Link>
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
