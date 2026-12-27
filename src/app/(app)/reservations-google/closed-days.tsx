import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { closedRanges } from "@/lib/reservations/closed-ranges";
import type { upcomingExceptions } from "@/lib/services/reservations/reservations-services";
import type { ClosedElsewhere } from "@/lib/services/reservations/reservations-fermetures";
import { closeDaysAction, reopenDayAction } from "./actions";

const day = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "long" })
    .format(new Date(`${iso}T12:00:00Z`))
    .replace(/ 1 /, " 1er ");
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:bg-surface-2 disabled:opacity-50 lg:h-9";

const source = (r: ClosedElsewhere) => (r.google ? "Fermé sur votre fiche Google" : "Fermeture notée dans HACCP");

const period = (r: { from: string; to: string }) =>
  r.from === r.to ? day(r.from) : `Du ${day(r.from)} au ${day(r.to)}`;

const Reopen = ({ ids, label }: { ids: string[]; label: string }) => (
  <ActionForm
    action={reopenDayAction}
    hidden={{ ids: ids.join(",") }}
    submit={label}
    pending="…"
    className="space-y-1"
    buttonClass={small}
  />
);

/** Jours où la réservation en ligne est fermée (jour férié, congés, salle privatisée) : les voir, en ajouter, rouvrir. */
export function ClosedDays({
  establishmentId,
  today,
  exceptions,
  services,
  manage,
  canGoogle,
  elsewhere,
  stillOpen,
}: {
  establishmentId: string;
  today: string;
  exceptions: Awaited<ReturnType<typeof upcomingExceptions>>;
  services: { id: string; name: string }[];
  manage: boolean;
  /** Peut ouvrir Référencement. */
  canGoogle: boolean;
  /** Fermé sur la fiche Google ou dans HACCP, où l'on peut encore réserver. */
  elsewhere: ClosedElsewhere[];
  /** Fermé dans ALTAIR, annoncé ouvert sur la fiche Google. */
  stillOpen: { from: string; to: string }[];
}) {
  if (!manage && !exceptions.length && !elsewhere.length && !stillOpen.length) return null;
  return (
    <>
      {elsewhere.length > 0 && (
        <div className="mt-3" data-closed-elsewhere={elsewhere.length}>
          <Alert tone="warning" title="Restaurant fermé, mais encore réservable ici">
            <ul className="mt-1 space-y-2">
              {elsewhere.map((r) => (
                <li key={`${r.from}-${r.google}`} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="inline-block first-letter:uppercase">{period(r)}</span>
                    <span className="block text-xs">{source(r)}</span>
                  </span>
                  {manage && (
                    <ActionForm
                      action={closeDaysAction}
                      hidden={{ establishmentId, from: r.from, to: r.to, serviceId: "", note: source(r) }}
                      submit="Fermer la réservation"
                      pending="…"
                      className="space-y-1"
                      buttonClass={small}
                    />
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {stillOpen.length > 0 && (
        <div className="mt-3" data-open-on-google={stillOpen.length}>
          <Alert tone="warning" title="Jours fermés ici, mais Google vous annonce ouvert">
            <ul className="mt-1">
              {stillOpen.map((r) => (
                <li key={r.from} className="first-letter:uppercase">
                  {period(r)}
                </li>
              ))}
            </ul>
            <p className="mt-1">
              Si le restaurant ferme ces jours-là, ajoutez-les aux horaires exceptionnels dans{" "}
              {canGoogle ? (
                <Link href={`/referencement?e=${establishmentId}`} className="text-accent underline">
                  Référencement
                </Link>
              ) : (
                "Référencement"
              )}
              .
            </p>
          </Alert>
        </div>
      )}
      <details className="mt-4 border-t border-border pt-3" data-closed-days={exceptions.length}>
        <summary className="cursor-pointer text-sm text-accent">
          Jours fermés à la réservation{exceptions.length ? ` (${exceptions.length})` : ""}
        </summary>
        <div className="mt-3 space-y-4">
          {exceptions.length > 0 && (
            <ul className="divide-y divide-border text-sm">
              {closedRanges(exceptions).map(({ from, to, rows }) => {
                const x = rows[0]!;
                return (
                  <li key={x.id} className="py-2" data-closed-range={rows.length}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="font-medium first-letter:uppercase">
                          {from === to ? day(from) : `Du ${day(from)} au ${day(to)}`}
                        </span>{" "}
                        · {x.service ?? "toute la journée"}
                        {x.closed ? "" : ` · ${x.capacity} couverts`}
                        {x.note && <span className="block text-xs text-muted">{x.note}</span>}
                      </span>
                      {manage && (
                        <Reopen
                          ids={rows.map((r) => r.id)}
                          label={`${x.closed ? "Rouvrir" : "Retirer"}${rows.length > 1 ? " tout" : ""}`}
                        />
                      )}
                    </div>
                    {manage && rows.length > 1 && (
                      <details className="mt-1">
                        <summary className="flex min-h-11 cursor-pointer items-center text-xs text-accent lg:min-h-9">
                          Un seul de ces jours
                        </summary>
                        <ul className="space-y-1 pl-3">
                          {rows.map((r) => (
                            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                              <span className="first-letter:uppercase">{day(r.day)}</span>
                              <Reopen ids={[r.id]} label={x.closed ? "Rouvrir" : "Retirer"} />
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {manage && (
            <ActionForm action={closeDaysAction} hidden={{ establishmentId }} submit="Fermer ces dates" reset>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="rg-close-from">Du</Label>
                  <Input id="rg-close-from" name="from" type="date" min={today} required />
                </div>
                <div>
                  <Label htmlFor="rg-close-to">Au (facultatif)</Label>
                  <Input id="rg-close-to" name="to" type="date" min={today} />
                </div>
                <div>
                  <Label htmlFor="rg-close-service">Service</Label>
                  <Select id="rg-close-service" name="serviceId" defaultValue="">
                    <option value="">Toute la journée</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="rg-close-note">Raison (facultatif, jamais publiée)</Label>
                  <Input id="rg-close-note" name="note" maxLength={200} />
                </div>
              </div>
            </ActionForm>
          )}
        </div>
      </details>
    </>
  );
}
