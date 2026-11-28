import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AltairMark } from "@/components/brand/logo";
import { readMfaToken } from "@/lib/auth/session";
import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "Vérification" };

export default async function VerificationPage() {
  if (!(await readMfaToken())) redirect("/login");
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(47_123_255/0.18),transparent_60%)]" />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <AltairMark className="h-16 w-16" />
          <h1 className="mt-4 text-lg font-semibold text-fg">Double authentification</h1>
          <p className="mt-2 text-sm text-muted">Saisissez le code à 6 chiffres affiché par votre application d&apos;authentification.</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur">
          <MfaForm />
        </div>
        <p className="mt-4 text-center text-[11px] text-muted">Téléphone perdu ? Saisissez l&apos;un de vos codes de secours (format ABCDE-FGHJK). Chaque code ne sert qu&apos;une fois.</p>
      </div>
    </main>
  );
}
