import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AltairMark } from "@/components/brand/logo";
import { readMfaToken } from "@/lib/auth/session";
import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "Vérification" };

export default async function VerificationPage() {
  // Double authentification retirée (DEC-2FA-OFF) sauf pour le compte administrateur de la plateforme (ADR-2FA-ADMIN) :
  // cette étape n'existe que si la connexion a ouvert un défi (le service vérifie le compte à la saisie du code).
  if (!(await readMfaToken())) redirect("/login");
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <AltairMark className="h-16 w-16" />
          <h1 className="mt-4 text-lg font-semibold text-fg">Double authentification</h1>
          <p className="mt-2 text-sm text-muted">
            Saisissez le code à 6 chiffres affiché par votre application d&apos;authentification.
          </p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 shadow-card backdrop-blur">
          <MfaForm />
        </div>
        <p className="mt-4 text-center text-xs text-muted">
          Téléphone perdu ? Saisissez l&apos;un de vos codes de secours (format ABCDE-FGHJK). Chaque code ne sert
          qu&apos;une fois.
        </p>
      </div>
    </main>
  );
}
