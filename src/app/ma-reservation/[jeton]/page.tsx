import { telHref } from "@/lib/contact";
import type { Metadata } from "next";
import { Phone } from "lucide-react";
import { AltairMark } from "@/components/brand/logo";
import { SELF_CANCEL_MESSAGES, clientStatus } from "@/lib/reservations/self-cancel";
import { formatPhone } from "@/lib/reservations/rules";
import { publicReservationView } from "@/lib/services/reservations/reservation-self-service";
import { CancelForm } from "./cancel-form";
import { premierDuMois } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Ma réservation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const linkBtn =
  "flex min-h-11 w-full items-center justify-center gap-2 rounded-btn border border-border bg-surface px-4 py-2 text-center text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

const frDate = (iso: string) =>
  premierDuMois(
    new Intl.DateTimeFormat("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`)),
  );
const frInstant = (d: Date) =>
  premierDuMois(
    new Intl.DateTimeFormat("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Paris",
    }).format(d),
  ).replace(":", " h ");

export default async function MyReservationPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const v = await publicReservationView(jeton);
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative w-full max-w-md">
        {!v ? (
          <div
            className="space-y-2 rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
            role="alert"
          >
            <h1 className="text-h2 font-bold leading-tight text-fg">Réservation introuvable</h1>
            <p>
              Le lien est peut-être incomplet : ouvrez-le depuis votre e-mail, ou contactez directement le restaurant.
            </p>
          </div>
        ) : (
          <>
            <div className="mb-6 text-center">
              <h1 className="text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{v.restaurant}</h1>
              {v.address && <p className="mt-1 text-sm text-muted">{v.address}</p>}
              <p className="mt-3 text-xs font-semibold uppercase tracking-[0.16em] text-muted">Votre réservation</p>
            </div>
            <div
              className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs sm:p-6"
              data-my-reservation
            >
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm text-fg">
                {v.name && (
                  <>
                    <dt className="text-muted">Au nom de</dt>
                    <dd className="font-medium">{v.name}</dd>
                  </>
                )}
                <dt className="text-muted">Date</dt>
                <dd className="font-medium first-letter:uppercase">{frDate(v.day)}</dd>
                <dt className="text-muted">Heure</dt>
                <dd className="font-medium">{v.time.replace(":", " h ")}</dd>
                <dt className="text-muted">Personnes</dt>
                <dd className="font-medium">{v.covers}</dd>
                <dt className="text-muted">Statut</dt>
                <dd className="font-medium" data-status={v.status}>
                  {clientStatus(v.status, !v.state.canCancel && v.state.reason === "passee")}
                </dd>
                {v.request && (
                  <>
                    <dt className="text-muted">Votre demande</dt>
                    <dd>{v.request}</dd>
                  </>
                )}
              </dl>
              {v.state.canCancel || v.state.reason === "deja_annulee" ? (
                <CancelForm token={jeton} deadline={v.state.canCancel ? frInstant(v.state.deadline) : null} />
              ) : (
                <p className="rounded-xl bg-surface-2/60 px-4 py-3 text-sm leading-relaxed text-fg" data-cancel-closed>
                  {SELF_CANCEL_MESSAGES[v.state.reason]}
                </p>
              )}
              {v.state.canCancel && (
                <p className="text-sm text-muted" data-change-hint>
                  Changer l&apos;heure ou le nombre de personnes ?{" "}
                  {v.phone ? "Appelez le restaurant." : "Contactez directement le restaurant."}
                </p>
              )}
              {v.phone && (
                <a href={telHref(v.phone)} className={linkBtn} data-call>
                  <Phone className="h-4 w-4" aria-hidden />
                  <span>
                    Appeler le restaurant : <span className="whitespace-nowrap">{formatPhone(v.phone)}</span>
                  </span>
                </a>
              )}
              {!v.state.canCancel && v.bookingToken && (
                <a href={`/reserver/${v.bookingToken}`} className={linkBtn} data-rebook>
                  Réserver une autre table
                </a>
              )}
            </div>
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
