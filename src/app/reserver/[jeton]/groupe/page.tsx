import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { publicGroupPage } from "@/lib/services/reservations/online-booking";
import { GroupRequest } from "./form";

export const metadata: Metadata = { title: "Demande de groupe ou de privatisation", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function GroupPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const info = await publicGroupPage(jeton);
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative w-full max-w-md">
        {!info ? (
          <div
            className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 text-sm shadow-card"
            role="alert"
          >
            Les demandes de groupe en ligne ne sont pas disponibles pour le moment. Appelez directement le restaurant.
          </div>
        ) : (
          <>
            <div className="mb-6 text-center">
              <h1 className="text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{info.restaurant}</h1>
              <p className="mt-2 text-sm">Groupe, privatisation, séminaire ou fête</p>
              <p className="mt-1 text-xs text-muted">
                Décrivez votre projet : le restaurant vous recontacte avec une proposition. Rien n&apos;est réservé ni
                payé à ce stade.
              </p>
            </div>
            <div className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 shadow-card backdrop-blur">
              <GroupRequest token={jeton} info={info} />
            </div>
            <p className="mt-4 text-center text-sm">
              <Link href={`/reserver/${jeton}`} className="inline-block py-3 text-accent underline">
                Réserver une table classique
              </Link>
            </p>
          </>
        )}
        <p className="mt-6 flex items-center justify-center gap-2 text-xs text-muted">
          <AltairMark className="h-4 w-4" />
          Demande gérée avec ALTAIR
        </p>
      </div>
    </main>
  );
}
