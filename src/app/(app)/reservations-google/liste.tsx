/** Réservations : à venir, plus tard, annulées et venues à noter. */
import Link from "next/link";
import { isCounted, openDays } from "@/lib/reservations/rules";
import { pluriel } from "@/lib/format/pluriel";
import { matchesBooking } from "@/lib/reservations/recherche";
import { Card, EmptyState, Input } from "@/components/ui/primitives";
import { BookingDay, BookingRow, CancelledRow, FoldedDay } from "./booking-rows";
import { AddBooking, type BookingValues } from "./booking-form";
import { TO_RECORD_DAYS } from "@/lib/services/reservations/reservations-google";
import type { ExpectedGroup } from "@/lib/services/reservations/reservations-groupes";
import { H2, small, type AVenir } from "./commun";

/** Venues à noter montrées d'un coup. */
const TO_RECORD_SHOWN = 40;

/** Au-delà, un nom ne se retrouve plus d'un coup d'œil : la recherche apparaît. */
const SEARCH_FROM = 8;
/** Réservations trouvées montrées d'un coup. */
const FOUND_SHOWN = 40;

/** Tout ce que la liste montre : à venir, annulées, passées à noter. */
export const nombreDeReservations = (u: AVenir) =>
  [...u.days, ...u.later].reduce((n, d) => n + d.rows.length, 0) + u.cancelled.length + u.toRecord.length;

/** Les jours proches en entier, les autres repliés. */
export function ListeReservations({
  est,
  today,
  jour,
  onlyGoogle,
  q,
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
  /** Client cherché : nom, téléphone ou e-mail. */ q: string;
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
  const total = nombreDeReservations(upcoming);
  const place = "min-w-0 scroll-mt-20 space-y-4";
  // Le même en-tête avec ou sans recherche : la page reprend où elle était, la case reste sous les yeux.
  const titre = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <H2>Réservations à venir</H2>
      <FiltreSource est={est} onlyGoogle={onlyGoogle && !q} />
    </div>
  );
  if (q)
    return (
      <div className={place} id="reservations">
        {titre}
        <Recherche est={est} q={q} />
        <Trouvees est={est} today={today} q={q} upcoming={upcoming} canManage={canManage} />
      </div>
    );
  return (
    <div className={place} id="reservations">
      {titre}
      {total > SEARCH_FROM && <Recherche est={est} q={q} />}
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
      {canManage && upcoming.recorded.length > 0 && <VenuesNotees rows={upcoming.recorded} today={today} />}
    </div>
  );
}

/** Un client appelle pour changer ou annuler : son nom suffit, sans ouvrir les jours un à un. */
function Recherche({ est, q }: { est: { id: string }; q: string }) {
  return (
    <form method="get" action="/reservations-google" role="search" data-booking-search>
      <input type="hidden" name="e" value={est.id} />
      <label htmlFor="resa-q" className="sr-only">
        Chercher une réservation
      </label>
      <Input
        key={q}
        id="resa-q"
        name="q"
        type="search"
        enterKeyHint="search"
        maxLength={80}
        defaultValue={q}
        placeholder="Nom ou téléphone du client"
        className="w-full sm:max-w-sm"
      />
    </form>
  );
}

/** Réservations du client cherché : à venir, passées à noter, puis annulées. */
function Trouvees({
  est,
  today,
  q,
  upcoming,
  canManage,
}: {
  est: { id: string };
  today: string;
  q: string;
  upcoming: AVenir;
  canManage: boolean;
}) {
  const rows = [
    ...[...upcoming.days, ...upcoming.later].flatMap((d) => d.rows),
    ...(canManage ? [...upcoming.toRecord, ...upcoming.recorded] : []),
  ].filter((r) => matchesBooking(r, q));
  const cancelled = upcoming.cancelled.filter((r) => matchesBooking(r, q));
  const found = rows.length + cancelled.length;
  const all = (
    <Link
      href={`/reservations-google?e=${est.id}#reservations`}
      className="inline-flex min-h-11 items-center text-accent underline lg:min-h-0"
    >
      Revoir toutes les réservations
    </Link>
  );
  if (!found)
    return (
      <EmptyState title="Aucune réservation ne correspond">
        Rien pour « {q} » dans les réservations à venir. {all}
      </EmptyState>
    );
  const shown = rows.slice(0, FOUND_SHOWN),
    shownCancelled = cancelled.slice(0, FOUND_SHOWN),
    rest = found - shown.length - shownCancelled.length;
  return (
    <div className="space-y-3" data-booking-found={found}>
      <p className="flex flex-wrap items-center gap-x-3 text-sm" role="status">
        {pluriel(found, "réservation")} pour « {q} » {all}
      </p>
      <Card className="!p-0">
        <ul className="divide-y divide-border">
          {shown.map((r) => (
            <BookingRow key={r.id} r={r} today={today} manage={canManage} showDay />
          ))}
          {shownCancelled.length > 0 && (
            <li className="bg-surface-2 px-5 py-2 text-xs font-semibold text-muted">
              {shownCancelled.length > 1 ? "Annulées" : "Annulée"}
            </li>
          )}
          {shownCancelled.map((r) => (
            <CancelledRow key={r.id} r={r} manage={canManage} />
          ))}
        </ul>
        {rest > 0 && (
          <p className="border-t border-border px-5 py-3 text-xs text-muted">
            Et {pluriel(rest, "autre", "autres")} : précisez le nom ou le téléphone.
          </p>
        )}
      </Card>
    </div>
  );
}

/** Même pastille que le choix du restaurant : la vue ouverte se voit à son fond, pas seulement à la couleur du mot. */
const pastille = "inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm lg:min-h-8";

/** Toutes les réservations, ou celles venues de Google. */
function FiltreSource({ est, onlyGoogle }: { est: { id: string }; onlyGoogle: boolean }) {
  return (
    <nav className="mb-2 flex flex-wrap gap-2" aria-label="Filtrer les réservations" data-source-filter>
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
            className={`${pastille} ${on ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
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

/** « Non venue » touchée par erreur le lendemain : la ligne disparaissait, et le client gardait une absence sur sa fiche. */
function VenuesNotees({ rows, today }: { rows: AVenir["recorded"]; today: string }) {
  const rest = rows.length - TO_RECORD_SHOWN;
  return (
    <details data-recorded>
      <summary className={`${small} cursor-pointer list-none`}>
        Venues notées ces {TO_RECORD_DAYS} derniers jours : {rows.length}
      </summary>
      <Card className="mt-3 !p-0">
        <p className="border-b border-border px-5 py-3 text-xs text-muted">
          Une erreur ? «&nbsp;Corriger&nbsp;» la remet dans les venues à noter.
        </p>
        <ul className="divide-y divide-border">
          {rows.slice(0, TO_RECORD_SHOWN).map((r) => (
            <BookingRow key={r.id} r={r} today={today} manage showDay />
          ))}
        </ul>
        {rest > 0 && (
          <p className="border-t border-border px-5 py-3 text-xs text-muted">
            Et {pluriel(rest, "autre", "autres")} : cherchez le client par son nom.
          </p>
        )}
      </Card>
    </details>
  );
}
