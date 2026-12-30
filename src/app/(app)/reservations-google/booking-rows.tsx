import Link from "next/link";
import { Badge, Card } from "@/components/ui/primitives";
import { formatPhone, telHref } from "@/lib/contact";
import { pluriel } from "@/lib/format/pluriel";
import { saysAllergy } from "@/lib/reservations/allergie-ecrite";
import { sourceLabel, statusLabel } from "@/lib/reservations/rules";
import type { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { EditBooking, StatusButton } from "./booking-form";
import { dateFr } from "@/lib/format/premier-du-mois";
import type { ExpectedGroup } from "@/lib/services/reservations/reservations-groupes";

type Day = Awaited<ReturnType<typeof upcomingReservations>>["days"][number];
type Row = Day["rows"][number];

const DAY = dateFr({ timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const dayTitle = (iso: string) => DAY.format(new Date(`${iso}T12:00:00Z`));
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-2.5 text-xs font-semibold shadow-xs sm:px-3 hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const TONE = { arrivee: "success", terminee: "success", no_show: "danger", en_attente: "warning" } as const;

type Step = { status: "confirmee" | "annulee" | "arrivee" | "no_show"; label: string; tone?: string; ask?: string };
/** Ce que le client apprend tout seul, dit avant le geste : sans e-mail, c'est au restaurant de l'appeler (C04-281). */
const news = (r: { told: boolean; over?: boolean; phone: string | null }) =>
  r.told
    ? "Le client est prévenu par e-mail."
    : r.over
      ? "L'heure est passée : rien n'est envoyé au client."
      : r.phone
        ? `Le client ne reçoit pas d'e-mail : appelez-le au ${formatPhone(r.phone)}.`
        : "Le client ne reçoit pas d'e-mail et n'a pas laissé de téléphone.";
const CONFIRM: Step = { status: "confirmee", label: "Confirmer", tone: "border-success/60 text-success" };
const REFUSE: Step = {
  status: "annulee",
  label: "Refuser",
  tone: "border-danger/50 text-danger",
  ask: "Refuser cette réservation ?",
};
const CANCEL: Step = {
  status: "annulee",
  label: "Annuler",
  tone: "border-danger/50 text-danger",
  ask: "Annuler cette réservation ?",
};
const ARRIVED: Step = { status: "arrivee", label: "Arrivée", tone: "border-success/60 text-success" };
const NO_SHOW: Step = { status: "no_show", label: "Non venue" };
const DROP: Step = {
  status: "annulee",
  label: "Classer",
  ask: "Classer cette demande restée sans réponse ?",
};
const UNDO: Step = { status: "confirmee", label: "Corriger" };

/** Suites possibles : répondre à une demande, annuler avant le jour, noter la venue à partir du jour même. */
function steps(status: string, day: string, today: string, over: boolean): Step[] {
  // Demande jamais confirmée, heure passée : le client est venu quand même, ou on la classe (jamais « Non venue »).
  if (status === "en_attente") return over ? [ARRIVED, DROP] : [CONFIRM, REFUSE];
  if (status === "confirmee")
    return day > today ? [CANCEL] : day === today ? [ARRIVED, NO_SHOW, CANCEL] : [ARRIVED, NO_SHOW];
  if (status === "arrivee" || status === "no_show") return [UNDO];
  return [];
}

/** Ce que dit la fiche du client attendu : l'allergie d'abord, puis ce qui lui fait plaisir. */
function GuestNotes({ g }: { g: NonNullable<Row["guest"]> }) {
  return (
    <>
      {g.allergies && (
        <span className="block text-xs font-semibold text-danger" data-guest-allergies>
          Allergies : {g.allergies}
        </span>
      )}
      {g.twin && (
        <span className="block text-xs font-semibold text-danger" data-guest-twin>
          Allergies à vérifier : {g.twin.allergies}.{" "}
          <Link href={`/clients/${g.twin.id}`} className="font-normal underline underline-offset-2">
            Notées sur une autre fiche au même contact
          </Link>
        </span>
      )}
      {g.noShows > 0 && (
        <span className="block text-xs text-warning" data-guest-missed>
          Déjà {pluriel(g.noShows, "réservation non honorée", "réservations non honorées")} ici
        </span>
      )}
      {g.preferences && <span className="block text-xs text-muted">Préférences : {g.preferences}</span>}
      {g.birthday && (
        <span className="block text-xs font-medium text-fg" data-guest-birthday>
          Anniversaire le {dayTitle(g.birthday)}
        </span>
      )}
      {g.reward && (
        <span className="block text-xs font-medium text-success" data-guest-reward>
          Récompense à remettre : {g.reward}
        </span>
      )}
    </>
  );
}

export function BookingRow({
  r,
  today,
  manage,
  showDay,
}: {
  r: Row;
  today: string;
  manage: boolean;
  showDay?: boolean;
}) {
  const next = manage ? steps(r.status, r.day, today, r.over) : [];
  const actions = next.map((n) => (
    <StatusButton
      key={n.label}
      id={r.id}
      status={n.status}
      seen={r.status}
      label={n.label}
      confirm={n.ask && `${n.ask} ${news(r)}`}
      buttonClass={`${small} ${n.tone ?? ""}`}
    />
  ));
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm" data-booking={r.status}>
      <span className="num w-16 shrink-0 whitespace-nowrap font-semibold">{r.time.replace(":", " h ")}</span>
      <span className="min-w-0 flex-1 basis-52">
        {showDay && <span className="block text-xs text-muted first-letter:uppercase">{dayTitle(r.day)}</span>}
        <span className="font-medium">{r.name}</span> · {r.covers} pers.
        {r.phone ? (
          <span className="text-muted max-sm:block">
            <span className="max-sm:hidden"> · </span>
            <a href={telHref(r.phone)} className="whitespace-nowrap text-accent underline underline-offset-2">
              {formatPhone(r.phone)}
            </a>
          </span>
        ) : null}
        {r.request &&
          (saysAllergy(r.request) ? (
            <span className="block text-xs font-semibold text-danger" data-request-allergy>
              Écrit par le client : {r.request}
            </span>
          ) : (
            <span className="block text-xs text-muted">{r.request}</span>
          ))}
        {r.over && r.status === "en_attente" && (
          <span className="block text-xs font-medium text-warning" data-unanswered>
            Demande restée sans réponse
          </span>
        )}
        {r.sameDay.length > 0 && (
          <span className="block text-xs text-warning" data-same-day>
            Même contact, même jour : aussi à {r.sameDay.map((t) => t.replace(":", "\u00a0h\u00a0")).join(" et ")}
          </span>
        )}
        {r.stamped && r.day <= today && (r.status === "confirmee" || r.status === "no_show") && (
          <span className="block text-xs font-medium text-success" data-stamped>
            Carte de fidélité tamponnée ce jour-là : le client est venu
          </span>
        )}
        {r.allergyHidden && (
          <span className="block text-xs font-semibold text-danger" data-allergy-hidden>
            Une allergie est notée pour ce contact : demandez-la au client ou au responsable
          </span>
        )}
        {r.guest && <GuestNotes g={r.guest} />}
      </span>
      {r.guest?.vip && <Badge tone="accent">VIP</Badge>}
      {r.source === "google" ? <Badge tone="info">Google</Badge> : <Badge>{sourceLabel(r.source)}</Badge>}
      {(r.status !== "en_attente" || !manage) && (
        <Badge tone={TONE[r.status as keyof typeof TONE] ?? "neutral"}>{statusLabel(r.status)}</Badge>
      )}
      {manage && r.day >= today && (r.status === "en_attente" || r.status === "confirmee") ? (
        <EditBooking
          v={{
            id: r.id,
            day: r.day,
            time: r.time,
            covers: r.covers,
            name: r.name,
            phone: r.phone,
            email: r.email,
            request: r.request,
          }}
          today={today}
          buttonClass={small}
        >
          {actions}
        </EditBooking>
      ) : (
        next.length > 0 && <span className="flex w-full flex-wrap gap-1.5 sm:w-auto">{actions}</span>
      )}
    </li>
  );
}

/** Le soir d'un jour fermé, les clients du midi ne sont plus à prévenir. */
const aPrevenir = (d: Day) => d.rows.some((r) => !r.over);
const ClosedDay = () => (
  <span className="block text-xs font-medium text-warning" data-day-closed>
    Restaurant noté fermé ce jour-là : prévenez ces clients
  </span>
);

export function BookingDay({
  d,
  today,
  manage,
  closed,
  groups,
}: {
  d: Day;
  today: string;
  manage: boolean;
  closed: boolean;
  groups: readonly ExpectedGroup[];
}) {
  return (
    <Card className="scroll-mt-20 !p-0" id={`jour-${d.day}`} data-day={d.day}>
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-3">
        <span>
          <span className="block font-semibold first-letter:uppercase">{dayTitle(d.day)}</span>
          {closed && aPrevenir(d) && <ClosedDay />}
          <GroupsOfDay groups={groups} />
        </span>
        <span className="num text-sm">
          <b>{d.covers}</b> couvert{d.covers > 1 ? "s" : ""} · {d.rows.length} rés.
        </span>
      </div>
      <ul className="divide-y divide-border">
        {d.rows.map((r) => (
          <BookingRow key={r.id} r={r} today={today} manage={manage} />
        ))}
      </ul>
    </Card>
  );
}

/** Groupes du Club attendus le même jour, en plus de ces tables (C04-320). */
function GroupsOfDay({ groups }: { groups: readonly ExpectedGroup[] }) {
  if (!groups.length) return null;
  return (
    <span className="block text-xs text-muted" data-day-groups>
      {groups
        .map((g) => `Groupe de ${g.people} pers. à ${g.time.replace(":", " h ")}${g.option ? " (option)" : ""}`)
        .join(" · ")}
    </span>
  );
}

/** Jour replié : ses couverts et ce qui reste à confirmer ; le toucher recharge la page avec ce jour ouvert (C04-198). */
export function FoldedDay({
  d,
  href,
  closed,
  groups,
}: {
  d: Day;
  href: string;
  closed: boolean;
  groups: readonly ExpectedGroup[];
}) {
  const pending = d.rows.filter((r) => r.status === "en_attente" && !r.over).length;
  return (
    <Card className="!p-0" data-day-folded={d.day}>
      <Link
        href={href}
        className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-3 hover:bg-surface-2"
      >
        <span>
          <span className="block font-semibold first-letter:uppercase">{dayTitle(d.day)}</span>
          {closed && aPrevenir(d) && <ClosedDay />}
          <GroupsOfDay groups={groups} />
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pending > 0 && <Badge tone="warning">{pending} à confirmer</Badge>}
          <span className="num text-sm">
            <b>{d.covers}</b> couvert{d.covers > 1 ? "s" : ""} · {d.rows.length} rés.
          </span>
          <span className="text-sm text-accent">Voir</span>
        </span>
      </Link>
    </Card>
  );
}

type Cancelled = Awaited<ReturnType<typeof upcomingReservations>>["cancelled"][number];

/** Réservation annulée : la remettre si c'était une erreur ou si le client revient sur sa décision. */
export function CancelledRow({ r, manage }: { r: Cancelled; manage: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm" data-cancelled>
      <span className="num w-16 shrink-0 whitespace-nowrap font-semibold">{r.time.replace(":", " h ")}</span>
      <span className="min-w-0 flex-1 basis-52">
        <span className="block text-xs text-muted first-letter:uppercase">{dayTitle(r.day)}</span>
        <span className="font-medium">{r.name}</span> · {r.covers} pers.
        {r.phone && (
          <span className="text-muted max-sm:block">
            <span className="max-sm:hidden"> · </span>
            <a href={telHref(r.phone)} className="whitespace-nowrap text-accent underline underline-offset-2">
              {formatPhone(r.phone)}
            </a>
          </span>
        )}
        {r.reason && <span className="block text-xs text-muted">{r.reason}</span>}
      </span>
      {manage && (
        <StatusButton
          id={r.id}
          status="confirmee"
          seen="annulee"
          label="Remettre"
          confirm={`Remettre cette réservation ? ${news(r)}`}
          buttonClass={small}
        />
      )}
    </li>
  );
}
