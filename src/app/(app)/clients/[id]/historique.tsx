/** Fiche client : historique des réservations. */
import Link from "next/link";
import { sourceLabel, statusLabel, statusTone } from "@/lib/reservations/rules";
import { Badge, Card } from "@/components/ui/primitives";
import { fmt, type Fiche } from "./commun";

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
/** Réservations montrées d'emblée ; les plus anciennes s'ouvrent d'un toucher. */
const HISTORY_FIRST = 8;

/** Ligne de l'historique : lien vers la réservation seulement quand le module Réservations est ouvert. */
function ReservationRow({
  h,
}: {
  h: {
    day: string;
    time: string;
    covers: number;
    tables: (string | number)[];
    status: Parameters<typeof statusLabel>[0];
    source: Parameters<typeof sourceLabel>[0];
    request: string | null;
  };
}) {
  return (
    <>
      <span className="min-w-52 text-muted first-letter:uppercase">
        {fmt(h.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} ·{" "}
        <span className="whitespace-nowrap">{h.time.replace(":", " h ")}</span>
      </span>
      <Badge tone="neutral">{h.covers} couv.</Badge>
      {h.tables.length > 0 && <Badge tone="accent">T. {h.tables.join(" + ")}</Badge>}
      <Badge tone={statusTone(h.status) as Tone}>{statusLabel(h.status)}</Badge>
      <span className="text-xs text-muted">
        {sourceLabel(h.source)}
        {h.request ? ` · ${h.request}` : ""}
      </span>
    </>
  );
}

/** Réservations du client : les plus récentes, puis les autres d'un toucher. */
export function Historique({
  history,
  bookings,
  resOpen,
}: {
  history: Fiche["history"];
  bookings: number;
  resOpen: boolean;
}) {
  const row = (h: Fiche["history"][number]) => (
    <li key={h.id}>
      {resOpen ? (
        <Link
          href={`/reservations/${h.id}`}
          className="flex flex-wrap items-center gap-2 py-2.5 text-sm hover:text-accent"
        >
          <ReservationRow h={h} />
        </Link>
      ) : (
        <div className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
          <ReservationRow h={h} />
        </div>
      )}
    </li>
  );
  return (
    <Card>
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Historique des réservations <span className="text-sm font-normal text-muted">({bookings})</span>
      </h2>
      {history.length ? (
        <>
          <ul className="divide-y divide-border">{history.slice(0, HISTORY_FIRST).map(row)}</ul>
          {history.length > HISTORY_FIRST && (
            <details className="mt-2" data-history-more>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm text-accent">
                Voir les {history.length - HISTORY_FIRST} précédentes
              </summary>
              <ul className="divide-y divide-border">{history.slice(HISTORY_FIRST).map(row)}</ul>
              {bookings > history.length && (
                <p className="mt-2 text-xs text-muted" data-history-cut>
                  Seules les {history.length} réservations les plus récentes sont listées ; les chiffres du client les
                  comptent toutes.
                </p>
              )}
            </details>
          )}
        </>
      ) : (
        <p className="text-sm text-muted">Aucune réservation.</p>
      )}
    </Card>
  );
}
