import { DeuxColonnes } from "@/components/ui/deux-colonnes";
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
import { bookingClients, upcomingReservations, UPCOMING_DAYS } from "@/lib/services/reservations/reservations-google";
import { addDays } from "@/lib/reservations/rules";
import { bookingQuery } from "@/lib/reservations/recherche";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { googleListingInfo } from "@/lib/services/marketing/seo";
import {
  closedAmong,
  closedElsewhere,
  closedWeekdaysBookable,
  openOnGoogle,
} from "@/lib/services/reservations/reservations-fermetures";
import { GoogleButtonState } from "./bouton-google";
import { Chiffres } from "./chiffres";
import { Clients } from "./clients";
import { H2 } from "./commun";
import { ListeReservations, nombreDeReservations } from "./liste";
import { listLeads } from "@/lib/services/marketing/commercial";
import { eventKindLabel } from "@/lib/quotes/rules";
import { formatPhone } from "@/lib/contact";
import { PagePublique } from "./page-publique";
import { PlacesDesGroupes } from "./groupes";
import { expectedGroups, groupShortfalls } from "@/lib/services/reservations/reservations-groupes";

export const metadata: Metadata = { title: "Réservations" };

export default async function ReservationsGooglePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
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
  /** Le bouton posé sur la fiche Google relève du marketing : la salle suit ses réservations sans lui (C16-234). */
  const canGoogle = hasPermission(s.ctx, "marketing.view");
  const canManage = hasPermission(s.ctx, "reservations.manage");
  const [services, online, upcoming, clients, exceptions, listing, shortfalls, elsewhere, stillOpen, weekdays] =
    await Promise.all([
      listServices(s.ctx, est.id),
      getOnlineSettings(s.ctx, est.id),
      upcomingReservations(s.ctx, est.id, today),
      bookingClients(s.ctx, est.id, today),
      upcomingExceptions(s.ctx, est.id, today),
      googleListingInfo(s.ctx.organizationId, est.id),
      groupShortfalls(s.ctx, est.id, today),
      closedElsewhere(s.ctx, est.id, today),
      openOnGoogle(s.ctx, est.id, today),
      closedWeekdaysBookable(s.ctx, est.id),
    ]);
  const listed = [...upcoming.days, ...upcoming.later].map((d) => d.day);
  const closed = await closedAmong(s.ctx, est.id, today, listed);
  const near = addDays(today, UPCOMING_DAYS - 1);
  // Les groupes du Club ne sont pas des réservations : dits à côté, jamais mélangés aux couverts réservés (C04-320).
  const groups = await expectedGroups(
    s.ctx,
    [est.id],
    today,
    listed.at(-1) && listed.at(-1)! > near ? listed.at(-1)! : near,
  );
  /** Demande de groupe acceptée, venue de Groupes : le formulaire d'ajout s'ouvre rempli. */
  const asked =
    typeof sp.demande === "string" && canManage && hasPermission(s.ctx, "quotes.view")
      ? (await listLeads(s.ctx, est.id)).find((l) => l.id === sp.demande && l.stage === "gagne" && !l.noted)
      : null;
  const from = asked
    ? {
        day: asked.eventDate ?? undefined,
        covers: asked.guests ?? undefined,
        name: (asked.company ? `${asked.contactName} (${asked.company})` : asked.contactName).slice(0, 80),
        phone: formatPhone(asked.phone) || null,
        email: asked.email,
        request: eventKindLabel(asked.eventKind),
      }
    : null;
  /** Ouverte dans les réglages, mais coupée pour les clients (C21-129). */
  const pageCut = online.enabled && Boolean(online.token) && !(await isPublicBookingOpen(online.token!));
  const pageUrl = online.token ? `${origin}/reserver/${online.token}` : null;
  const covers = upcoming.days.reduce((a, d) => a + d.covers, 0);
  const q = bookingQuery(sp.q);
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

      <Chiffres covers={covers} groups={groups.filter((g) => g.day <= near)} upcoming={upcoming} clients={clients} />

      {/* Téléphone : dès qu'il y a une réservation, la liste vient avant les réglages. */}
      <DeuxColonnes
        droiteDabord={nombreDeReservations(upcoming) > 0 || Boolean(q)}
        gauche={
          <div className="min-w-0 space-y-4">
            <H2 n={canGoogle ? 1 : undefined}>Votre page de réservation</H2>
            <PlacesDesGroupes
              establishmentId={est.id}
              rows={shortfalls}
              notes={exceptions.map((x) => x.note)}
              manage={canSettings}
            />
            <PagePublique
              est={est}
              today={today}
              services={services}
              online={online}
              exceptions={exceptions}
              listing={listing}
              elsewhere={elsewhere}
              stillOpen={stillOpen}
              closedWeekdays={weekdays}
              pageCut={pageCut}
              pageUrl={pageUrl}
              canSettings={canSettings}
              canManage={canManage}
              canGroups={hasPermission(s.ctx, "quotes.manage")}
              canGoogle={canGoogle}
            />

            {canGoogle && (
              <>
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
              </>
            )}

            <H2>Clients</H2>
            <Clients
              clients={clients}
              est={est}
              canWrite={hasPermission(s.ctx, "marketing.manage")}
              canWhatsapp={canGoogle}
            />
          </div>
        }
        droite={
          <ListeReservations
            est={est}
            today={today}
            jour={jour}
            onlyGoogle={onlyGoogle}
            q={q}
            upcoming={upcoming}
            canManage={canManage}
            closed={closed}
            groups={groups}
            from={from}
          />
        }
      />
    </>
  );
}
