/** Réservations : à venir, plus tard, annulées et venues à noter. */
import Link from "next/link";
import { isCounted, openDays } from "@/lib/reservations/rules";
import { pluriel } from "@/lib/format/pluriel";
import { Card, EmptyState } from "@/components/ui/primitives";
import { BookingDay, BookingRow, CancelledRow, FoldedDay } from "./booking-rows";
import { AddBooking, type BookingValues } from "./booking-form";
import type { ExpectedGroup } from "@/lib/services/reservations/reservations-groupes";
import { H2, small, type AVenir } from "./commun";

/** Venues à noter montrées d'un coup. */
const TO_RECORD_SHOWN = 40;

/** Les jours proches en entier, les autres repliés. */
export function ListeReservations({
  est,
  today,
  jour,
  onlyGoogle,
  upcoming,
  canManage,
  closed,
  groups,
  from,
}: {
  est: { id: string };
  today: string;
  /** Jour visé par une notification : le volet qui le contient s'ouvre. */ jour: string | null;
  onlyGoogle: boolean;
  upcoming: AVenir;
  canManage: boolean;
  /** Jours affichés où le restaurant est noté fermé. */ closed: ReadonlySet<string>;
  /** Groupes du Club attendus ces jours-là. */ groups: readonly ExpectedGroup[];
  /** Demande de groupe à noter. */ from: Partial<BookingValues> | null;
}) {
  const bySource = (list: typeof upcoming.days) =>
    onlyGoogle
      ? list
          .map((d) => {
            const rows = d.rows.filter((r) => r.source === "google");
            return { ...d, rows, covers: rows.reduce((a, r) => a + (isCounted(r.status) ? r.covers : 0), 0) };
          })
          .filter((d) => d.rows.length)
      : list;
  const days = bySource(upcoming.days),
    later = bySource(upcoming.later);
  const laterRows = later.flatMap((d) => d.rows);
  const laterPending = laterRows.filter((r) => r.status === "en_attente").length;
  // Un restaurant très demandé : quelques jours en entier, les autres repliés (1 000 réservations pesaient 5,5 Mo, C04-198).
  const shownDays = openDays(days, jour),
    shownLater = openDays(later, jour);
  // Filtre « Venues de Google » : un groupe du Club n'en fait pas partie.
  const groupsOf = (day: string) => (onlyGoogle ? [] : groups).filter((g) => g.day === day);
  const dayBlock = (d: (typeof days)[number], shown: Set<string>) =>
    shown.has(d.day) ? (
      <BookingDay
        key={d.day}
        d={d}
        today={today}
        manage={canManage}
        closed={closed.has(d.day)}
        groups={groupsOf(d.day)}
      />
    ) : (
      <FoldedDay
        key={d.day}
        d={d}
        closed={closed.has(d.day)}
        groups={groupsOf(d.day)}
        href={`/reservations-google?${new URLSearchParams({ e: est.id, ...(onlyGoogle ? { v: "google" } : {}), j: d.day })}#jour-${d.day}`}
      />
    );
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <H2>Réservations à venir</H2>
        <FiltreSource est={est} onlyGoogle={onlyGoogle} />
      </div>
      {canManage && <AddBooking establishmentId={est.id} today={today} buttonClass={small} from={from} />}
      {!days.length ? (
        <EmptyState title={onlyGoogle ? "Aucune réservation venue de Google" : "Aucune réservation à venir"}>
          Elles apparaissent ici dès qu&apos;un client réserve depuis Google, votre site ou par téléphone.
        </EmptyState>
      ) : (
        days.map((d) => dayBlock(d, shownDays))
      )}
      {later.length > 0 && (
        <details data-later open={later.some((d) => d.day === jour)}>
          <summary className={`${small} cursor-pointer list-none`}>
            Plus tard : {pluriel(laterRows.length, "réservation")}
            {laterPending ? ` · ${laterPending} à confirmer` : ""}
          </summary>
          <div className="mt-3 space-y-4">{later.map((d) => dayBlock(d, shownLater))}</div>
        </details>
      )}
      {upcoming.cancelled.length > 0 && !onlyGoogle && (
        <details data-cancelled-list open={upcoming.cancelled.some((r) => r.day === jour)}>
          <summary className={`${small} cursor-pointer list-none`}>
            Annulées : {pluriel(upcoming.cancelled.length, "réservation")}
          </summary>
          <Card className="mt-3 !p-0">
            <ul className="divide-y divide-border">
              {upcoming.cancelled.map((r) => (
                <CancelledRow key={r.id} r={r} manage={canManage} />
              ))}
            </ul>
          </Card>
        </details>
      )}
      {canManage && upcoming.toRecord.length > 0 && <VenuesANoter upcoming={upcoming} today={today} />}
    </div>
  );
}

/** Toutes les réservations, ou celles venues de Google. */
function FiltreSource({ est, onlyGoogle }: { est: { id: string }; onlyGoogle: boolean }) {
  return (
    <nav className="mb-2 flex gap-1.5 text-xs" aria-label="Filtrer les réservations" data-source-filter>
      {[
        { v: null, label: "Toutes" },
        { v: "google", label: "Venues de Google" },
      ].map((o) => {
        const on = (o.v === "google") === onlyGoogle;
        const q = new URLSearchParams({ e: est.id, ...(o.v ? { v: o.v } : {}) });
        return (
          <Link
            key={o.label}
            href={`/reservations-google?${q}`}
            aria-current={on ? "page" : undefined}
            className={`${small} ${on ? "border-accent bg-accent/10 text-accent" : ""}`}
          >
            {o.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Réservations passées dont la venue n'est pas notée. */
function VenuesANoter({ upcoming, today }: { upcoming: AVenir; today: string }) {
  const toRecord = upcoming.toRecord.slice(0, TO_RECORD_SHOWN),
    toRecordRest = upcoming.toRecord.length - toRecord.length,
    unanswered = upcoming.toRecord.filter((r) => r.status === "en_attente").length;
  return (
    <details data-to-record>
      <summary className={`${small} cursor-pointer list-none`}>
        Venues à noter : {pluriel(upcoming.toRecord.length, "réservation passée", "réservations passées")}
        {unanswered > 0 && ` · ${unanswered} sans réponse`}
      </summary>
      <Card className="mt-3 !p-0">
        <p className="border-b border-border px-5 py-3 text-xs text-muted">
          Notez qui est venu : les visites comptent dans la fiche client et la fidélité.
        </p>
        <ul className="divide-y divide-border">
          {toRecord.map((r) => (
            <BookingRow key={r.id} r={r} today={today} manage showDay />
          ))}
        </ul>
        {toRecordRest > 0 && (
          <p className="border-t border-border px-5 py-3 text-xs text-muted" data-to-record-rest>
            {toRecordRest === 1 ? "Une autre s'affichera" : `${toRecordRest} autres s'afficheront`} ici à mesure que
            vous notez celles-ci.
          </p>
        )}
      </Card>
    </details>
  );
}
