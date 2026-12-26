import { Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { publicOrigin } from "@/lib/http/public-origin";
import { todayParis } from "@/lib/web/scope";
import { listServices, upcomingExceptions } from "@/lib/services/reservations/reservations-services";
import { getOnlineSettings, isPublicBookingOpen } from "@/lib/services/reservations/online-booking";
import { getGoogleButton } from "@/lib/services/marketing/google-booking-button";
import { bookingClients, upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { googleListingInfo } from "@/lib/services/marketing/seo";
import { closedButBookable, upcomingSpecialDays } from "@/lib/seo/opening-ld";
import { GoogleButtonState } from "./bouton-google";
import { Chiffres } from "./chiffres";
import { Clients } from "./clients";
import { H2 } from "./commun";
import { ListeReservations } from "./liste";
import { PagePublique } from "./page-publique";

export const metadata: Metadata = { title: "Réservations" };

export default async function ReservationsGooglePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  if (!hasPermission(s.ctx, "reservations.view"))
    return (
      <EmptyState title="Accès aux réservations non accordé">
        Demandez à la direction le droit de voir les réservations.
      </EmptyState>
    );
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  /** Audit Marketing MK-30 : la liste montre toutes les réservations, un filtre garde celles venues de Google. */
  const onlyGoogle = sp.v === "google";
  const jour = typeof sp.j === "string" ? sp.j : null;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const origin = publicOrigin(await headers());
  const canSettings = hasPermission(s.ctx, "reservations.settings");
  const canPlace = canSettings && hasPermission(s.ctx, "marketing.manage");
  const canManage = hasPermission(s.ctx, "reservations.manage");
  const [services, online, upcoming, clients, exceptions, listing] = await Promise.all([
    listServices(s.ctx, est.id),
    getOnlineSettings(s.ctx, est.id),
    upcomingReservations(s.ctx, est.id, today),
    bookingClients(s.ctx, est.id, today),
    upcomingExceptions(s.ctx, est.id, today),
    googleListingInfo(s.ctx.organizationId, est.id),
  ]);
  // Fermé sur la fiche Google mais encore réservable : le client trouverait porte close.
  const closedOnGoogle = online.enabled
    ? closedButBookable(upcomingSpecialDays(listing?.specialDays, today), services, exceptions)
    : [];
  /** Ouverte dans les réglages, mais coupée pour les clients (C21-129). */
  const pageCut = online.enabled && Boolean(online.token) && !(await isPublicBookingOpen(online.token!));
  const pageUrl = online.token ? `${origin}/reserver/${online.token}` : null;
  const covers = upcoming.days.reduce((a, d) => a + d.covers, 0);
  const ready = online.enabled && services.some((x) => x.active);
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Réservations"
        title="Réservations"
        description="Google, votre site, le téléphone : vos réservations à venir au même endroit."
        actions={
          <EstablishmentPicker action="/reservations-google" establishments={scope.establishments} selected={est.id} />
        }
      />

      <Chiffres covers={covers} upcoming={upcoming} clients={clients} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <H2 n={1}>Votre page de réservation</H2>
          <PagePublique
            est={est}
            today={today}
            services={services}
            online={online}
            exceptions={exceptions}
            listing={listing}
            closedOnGoogle={closedOnGoogle}
            pageCut={pageCut}
            pageUrl={pageUrl}
            canSettings={canSettings}
            canManage={canManage}
            canGroups={hasPermission(s.ctx, "quotes.manage")}
          />

          <H2 n={2}>Bouton « Réserver » sur Google</H2>
          <Card data-google-button>
            {/* Relu en direct chez Google : la page et ses réservations s'affichent sans l'attendre (appli MARKETING, tour 40). */}
            <Suspense
              key={est.id}
              fallback={
                <p role="status" className="text-sm text-muted">
                  Lecture de votre fiche Google…
                </p>
              }
            >
              <GoogleButtonState
                read={() => getGoogleButton(s.ctx, est.id, origin)}
                establishmentId={est.id}
                canPlace={canPlace}
                ready={ready}
              />
            </Suspense>
          </Card>

          <H2>Clients</H2>
          <Clients clients={clients} est={est} canWrite={hasPermission(s.ctx, "marketing.manage")} />
        </div>

        <ListeReservations
          est={est}
          today={today}
          jour={jour}
          onlyGoogle={onlyGoogle}
          upcoming={upcoming}
          canManage={canManage}
        />
      </div>
    </>
  );
}
