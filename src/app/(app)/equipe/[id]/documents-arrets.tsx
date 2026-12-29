import { ActionForm } from "@/components/ui/action-form";
import { Label, Select } from "@/components/ui/primitives";
import { plannedText } from "@/lib/team/absence-overlap";
import { SICK_NOTE_KINDS, sickDatesText } from "@/lib/team/arrets";
import { fmtDays } from "@/lib/team/leave";
import { absenceLabel } from "@/lib/team/planning";
import { postSickNoteAction } from "../space-actions";
import type { DonneesDocuments } from "./documents-donnees";

/** Arrêts envoyés par le salarié avec leurs dates, à poser au planning d'un geste (tour 201). */
export function ArretsAPoser({ v }: { v: DonneesDocuments }) {
  if (!v.sickNotes.length) return null;
  return (
    <section className="space-y-3" aria-label="Arrêts à poser au planning" data-arrets-a-poser>
      {v.sickNotes.map((n) => (
        <div key={n.fileId} className="rounded-2xl border border-wait-gold bg-wait-soft-3 px-4 py-4">
          <h3 className="text-body font-semibold text-fg">
            {n.left ? "Arrêt reçu, posé en partie" : "Arrêt reçu, pas encore au planning"}
          </h3>
          {n.left && <p className="mt-1 text-sm text-fg">Reste à poser : {sickDatesText(n.left).toLowerCase()}.</p>}
          <p className="mt-1 text-sm text-fg">
            {sickDatesText(n.dates)}, dates écrites par {v.e.firstName}. Vérifiez-les sur{" "}
            <a
              href={`/fichiers/${n.fileId}`}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center font-semibold text-accent underline"
            >
              le document
            </a>
            .
          </p>
          <p className="mb-3 text-sm text-muted">
            {n.shifts.length
              ? `Services à confier à quelqu'un d'autre : ${plannedText(n.shifts)}.`
              : "Aucun service prévu ces jours-là."}
          </p>
          {n.leaveBack !== "0" && (
            <p className="mb-3 text-sm text-fg" data-arret-conges>
              {fmtDays(n.leaveBack)} de congés payés posés pendant cet arrêt : l&apos;arrêt les remplace, ils reviennent
              à son solde.
            </p>
          )}
          <ActionForm
            action={postSickNoteAction}
            hidden={{ employeeId: v.e.id, fileId: n.fileId }}
            submit="Poser au planning"
            pending="Pose en cours…"
          >
            <div className="max-w-sm">
              <Label htmlFor={`arret-${n.fileId}`}>Type d&apos;arrêt</Label>
              <Select id={`arret-${n.fileId}`} name="kind" defaultValue="maladie">
                {SICK_NOTE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {absenceLabel(k)}
                  </option>
                ))}
              </Select>
            </div>
          </ActionForm>
        </div>
      ))}
    </section>
  );
}
