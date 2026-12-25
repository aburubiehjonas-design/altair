import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { ACTIVITIES, PESTS, publicVisitForSigning } from "@/lib/services/haccp/pest-control";
import { TechnicianForm } from "./form";

export const metadata: Metadata = {
  title: "Passage nuisibles : signature",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

export default async function TechnicianSignPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const v = await publicVisitForSigning(jeton);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 py-8">
      {!v ? (
        <div
          className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-fg shadow-xs"
          role="alert"
        >
          Ce lien n&apos;est plus valable (déjà signé, annulé ou expiré). Demandez un nouveau lien au restaurant.
        </div>
      ) : (
        <>
          <header className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
              Passage du prestataire nuisibles
            </p>
            <h1 className="mt-2 text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{v.establishmentName}</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Le {v.visitOn.split("-").reverse().join("/")}
              {v.providerName ? ` · ${v.providerName}` : ""}
              {v.certibiocideNumber ? ` · Certibiocide n° ${v.certibiocideNumber}` : ""}. Complétez le constat puis
              signez&nbsp;: le restaurant reçoit le rapport aussitôt.
            </p>
          </header>
          <TechnicianForm token={jeton} pre={v} pests={PESTS} activities={ACTIVITIES} />
          <p className="mt-6 flex items-center gap-2 text-xs text-muted">
            <AltairMark className="h-4 w-4" /> Lien personnel, valable une seule fois, jusqu&apos;au{" "}
            {v.expiresAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.
          </p>
        </>
      )}
    </main>
  );
}
