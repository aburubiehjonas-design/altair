import type { Metadata } from "next";
import Link from "next/link";
import { publicBookingPage } from "@/lib/services/online-booking";
import { bookingNotice } from "@/lib/privacy/templates";

export const metadata: Metadata = { title: "Vos données personnelles", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Notice d'information du formulaire de réservation (REG-016), propre à chaque restaurant. */
export default async function BookingPrivacyPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const info = await publicBookingPage(jeton);
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 text-sm">
      <h1 className="mb-4 text-2xl font-bold text-fg">Vos données personnelles</h1>
      {!info ? <p role="alert">Cette page n&apos;est pas disponible. Adressez-vous directement au restaurant.</p> : (
        <>
          <ul className="list-disc space-y-2 pl-5" data-booking-notice>{bookingNotice(info.restaurant, info.address ?? null).map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="mt-6"><Link href={`/reserver/${jeton}`} className="text-accent underline">Revenir à la réservation</Link></p>
        </>
      )}
    </main>
  );
}
