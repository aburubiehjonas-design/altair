/** Services où un groupe du Club occupe des places encore vendues en ligne (C04-288). */
import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/primitives";
import { dateFr } from "@/lib/format/premier-du-mois";
import { pluriel } from "@/lib/format/pluriel";
import { APART_NOTE, GROUP_NOTE, type GroupShortfall } from "@/lib/services/reservations/reservations-groupes";
import { fitGroupsAction } from "./actions";
import { small } from "./commun";

const SHOWN = 5;
const DAY = dateFr({ timeZone: "UTC", weekday: "short", day: "numeric", month: "long" });

const line = (r: GroupShortfall) =>
  !r.people
    ? `groupe annulé, ${pluriel(r.target, "place peut revenir", "places peuvent revenir")}`
    : `${pluriel(r.people, "personne")} en groupe${r.option === r.people ? " (en option)" : r.option ? ` (dont ${r.option} en option)` : ""}, ${pluriel(r.places, "place proposée", "places proposées")} : ${
        r.target ? `en garder ${r.target}` : "fermer ce service en ligne"
      }`;

export function PlacesDesGroupes({
  establishmentId,
  rows,
  notes,
  manage,
}: {
  establishmentId: string;
  rows: GroupShortfall[];
  /** Raisons des jours changés à venir : ce qui a déjà été ajusté reste dit une fois l'alerte partie. */
  notes: (string | null)[];
  manage: boolean;
}) {
  if (!rows.length) {
    const fitted = notes.filter((n) => n === GROUP_NOTE).length,
      apart = notes.filter((n) => n === APART_NOTE).length;
    if (!fitted && !apart) return null;
    return (
      <p className="mb-3 text-sm text-muted" data-group-places-done>
        Groupes du Club :{" "}
        {[
          fitted && `places en ligne ajustées pour ${pluriel(fitted, "service")}`,
          apart && `places entières pour ${pluriel(apart, "service")} (salle à part)`,
        ]
          .filter(Boolean)
          .join(", ")}
        . À changer dans «&nbsp;Jours fermés à la réservation&nbsp;».
      </p>
    );
  }
  const rest = rows.length - SHOWN;
  /** Au moins un groupe attendu : sinon il ne s'agit que de places à rendre. */
  const some = rows.some((r) => r.people > 0);
  return (
    <div className="mb-3" data-group-places={rows.length}>
      <Alert
        tone="warning"
        title={
          some
            ? "Des places proposées en ligne sont retenues par un groupe"
            : "Un groupe est annulé : ses places peuvent revenir en ligne"
        }
      >
        <ul className="mt-1 space-y-1">
          {rows.slice(0, SHOWN).map((r) => (
            <li key={`${r.day}-${r.serviceId}`}>
              <b className="inline-block first-letter:uppercase">{DAY.format(new Date(`${r.day}T12:00:00Z`))}</b>,{" "}
              {r.service} : {line(r)}
            </li>
          ))}
          {rest > 0 && <li>Et {pluriel(rest, "autre service", "autres services")}.</li>}
        </ul>
        <p className="mt-1">
          <Link
            href={`/groupes?e=${establishmentId}`}
            className="inline-flex min-h-11 items-center text-accent underline lg:min-h-0"
          >
            Voir les groupes
          </Link>
        </p>
        {manage && (
          <div className="mt-2 flex flex-wrap gap-2">
            <ActionForm
              action={fitGroupsAction}
              hidden={{ establishmentId }}
              submit={some ? "Ajuster les places en ligne" : "Rendre les places"}
              pending="…"
              className="space-y-1"
              buttonClass={small}
            />
            {some && (
              <ActionForm
                action={fitGroupsAction}
                hidden={{ establishmentId, apart: "1" }}
                submit="Salle à part, garder toutes les places"
                pending="…"
                className="space-y-1"
                buttonClass={small}
              />
            )}
          </div>
        )}
      </Alert>
    </div>
  );
}
