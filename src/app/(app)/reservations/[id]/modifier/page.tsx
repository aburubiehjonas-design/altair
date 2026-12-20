import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { activeMailConfig } from "@/lib/services/core/mail";
import { ReservationError, getReservation, listServices } from "@/lib/services/reservations/reservations";
import { formatPhone, isActive } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { BookingForm } from "../../booking-form";

export const metadata: Metadata = { title: "Modifier la réservation" };

export default async function EditReservationPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("reservations.manage");
  const { id } = await params;
  let g;
  try {
    g = await getReservation(s.ctx, id);
  } catch (e) {
    if (e instanceof ReservationError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const r = g.reservation;
  const [services, mail] = await Promise.all([
    listServices(s.ctx, r.establishmentId),
    activeMailConfig(s.ctx.organizationId),
  ]);
  const bounds = Object.fromEntries(services.map((x) => [x.id, { firstTime: x.firstTime, lastTime: x.lastTime }]));
  const today = todayParis();
  return (
    <>
      <PageHeader eyebrow="ALTAIR Réservations" title={`Modifier : ${r.name}`} />
      {!isActive(r.status) ? (
        <Alert
          tone="warning"
          title="Cette réservation n'est plus active : remettez-la en « Confirmée » pour la modifier."
        />
      ) : (
        <BookingForm
          establishmentId={r.establishmentId}
          today={r.day < today ? r.day : today}
          mailActive={!!mail}
          reservationId={r.id}
          firstSlots={bounds}
          initial={{
            day: r.day,
            time: r.time,
            covers: r.covers,
            serviceId: r.serviceId,
            tableIds: g.tables.map((t) => t.id),
            name: r.name,
            firstName: "",
            phone: formatPhone(r.phone),
            email: r.email ?? "",
            source: r.source,
            status: r.status === "en_attente" ? "en_attente" : "confirmee",
            request: r.request ?? "",
            internalNote: r.internalNote ?? "",
          }}
        />
      )}
    </>
  );
}
