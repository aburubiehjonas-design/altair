import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { closedBookingRestaurant, publicBookingPage } from "@/lib/services/reservations/online-booking";
import { siteBookingUrl } from "@/lib/services/reservations/booking-channels";
import { isLinkPlacement } from "@/lib/reservations/channels";
import { PublicBooking } from "./booking";
import { headers } from "next/headers";
import { publicJsonLd, publicPhone } from "@/lib/services/marketing/seo";
import { formatPhone, telHref } from "@/lib/contact";
import { publicOrigin } from "@/lib/http/public-origin";

export const metadata: Metadata = { title: "Réserver une table", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function ReservePage({
  params,
  searchParams,
}: {
  params: Promise<{ jeton: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { jeton } = await params;
  const rawVia = (await searchParams).via;
  const via = isLinkPlacement(rawVia) ? rawVia : null;
  const info = await publicBookingPage(jeton);
  let ld: Record<string, unknown> | null = null;
  if (info) {
    const h = await headers();
    const origin = publicOrigin(h);
    ld = await publicJsonLd(info.establishmentId, info.organizationId, `${origin}/reserver/${jeton}`);
  }
  // La page dit « appelez le restaurant » quand c'est complet : le numéro public est donc à portée de doigt.
  const closed = info ? null : await closedBookingRestaurant(jeton);
  // Page fermée, mais le restaurant prend des réservations sur TheFork, OpenTable ou Zenchef : le client y va d'ici (C04-354).
  const elsewhere = closed ? await siteBookingUrl(closed.organizationId, closed.establishmentId, null) : null;
  const phone = closed
    ? await publicPhone(closed.establishmentId, closed.organizationId)
    : typeof ld?.telephone === "string"
      ? ld.telephone
      : null;
  const call = phone && (
    <a href={telHref(phone)} className="inline-flex min-h-11 items-center text-sm text-accent underline" data-call>
      Appeler : {formatPhone(phone)}
    </a>
  );
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-8">
      {ld && (
        <script
          type="application/ld+json"
          data-jsonld
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }}
        />
      )}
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
            <h1 className="mb-2 text-base font-bold text-fg">{closed?.restaurant ?? "Réservation en ligne"}</h1>
            {elsewhere ? (
              <>
                Ce restaurant prend ses réservations sur une autre page.
                <a
                  href={elsewhere}
                  className="mt-4 flex min-h-11 items-center justify-center rounded-full bg-accent px-5 font-semibold text-white hover:bg-accent-strong"
                  data-elsewhere
                >
                  Réserver une table
                </a>
              </>
            ) : (
              "La réservation en ligne n'est pas disponible pour le moment. Appelez directement le restaurant."
            )}
            {call && <div className="mt-2">{call}</div>}
          </div>
        ) : (
          <>
            <div className="mb-6 text-center">
              <h1 className="text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{info.restaurant}</h1>
              {info.address && <p className="mt-1 text-sm text-muted">{info.address}</p>}
              {call}
              <p className="mt-2 text-sm">Réserver une table</p>
              {info.message && (
                <p className="mt-3 rounded-xl border border-border bg-surface-2/60 px-3 py-2 text-sm">{info.message}</p>
              )}
            </div>
            <div className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 shadow-card backdrop-blur">
              <PublicBooking token={jeton} info={info} via={via} />
            </div>
            {info.groups && (
              <p className="mt-4 text-center text-sm">
                Groupe, privatisation ou séminaire ?{" "}
                <Link href={`/reserver/${jeton}/groupe`} className="text-accent underline" data-group-link>
                  Faites une demande
                </Link>
              </p>
            )}
          </>
        )}
        <p className="mt-6 flex items-center justify-center gap-2 text-xs text-muted">
          <AltairMark className="h-4 w-4" />
          Réservation gérée avec ALTAIR
        </p>
      </div>
    </main>
  );
}
