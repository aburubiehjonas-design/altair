/** Nuisibles : un passage du registre. */
import { deNom } from "@/lib/format/lieu";
import { Img } from "@/components/ui/img";
import { activityLabel, pestLabel } from "@/lib/services/haccp/pest-control";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card } from "@/components/ui/primitives";
import { CancelForm } from "../cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";
import { cancelVisitAction, renewSignLinkAction } from "./actions";
import { PestDocs } from "./pest-docs";
import { fr, type Passage } from "./commun";

/** Date, technicien, constat, signature et suites. */
export function CartePassage({ v, canRecord, canManage }: { v: Passage; canRecord: boolean; canManage: boolean }) {
  return (
    <Card className={v.cancelledAt ? "ligne-annulee" : ""}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-fg">
            {fr(v.visitOn)} · {v.kind === "curatif" ? "Intervention ponctuelle" : "Passage du contrat"}
          </p>
          <p className="text-xs text-muted">
            {v.technicianName ? `Technicien : ${v.technicianName} · ` : ""}noté par {v.recordedByName}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {v.cancelledAt ? (
            <Badge>Annulé</Badge>
          ) : (
            <Badge tone={v.activity === "aucune" ? "success" : v.activity ? "danger" : "neutral"}>
              {activityLabel(v.activity)}
            </Badge>
          )}
          {!v.cancelledAt &&
            (v.hasSignature ? <Badge tone="success">Signé</Badge> : <Badge tone="warning">Non signé</Badge>)}
        </div>
      </div>
      {v.pests.length > 0 && (
        <p className="mt-2 text-sm text-fg">
          <span className="font-medium">Nuisibles&nbsp;:</span> {v.pests.map(pestLabel).join(", ")}
        </p>
      )}
      {v.findings && (
        <p className="mt-1 text-sm text-muted">
          <span className="font-medium text-fg">Constat&nbsp;:</span> {v.findings}
        </p>
      )}
      {v.actions && (
        <p className="mt-1 text-sm text-muted">
          <span className="font-medium text-fg">Mesures prises&nbsp;:</span> {v.actions}
        </p>
      )}
      {v.recommendations && (
        <p className="mt-1 text-sm text-muted">
          <span className="font-medium text-fg">Recommandations&nbsp;:</span> {v.recommendations}
        </p>
      )}
      {v.products && (
        <p className="mt-1 text-sm text-muted">
          <span className="font-medium text-fg">Produits utilisés&nbsp;:</span> {v.products}
        </p>
      )}
      {v.hasSignature && (
        <div className="mt-2 flex items-end gap-3">
          <Img
            src={`/haccp/nuisibles/signature/${v.id}`}
            alt={`Signature ${deNom(v.signerName ?? "technicien")}`}
            className="h-12 rounded-lg border border-border bg-white p-1"
          />
          <p className="text-xs text-muted">
            Signé par {v.signerName} le {fmtDateTime(new Date(v.signedAt!))}
          </p>
        </div>
      )}
      <SuitePassage v={v} canRecord={canRecord} canManage={canManage} />
      {v.cancelledAt && <p className="mt-2 text-xs text-muted">Annulé&nbsp;: {v.cancelReason}</p>}
    </Card>
  );
}

/** Bon de passage, lien de signature et annulation. */
function SuitePassage({ v, canRecord, canManage }: { v: Passage; canRecord: boolean; canManage: boolean }) {
  return (
    <div className="mt-1 flex flex-wrap items-end gap-x-3">
      {(v.documents.length > 0 || (canRecord && !v.cancelledAt)) && (
        <div className="mt-1">
          {v.documents.length > 0 && <p className="text-meta font-medium text-fg">Bon de passage</p>}
          <PestDocs
            kind="bon_passage"
            targetId={v.id}
            docs={v.documents}
            canEdit={canRecord && !v.cancelledAt}
            addLabel={v.documents.length ? "Ajouter" : "Joindre le bon"}
          />
        </div>
      )}
      {!v.cancelledAt && (
        <div className="mt-2 flex grow flex-wrap items-center gap-3">
          {!v.hasSignature && canRecord && (
            <ActionForm
              action={renewSignLinkAction}
              hidden={{ id: v.id }}
              submit={v.signLinkValid ? "Nouveau lien de signature" : "Lien de signature pour le technicien"}
              className="space-y-0"
              buttonClass="inline-flex h-8 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
            />
          )}
          {/* C01-046 : à droite, le motif d'annulation s'ouvre vers la gauche ; à gauche, il sortait de l'écran du téléphone. */}
          {canManage && (
            <div className="ml-auto">
              <CancelForm id={v.id} action={cancelVisitAction} quoi={`passage du ${fr(v.visitOn)}`} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
