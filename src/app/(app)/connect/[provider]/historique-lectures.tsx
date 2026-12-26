/** Page d'un connecteur : les 50 dernières lectures. */
import { countsText, OUTCOME_LABEL, TRIGGER_LABEL, type SyncOutcome } from "@/lib/integrations/health";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { when, type Connecteur } from "./connecteur-commun";

const OUTCOME_TONE: Record<SyncOutcome, "success" | "warning" | "danger"> = {
  success: "success",
  partial: "warning",
  error: "danger",
};

export function HistoriqueLectures({ history }: Pick<Connecteur, "history">) {
  return (
    <Card className="mt-6">
      <CardTitle hint="50 dernières lectures. Effacé à la déconnexion.">Historique des lectures</CardTitle>
      {history.length ? (
        <div className="overflow-x-auto">
          <table className={tableClass} data-sync-history>
            <thead>
              <tr>
                <th>Début</th>
                <th>Établissement</th>
                <th>Type</th>
                <th>Résultat</th>
                <th>Éléments lus</th>
                <th>Erreurs</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => {
                const counts = countsText(h.counts as Record<string, number>);
                const errors = Object.values(h.errors as Record<string, string>).join(" · ");
                const outcome = h.outcome as SyncOutcome;
                return (
                  <tr key={h.id}>
                    <td className="whitespace-nowrap">{when(h.startedAt)}</td>
                    <td>{h.establishmentName ?? "—"}</td>
                    <td>{TRIGGER_LABEL[h.trigger as "manual" | "auto"] ?? h.trigger}</td>
                    <td>
                      <Badge tone={OUTCOME_TONE[outcome] ?? "neutral"}>{OUTCOME_LABEL[outcome] ?? h.outcome}</Badge>
                    </td>
                    <td className="text-xs">{counts || "—"}</td>
                    <td className="text-xs text-danger">{errors || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">Aucune lecture enregistrée.</p>
      )}
    </Card>
  );
}
