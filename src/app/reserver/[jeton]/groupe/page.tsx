import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import {
  closedBookingRestaurant,
  publicBookingPage,
  publicGroupPage,
} from "@/lib/services/reservations/online-booking";
import { publicPhone } from "@/lib/services/marketing/seo";
import { formatPhone } from "@/lib/contact";
import { GroupRequest } from "./form";

export const metadata: Metadata = { title: "Demande de groupe ou de privatisation", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function GroupPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const info = await publicGroupPage(jeton);
  // Demandes de groupe fermées : la page classique peut être ouverte, elle reste proposée avec le numéro du restaurant.
  const shown = info ?? (await publicBookingPage(jeton));
  // Page classique fermée aussi : il reste le nom et le numéro (C04-287).
  const contact = shown ?? (await closedBookingRestaurant(jeton));
  const phone = contact ? await publicPhone(contact.establishmentId, contact.organizationId) : null;
  const call = phone && (
    <a
      href={`tel:${phone.replace(/[^+\d]/g, "")}`}
      className="inline-flex min-h-11 items-center text-sm text-accent underline"
      data-call
    >
      Appeler : {formatPhone(phone)}
    </a>
  );
  const classic = (
    <Link href={`/reserver/${jeton}`} className="inline-block py-3 text-accent underline">
      Réserver une table classique
    </Link>
  );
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
            <h1 className="mb-2 text-base font-bold text-fg">{contact?.restaurant ?? "Demande de groupe"}</h1>
            Les demandes de groupe en ligne ne sont pas disponibles pour le moment. Appelez directement le restaurant.
            {contact && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4">
                {call}
                {shown && classic}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mb-6 text-center">
              <h1 className="text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{info.restaurant}</h1>
              {call}
              <p className="mt-2 text-sm">Groupe, privatisation, séminaire ou fête</p>
              <p className="mt-1 text-xs text-muted">
                Décrivez votre projet : le restaurant vous recontacte avec une proposition. Rien n&apos;est réservé ni
                payé à ce stade.
              </p>
              {info.message && (
                <p className="mt-3 rounded-xl border border-border bg-surface-2/60 px-3 py-2 text-sm">{info.message}</p>
              )}
            </div>
            <div className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 shadow-card backdrop-blur">
              <GroupRequest
                token={jeton}
                info={{
                  restaurant: info.restaurant,
                  firstDay: info.firstDay,
                  lastDay: info.lastDay,
                  menus: info.menus,
                }}
              />
            </div>
            <p className="mt-4 text-center text-sm">{classic}</p>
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
