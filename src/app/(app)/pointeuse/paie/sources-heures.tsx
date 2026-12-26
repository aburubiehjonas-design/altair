/** Préparation de la paie : d'où viennent les heures, et ce qui reste à vérifier pour ce salarié. */
import { pluriel } from "@/lib/format/pluriel";
import { fr, type MoisPaie } from "./paie-commun";

export function SourcesHeures({ r }: { r: MoisPaie["rows"][number] }) {
  return (
    <>
      {[
        r.days.validated && `${pluriel(r.days.validated, "validé")}`,
        r.days.clock && `${pluriel(r.days.clock, "pointé")}`,
        r.days.planned && (
          <span key="p" className="text-warning">
            {pluriel(r.days.planned, "prévu")}
          </span>
        ),
        r.noShows && (
          <span key="a" className="text-danger">
            {pluriel(r.noShows, "absence injustifiée")}
          </span>
        ),
      ]
        .filter(Boolean)
        .map((x, i) => (
          <span key={i}>
            {i > 0 && " · "}
            {x}
          </span>
        ))}
      {r.halfAbsentDays.length > 0 && (
        <span className="block text-warning" data-paie-demi-absence>
          Absent une partie du service, à vérifier : {r.halfAbsentDays.map(fr).join(", ")}
        </span>
      )}
      {r.mixedWeeks.length > 0 && (
        <span className="block text-warning" data-paie-avenant>
          Contrat changé en milieu de semaine, heures complémentaires à vérifier : semaine du{" "}
          {r.mixedWeeks.map(fr).join(", ")}
        </span>
      )}
    </>
  );
}
