/** Document unique : publier une version, et versions publiées. */
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { publishAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { LongList } from "../../administratif/long-list";
import { opener, small } from "./styles";
import { type Duerp, type Review } from "./duerp-commun";

const CHANGE = { ajout: "Ajouté", modification: "Modifié", retrait: "Retiré" };

/** Ce que la prochaine version changera, dit avant de publier : une version publiée ne se modifie plus (C06-209). */
function ChangesFold({ changes }: { changes: NonNullable<Review["changes"]> }) {
  return (
    <details className="mb-3" data-duerp-changes>
      <summary className={opener}>Voir ce qui change depuis la dernière version ({changes.length})</summary>
      <LongList
        first={10}
        rows={changes.map((c, i) => (
          <li key={i} className="break-words py-2 text-sm">
            <span className="font-medium">{CHANGE[c.kind]}</span> · {c.what}
            {c.points.length > 0 && <span className="text-muted"> ({c.points.join(", ")})</span>}
          </li>
        ))}
      />
    </details>
  );
}

export function Versions({ d, changes, manage }: { d: Duerp; changes: Review["changes"]; manage: boolean }) {
  return (
    <Card>
      <CardTitle hint="Chaque version publiée est figée et reste téléchargeable. Votre équipe ouvre la dernière dans Mon espace, Documents">
        Versions publiées
      </CardTitle>
      <span id="publier" className="block scroll-mt-24" />
      {!!changes?.length && <ChangesFold changes={changes} />}
      {manage && d.counts.risks > 0 && (
        <ActionForm
          action={publishAction}
          hidden={{ establishmentId: d.establishment.id }}
          submit="Publier une nouvelle version"
          reset
          className="mb-4 rounded-xl border border-border bg-surface-2/60 p-4"
        >
          <div>
            <Label htmlFor="pub-note" required>
              Motif de cette version
            </Label>
            <Input id="pub-note" name="note" maxLength={500} required placeholder="Mise à jour annuelle, accident…" />
          </div>
          {d.counts.toEvaluate > 0 && (
            <p className="text-xs text-warning">
              {pluriel(d.counts.toEvaluate, "risque")} encore « à évaluer » : ils seront publiés tels quels.
            </p>
          )}
        </ActionForm>
      )}
      {d.versions.length ? (
        <ul className="divide-y divide-border text-sm" data-testid="duerp-versions">
          {d.versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 break-words">
                <span className="font-medium">Version {v.versionNo}</span> ·{" "}
                {v.publishedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} · {v.publishedByName} ·{" "}
                <span className="text-muted">
                  {v.note}
                  {v.sentAt &&
                    ` · envoyée au service de santé au travail (${v.sentAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })})`}
                </span>
              </span>
              <a href={`/rh/duerp/pdf?e=${d.establishment.id}&v=${v.versionNo}`} className={`${small} shrink-0`}>
                PDF
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Aucune version publiée.</p>
      )}
    </Card>
  );
}
