/** Prélèvements laboratoire : un passage du registre. */
import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { LAB_RESULTS, labResultLabel } from "@/lib/services/haccp/lab-sampling";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { Badge, Card, Select } from "@/components/ui/primitives";
import { CancelForm } from "../cancel-form";
import { cancelLabVisitAction, setLabResultAction } from "./actions";
import { LabDocs } from "./lab-docs";
import { area, fr, type Passage } from "./commun";

const tone = (r: string) =>
  (r === "conforme" ? "success" : r === "non_conforme" ? "danger" : "warning") as "success" | "danger" | "warning";

/** Date, prélèvements, résultat et rapport ; un passage annulé reste lisible. */
export function FichePassage({
  v,
  canRecord,
  canManage,
  ouvert = false,
}: {
  v: Passage;
  canRecord: boolean;
  canManage: boolean;
  /** Formulaire du résultat déjà ouvert (lien de l'accueil). */
  ouvert?: boolean;
}) {
  return (
    <Card className={v.cancelledAt ? "ligne-annulee" : ""}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-fg">
            {fr(v.visitOn)}
            {v.technicianName ? ` · ${v.technicianName}` : ""}
          </p>
          <p className="text-xs text-muted">noté par {v.recordedByName}</p>
        </div>
        {v.cancelledAt ? <Badge>Annulé</Badge> : <Badge tone={tone(v.result)}>{labResultLabel(v.result)}</Badge>}
      </div>
      {v.samples && (
        <p className="mt-2 text-sm text-fg">
          <span className="font-medium">Prélèvements&nbsp;:</span> {v.samples}
        </p>
      )}
      {v.resultNote && (
        <p className="mt-1 text-sm text-muted">
          <span className="font-medium text-fg">Résultat&nbsp;:</span> {v.resultNote}
        </p>
      )}
      {(v.documents.length > 0 || (canRecord && !v.cancelledAt)) && (
        <div className="mt-3">
          <p className="text-meta font-medium text-fg">Rapport du passage</p>
          <LabDocs
            kind="rapport"
            targetId={v.id}
            docs={v.documents}
            canEdit={canRecord && !v.cancelledAt}
            addLabel={v.documents.length ? "Ajouter" : "Joindre le rapport"}
          />
        </div>
      )}
      {v.cancelledAt && <p className="mt-2 text-xs text-muted">Annulé&nbsp;: {v.cancelReason}</p>}
      {!v.cancelledAt && (canRecord || canManage) && (
        <div className="mt-3 flex flex-wrap items-start gap-3">
          {(v.result === "en_attente" ? canRecord : canManage) && <ResultatDuPassage v={v} ouvert={ouvert} />}
          {canManage && (
            <div className="ml-auto">
              <CancelForm id={v.id} action={cancelLabVisitAction} quoi={`passage du ${fr(v.visitOn)}`} />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/** Noter le résultat reçu, ou le corriger avec un motif. */
function ResultatDuPassage({ v, ouvert }: { v: Passage; ouvert: boolean }) {
  return (
    <details open={ouvert || undefined}>
      <summary className="cursor-pointer py-1 text-meta font-medium text-accent">
        {v.result === "en_attente" ? "Noter le résultat" : "Corriger le résultat"}
      </summary>
      <DansLeVolet ouvert={ouvert}>
        <ActionForm
          action={setLabResultAction}
          hidden={{ id: v.id }}
          submit="Enregistrer le résultat"
          className="mt-2 space-y-2"
        >
          <OpenedSince />
          <Select name="result" defaultValue={v.result} aria-label="Résultat">
            {LAB_RESULTS.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </Select>
          <textarea
            name="resultNote"
            maxLength={2000}
            rows={2}
            className={area}
            defaultValue={v.resultNote ?? ""}
            aria-label="Commentaire du résultat"
            placeholder="Ex. listeria absente, flore totale conforme"
          />
          {v.result !== "en_attente" && (
            <input
              name="correctionReason"
              required
              minLength={10}
              maxLength={500}
              className={area}
              aria-label="Motif de la correction"
              placeholder="Motif de la correction (obligatoire)"
            />
          )}
        </ActionForm>
      </DansLeVolet>
    </details>
  );
}
