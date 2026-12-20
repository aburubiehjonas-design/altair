import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { activeMailConfig } from "@/lib/services/core/mail";
import { listServices } from "@/lib/services/reservations/reservations";
import { todayParis } from "@/lib/web/scope";
import { hasPermission } from "@/lib/auth/permissions";
import { getCustomer } from "@/lib/services/reservations/customers";
import { formatPhone } from "@/lib/reservations/rules";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { BookingForm } from "../booking-form";
import { logged } from "@/lib/fallback";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Nouvelle réservation" };

export default async function NewReservationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const day = typeof sp.d === "string" && isCalendarDay(sp.d) && sp.d >= today ? sp.d : today;
  const [services, mail] = await Promise.all([listServices(s.ctx, est.id), activeMailConfig(s.ctx.organizationId)]);
  // Réservation depuis une fiche client : coordonnées préremplies.
  const client =
    typeof sp.client === "string" && hasPermission(s.ctx, "customers.view")
      ? await getCustomer(s.ctx, sp.client, today)
          .then((g) => g.customer)
          .catch(logged("reservations/nouvelle", null))
      : null;
  const known = client && !client.anonymizedAt ? client : null;
  const bounds = Object.fromEntries(services.map((x) => [x.id, { firstTime: x.firstTime, lastTime: x.lastTime }]));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Réservations"
        title="Nouvelle réservation"
        description="Couverts, date, heure : les places restantes et les tables libres s'affichent au fur et à mesure."
        actions={
          <EstablishmentPicker
            action="/reservations/nouvelle"
            establishments={scope.establishments}
            selected={est.id}
          />
        }
      />
      <BookingForm
        establishmentId={est.id}
        today={today}
        mailActive={!!mail}
        firstSlots={bounds}
        initial={{
          day,
          time: "",
          covers: 2,
          serviceId: null,
          tableIds: [],
          name: known?.lastName ?? "",
          firstName: known?.firstName ?? "",
          phone: formatPhone(known?.phone),
          email: known?.email ?? "",
          source: "telephone",
          status: "confirmee",
          request: "",
          internalNote: "",
        }}
      />
    </>
  );
}
