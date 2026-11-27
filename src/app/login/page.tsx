import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AltairMark } from "@/components/brand/logo";
import { currentSession } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Connexion" };

export default async function LoginPage() {
  if (await currentSession()) redirect("/");
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(47_123_255/0.18),transparent_60%)]" />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <AltairMark className="h-20 w-20" />
          <h1 className="mt-4 text-xl font-semibold tracking-[0.4em] text-fg">ALTAIR</h1>
          <p className="mt-1 text-[11px] tracking-[0.25em] text-silver">RESTAURANT OPERATING SYSTEM</p>
          <p className="mt-4 text-sm text-muted">Tout voir. Tout comprendre. Tout anticiper.</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur">
          <LoginForm />
        </div>
        <p className="mt-4 text-center text-[11px] text-muted">Accès réservé. La double authentification sera activée avant toute mise en production.</p>
      </div>
    </main>
  );
}
