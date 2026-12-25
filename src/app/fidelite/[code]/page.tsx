import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { signupInfo } from "@/lib/services/marketing/loyalty-cards";
import { aLieu } from "@/lib/format/lieu";
import { SignupForm } from "./signup";

export const metadata: Metadata = { title: "Carte de fidélité", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Inscription à la carte de fidélité depuis le QR affiché au restaurant (v0.571). */
export default async function LoyaltySignupPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const info = await signupInfo(code);
  // Vraie réponse 404 pour un lien inconnu (audit sécurité N-10) : message dans not-found.tsx.
  if (!info) notFound();
  return (
    <main className="relative grid min-h-dvh place-items-center px-4 py-8">
      <div className="relative w-full max-w-md">
        {!info ? (
          <p
            role="alert"
            className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
          >
            Cette carte de fidélité n&apos;est pas disponible. Demandez au restaurant.
          </p>
        ) : (
          <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-xs">
            <div className="text-center">
              <p className="text-xs uppercase tracking-[0.25em] text-muted">{info.establishment}</p>
              <h1 className="mt-1 text-h2 font-bold text-fg">Ma carte de fidélité</h1>
              <p className="mt-2 text-sm" data-signup-rule>
                Un tampon à chaque visite : <b>{info.rewardLabel}</b> au bout de {info.visitsPerReward}.
              </p>
            </div>
            <SignupForm code={code} />
            <p className="text-xs text-muted">
              Vos coordonnées servent à tenir votre carte {aLieu(info.establishment)}. Aucun e-mail d&apos;information
              sans votre accord. Vos droits :{" "}
              <a href="/confidentialite#clients" className="underline" target="_blank" rel="noopener">
                confidentialité
              </a>
              .
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
